import crypto from 'node:crypto';
import {Op} from 'sequelize';
import {sequelize as db,User,DriverProfile,Payroll,Attendance,CompanyDriverWorkVersion as Work,AuditLog} from '../models/index.js';
import {payPeriod,inPeriod} from '../utils/payPeriod.js';
import {minor,decimal} from '../finance/engine.js';
import {reject} from './paymentPolicy.js';
import {overtimeTotal} from './workPolicy.js';
export function attendanceFingerprint(rows){return crypto.createHash('sha256').update(JSON.stringify(rows.map(a=>({id:a.id,start:a.checkInAt,end:a.checkOutAt,status:a.approvalStatus,breaks:a.approvedBreakMinutes,schedule:a.scheduleSnapshot})).sort((a,b)=>a.id-b.id))).digest('hex');}
export async function validateCompanyDraft(payroll,transaction){
 const u=await User.findByPk(payroll.userId,{transaction});if(u?.role!=='DRIVER')return;
 const rows=(await Attendance.findAll({where:{userId:payroll.userId},transaction,lock:transaction.LOCK.UPDATE})).filter(a=>inPeriod(a.day,payPeriod(payroll.period)));
 if(!payroll.calculationSnapshot||rows.some(a=>a.approvalStatus!=='APPROVED')||attendanceFingerprint(rows)!==payroll.calculationSnapshot.attendanceHash)reject('Attendance changed or payroll predates approved attendance; regenerate the draft',409);
}
export async function companyDraft(req,id){
 if(req.user.role!=='SUPER_ADMIN')reject('Super Admin payroll approval required',403);
 const period=payPeriod(req.body.period);if(period.kind!=='MONTH')reject('Company payroll requires a calendar month');
 return db.transaction(async transaction=>{
  const u=await User.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});if(!u||u.role!=='DRIVER')reject('Driver missing',404);
  const p=await DriverProfile.findOne({where:{userId:id},transaction});if(p?.businessModel!=='COMPANY')reject('Only company drivers are payroll eligible',403);
  const existing=await Payroll.findOne({where:{userId:id,period:period.period},transaction,lock:transaction.LOCK.UPDATE});if(existing&&existing.status!=='DRAFT')reject('Approved or paid payroll is immutable',409);
  const attendance=(await Attendance.findAll({where:{userId:id},transaction,lock:transaction.LOCK.UPDATE})).filter(a=>inPeriod(a.day,period));
  if(attendance.some(a=>a.approvalStatus!=='APPROVED'))reject('Approve every attendance row in this period before payroll',409);
  const configs=await Work.findAll({where:{driverId:id,effectiveAt:{[Op.lte]:new Date(period.period+'-01T00:00:00+05:30')}},order:[['effectiveAt','DESC']],transaction});
  const work=configs[0];if(!work)reject('Monthly salary configuration at period start is missing',409);
  if(attendance.some(a=>a.scheduleSnapshot?.monthlySalary!==work.monthlySalary))reject('Mid-month salary changes require an approved prorating policy; automatic draft blocked',409);
  const ot=overtimeTotal(attendance),base=minor(work.monthlySalary),inc=minor(req.body.incentives??'0'),ded=minor(req.body.deductions??'0'),net=base+inc+minor(ot.amount)-ded;if(net<0n)reject('Deductions exceed payroll');
  const values={calculationSnapshot:{attendanceHash:attendanceFingerprint(attendance),workVersionId:work.id},userId:id,branchId:u.branchId,period:period.period,status:'DRAFT',baseAmount:decimal(base),incentives:decimal(inc),deductions:decimal(ded),overtimeMinutes:ot.minutes,overtimeHours:ot.minutes/60,overtimeRate:work.hourlyOvertime,overtimeAmount:ot.amount,netAmount:decimal(net),notes:String(req.body.notes||'Approved attendance; overtime uses each shift’s historical schedule').slice(0,2000)};
  const row=existing?await existing.update(values,{transaction}):await Payroll.create(values,{transaction});
  await AuditLog.create({actorId:req.user.id,action:'COMPANY_PAYROLL_DRAFT',entity:'Payroll',entityId:String(row.id),after:{...values,attendanceIds:attendance.map(a=>a.id)}},{transaction});return row;
 });
}
