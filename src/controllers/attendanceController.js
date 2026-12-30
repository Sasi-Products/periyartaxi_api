import {assertNoOverlap,validateInterval} from '../phase2/operationsPolicy.js';
import _pkg_sequelize from "sequelize";
import { sequelize, CompanyDriverWorkVersion, Payroll, AuditLog, Attendance, DriverShift, DriverProfile, User } from "../models/index.js";
import { wrap, fail, positive } from "../utils/http.js";
import { branchGuard } from "../middleware/auth.js";
const {Op} = _pkg_sequelize;
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});

export const clockIn=wrap(async(req,res)=>{
 const u=req.user;if(u.role==='CUSTOMER')fail(403,'Staff only');
 const row=await sequelize.transaction(async transaction=>{
  await User.findByPk(u.id,{transaction,lock:transaction.LOCK.UPDATE});
  if(u.role==='DRIVER'&&!await DriverProfile.count({where:{userId:u.id,verification:'APPROVED'},transaction}))fail(403,'Unverified driver');
  if(await Attendance.count({where:{userId:u.id,checkInAt:{[Op.ne]:null},checkOutAt:null},transaction}))fail(409,'Close the existing open shift first');
  const day=today();let r=await Attendance.findOne({where:{userId:u.id,day},transaction});if(r?.checkInAt)fail(409,'Already clocked in on this work day');
  const profile=u.role==='DRIVER'?await DriverProfile.findOne({where:{userId:u.id},transaction}):null;
  const schedule=profile?.businessModel==='COMPANY'?await CompanyDriverWorkVersion.findOne({where:{driverId:u.id,effectiveAt:{[Op.lte]:new Date()}},order:[['effectiveAt','DESC']],transaction}):null;
  if(profile?.businessModel==='COMPANY'&&(!schedule||schedule.employmentStatus!=='ACTIVE'))fail(409,'An active approved work configuration is required');
  const data={checkInAt:new Date(),checkOutAt:null,status:'PRESENT',approvalStatus:'PENDING',approvedBy:null,approvedAt:null,approvedBreakMinutes:0,scheduleSnapshot:schedule?.toJSON()||null};
  if(r)await r.update(data,{transaction});else r=await Attendance.create({...data,userId:u.id,branchId:u.branchId,day},{transaction});
  if(u.role==='DRIVER')await DriverShift.create({driverId:u.id,branchId:u.branchId,startsAt:new Date()},{transaction});return r;
 });res.json(row);
});
export const clockOut=wrap(async(req,res)=>{
 const row=await sequelize.transaction(async transaction=>{await User.findByPk(req.user.id,{transaction,lock:transaction.LOCK.UPDATE});const rows=await Attendance.findAll({where:{userId:req.user.id,checkInAt:{[Op.ne]:null},checkOutAt:null},transaction,lock:transaction.LOCK.UPDATE});if(rows.length!==1)fail(409,'No unique open shift; request attendance correction');const row=rows[0];await row.update({checkOutAt:new Date(),approvalStatus:'PENDING'},{transaction});if(req.user.role==='DRIVER'){await DriverShift.update({active:false,endsAt:new Date()},{where:{driverId:req.user.id,active:true},transaction});}return row;});res.json(row);
});
export const list =wrap(async(req,res)=>{let where={};if(req.user.role==='DRIVER')where.userId=req.user.id;else if(req.user.role==='ADMIN')where.branchId=req.user.branchId;else if(req.query.branchId)where.branchId=positive(req.query.branchId);
 if(req.query.userId&&req.user.role!=='DRIVER'){const u=await User.findByPk(positive(req.query.userId));if(!u)fail(404,'Staff not found');branchGuard(req,u.branchId);where.userId=u.id}
 res.json(await Attendance.findAll({where,order:[['day','DESC']],limit:400}))});
export const mark =wrap(async(req,res)=>{const u=await User.findByPk(positive(req.body.userId));if(!u||!['ADMIN','DRIVER'].includes(u.role))fail(404,'Staff not found');branchGuard(req,u.branchId);const day=String(req.body.day||today());if(!/^\d{4}-\d{2}-\d{2}$/.test(day))fail(400,'Use YYYY-MM-DD');if(!['PRESENT','ABSENT','LEAVE','HALF_DAY'].includes(req.body.status))fail(400,'Invalid status');const inAt=req.body.checkInAt ? new Date(req.body.checkInAt):null;const outAt=req.body.checkOutAt ? new Date(req.body.checkOutAt):null;
 if((inAt&&!Number.isFinite(inAt.getTime()))||(outAt&&!Number.isFinite(outAt.getTime()))|| (inAt&&outAt&&outAt<=inAt))fail(400,'Invalid attendance clock-in or clock-out timing');
 if((inAt||outAt)&&req.body.status!=='PRESENT'&&req.body.status!=='HALF_DAY')fail(400,'Times can only be set for present/half-day');
 

 const r=await sequelize.transaction(async transaction=>{
  await User.findByPk(u.id,{transaction,lock:transaction.LOCK.UPDATE});
  if(await Payroll.count({where:{userId:u.id,period:day.slice(0,7),status:{[Op.ne]:'DRAFT'}},transaction}))fail(409,'Approved payroll locks attendance; use a reviewed payroll correction');
  let r=await Attendance.findOne({where:{userId:u.id,day},transaction,lock:transaction.LOCK.UPDATE});
  const candidate={checkInAt:req.body.checkInAt!==undefined?inAt:r?.checkInAt,checkOutAt:req.body.checkOutAt!==undefined?outAt:r?.checkOutAt};
  validateInterval(candidate.checkInAt,candidate.checkOutAt);
  assertNoOverlap(candidate,await Attendance.findAll({where:{userId:u.id},transaction,lock:transaction.LOCK.UPDATE}),r?.id);
  if(!r)r=await Attendance.create({userId:u.id,day,branchId:u.branchId,status:req.body.status},{transaction});const before=r.toJSON();
  await r.update({status:req.body.status,notes:String(req.body.notes||'').slice(0,2000),approvalStatus:'PENDING',approvedBy:null,approvedAt:null,...(req.body.checkInAt!==undefined?{checkInAt:inAt}:{}),...(req.body.checkOutAt!==undefined?{checkOutAt:outAt}:{})},{transaction});
  await AuditLog.create({actorId:req.user.id,action:'ATTENDANCE_CORRECTION',entity:'Attendance',entityId:String(r.id),before,after:r.toJSON()},{transaction});return r;
 });res.json(r)});
