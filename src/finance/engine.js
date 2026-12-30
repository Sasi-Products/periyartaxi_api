// All money arithmetic uses integer paise / BigInt. JSON outputs are decimal strings.
export const COMPONENTS=['baseFare','distanceFare','packageFare','hourlyFare','additionalKm','additionalHours','emptyPickup','waiting','driverBata','toll','parking','permit'];
const REQUIRED_ELIGIBLE=['baseFare','distanceFare','packageFare','hourlyFare','additionalKm','additionalHours','waiting','driverBata'];
const EXCLUDED=['toll','parking','permit'];
export const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
export function minor(value){if(!/^\d{1,12}(\.\d{1,2})?$/.test(String(value)))fail('Use a nonnegative amount with at most two decimal places');const [a,b='']=String(value).split('.');return BigInt(a)*100n+BigInt(b.padEnd(2,'0'));}
export const decimal=v=>{if(v<0n)return '-'+decimal(-v);return `${v/100n}.${String(v%100n).padStart(2,'0')}`;};
export const rounded=(n,d)=>{if(d<=0n||n<0n)fail('Invalid monetary ratio');return (n+d/2n)/d;};
export function rateBps(v){const n=minor(v);if(n>10000n)fail('Percentage exceeds 100');return n;}
function distribute(total,weights){
 const sum=weights.reduce((a,b)=>a+b,0n);if(total===0n)return weights.map(()=>0n);if(sum===0n)fail('Cannot allocate money across zero amounts');
 const raw=weights.map(w=>total*w/sum);let rest=total-raw.reduce((a,b)=>a+b,0n);
 const order=weights.map((w,i)=>({i,rem:total*w%sum})).sort((a,b)=>a.rem===b.rem?a.i-b.i:a.rem>b.rem?-1:1);
 for(const {i} of order){if(rest===0n)break;raw[i]++;rest--;}return raw;
}
export function validateRule(rule){
 if(!rule||!['INCLUSIVE','EXCLUSIVE'].includes(rule.pricing)||!['CGST_SGST','IGST'].includes(rule.taxMode))fail('Configure pricing and CGST_SGST/IGST tax mode');
 if(!Array.isArray(rule.taxableComponents)||rule.taxableComponents.some(k=>typeof k!=='string'||!k))fail('Explicit taxable component list required');
 if(rule.platformFeeTaxable===true){if(rule.platformFeeGstPct==null)fail('Configure the approved platform fee GST rate separately');rateBps(rule.platformFeeGstPct);}
 if(typeof rule.platformFeeTaxable!=='boolean'||!['INCLUSIVE','EXCLUSIVE'].includes(rule.platformFeePricing))fail('Explicit platform fee tax treatment required');
 if(![null,'PROPORTIONAL_SERVICE'].includes(rule.discountAllocation??null))fail('Unsupported discount allocation rule');
 if(rule.commissionClassification!=null&&(typeof rule.commissionClassification!=='object'||Array.isArray(rule.commissionClassification)))fail('Invalid commission classification');
 for(const [key,v] of Object.entries(rule.commissionClassification||{})){if(typeof v!=='boolean')fail('Commission classifications must be boolean');if(EXCLUDED.includes(key)&&v)fail(`${key} must be excluded from commission`);if(REQUIRED_ELIGIBLE.includes(key)&&!v)fail(`${key} must be included in commission`);}
 const ca=rule.caApproval;
 if(ca?.approved===true&&(!(typeof ca.reference==='string'&&ca.reference.trim().length>=4)||!(typeof ca.approvedByCa==='string'&&ca.approvedByCa.trim().length>=3)||!Number.isFinite(Date.parse(ca.approvedAt))))fail('CA approval reference, CA name and approval timestamp required');
 return rule;
}
export function calculate({components={},discount='0.00',businessModel,bookingSource,service,settings,rule,configVersionId=null,confirmedTotal=null,preview=false}){
 validateRule(rule);
 if(!preview&&rule.caApproval?.approved!==true)fail('Production tax posting is disabled pending CA approval',409);
 if(!['COMPANY','ATTACHED','ACTING','UNASSIGNED'].includes(businessModel))fail('Business model must be reviewed before finalising');
 if(businessModel==='ACTING'&&service!=='DRIVER_RENT')fail('Acting driver requires DRIVER_RENT service');
 if(!['CUSTOMER_MOBILE_APP','ADMIN_CRM','CUSTOMER_WEB','LEGACY'].includes(bookingSource))fail('Configure the booking source');
 const pct=businessModel==='COMPANY'?null:businessModel==='ACTING'?settings.actingCommissionPct:businessModel==='ATTACHED'?settings.attachedCommissionPct:null;
 if(['ACTING','ATTACHED'].includes(businessModel)&&pct==null)fail('Configure this business model commission before calculating');
 const commissionBps=pct==null?0n:rateBps(pct),gstBps=rateBps(settings.customerGstPct);
 const sourceFee=bookingSource==='CUSTOMER_MOBILE_APP'?settings.customerAppPlatformFee:bookingSource==='ADMIN_CRM'?settings.adminCrmPlatformFee:settings.otherSourcePlatformFees?.[bookingSource];
 if(sourceFee==null)fail('Platform fee for this booking source is not configured');
 const feeGstBps=rule.platformFeeTaxable?rateBps(rule.platformFeeGstPct):0n;
 const fee=minor(sourceFee),taxable=new Set(rule.taxableComponents);
 const keys=[...new Set([...COMPONENTS,...Object.keys(components)])];
 if(keys.some(k=>(!COMPONENTS.includes(k)&&!k.startsWith('other:'))||!/^[a-zA-Z][a-zA-Z0-9_:]{0,79}$/.test(k)))fail('Invalid component key');
 let gross=keys.map(k=>minor(components[k]??'0.00'));
 const reductions=minor(discount);
 // A confirmed all-inclusive bill is authoritative, never a second fee/tax addition.
 if(confirmedTotal!=null){
  if(reductions!==0n)fail('A confirmed inclusive total with discounts requires explicitly revised components');
  const candidates=keys.map((k,i)=>taxable.has(k)&&!EXCLUDED.includes(k)&&gross[i]>0n?i:-1).filter(i=>i>=0);
  if(candidates.length!==1)fail('A confirmed inclusive total requires exactly one taxable service component; revise the component breakdown first');
  const idx=candidates[0],total=minor(confirmedTotal);
  let nonService=0n;
  for(let i=0;i<keys.length;i++)if(i!==idx){let n=gross[i];if(rule.pricing==='EXCLUSIVE'&&taxable.has(keys[i]))n+=rounded(n*gstBps,10000n);nonService+=n;}
  const feeGross=rule.platformFeeTaxable&&rule.platformFeePricing==='EXCLUSIVE'?fee+rounded(fee*feeGstBps,10000n):fee;
  if(total<nonService+feeGross)fail('Confirmed total is below reimbursed expenses and platform fee');
  const inclusiveService=total-nonService-feeGross;
  gross[idx]=rule.pricing==='INCLUSIVE'?inclusiveService:rounded(inclusiveService*10000n,10000n+gstBps);
 }
 if(reductions>gross.reduce((s,n)=>s+n,0n))fail('Discount exceeds fare');
 let allocated=keys.map(()=>0n);
 if(reductions>0n){
  if(rule.discountAllocation!=='PROPORTIONAL_SERVICE')fail('Discount allocation policy must be configured');
  const weights=keys.map((k,i)=>EXCLUDED.includes(k)?0n:gross[i]);
  if(reductions>weights.reduce((s,n)=>s+n,0n))fail('Discount exceeds eligible service charges');
  allocated=distribute(reductions,weights);
 }
 const billed=gross.map((v,i)=>v-allocated[i]);
 const taxIndices=keys.map((k,i)=>taxable.has(k)?i:-1).filter(i=>i>=0);
 const taxableGross=taxIndices.reduce((s,i)=>s+billed[i],0n);
 const serviceTax=rule.pricing==='INCLUSIVE'?taxableGross-rounded(taxableGross*10000n,10000n+gstBps):rounded(taxableGross*gstBps,10000n);
 const taxAllocation=distribute(serviceTax,taxIndices.map(i=>billed[i]));
 const net=[...billed];if(rule.pricing==='INCLUSIVE')taxIndices.forEach((index,i)=>net[index]-=taxAllocation[i]);
 let feeNet=fee,feeTax=0n;
 if(rule.platformFeeTaxable){feeTax=rule.platformFeePricing==='INCLUSIVE'?fee-rounded(fee*10000n,10000n+feeGstBps):rounded(fee*feeGstBps,10000n);if(rule.platformFeePricing==='INCLUSIVE')feeNet-=feeTax;}
 const netTaxable=taxIndices.reduce((s,i)=>s+net[i],0n)+(rule.platformFeeTaxable?feeNet:0n);
 const eligibility=keys.map(k=>REQUIRED_ELIGIBLE.includes(k)?true:EXCLUDED.includes(k)?false:rule.commissionClassification?.[k]);
 for(let i=0;i<keys.length;i++)if(net[i]>0n&&eligibility[i]===undefined&&businessModel!=='COMPANY'&&businessModel!=='UNASSIGNED')fail(`Commission classification required for ${keys[i]}`);
 const eligible=keys.reduce((s,_k,i)=>s+(eligibility[i]===true?net[i]:0n),0n);
 const commission=businessModel==='COMPANY'||businessModel==='UNASSIGNED'?0n:rounded(eligible*commissionBps,10000n);
 const gst=serviceTax+feeTax;
 let total=net.reduce((s,n)=>s+n,0n)+feeNet+gst;
 // Inclusive total reversals can differ by one paise in exclusive representation. Never silently drift.
 if(total>99999999999999n)fail('Invoice exceeds DECIMAL(14,2) storage limits');
 if(confirmedTotal!=null&&total!==minor(confirmedTotal))fail('Confirmed total cannot be represented exactly with this component/tax treatment; use inclusive pricing');
 const external=['ATTACHED','ACTING'].includes(businessModel),deduction=external?commission+gst+feeNet:0n;
 if(deduction>total)fail('Wallet obligation exceeds collected bill');
 const cgst=rule.taxMode==='CGST_SGST'?gst/2n:0n,sgst=rule.taxMode==='CGST_SGST'?gst-cgst:0n,igst=rule.taxMode==='IGST'?gst:0n;
 const breakdown=Object.fromEntries(keys.map((k,i)=>[k,{amount:decimal(gross[i]),discount:decimal(allocated[i]),netAmount:decimal(net[i]),taxable:taxable.has(k),commissionEligible:eligibility[i]===true}]));
 return {engineVersion:2,configVersionId,service,businessModel,bookingSource,preview,taxApprovalStatus:rule.caApproval?.approved===true?'APPROVED':'PENDING_CA_APPROVAL',pricing:rule.pricing,taxMode:rule.taxMode,components:breakdown,discounts:decimal(reductions),commissionEligibleAmount:decimal(eligible),taxableAmount:decimal(netTaxable),gstPercentage:decimal(gstBps),gstAmount:decimal(gst),cgstAmount:decimal(cgst),sgstAmount:decimal(sgst),igstAmount:decimal(igst),platformFee:decimal(feeNet),platformFeeGst:decimal(feeTax),platformFeeGstPercentage:decimal(feeGstBps),platformFeeCollected:decimal(feeNet+feeTax),finalCustomerPayable:decimal(total),commissionPercentage:businessModel==='COMPANY'?null:pct,periyarCommission:decimal(commission),driverWalletDeduction:decimal(deduction),paymentRecipient:businessModel==='COMPANY'?'COMPANY':external?'DRIVER':null,companyCollection:decimal(businessModel==='COMPANY'?total:0n),netRetainedByDriverOrOwner:external?decimal(total-deduction):null,currency:'INR'};
}
export function publicInvoice(result){
 const {commissionEligibleAmount,commissionPercentage,periyarCommission,driverWalletDeduction,netRetainedByDriverOrOwner,...invoice}=result;invoice.components=Object.fromEntries(Object.entries(invoice.components).map(([key,{commissionEligible,...component}])=>[key,component]));return invoice;
}
export const SNAPSHOT_AMOUNTS=[...COMPONENTS,'otherCharges','discounts','commissionEligibleAmount','taxableAmount','gstAmount','cgstAmount','sgstAmount','igstAmount','platformFee','platformFeeGst','platformFeeCollected','finalCustomerPayable','periyarCommission','driverWalletDeduction','companyCollection','netRetainedByDriverOrOwner'];
export function snapshotColumns(result){const values={};for(const k of COMPONENTS)values[k]=result.components[k]?.netAmount||'0.00';values.otherCharges=decimal(Object.entries(result.components).filter(([k])=>!COMPONENTS.includes(k)).reduce((s,[_k,v])=>s+minor(v.netAmount),0n));for(const k of SNAPSHOT_AMOUNTS.filter(k=>!COMPONENTS.includes(k)&&k!=='otherCharges'))values[k]=result[k]??null;return {...values,gstPercentage:result.gstPercentage,commissionPercentage:result.commissionPercentage,paymentRecipient:result.paymentRecipient,bookingSource:result.bookingSource};}
// Tariff quantities (km/hours/driver counts) are bounded decimal measurements, not money.
export function fareProduct(rate,quantity){const n=Number(quantity);if(!Number.isFinite(n)||n<0||n>1e9)fail('Invalid tariff quantity');const scaled=BigInt(n.toFixed(9).replace('.',''));return Number(decimal(rounded(minor(rate)*scaled,1000000000n)));}
