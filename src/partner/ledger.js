import {sequelize as db,AttachedVehicleOwner as Owner,Vehicle} from '../models/index.js';
import {minor,decimal} from '../finance/engine.js';
import {fail} from '../utils/http.js';
export const enabled=()=>process.env.PARTNER_WALLET_ENABLED==='true';
export async function partnerFor(ride,transaction){
 if(!enabled()||ride.metadata?.partnerWalletAtCompletion!==true||ride.businessModel!=='ATTACHED'||!ride.vehicleId)return null;
 const v=await Vehicle.findByPk(ride.vehicleId,{transaction});
 if(v?.ownershipType!=='ATTACHED'||!v.attachedOwnerId||Number(v.attachedOwnerId)!==Number(ride.attachedOwnerId))fail(409,'Review attached vehicle owner before closing trip');
 return Number(ride.attachedOwnerId);
}
export async function lockOwner(ownerId,transaction){
 const owner=await Owner.findByPk(ownerId,{transaction,lock:transaction.LOCK.UPDATE});if(!owner)fail(404,'Partner not found');return owner;
}
export async function entry({ownerId,rideId=null,reference,kind,amountPaise,note,actorId=null},transaction){
 await lockOwner(ownerId,transaction);
 const E=db.models.PartnerWalletEntry;
 const prior=await E.findOne({where:{reference},transaction,lock:transaction.LOCK.UPDATE});
 if(prior){if(Number(prior.ownerId)!==Number(ownerId)||BigInt(prior.amountPaise)!==BigInt(amountPaise)||prior.kind!==kind)fail(409,'Wallet reference conflict');return prior;}
 return E.create({ownerId,rideId,reference,kind,amountPaise:String(amountPaise),note,actorId},{transaction});
}
export async function debitCommission(ride,ownerId,amount,transaction,actorId){
 const n=minor(amount);
 if(n<0n)fail(409,'Invalid commission');
 return entry({ownerId,rideId:ride.id,reference:'trip:'+ride.id,kind:'COMMISSION',amountPaise:-n,note:'Trip commission — frozen at completion',actorId},transaction);
}
export async function priorCommission(rideId,transaction){
 return db.models.PartnerWalletEntry.findOne({where:{reference:'trip:'+rideId},transaction});
}
export async function balance(ownerId,transaction){
 const [rows]=await db.query('SELECT COALESCE(SUM(amount_paise),0) AS balance FROM partner_wallet_entries WHERE owner_id = :ownerId',{replacements:{ownerId},transaction});
 return decimal(BigInt(rows[0].balance));
}
