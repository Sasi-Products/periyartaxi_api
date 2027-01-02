import {minor,decimal} from '../finance/engine.js';
import {reject} from './paymentPolicy.js';
export function legacyCommission(ride){
 if(!['COMPANY','ATTACHED','ACTING'].includes(ride.businessModel))return '0.00';
 const frozen=ride.financialSnapshot?.config;
 const rate=ride.businessModel!=='ACTING'?frozen?.attachedCommissionPct:frozen?.actingCommissionPct;
 if(rate==null||!/^\d{1,3}(\.\d{1,2})?$/.test(String(rate))||Number(rate)>100)reject('Configure and review the frozen trip commission before collecting UPI',409);
 return decimal((minor(ride.finalFare)*minor(rate)+5000n)/10000n);
}
