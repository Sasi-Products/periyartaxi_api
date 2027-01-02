import express from 'express';
import Sequelize from 'sequelize';
import {auth,adminOnly,branchGuard,hasPermission} from '../middleware/auth.js';
import {wrap,fail,positive} from '../utils/http.js';
import {sequelize as db,AttachedVehicleOwner as Owner,BusinessFinancialSettingsVersion as Version,DriverBusinessModelHistory as History,DriverProfile,User,Vehicle,Assignment,Ride,RideDriver,AuditLog,PricingRule} from '../models/index.js';
import {validateSettings,DEFAULT_SETTINGS,BUSINESS_MODELS,eligibility} from './policy.js';
import {applicableVersion} from './service.js';
const {Op}=Sequelize;
const r=express.Router();r.use(auth,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()});
const superOnly=(req,_res,next)=>req.user.role==='SUPER_ADMIN'?next():next(Object.assign(new Error('Super Admin required'),{status:403}));
async function log(req,transaction,action,entity,id,before,after){await AuditLog.create({actorId:req.user.id,action,entity,entityId:String(id),before,after,ip:req.ip},{transaction});}
function date(value){if(typeof value!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(+new Date(value)))fail(400,'Use an ISO timestamp with explicit timezone');return new Date(value);}
r.get('/bookings/:id/financial-context',superOnly,wrap(async(req,res)=>{const ride=await Ride.findByPk(positive(req.params.id));if(!ride)fail(404,'Booking not found');res.json({rideId:ride.id,businessModel:ride.businessModel,bookingSource:ride.bookingSource,paymentRecipient:ride.paymentRecipient,walletDeductionRequired:ride.walletDeductionRequired,attachedOwnerId:ride.attachedOwnerId,financialSettingsVersionId:ride.financialSettingsVersionId,financialSnapshot:ride.financialSnapshot,pricingSnapshot:ride.quote});}));
r.get('/settings',superOnly,wrap(async(req,res)=>{const current=await applicableVersion(db);res.json({current,defaults:DEFAULT_SETTINGS,history:await Version.findAll({order:[['id','DESC']],limit:100}),legacyPricing:await PricingRule.findAll({attributes:['id','branchId','service','vehicleType','config','version','active']})});}));
r.post('/settings',superOnly,wrap(async(req,res)=>{
 const config=validateSettings(req.body.config),effectiveAt=date(req.body.effectiveAt),reason=String(req.body.reason||'').trim();
 if(reason.length<5||reason.length>500)fail(400,'Change reason must contain 5–500 characters');
 if(effectiveAt.getTime()<Date.now()-60000)fail(400,'Backdated changes are not permitted');
 const result=await db.transaction(async transaction=>{
  // A stable singleton lock serializes even the very first version creation.
  await db.query('SELECT id FROM business_configuration_lock WHERE id=1 FOR UPDATE',{transaction});
  const latest=await Version.findOne({order:[['id','DESC']],transaction});
  if(Number(req.body.expectedVersionId||0)!==Number(latest?.id||0))fail(409,'Settings were updated; reload and retry');
  if(latest&&effectiveAt<latest.effectiveAt)fail(409,'Effective date must not precede the latest version');
  const mergedConfig=validateSettings({...latest?.config,...req.body.config});
  const v=await Version.create({config:mergedConfig,effectiveAt,previousVersionId:latest?.id||null,updatedBy:req.user.id,reason},{transaction});
  await log(req,transaction,'BUSINESS_SETTINGS_VERSION_CREATED','BusinessFinancialSettingsVersion',v.id,latest?.config||null,mergedConfig);return v;
 });res.status(201).json(result);
}));
r.get('/owners',(req,res,next)=>['owners.manage','drivers.manage','vehicles.manage'].some(p=>hasPermission(req.user,p))?next():next(Object.assign(new Error('Operational permission required'),{status:403})),wrap(async(req,res)=>{res.json(await Owner.findAll({where:req.user.role==='ADMIN'?{branchId:req.user.branchId}:{},attributes:hasPermission(req.user,'owners.manage')?undefined:['id','name','mobile','branchId','active'],order:[['id','DESC']]}));}));
r.get('/owners/:id/relationships',adminOnly('owners.manage'),wrap(async(req,res)=>{
 const owner=await Owner.findByPk(positive(req.params.id));if(!owner)fail(404,'Owner not found');branchGuard(req,owner.branchId);
 const profiles=await DriverProfile.findAll({where:{attachedOwnerId:owner.id},attributes:['userId','businessModel','verification','available']});
 const vehicles=await Vehicle.findAll({where:{attachedOwnerId:owner.id},attributes:['id','registration','type','ownershipType','vehicleStatus']});
 // Use the recorded owner on each assignment, not today's vehicle owner, for historical relationships.
 const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page)||1));
 const assignments=await Assignment.findAndCountAll({where:{attachedOwnerId:owner.id},order:[['startsAt','DESC']],limit:50,offset:(page-1)*50});
 const ids=[...new Set([...profiles.map(p=>p.userId),...assignments.rows.map(a=>a.driverId)])];
 const people=ids.length?await User.findAll({where:{id:ids},attributes:['id','name']}):[];
 const pastVehicleIds=[...new Set(assignments.rows.map(a=>a.vehicleId))];
 const pastVehicles=pastVehicleIds.length?await Vehicle.findAll({where:{id:pastVehicleIds},attributes:['id','registration']}):[];
 res.json({owner,drivers:profiles.map(p=>({...p.toJSON(),name:people.find(u=>u.id===p.userId)?.name||'Unavailable'})),vehicles,assignments:{items:assignments.rows.map(a=>({...a.toJSON(),driver:people.find(u=>u.id===a.driverId)?.name||'Unavailable',vehicle:pastVehicles.find(v=>v.id===a.vehicleId)?.registration||'Unavailable'})),total:assignments.count,page,pageSize:50}});
}));
function ownerValues(req){const b=req.body;const name=String(b.name||'').trim(),mobile=String(b.mobile||'').trim();if(name.length<2||name.length>140||!/^\+?[0-9]{10,15}$/.test(mobile))fail(400,'Owner name and valid mobile required');const branchId=positive(b.branchId,'branch');branchGuard(req,branchId);const values={name,mobile,branchId};
 if(b.partnerDetails!==undefined){
  const d=b.partnerDetails;if(!d||typeof d!=='object'||Array.isArray(d))fail(400,'Invalid partner details');
  const fields={companyName:140,contactPerson:140,alternateMobile:20,email:150,address:300,city:80,state:80,pincode:10,panLast4:4,gstin:15,agreementDate:10,notes:500};
  const out={};
  for(const [key,max] of Object.entries(fields)){const value=d[key];if(value==null||value==='')continue;if(typeof value!=='string'||value.trim().length>max)fail(400,'Invalid '+key);out[key]=value.trim();}
  if(out.alternateMobile&&!/^\+?[0-9]{10,15}$/.test(out.alternateMobile))fail(400,'Invalid alternate mobile');
  if(out.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))fail(400,'Invalid email');
  if(out.pincode&&!/^\d{6}$/.test(out.pincode))fail(400,'Invalid PIN code');
  if(out.gstin&&!/^[0-9A-Z]{15}$/.test(out.gstin))fail(400,'Invalid GSTIN format');
  if(out.panLast4&&!/^[A-Z0-9]{4}$/.test(out.panLast4))fail(400,'Enter only last four PAN characters');
  if(out.agreementDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(out.agreementDate)||!Number.isFinite(Date.parse(out.agreementDate))||new Date(out.agreementDate).toISOString().slice(0,10)!==out.agreementDate))fail(400,'Invalid agreement date');
  const type=d.type||'INDIVIDUAL';if(!['INDIVIDUAL','PROPRIETORSHIP','PARTNERSHIP','COMPANY','OTHER'].includes(type))fail(400,'Invalid partner type');
  values.partnerDetails={...out,type};
 }
 return values;}
r.post('/owners',adminOnly('owners.manage'),wrap(async(req,res)=>{
 const values=ownerValues(req);const v=await db.transaction(async transaction=>{const o=await Owner.create(values,{transaction});await log(req,transaction,'ATTACHED_OWNER_CREATED','AttachedVehicleOwner',o.id,null,o.toJSON());return o});res.status(201).json(v);
}));
r.patch('/owners/:id',adminOnly('owners.manage'),wrap(async(req,res)=>{
 const values=ownerValues(req);const v=await db.transaction(async transaction=>{const o=await Owner.findByPk(positive(req.params.id),{transaction,lock:transaction.LOCK.UPDATE});if(!o)fail(404,'Owner not found');branchGuard(req,o.branchId);if(values.branchId!==o.branchId)fail(409,'Owner branch changes require a reviewed transfer');const before=o.toJSON();await o.update(values,{transaction});await log(req,transaction,'ATTACHED_OWNER_UPDATED','AttachedVehicleOwner',o.id,before,o.toJSON());return o});res.json(v);
}));
r.get('/drivers/:id',wrap(async(req,res)=>{
 const id=positive(req.params.id);if(req.user.role==='DRIVER'){if(id!==req.user.id)fail(403,'Not your profile');}else if(!['ADMIN','SUPER_ADMIN'].includes(req.user.role))fail(403,'Forbidden');else await new Promise((resolve,reject)=>adminOnly('drivers.manage')(req,res,e=>e?reject(e):resolve()));
 const u=await User.findByPk(id);if(!u||u.role!=='DRIVER')fail(404,'Driver not found');branchGuard(req,u.branchId);
 const profile=await DriverProfile.findOne({where:{userId:id}});if(!profile)fail(404,'Profile not found');
 const assignments=await Assignment.findAll({where:{driverId:id},order:[['startsAt','DESC']],limit:100});
 const vehicleIds=[...new Set(assignments.map(a=>a.vehicleId))];const vehicles=vehicleIds.length?await Vehicle.findAll({where:{id:vehicleIds},attributes:['id','registration','ownershipType','attachedOwnerId']}):[];
 const version=await applicableVersion(db);res.json({...eligibility(profile.businessModel),attachedOwner:profile.attachedOwnerId?await Owner.findByPk(profile.attachedOwnerId,{attributes:['id','name','branchId']}):null,dailyWorkMinutes:profile.dailyWorkMinutes,companyOvertimeRate:profile.businessModel==='COMPANY'?(profile.companyOvertimeRate??version?.config?.defaultOvertimeRate??null):null,assignments,vehicles,history:req.user.role==='DRIVER'?undefined:await History.findAll({where:{driverProfileId:profile.id},order:[['id','DESC']],limit:100})});
}));
r.put('/drivers/:id',superOnly,wrap(async(req,res)=>{
 const model=req.body.businessModel;if(!BUSINESS_MODELS.includes(model))fail(400,'Invalid business model');
 const daily=req.body.dailyWorkMinutes==null||req.body.dailyWorkMinutes===''?null:Number(req.body.dailyWorkMinutes);
 if(daily!=null&&(!Number.isInteger(daily)||daily<1||daily>1440))fail(400,'Daily working minutes must be 1–1440');
 const rate=req.body.companyOvertimeRate==null||req.body.companyOvertimeRate===''?null:String(req.body.companyOvertimeRate);
 if(rate!==null&&!/^\d{1,9}(\.\d{1,2})?$/.test(rate))fail(400,'Invalid company overtime rate');
 if(model!=='COMPANY'&&(daily!=null||rate!=null))fail(400,'Company schedule applies only to company drivers');
 const ownerId=model==='ATTACHED'?positive(req.body.attachedOwnerId,'attached owner'):null;
 const result=await db.transaction(async transaction=>{
  const u=await User.findByPk(positive(req.params.id),{transaction,lock:transaction.LOCK.UPDATE});if(!u||u.role!=='DRIVER')fail(404,'Driver not found');
  const p=await DriverProfile.findOne({where:{userId:u.id},transaction,lock:transaction.LOCK.UPDATE});if(!p)fail(404,'Profile not found');
  if(await Ride.count({where:{assignedDriverId:u.id,status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']}},transaction})||await RideDriver.count({where:{driverId:u.id,status:'ASSIGNED'},transaction}))fail(409,'Finish assigned trips before reclassification');
  if(await Assignment.count({where:{driverId:u.id,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction}))fail(409,'End active or future vehicle assignments before reclassification');
  if(ownerId){const owner=await Owner.findByPk(ownerId,{transaction,lock:transaction.LOCK.UPDATE});if(!owner||!owner.active||Number(owner.branchId)!==Number(u.branchId))fail(400,'Choose an active partner in the driver branch');}
  const before={businessModel:p.businessModel,attachedOwnerId:p.attachedOwnerId,dailyWorkMinutes:p.dailyWorkMinutes,companyOvertimeRate:p.companyOvertimeRate};
  const values={businessModel:model,attachedOwnerId:ownerId,dailyWorkMinutes:daily,companyOvertimeRate:rate,kind:model==='ACTING'?'ACTING':p.kind==='ACTING'?'PERMANENT':p.kind,available:false};
  await p.update(values,{transaction});await History.create({driverProfileId:p.id,...values,updatedBy:req.user.id,effectiveAt:new Date()},{transaction});
  await log(req,transaction,'DRIVER_BUSINESS_MODEL_CHANGED','DriverProfile',p.id,before,values);return p;
 });res.json(result);
}));
export default r;
