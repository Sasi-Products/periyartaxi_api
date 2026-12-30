import {validateFarePolicy} from '../finance/policy.js';
// Classification is independent of service identifiers. Unknown legacy drivers stay under review.
export const BUSINESS_MODELS = ['REVIEW_REQUIRED','COMPANY','ATTACHED','ACTING'];
export const DEFAULT_SETTINGS = Object.freeze({
 attachedCommissionPct:'10.00', actingCommissionPct:null, customerGstPct:'5.00', gstApproved:false,
 gstTreatment:null, customerAppPlatformFee:'5.00', adminCrmPlatformFee:'0.00', settlementDays:10,
 settlementStart:null, settlementDueDays:null, defaultOvertimeRate:'55.00', overtimePolicy:'MINUTE',
 actingHourlyRate:null, actingMinimumMinutes:null, emptyPickupRate:null, companyUpiId:null,
 companyUpiName:null, minimumWalletBalance:null, walletWarningThreshold:null,
 paymentVerificationMinutes:15, paymentEvidence:null, bankReconciliation:null, timezone:'Asia/Kolkata',
 multipleModelEligibility:null, farePolicy:null, otherSourcePlatformFees:null,
});
export function reject(message,status=422){throw Object.assign(new Error(message),{status});}
export function eligibility(model){return {businessModel:model||'REVIEW_REQUIRED',payrollEligible:model==='COMPANY',walletEligible:['ATTACHED','ACTING'].includes(model),actingServiceEligible:model==='ACTING',paymentRecipient:model==='COMPANY'?'COMPANY':['ATTACHED','ACTING'].includes(model)?'DRIVER':null};}
export function validateSettings(input){
 if(!input||typeof input!=='object'||Array.isArray(input))reject('Settings object required',400);
 for(const k of Object.keys(input))if(!(k in DEFAULT_SETTINGS))reject(`Unknown setting: ${k}`,400);
 const c={...DEFAULT_SETTINGS,...input};
 validateFarePolicy(c.farePolicy);
 if(c.otherSourcePlatformFees!==null){if(typeof c.otherSourcePlatformFees!=='object'||Array.isArray(c.otherSourcePlatformFees))reject('Invalid source fees',400);for(const [source,fee] of Object.entries(c.otherSourcePlatformFees)){if(!['CUSTOMER_WEB','LEGACY'].includes(source)||!/^\d{1,9}(\.\d{1,2})?$/.test(String(fee)))reject('Configure valid source platform fees',400);}}
 const amounts=['attachedCommissionPct','actingCommissionPct','customerGstPct','customerAppPlatformFee','adminCrmPlatformFee','defaultOvertimeRate','actingHourlyRate','emptyPickupRate','minimumWalletBalance','walletWarningThreshold'];
 for(const key of amounts){if(c[key]===null)continue;if(!/^\d{1,9}(\.\d{1,2})?$/.test(String(c[key])))reject(`${key}: use a nonnegative decimal with at most two fractional digits`,400);if(key.endsWith('Pct')&&Number(c[key])>100)reject(`${key} exceeds 100%`,400);c[key]=Number(c[key]).toFixed(2);}
 for(const key of ['settlementDays','settlementDueDays','actingMinimumMinutes','paymentVerificationMinutes']){if(c[key]===null)continue;if(!Number.isSafeInteger(c[key])||c[key]<(['settlementDueDays'].includes(key)?0:1)||c[key]>100000)reject(`Invalid ${key}`,400);}
 for(const k of ['attachedCommissionPct','customerGstPct','customerAppPlatformFee','adminCrmPlatformFee','defaultOvertimeRate','settlementDays','paymentVerificationMinutes'])if(c[k]===null)reject(`${k} cannot be unconfigured`,400);
 if(c.gstApproved!==false)reject('GST activation requires a separately reviewed statutory implementation',400);
 if(c.overtimePolicy!=='MINUTE'||c.timezone!=='Asia/Kolkata')reject('Unsupported overtime policy or business timezone',400);
 if(c.multipleModelEligibility!==null)reject('Multiple business model eligibility remains a pending business decision',400);
 for(const k of ['companyUpiId','companyUpiName','gstTreatment'])if(c[k]!==null&&(typeof c[k]!=='string'||!c[k].trim()||c[k].length>250))reject(`Invalid ${k}`,400);
 if(c.companyUpiId!==null&&!/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(c.companyUpiId))reject('Invalid company UPI ID',400);
 if(c.settlementStart!==null){const d=new Date(c.settlementStart+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(c.settlementStart)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==c.settlementStart)reject('Invalid settlement starting date',400);}
 for(const k of ['paymentEvidence','bankReconciliation'])if(c[k]!==null&&(typeof c[k]!=='object'||Array.isArray(c[k])||JSON.stringify(c[k]).length>4000))reject(`${k}: use a JSON object or null`,400);
 return c;
}
export function compatible(profile,vehicle,service,model){
 const p=profile?.businessModel;
 if(!p||p==='REVIEW_REQUIRED')reject('Driver business model requires authorised classification');
 if(model&&model!=='REVIEW_REQUIRED'&&p!==model)reject('Driver business model differs from booking');
 if(service==='DRIVER_RENT'){if(p!=='ACTING'||vehicle)reject('Acting Driver requires an acting driver and customer car');return true;}
 if(p==='ACTING')reject('Acting drivers are eligible only for DRIVER_RENT until further business rules are configured');
 // Preserve the existing vehicle-free VALET service for classified non-acting drivers.
 if(service==='VALET'&&!vehicle)return true;
 if(!vehicle)reject('Vehicle assignment required');
 if(vehicle.ownershipType!==p)reject('Driver and vehicle business models are incompatible');
 if(p==='ATTACHED'&&(!profile.attachedOwnerId||Number(profile.attachedOwnerId)!==Number(vehicle.attachedOwnerId)))reject('Driver and vehicle must have the same attached owner');
 return true;
}
export function overtimePaise(workedMinutes,dailyMinutes,rate){
 if(!Number.isSafeInteger(workedMinutes)||workedMinutes<0||!Number.isSafeInteger(dailyMinutes)||dailyMinutes<1||dailyMinutes>1440)reject('Valid working minutes required');
 if(!/^\d{1,9}(\.\d{1,2})?$/.test(String(rate)))reject('Valid overtime rate required');
 const [whole,fraction='']=String(rate).split('.');const perHour=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
 return Number((BigInt(Math.max(0,workedMinutes-dailyMinutes))*perHour+30n)/60n);
}
