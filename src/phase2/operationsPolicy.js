import {minor,decimal} from '../finance/engine.js';
import {reject,STATUSES} from '../phase1/paymentPolicy.js';
export const PAYMENT_TABS=Object.freeze({
 AWAITING_PAYMENT:['PAYMENT_INITIATED','QR_GENERATED','AWAITING_PAYMENT','PAYMENT_EXPIRED'],
 SCREENSHOT_UPLOADED:['SCREENSHOT_UPLOADED'],OCR_PASSED:['OCR_PASSED'],
 PENDING_AUDIT:['PAID_PENDING_AUDIT','DRIVER_CONFIRMED'],VERIFIED_PAID:['VERIFIED_PAID'],
 PAYMENT_MISMATCH:['PAYMENT_MISMATCH','OCR_FAILED'],REFUNDS:['REFUND_PENDING','REFUNDED'],
 MANUAL_REVIEW:['MANUAL_REVIEW_REQUIRED']
});
export function queueFilters(query){
 const integer=(value,fallback,max)=>{if(value==null||value==='')return fallback;if(!/^\d+$/.test(String(value)))reject('Invalid pagination',400);const n=Number(value);if(n<1||n>max)reject('Pagination out of range',400);return n;};
 const page=integer(query.page,1,100000),pageSize=integer(query.pageSize,25,100);
 let statuses=null;
 if(query.tab){statuses=PAYMENT_TABS[query.tab];if(!statuses)reject('Unknown payment queue',400);}
 if(query.status){if(!STATUSES.includes(query.status))reject('Unknown payment status',400);statuses=[query.status];}
 const recipientType=query.recipientType||null;if(recipientType&&!['COMPANY','DRIVER'].includes(recipientType))reject('Unknown recipient type',400);
 const positive=value=>{if(value==null||value==='')return null;if(!/^\d+$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)<1)reject('Invalid record reference',400);return Number(value);};
 const date=value=>{if(!value)return null;if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(+new Date(value)))reject('Use an ISO timestamp with timezone',400);return new Date(value);};
 const from=date(query.from),to=date(query.to);if(from&&to&&from>=to)reject('End must follow start',400);
 return {page,pageSize,statuses,recipientType,rideId:positive(query.rideId),driverId:positive(query.driverId),from,to};
}
// Half-open intervals allow adjacent shifts, including an overnight shift followed by another work day.
export function validateInterval(start,end){
 if(!start&&end)reject('Clock-out requires clock-in',400);
 const a=start?+new Date(start):null,b=end?+new Date(end):null;
 if((a!==null&&!Number.isFinite(a))||(b!==null&&!Number.isFinite(b))||(a!==null&&b!==null&&(b<=a||b-a>48*3600000)))reject('Invalid attendance interval (maximum 48 hours)',400);
 return {start:a,end:b};
}
export function assertNoOverlap(candidate,rows,exceptId=null){
 const current=validateInterval(candidate.checkInAt,candidate.checkOutAt);if(current.start===null)return;
 for(const row of rows){if(String(row.id)===String(exceptId)||!row.checkInAt)continue;const other=validateInterval(row.checkInAt,row.checkOutAt);
  if(current.start<(other.end??Infinity)&&other.start<(current.end??Infinity))reject('Attendance overlaps an existing duty record',409);
 }
}
export function paymentTotals(groups){
 const totals={companyBank:'0.00',driverCollected:'0.00',companyCash:'0.00',customerWallet:'0.00',unreconciled:'0.00',unclassified:'0.00'};
 for(const row of groups){const gross=minor(row.gross),refunds=BigInt(row.refundedPaise||'0');if(refunds<0n||refunds>gross)reject('Payment refund exceeds recorded collection',409);const net=gross-refunds;
 const bucket=row.method==='WALLET'?'customerWallet':row.collectedBy!=null?'driverCollected':row.method==='CASH'?'companyCash':['UPI','RAZORPAY'].includes(row.method)?Number(row.reconciled)===1?'companyBank':'unreconciled':'unclassified';
 totals[bucket]=decimal(minor(totals[bucket])+net);
 }return totals;
}

export function sameEvidenceRetry(existing,{attemptId,sha256,utr}){return !!existing&&existing.attemptId===attemptId&&existing.sha256===sha256&&existing.utr===utr;}
