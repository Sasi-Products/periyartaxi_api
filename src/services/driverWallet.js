import {requireWalletSettings} from './driverWalletSettings.js';
import {sequelize,User,DriverWallet,DriverWalletTransaction,RideDriver} from '../models/index.js';
import {fail} from '../utils/http.js';
import {paise,rupees} from './paise.js';
export const enabled=()=>process.env.DRIVER_WALLET_ENABLED==='true';
export function requireEnabled(){if(!enabled())fail(503,'Driver wallet disabled');}
export function amount(v){const n=paise(v);if(n<1||n>10000000000)fail(400,'Invalid amount');return n;}
export function key(v){if(typeof v!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(v))fail(400,'Supply a unique requestKey (8–64 characters)');return v;}
export async function lockWallet(id,transaction){
 const u=await User.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
 if(!u||u.role!=='DRIVER')fail(404,'Driver not found');
 await DriverWallet.findOrCreate({where:{driverId:id},transaction});
 return DriverWallet.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
}
export async function change(w,available,pending,earned,transaction){
 const a=paise(w.availableBalance)+available,p=paise(w.pendingPayoutBalance)+pending,e=paise(w.totalEarned)+earned;
 if(a<0||p<0||e<0||![a,p,e].every(Number.isSafeInteger))fail(409,'Insufficient funds or balance limit');
 await w.update({availableBalance:rupees(a),pendingPayoutBalance:rupees(p),totalEarned:rupees(e)},{transaction});
}
export async function creditTrip(ride,transaction){
 if(!enabled())return;
 // Classified trips are direct-paid or company revenue. Phase 1 must not post legacy driver net earnings.
 if(ride.businessModel&&ride.businessModel!=='REVIEW_REQUIRED')return;
 const {commission_bps:bps}=await requireWalletSettings(transaction);
 const links=await RideDriver.findAll({where:{rideId:ride.id,status:'ASSIGNED'},transaction,order:[['driverId','ASC']]});
 const ids=[...new Set(links.map(x=>x.driverId))];
 if(!ids.length)return;
 const gross=paise(ride.finalFare),net=Number(BigInt(gross)*BigInt(10000-bps)/10000n);
 for(const [i,id] of ids.entries()){
  const n=Math.floor(net/ids.length)+(i<net%ids.length?1:0);
  if(!n)continue;
  const w=await lockWallet(id,transaction);
  const ref=String(ride.id);
  if(await DriverWalletTransaction.findOne({where:{driverId:id,type:'TRIP_EARNING',referenceId:ref},transaction}))continue;
  await change(w,n,0,n,transaction);
  await DriverWalletTransaction.create({driverId:id,type:'TRIP_EARNING',direction:'CREDIT',amount:rupees(n),status:'COMPLETED',referenceId:ref,note:'Trip completion; commission '+bps+' bps'},{transaction});
 }
}
