import { Op } from 'sequelize';
import { User, DriverProfile, DriverShift, DriverLocation, Assignment, Vehicle, Branch, Ride, RideDriver, AuditLog, sequelize } from '../models/index.js';
import { ManualDriverPosition } from '../models/ManualDriverPosition.js';
import { MANUAL_POSITION_MINUTES, confirmedPosition, currentGps } from '../services/manualDriverPosition.js';
import { validPoint } from '../utils/geo.js';
import { wrap, fail, positive } from '../utils/http.js';

const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const shiftWhere=(u,now)=>({driverId:u.id,branchId:u.branchId,active:true,startsAt:{[Op.lte]:now},[Op.or]:[{endsAt:null},{[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:now}}]}]});
const audit=(req,transaction,action,id,before,after)=>AuditLog.create({actorId:req.user.id,action,entity:'DriverProfile',entityId:String(id),before,after,ip:req.ip},{transaction});
function checkRole(req){if(req.user?.role!=='SUPER_ADMIN')fail(403,'Super Admin only');}
async function find(req,transaction){
  checkRole(req);
  const opts=transaction?{transaction,lock:transaction.LOCK.UPDATE}:{};
  const u=await User.findByPk(positive(req.params.id,'driver ID'),opts);
  if(!u||u.role!=='DRIVER')fail(404,'Driver not found');
  const p=await DriverProfile.findOne({where:{userId:u.id},...opts});
  if(!p)fail(404,'Driver profile not found');
  return {u,p};
}
async function busy(u,transaction){
  const rides=await RideDriver.findAll({where:{driverId:u.id,status:'ASSIGNED'},attributes:['rideId'],transaction});
  return Boolean(await Ride.count({where:{status:{[Op.notIn]:['COMPLETED','CANCELLED']},[Op.or]:[{assignedDriverId:u.id},{id:{[Op.in]:rides.map(x=>x.rideId)}}]},transaction}));
}
function profileBlock(u,p,branch){
  if(!u.active)return 'Driver account is inactive';
  if(/^ptdemo_/i.test(u.username||''))return 'Demo drivers are not eligible';
  if(!branch?.active)return 'Branch is inactive or missing';
  if(p.verification!=='APPROVED')return 'Driver verification is not approved';
  if(!p.adminEnabled)return 'Driver is disabled for duty';
  if(!p.licenseNumber||!p.licenseExpiry||p.licenseExpiry<today())return 'Driver licence is missing or expired';
  if(p.backgroundCheckStatus==='FLAGGED')return 'Resolve flagged background check';
  return null;
}
function reason(req){const r=typeof req.body?.reason==='string'?req.body.reason.trim():'';if(r.length<5||r.length>250)fail(400,'Enter a confirmation reason (5–250 characters)');if(req.body.confirmed!==true)fail(400,'Confirm that the driver has agreed and the information is accurate');return r;}
async function status(req){
  const {u,p}=await find(req);const now=new Date();
  const [branch,shift,gps,manual,assignment,occupied]=await Promise.all([
    Branch.findByPk(u.branchId),DriverShift.findOne({where:shiftWhere(u,now),order:[['id','DESC']]}),DriverLocation.findOne({where:{driverId:u.id}}),ManualDriverPosition.findByPk(u.id),Assignment.findOne({where:{driverId:u.id,branchId:u.branchId,active:true,startsAt:{[Op.lte]:now},[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:now}}]}}),busy(u),
  ]);
  const vehicle=assignment?await Vehicle.findByPk(assignment.vehicleId):null;
  const device=currentGps(gps,u.branchId,now.getTime(),(process.env.NODE_ENV === 'development'
    ? Math.max(1, Math.min(Number(process.env.LOCATION_STALE_SECONDS) || 120, 86400))
    : Math.min(Number(process.env.LOCATION_STALE_SECONDS) || 120, 120)));
  const fix=confirmedPosition(manual,shift,u.branchId,now.getTime());
  const blocks=[];const block=profileBlock(u,p,branch);if(block)blocks.push(block);
  if(!p.available)blocks.push('Not accepting new bookings');if(!fix&&(!device||(manual&&Number(manual.confirmedBy)===Number(u.id))))blocks.push('No recent GPS or confirmed position');if(occupied)blocks.push('Driver has an unfinished ride');
  let vehicleIssue=null;
  if(!assignment||!vehicle)vehicleIssue='No current vehicle assignment';
  else if(!vehicle.active||vehicle.verification!=='APPROVED'||(vehicle.vehicleStatus&&vehicle.vehicleStatus!=='AVAILABLE')||vehicle.branchId!==u.branchId||/^DEMO-/i.test(vehicle.registration||''))vehicleIssue='Assigned vehicle is not approved and available';
  else if(['insuranceExpiry','pollutionExpiry','permitExpiry','fitnessExpiry'].some(k=>vehicle[k]&&vehicle[k]<today())||(vehicle.ownershipType==='ATTACHED'&&vehicle.attachmentTerms?.endDate&&vehicle.attachmentTerms.endDate<today()))vehicleIssue='Vehicle document or attachment term has expired';
  return {driverId:u.id,name:u.name,kind:p.kind,available:!!p.available,profileBlock:block,occupied,shift:shift?{id:shift.id,startsAt:shift.startsAt,endsAt:shift.endsAt}:null,branch:branch?{id:branch.id,name:branch.name,lat:branch.centerLat,lng:branch.centerLng}:null,vehicle:vehicle?{id:vehicle.id,registration:vehicle.registration,type:vehicle.type,endsAt:assignment.endsAt}:null,vehicleIssue,blocks,locationSource:manual&&Number(manual.confirmedBy)===Number(u.id)?(fix?'DRIVER_CONFIRMED':'NONE'):device?'GPS':fix?'ADMIN_CONFIRMED':'NONE',manualPosition:manual?{source:Number(manual.confirmedBy)===Number(u.id)?'DRIVER_CONFIRMED':'ADMIN_CONFIRMED',lat:manual.lat,lng:manual.lng,address:manual.address,confirmedAt:manual.confirmedAt,expiresAt:manual.expiresAt,current:!!fix}:null,gpsPosition:device?{lat:device.lat,lng:device.lng,reportedAt:device.reportedAt}:null};
}
export const getDuty=wrap(async(req,res)=>{res.set('Cache-Control','private, no-store');res.json(await status(req));});
export const setDuty=wrap(async(req,res)=>{
  const why=reason(req),action=req.body.action;
  if(!['START','END','AVAILABLE','UNAVAILABLE'].includes(action))fail(400,'Invalid duty action');
  await sequelize.transaction(async transaction=>{
    const {u,p}=await find(req,transaction),now=new Date();
    const branch=await Branch.findByPk(u.branchId,{transaction});
    const shift=await DriverShift.findOne({where:shiftWhere(u,now),transaction,lock:transaction.LOCK.UPDATE,order:[['id','DESC']]});
    if(['START','AVAILABLE'].includes(action)){const b=profileBlock(u,p,branch);if(b)fail(409,b);if(await busy(u,transaction))fail(409,'Driver has an unfinished ride');}
    const before={shiftId:shift?.id??null,available:!!p.available};
    let after={reason:why};
    if(action==='START'){
      if(shift)fail(409,'Driver is already on duty');
      const hours=Number(req.body.hours);if(![4,8,12].includes(hours))fail(400,'Select a 4, 8 or 12 hour operational shift');
      // Clean expired active flags only; do not overwrite planned future shifts.
      await DriverShift.update({active:false},{where:{driverId:u.id,active:true,endsAt:{[Op.lte]:now}},transaction});
      const endsAt=new Date(now.getTime()+hours*3600000);
      if(await DriverShift.count({where:{driverId:u.id,active:true,startsAt:{[Op.lt]:endsAt},[Op.or]:[{endsAt:null},{[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:now}}]}]},transaction}))fail(409,'Driver has an overlapping duty shift');
      const created=await DriverShift.create({driverId:u.id,branchId:u.branchId,startsAt:now,endsAt,active:true},{transaction});
      await ManualDriverPosition.destroy({where:{driverId:u.id},transaction});await p.update({available:false},{transaction});after={...after,shiftId:created.id,endsAt,available:false};
    }else if(action==='END'){
      if(await busy(u,transaction))fail(409,'Complete or reassign the unfinished ride before ending duty');
      await DriverShift.update({active:false,endsAt:now},{where:shiftWhere(u,now),transaction});
      await ManualDriverPosition.destroy({where:{driverId:u.id},transaction});await p.update({available:false},{transaction});after={...after,available:false};
    }else if(action==='AVAILABLE'){
      const gps=await DriverLocation.findOne({where:{driverId:u.id},transaction});const manual=await ManualDriverPosition.findByPk(u.id,{transaction});
      if(!currentGps(gps,u.branchId,now.getTime(),(process.env.NODE_ENV === 'development'
    ? Math.max(1, Math.min(Number(process.env.LOCATION_STALE_SECONDS) || 120, 86400))
    : Math.min(Number(process.env.LOCATION_STALE_SECONDS) || 120, 120)))&&!confirmedPosition(manual,shift,u.branchId,now.getTime()))fail(409,'Confirm the current driver location on the map or obtain a fresh GPS fix');
      await p.update({available:true},{transaction});after={...after,available:true};
    }else{await p.update({available:false},{transaction});after={...after,available:false};}
    await audit(req,transaction,'ADMIN_DRIVER_DUTY_'+action,p.id,before,after);
  });
  res.json(await status(req));
});
export const setLocation=wrap(async(req,res)=>{
  const why=reason(req),point=req.body.point;
  if(!validPoint(point)||typeof point.lat!=='number'||typeof point.lng!=='number')fail(400,'Select a valid position on the map');
  const address=typeof point.address==='string'?point.address.trim().slice(0,500):'';
  await sequelize.transaction(async transaction=>{
    const {u,p}=await find(req,transaction),now=new Date(),branch=await Branch.findByPk(u.branchId,{transaction});
    const block=profileBlock(u,p,branch);if(block)fail(409,block);
    if(await busy(u,transaction))fail(409,'Manual dispatch location cannot be changed during an unfinished ride');
    const previous=await ManualDriverPosition.findByPk(u.id,{transaction});
    const before=previous?{previousConfirmedAt:previous.confirmedAt}:null;
    const expiresAt=new Date(now.getTime()+MANUAL_POSITION_MINUTES*60000);
    const values={driverId:u.id,branchId:u.branchId,lat:point.lat,lng:point.lng,address:address||'Confirmed map location',confirmedBy:req.user.id,confirmedAt:now,expiresAt};
    if(previous)await previous.update(values,{transaction});else await ManualDriverPosition.create(values,{transaction});
    await audit(req,transaction,'ADMIN_DRIVER_LOCATION_CONFIRMED',p.id,before,{reason:why,source:'ADMIN_CONFIRMED',lat:point.lat,lng:point.lng,expiresAt});
  });res.json(await status(req));
});
export const clearLocation=wrap(async(req,res)=>{
  const why=reason(req);await sequelize.transaction(async transaction=>{const {u,p}=await find(req,transaction);await ManualDriverPosition.destroy({where:{driverId:u.id},transaction});await audit(req,transaction,'ADMIN_DRIVER_LOCATION_CLEARED',p.id,null,{reason:why});});res.json(await status(req));
});

// Driver self-service uses the same eligibility and audit rules as admin confirmation.
export const selfLocation=wrap(async(req,res)=>{
 const point=req.body.point;
 if(!validPoint(point)||typeof point.lat!=='number'||typeof point.lng!=='number'||req.body.confirmed!==true)fail(400,'Confirm your current map position');
 await sequelize.transaction(async transaction=>{
 const u=await User.findByPk(req.user.id,{transaction,lock:transaction.LOCK.UPDATE});
 const p=await DriverProfile.findOne({where:{userId:u.id},transaction});
 const branch=await Branch.findByPk(u.branchId,{transaction});
 const block=profileBlock(u,p,branch);if(block)fail(409,block);
 if(await busy(u,transaction))fail(409,'Finish your current ride first');
 const now=new Date();
 const expiresAt=new Date(now.getTime()+MANUAL_POSITION_MINUTES*60000);
 await ManualDriverPosition.upsert({driverId:u.id,branchId:u.branchId,lat:point.lat,lng:point.lng,address:'Driver selected map position',confirmedBy:u.id,confirmedAt:now,expiresAt},{transaction});
 await audit(req,transaction,'DRIVER_LOCATION_CONFIRMED',p.id,null,{lat:point.lat,lng:point.lng,expiresAt});
 });res.json({success:true});
});
export const selfGps=wrap(async(req,res)=>{await ManualDriverPosition.destroy({where:{driverId:req.user.id,confirmedBy:req.user.id}});res.json({success:true});});
