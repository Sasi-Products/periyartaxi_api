import {Op} from 'sequelize';
import {DEFAULT_SETTINGS,eligibility,compatible,reject} from './policy.js';
export async function applicableVersion(db,transaction,at=new Date()){
 return db.models.BusinessFinancialSettingsVersion.findOne({where:{effectiveAt:{[Op.lte]:at}},order:[['effectiveAt','DESC'],['id','DESC']],transaction});
}
export function registerBusinessHooks(db){
 const {DriverProfile,Vehicle,Assignment,Ride,Payroll,User,AttachedVehicleOwner:Owner}=db.models;
 async function owner(id,branch,transaction){const o=id&&await Owner.findByPk(id,{transaction});if(!o?.active||Number(o.branchId)!==Number(branch))reject('Select an active attached owner from this branch');return o;}
 DriverProfile.addHook('beforeSave','business-classification',async(p,o)=>{
  const m=p.businessModel||'REVIEW_REQUIRED';
  if(m==='ATTACHED'){const u=await User.findByPk(p.userId,{transaction:o.transaction});await owner(p.attachedOwnerId,u?.branchId,o.transaction);}
  else if(p.attachedOwnerId)reject('Only attached drivers can have an attached owner');
  if(m!=='COMPANY'&&(p.dailyWorkMinutes!=null||p.companyOvertimeRate!=null))reject('Company working hours and overtime apply only to company drivers');
 });
 Vehicle.addHook('beforeSave','business-owner',async(v,o)=>{if(!v.isNewRecord&&(v.changed('attachedOwnerId')||v.changed('ownershipType'))){if(await Assignment.count({where:{vehicleId:v.id,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction:o.transaction})||await Ride.count({where:{vehicleId:v.id,status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']}},transaction:o.transaction}))reject('End active assignments and trips before changing vehicle ownership',409);}if(v.ownershipType==='ATTACHED'&&(v.isNewRecord||v.changed('ownershipType'))&&!v.attachedOwnerId)reject('Attached owner relationship required');if(v.attachedOwnerId){if(v.ownershipType!=='ATTACHED')reject('Only attached vehicles can have an attached owner');await owner(v.attachedOwnerId,v.branchId,o.transaction);}});
 Assignment.addHook('beforeCreate','business-assignment',async(a,o)=>{
  const p=await DriverProfile.findOne({where:{userId:a.driverId},transaction:o.transaction});const v=await Vehicle.findByPk(a.vehicleId,{transaction:o.transaction});
  compatible(p,v,null);a.attachedOwnerId=p.attachedOwnerId||null;
 });
 Ride.addHook('beforeSave','business-booking',async(r,o)=>{
  if(!r.isNewRecord&&r.previous('phase2SnapshotId')&&['finalFare','phase2SnapshotId','quote','businessModel','bookingSource','paymentRecipient','assignedDriverId','vehicleId','attachedOwnerId'].some(k=>r.changed(k)))reject('Final financial snapshot is immutable; use an authorised adjustment',409);
  if(r.quote?.estimate?.financialContext&&['WALLET','RAZORPAY'].includes(r.paymentPreference)&&r.assignedDriverId){const p=await DriverProfile.findOne({where:{userId:r.assignedDriverId},transaction:o.transaction});if(p?.businessModel!=='COMPANY')reject('Company online/wallet payments require company collection');}
  if(r.isNewRecord&&!r.bookingSource)r.bookingSource='LEGACY';
  if((r.isNewRecord||r.changed('assignedDriverId')||r.changed('vehicleId'))&&r.assignedDriverId){
   const p=await DriverProfile.findOne({where:{userId:r.assignedDriverId},transaction:o.transaction});
   const v=r.vehicleId?await Vehicle.findByPk(r.vehicleId,{transaction:o.transaction}):null;
   compatible(p,v,r.service,r.businessModel);
   r.businessModel=p.businessModel;r.attachedOwnerId=p.attachedOwnerId||null;
   r.paymentRecipient=eligibility(p.businessModel).paymentRecipient;r.walletDeductionRequired=eligibility(p.businessModel).walletEligible;
  }
  if(r.changed('finalFare')&&r.finalFare!=null&&!r.financialSnapshot){
   const context=r.quote?.estimate?.financialContext;
   const version=context?{id:context.configVersionId,config:context.settings}:await applicableVersion(db,o.transaction);
   r.financialSettingsVersionId=version?.id||null;
   r.financialSnapshot={versionId:version?.id||null,config:version?.config||null,reviewRequired:!version,finalizedAt:new Date().toISOString(),businessModel:r.businessModel,paymentRecipient:r.paymentRecipient,bookingSource:r.bookingSource,existingFareEngine:!context};
  }
  if(!r.isNewRecord&&(r.changed('financialSnapshot')||r.changed('financialSettingsVersionId'))&&r.previous('financialSnapshot'))reject('Finalised financial settings snapshot is immutable',409);
 });
 Payroll.addHook('beforeSave','business-payroll',async(row,o)=>{
  const u=await User.findByPk(row.userId,{transaction:o.transaction});
  if(u?.role==='DRIVER'){const p=await DriverProfile.findOne({where:{userId:u.id},transaction:o.transaction});if(p?.businessModel!=='COMPANY')reject('Only classified company drivers are eligible for company payroll');}
 });
}
