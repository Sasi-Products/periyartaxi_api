import {minor,decimal,rounded,fail,COMPONENTS} from './engine.js';
export function fromTariff({estimate,service=estimate.service,waiting='0.00',extras=[],settings,rule,elapsedSeconds=null}){
 const c=Object.fromEntries(COMPONENTS.map(k=>[k,0n]));
 const legacy=estimate.components||{};
 let baseKey=service==='LOCAL_PACKAGE'||estimate.outstationPlanSnapshot?'packageFare':service==='DRIVER_RENT'||service==='VALET'?'hourlyFare':service==='OUTSTATION'&&Number(legacy.baseFare||0)===0?'distanceFare':'baseFare';
 for(const [key,value] of Object.entries(legacy)){
  if(key==='emptyPickup')c.emptyPickup+=minor(value);
  else if(key==='baseFare')c[baseKey]+=minor(value);
  else if(key==='extraKmFare')c.additionalKm+=minor(value);
  else if(key==='extraHourFare')c.additionalHours+=minor(value);
  else if(minor(value)!==0n)c['other:'+key]=(c['other:'+key]||0n)+minor(value);
 }
 if(service==='DRIVER_RENT'&&settings.actingHourlyRate!=null){
  const duration=elapsedSeconds??Math.round(Number(estimate.hours||0)*3600);
  if(!Number.isSafeInteger(duration)||duration<0)fail('Valid acting-driver duration required');
  const configuredMin=settings.actingMinimumMinutes??(estimate.pricingSnapshot?.minimumHours!=null?Number(estimate.pricingSnapshot.minimumHours)*60:null);
  if(configuredMin==null)fail('Configure acting-driver minimum booking duration');
  c.hourlyFare=rounded(minor(settings.actingHourlyRate)*BigInt(Math.max(duration,Math.round(configuredMin*60))),3600n);
  c.additionalHours=0n;
 }
 if(estimate.boundaryPickup&&!estimate.depotDistance&&estimate.components?.emptyPickup==null){const b=estimate.boundaryPickup;if(b.chargeableKm>0){if(settings.emptyPickupRate==null)fail('Boundary pickup rate missing');c.emptyPickup+=rounded(minor(settings.emptyPickupRate)*BigInt(Math.round(b.chargeableKm*1000)),1000n);}}
 const pickup=Number(estimate.depotDistance?.emptyPickupKm||0);
 if(pickup>0){
  if(!rule.emptyPickupAllocation)fail('Configure how depot empty-pickup charges are separated from the existing tariff');
  if(rule.emptyPickupAllocation==='ALLOCATE_CONFIGURED_RATE'){
   if(settings.emptyPickupRate==null)fail('Configure the empty pickup kilometre rate');
   const amount=rounded(minor(settings.emptyPickupRate)*BigInt(Math.round(pickup*1000)),1000n);
   // Existing depot tariff includes pickup KM. Reclassify; never add it twice.
   const pool=['distanceFare','additionalKm','packageFare','baseFare'];let remaining=amount;
   for(const key of pool){const n=c[key]<remaining?c[key]:remaining;c[key]-=n;remaining-=n;}
   if(remaining>0n)fail('Empty-pickup allocation exceeds included tariff');c.emptyPickup+=amount;
  }
 }
 c.waiting+=minor(waiting);
 const mapping={DRIVER_BETA:'driverBata',TOLL:'toll',PARKING:'parking',PERMIT:'permit',WAITING:'waiting',EXTRA_KM:'additionalKm',EXTRA_HOUR:'additionalHours',EMPTY_PICKUP:'emptyPickup'};
 for(const x of extras){const key=mapping[x.type]||'other:'+x.type;c[key]=(c[key]||0n)+minor(x.amount);}
 return Object.fromEntries(Object.entries(c).map(([k,v])=>[k,decimal(v)]));
}
