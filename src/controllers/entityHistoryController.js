import {Op, literal} from 'sequelize';
import {User, DriverProfile, AttachedVehicleOwner, Vehicle, Ride, RideDriver, Assignment, DriverBusinessModelHistory, Attendance, Payroll, Branch, AuditLog, sequelize} from '../models/index.js';
import {wrap,fail,positive} from '../utils/http.js';
import {branchGuard,hasPermission} from '../middleware/auth.js';
const scope=req=>{if(req.user.role==='ADMIN'){if(!req.user.branchId)fail(403,'No assigned branch');return {branchId:req.user.branchId};}return req.query.branchId?{branchId:positive(req.query.branchId,'branch')}:{};};
const pageInfo=req=>{const page=Number(req.query.page||1);if(!Number.isSafeInteger(page)||page<1||page>100000)fail(400,'Invalid page');return {page,limit:25,offset:(page-1)*25};};
const driverAttrs=['userId','businessModel','attachedOwnerId','verification','available','licenseExpiry'];
const vehicleAttrs=['id','registration','brand','name','type','vehicleStatus','attachedOwnerId','branchId'];
const userAttrs=['id','name','mobile','branchId','active'];
const inIds=ids=>({[Op.in]:ids});
const safeLike=q=>({[Op.like]:'%'+String(q||'').trim().slice(0,100)+'%'});
const nameMap=rows=>new Map(rows.map(r=>[Number(r.id),r.name]));
const byId=rows=>new Map(rows.map(r=>[Number(r.id),r]));
const dateFilter=(req,field)=>{const obj={};for(const key of ['from','to'])if(req.query[key]){const v=String(req.query[key]);if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,'Invalid '+key+' date');const d=new Date(v+'T00:00:00+05:30');obj[key==='from'?Op.gte:Op.lt]=key==='to'?new Date(+d+86400000):d;}if(req.query.from&&req.query.to&&req.query.from>req.query.to)fail(400,'Invalid date range');return Reflect.ownKeys(obj).length?{[field]:obj}:{};};
const noStore=res=>res.set('Cache-Control','private, no-store');
export const directory=kind=>wrap(async(req,res)=>{
 const partner=kind==='partners',s=scope(req),p=pageInfo(req),where={...s,...(!partner?{role:'DRIVER'}:{})},q=String(req.query.q||'').trim();
 if(q)where[Op.or]=[{name:safeLike(q)},{mobile:safeLike(q)}];
 if(req.query.status==='active')where.active=true;else if(req.query.status==='inactive')where.active=false;
 const Model=partner?AttachedVehicleOwner:User;
 const {count,rows}=await Model.findAndCountAll({where,attributes:userAttrs,order:[['name',req.query.sort==='desc'?'DESC':'ASC'],['id','ASC']],limit:p.limit,offset:p.offset,raw:true});
 const ids=rows.map(r=>r.id);
 const branches=await Branch.findAll({where:s.branchId?{id:s.branchId}:{},attributes:['id','name'],order:[['name','ASC']],raw:true});
 const profiles=await DriverProfile.findAll({where:partner?{attachedOwnerId:inIds(ids)}:{userId:inIds(ids)},attributes:driverAttrs,raw:true});
 const scopedDrivers=partner?await User.findAll({where:{id:inIds(profiles.map(x=>x.userId)),role:'DRIVER',...s},attributes:['id'],raw:true}):[];
 const allowed=new Set(scopedDrivers.map(u=>Number(u.id)));
 const vehicles=partner?await Vehicle.findAll({where:{attachedOwnerId:inIds(ids),...s},attributes:['id','attachedOwnerId'],raw:true}):[];
 const branchNames=nameMap(branches);
 noStore(res);res.json({total:count,page:p.page,limit:p.limit,branches,rows:rows.map(r=>({...r,branchName:branchNames.get(Number(r.branchId)),...(partner?{driverCount:profiles.filter(x=>x.attachedOwnerId===r.id&&allowed.has(Number(x.userId))).length,vehicleCount:vehicles.filter(x=>x.attachedOwnerId===r.id).length}:{profile:profiles.find(x=>x.userId===r.id)||null})}))});
});
export const history=kind=>wrap(async(req,res)=>{
 const partner=kind==='partners',id=positive(req.params.id,'record'),s=scope(req),p=pageInfo(req);
 const subject=await (partner?AttachedVehicleOwner:User).findOne({where:{id,...(!partner?{role:'DRIVER'}:{})},attributes:partner?[...userAttrs,'partnerDetails']:userAttrs,raw:true});
 if(!subject)fail(404,'Record not found');if(partner&&typeof subject.partnerDetails==='string'){try{subject.partnerDetails=JSON.parse(subject.partnerDetails)}catch{subject.partnerDetails=null}}branchGuard(req,subject.branchId);
 if(s.branchId&&Number(s.branchId)!==Number(subject.branchId))fail(403,'Record outside selected branch');
 const profile=partner?null:await DriverProfile.findOne({where:{userId:id},attributes:['id',...driverAttrs],raw:true});
 const owner=profile?.attachedOwnerId?await AttachedVehicleOwner.findOne({where:{id:profile.attachedOwnerId,...s},attributes:['id','name'],raw:true}):null;
 const sections=[...(hasPermission(req.user,'trips.view')?['trips']:[]),'assignments','changes',...(partner?['vehicles','drivers','affiliations']:[]),...(!partner&&hasPermission(req.user,'attendance.manage')?['attendance']:[]),...(!partner&&hasPermission(req.user,'payroll.manage')?['payroll']:[])];
 const section=req.query.section||sections[0];if(!sections.includes(section))fail(403,'History section not available');
 let Model,where,attributes,order,rows,count;
 const dir=req.query.sort==='oldest'?'ASC':'DESC';
 if(section==='trips'){
  Model=Ride;where={...s,...dateFilter(req,'createdAt'),...(partner?{attachedOwnerId:id}:{[Op.or]:[{assignedDriverId:id},{id:{[Op.in]:literal('(SELECT ride_id FROM ride_drivers WHERE driver_id = '+id+')')}}]})};
  if(req.query.service)where.service=String(req.query.service).slice(0,40);
  if(req.query.status)where.status=String(req.query.status).slice(0,40);
  attributes=['id','createdAt','service','status','paymentStatus','pickupAddress','dropoffAddress','vehicleId','assignedDriverId','attachedOwnerId','finalFare','estimatedFare'];order=[['createdAt',dir],['id',dir]];
 }else if(section==='assignments'){Model=Assignment;where={...s,...dateFilter(req,'startsAt'),...(partner?{attachedOwnerId:id}:{driverId:id})};attributes=['id','driverId','vehicleId','startsAt','endsAt','active'];order=[['startsAt',dir],['id',dir]];}
 else if(section==='vehicles'){Model=Vehicle;where={...s,attachedOwnerId:id};attributes=vehicleAttrs;order=[['registration',dir==='ASC'?'ASC':'DESC']];}
 else if(section==='drivers'){Model=User;where={...s,role:'DRIVER',id:{[Op.in]:literal('(SELECT user_id FROM driver_profiles WHERE attached_owner_id = '+id+')')}};attributes=userAttrs;order=[['name',dir==='ASC'?'ASC':'DESC']];}
 else if(section==='changes'){Model=DriverBusinessModelHistory;where={...dateFilter(req,'effectiveAt'),...(partner?{attachedOwnerId:id}:{driverProfileId:profile?.id||0})};if(s.branchId)where.driverProfileId=partner?{[Op.in]:literal('(SELECT p.id FROM driver_profiles p JOIN users u ON u.id=p.user_id WHERE u.branch_id = '+Number(s.branchId)+')')}:profile?.id||0;attributes=['id','driverProfileId','businessModel','attachedOwnerId','effectiveAt'];order=[['effectiveAt',dir],['id',dir]];}
 else if(section==='affiliations'){Model=AuditLog;where={entity:'AttachedVehicleOwner',entityId:String(id),action:'PARTNER_ASSET_LINKED',...dateFilter(req,'createdAt')};attributes=['id','createdAt','after'];order=[['createdAt',dir],['id',dir]];}
 else if(section==='attendance'){Model=Attendance;where={...s,userId:id};if(req.query.from||req.query.to){dateFilter(req,'day');where.day={...(req.query.from?{[Op.gte]:req.query.from}:{}),...(req.query.to?{[Op.lte]:req.query.to}:{})};}attributes=['id','day','checkInAt','checkOutAt','status','approvalStatus'];order=[['day',dir],['id',dir]];}
 else {Model=Payroll;where={...s,userId:id};attributes=['id','period','status','netAmount','paidAt'];order=[['period',dir],['id',dir]];}
 const result=await Model.findAndCountAll({where,attributes,order,limit:p.limit,offset:p.offset,raw:true});rows=result.rows;count=result.count;
 if(section==='trips'||section==='assignments'){
  const links=section==='trips'?await RideDriver.findAll({where:{rideId:inIds(rows.map(r=>r.id))},attributes:['rideId','driverId','vehicleId','status'],raw:true}):[];
  const people=await User.findAll({where:{id:inIds([...rows.flatMap(r=>[r.driverId,r.assignedDriverId]),...links.map(l=>l.driverId)].filter(Boolean)),...s},attributes:['id','name'],raw:true});
  const cars=await Vehicle.findAll({where:{id:inIds([...rows.map(r=>r.vehicleId),...links.map(l=>l.vehicleId)].filter(Boolean)),...s},attributes:['id','registration'],raw:true});
  const names=nameMap(people),regs=byId(cars);
  rows=rows.map(r=>({...r,driverName:names.get(Number(r.driverId||r.assignedDriverId)),registration:regs.get(Number(r.vehicleId))?.registration,...(section==='trips'?{drivers:links.filter(l=>l.rideId===r.id).map(l=>({driverId:l.driverId,name:names.get(Number(l.driverId))||null,registration:regs.get(Number(l.vehicleId))?.registration||null,status:l.status}))}:{})}));
 }
 if(section==='changes'){const ownerIds=[...new Set(rows.map(r=>r.attachedOwnerId).filter(Boolean))];const owners=await AttachedVehicleOwner.findAll({where:{id:inIds(ownerIds),...s},attributes:['id','name'],raw:true});const names=nameMap(owners);rows=rows.map(r=>({...r,partnerName:names.get(Number(r.attachedOwnerId))||null}));}
 if(section==='affiliations'){
  rows=rows.map(r=>{let value=r.after;if(typeof value==='string')try{value=JSON.parse(value)}catch{value={}};return {id:r.id,createdAt:r.createdAt,assetId:value?.assetId,kind:value?.kind};});
  const [drivers,vehicles]=await Promise.all([
    User.findAll({where:{id:inIds(rows.filter(r=>r.kind==='driver').map(r=>r.assetId).filter(Boolean)),role:'DRIVER',...s},attributes:['id','name'],raw:true}),
    Vehicle.findAll({where:{id:inIds(rows.filter(r=>r.kind==='vehicle').map(r=>r.assetId).filter(Boolean)),...s},attributes:['id','registration'],raw:true})
  ]);
  const driverNames=nameMap(drivers),vehicleNames=byId(vehicles);
  rows=rows.map(r=>({...r,assetName:r.kind==='driver'?driverNames.get(Number(r.assetId)):vehicleNames.get(Number(r.assetId))?.registration}));
 }
 noStore(res);res.json({subject,profile,owner,sections,section,total:count,page:p.page,limit:p.limit,rows});
});

export const linkPartnerAsset=wrap(async(req,res)=>{
 if(req.user.role!=='SUPER_ADMIN')fail(403,'Super Admin required to change partner affiliations');
 const ownerId=positive(req.params.id,'partner'),assetId=positive(req.body.assetId,'asset'),kind=req.body.kind;
 if(!['driver','vehicle'].includes(kind))fail(400,'Choose driver or vehicle');
 const result=await sequelize.transaction(async transaction=>{
  const lock=transaction.LOCK.UPDATE;
  const owner=await AttachedVehicleOwner.findByPk(ownerId,{transaction,lock});
  if(!owner||!owner.active)fail(409,'Select an active partner');
  if(kind==='driver'){
   const user=await User.findByPk(assetId,{transaction,lock});
   const p=await DriverProfile.findOne({where:{userId:assetId},transaction,lock});
   if(!user||user.role!=='DRIVER'||!p||Number(user.branchId)!==Number(owner.branchId))fail(400,'Driver must belong to the partner branch');
   if(p.businessModel!=='ATTACHED')fail(409,'Only an already classified attached driver can be linked. Review business classification first.');
   if(Number(p.attachedOwnerId)===ownerId)return {unchanged:true};
   if(p.attachedOwnerId!=null)fail(409,'Driver already belongs to another partner; reviewed transfer required');
   if(await Assignment.count({where:{driverId:assetId,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction})||await Ride.count({where:{assignedDriverId:assetId,status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']}},transaction})||await RideDriver.count({where:{driverId:assetId,status:'ASSIGNED'},transaction}))fail(409,'Finish active trips and assignments first');
   await p.update({attachedOwnerId:ownerId,available:false},{transaction});
   await DriverBusinessModelHistory.create({driverProfileId:p.id,businessModel:p.businessModel,attachedOwnerId:ownerId,dailyWorkMinutes:p.dailyWorkMinutes,companyOvertimeRate:p.companyOvertimeRate,updatedBy:req.user.id,effectiveAt:new Date()},{transaction});
  } else {
   const v=await Vehicle.findByPk(assetId,{transaction,lock});
   if(!v||v.ownershipType!=='ATTACHED'||Number(v.branchId)!==Number(owner.branchId))fail(400,'Choose an attached vehicle from the partner branch');
   if(Number(v.attachedOwnerId)===ownerId)return {unchanged:true};
   if(v.attachedOwnerId!=null)fail(409,'Vehicle already belongs to another partner; reviewed transfer required');
   if(await Assignment.count({where:{vehicleId:assetId,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction})||await Ride.count({where:{vehicleId:assetId,status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']}},transaction})||await RideDriver.count({where:{vehicleId:assetId,status:'ASSIGNED'},transaction}))fail(409,'Finish active trips and assignments first');
   await v.update({attachedOwnerId:ownerId},{transaction});
  }
  await AuditLog.create({actorId:req.user.id,action:'PARTNER_ASSET_LINKED',entity:'AttachedVehicleOwner',entityId:String(ownerId),before:{kind,assetId,attachedOwnerId:null},after:{kind,assetId,attachedOwnerId:ownerId},ip:req.ip},{transaction});
  return {unchanged:false};
 });res.json(result);
});
