import {priorCommission} from '../partner/ledger.js';
import {DriverWalletTransaction as Ledger} from '../models/index.js';
import {lockWallet,change} from '../services/driverWallet.js';
import {minor} from '../finance/engine.js';
import {reject} from './paymentPolicy.js';

import {legacyCommission} from './rideCommissionPolicy.js';
export {legacyCommission};
// Caller holds the trip lock. Pending deductions never reduce the available balance until funded.
export async function collectLegacyCommission(ride,transaction){
 if(ride.paymentStatus!=='PAID'||!['ATTACHED','ACTING'].includes(ride.businessModel))return null;
 if(await priorCommission(ride.id,transaction))return {status:'SETTLED',payer:'PARTNER'};
 const amount=legacyCommission(ride);if(minor(amount)===0n)return null;
 const ref='ride-upi-commission-'+ride.id;
 let row=await Ledger.findOne({where:{driverId:ride.assignedDriverId,type:'DEDUCTION',referenceId:ref},transaction,lock:transaction.LOCK.UPDATE});
 if(row&&minor(row.amount)!==minor(amount))reject('Commission posting conflict',409);
 if(row?.status==='COMPLETED')return row;
 if(!row)row=await Ledger.create({driverId:ride.assignedDriverId,type:'DEDUCTION',direction:'DEBIT',amount,status:'PENDING',referenceId:ref,note:'Verified UPI trip commission (legacy tariff final fare)'},{transaction});
 if(row.status!=='PENDING'||process.env.DRIVER_WALLET_ENABLED!=='true')return row;
 const wallet=await lockWallet(ride.assignedDriverId,transaction);
 if(minor(wallet.availableBalance)<minor(amount))return row;
 const n=Number(minor(amount));if(!Number.isSafeInteger(n))reject('Commission amount exceeds supported range',409);
 await change(wallet,-n,0,0,transaction);await row.update({status:'COMPLETED'},{transaction});return row;
}
