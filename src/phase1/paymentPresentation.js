import {Op} from 'sequelize';
import {UpiPaymentAttempt as Attempt} from '../models/index.js';
export async function paymentPresentation(rides){
 const ids=rides.filter(r=>r.status==='COMPLETED'&&r.paymentStatus!=='PAID').map(r=>r.id);
 const attempts=ids.length&&process.env.PHASE1_PAYMENTS_ENABLED==='true'?await Attempt.findAll({where:{rideId:{[Op.in]:ids}},attributes:['rideId','status','createdAt'],order:[['createdAt','DESC'],['id','DESC']],raw:true}):[];
 const latest=new Map();for(const a of attempts)if(!latest.has(String(a.rideId)))latest.set(String(a.rideId),a.status);
 return rides.map(r=>{const submitted=r.status==='COMPLETED'&&r.paymentStatus!=='PAID'&&['PAID_PENDING_AUDIT','MANUAL_REVIEW_REQUIRED'].includes(latest.get(String(r.id)));return {...r,paymentProofPending:submitted,paymentStatus:submitted?'PAID':r.paymentStatus};});
}
