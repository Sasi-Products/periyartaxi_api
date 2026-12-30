import {minor,decimal} from '../finance/engine.js';
export const STATUSES=['PAYMENT_INITIATED','QR_GENERATED','AWAITING_PAYMENT','SCREENSHOT_UPLOADED','OCR_PASSED','OCR_FAILED','PAID_PENDING_AUDIT','VERIFIED_PAID','PAYMENT_MISMATCH','PAYMENT_EXPIRED','REFUND_PENDING','REFUNDED','MANUAL_REVIEW_REQUIRED','DRIVER_CONFIRMED'];
const evidence=['SCREENSHOT_UPLOADED','MANUAL_REVIEW_REQUIRED'];
const review=['VERIFIED_PAID','MANUAL_REVIEW_REQUIRED','PAYMENT_MISMATCH'];
const edges={PAYMENT_INITIATED:['QR_GENERATED'],QR_GENERATED:['AWAITING_PAYMENT',...evidence,'PAYMENT_EXPIRED'],AWAITING_PAYMENT:[...evidence,'PAYMENT_EXPIRED','DRIVER_CONFIRMED'],SCREENSHOT_UPLOADED:['OCR_PASSED','OCR_FAILED'],OCR_PASSED:['PAID_PENDING_AUDIT'],OCR_FAILED:['MANUAL_REVIEW_REQUIRED'],PAID_PENDING_AUDIT:[...review,'DRIVER_CONFIRMED',...evidence],PAYMENT_MISMATCH:[...review,...evidence],PAYMENT_EXPIRED:[...evidence,'VERIFIED_PAID'],MANUAL_REVIEW_REQUIRED:[...review,...evidence,'DRIVER_CONFIRMED'],DRIVER_CONFIRMED:[...review,...evidence],VERIFIED_PAID:['REFUND_PENDING'],REFUND_PENDING:['REFUNDED','VERIFIED_PAID'],REFUNDED:[]};
export function reject(message,status=422){throw Object.assign(new Error(message),{status});}
export function transition(from,to){if(from===to)return false;if(!edges[from]?.includes(to))reject('Invalid payment transition: '+from+' → '+to,409);return true;}
export function utr(value){const n=String(value||'').replace(/[\s-]/g,'').toUpperCase();if(!/^(?:\d{12}|[A-Z]{4}\d{12,18})$/.test(n))reject('Use a 12-digit UPI reference or supported bank reference');return n;}
export function vpa(value){const n=String(value||'').trim().toLowerCase();if(!/^[a-z0-9._-]{2,180}@[a-z0-9.-]{2,64}$/.test(n))reject('Invalid UPI recipient');return n;}
export function key(value){if(!/^[a-zA-Z0-9_-]{8,64}$/.test(value||''))reject('Unique requestKey of 8–64 characters required');return value;}
export function uri({recipient,recipientName,amount,id,reference}){if(minor(amount)<=0n)reject('Positive invoice amount required');return 'upi://pay?'+new URLSearchParams({pa:vpa(recipient),pn:String(recipientName),am:decimal(minor(amount)),cu:'INR',tn:'TRIP'+id,tr:reference||'TRIP'+id}).toString();}
export function imageType(b){if(b?.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';if(b?.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';reject('Only PNG and JPEG screenshots are supported',400);}
export function inspectEvidence({text='',submittedUtr,expectedAmount,recipient}){
 if(typeof text!=='string'||text.length>30000)reject('OCR text exceeds permitted length',400);
 const candidates=[...text.matchAll(/(?:UPI\s*(?:transaction\s*)?(?:ID|reference|ref(?:erence)?\s*(?:no|number)?)|UTR|RRN|transaction\s*(?:ID|reference))\s*[:#-]?\s*([A-Z]{4}[0-9]{12,18}|[0-9]{12})(?![0-9])/gi)].map(m=>m[1].toUpperCase());
 const unique=[...new Set(candidates)];
 const reference=String(submittedUtr||'').trim()?utr(submittedUtr):unique.length===1?utr(unique[0]):null,vp=vpa(recipient);
 const amounts=[...text.matchAll(/(?:₹|INR|Rs\.?)[\s:]*([0-9][0-9,]*(?:\.\d{1,2})?)/gi)].map(m=>m[1].replaceAll(',','')).filter(n=>/^\d{1,10}(\.\d{1,2})?$/.test(n));
 const found=[...text.toLowerCase().matchAll(/[a-z0-9._-]+@[a-z0-9.-]+/g)].map(m=>m[0]);
 const amountMatches=amounts.length===1&&minor(amounts[0])===minor(expectedAmount);
 const recipientMatches=found.includes(vp),utrMatches=reference!==null&&text.replace(/[\s-]/g,'').toUpperCase().includes(reference);
 return {reference,ocrAmount:amounts.length===1?decimal(minor(amounts[0])):null,amountMatches,recipientMatches,utrMatches,passed:amountMatches&&recipientMatches&&utrMatches,trust:'UNTRUSTED_CLIENT_OCR'};
}
