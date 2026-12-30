import {BUSINESS_MODELS,reject} from './policy.js';
export function businessInput(req,current={}){
 const b=req.body||{},keys=['businessModel','attachedOwnerId','dailyWorkMinutes','companyOvertimeRate'];
 if(!keys.some(k=>b[k]!==undefined))return {};
 if(req.user.role!=='SUPER_ADMIN')reject('Only Super Admin can classify drivers and configure company schedules',403);
 const model=b.businessModel??current.businessModel??'REVIEW_REQUIRED';if(!BUSINESS_MODELS.includes(model))reject('Invalid business model',400);
 const values={businessModel:model,attachedOwnerId:null,dailyWorkMinutes:null,companyOvertimeRate:null};
 if(model==='ATTACHED'){const id=Number(b.attachedOwnerId??current.attachedOwnerId);if(!Number.isSafeInteger(id)||id<=0)reject('Attached owner required',400);values.attachedOwnerId=id;}
 if(model==='COMPANY'){
  const minutes=b.dailyWorkMinutes??current.dailyWorkMinutes;
  if(minutes!=null&&minutes!==''){const n=Number(minutes);if(!Number.isInteger(n)||n<1||n>1440)reject('Daily working minutes must be 1–1440',400);values.dailyWorkMinutes=n;}
  const rate=b.companyOvertimeRate??current.companyOvertimeRate;
  if(rate!=null&&rate!==''){if(!/^\d{1,9}(\.\d{1,2})?$/.test(String(rate)))reject('Invalid overtime rate',400);values.companyOvertimeRate=String(rate);}
 }
 if(model==='ACTING')values.kind='ACTING';else if(current.kind==='ACTING')values.kind='PERMANENT';
 return values;
}
