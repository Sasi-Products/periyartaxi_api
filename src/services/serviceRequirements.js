import {fail} from '../utils/http.js';
export const requirements={
 VALET:{eventName:['text',120,true],eventType:['choice',['WEDDING','CORPORATE','PRIVATE','PUBLIC','OTHER'],true],expectedVehicles:['integer',10000,true],parkingType:['choice',['ON_SITE','OFF_SITE','MIXED','UNKNOWN'],true],parkingCapacity:['integer',10000],reportingPoint:['text',250],supervisor:['choice',['YES','NO','DISCUSS']],keyManagement:['choice',['TOKEN','CUSTOMER','DISCUSS']],peakArrival:['text',120],siteInstructions:['text',500]},
 DRIVER_RENT:{purpose:['choice',['PERSONAL','BUSINESS','AIRPORT','EVENT','OTHER'],true],journeyArea:['choice',['LOCAL','OUTSTATION','MULTIPLE_STOPS'],true],destinationPlan:['text',250],returnArrangement:['choice',['SAME_LOCATION','DIFFERENT_LOCATION','DISCUSS'],true],passengers:['integer',80],driverPreference:['text',200],vehicleNotes:['text',500]}
};
export function normalizeServiceRequirements(service,value){
 if(value==null)return null; // Older apps may not send the new operational brief.
 const schema=requirements[service];
 if(!schema||typeof value!=='object'||Array.isArray(value))fail(400,'Invalid service requirements');
 const out={};
 for(const [key,[type,rule,required]] of Object.entries(schema)){
  const v=value[key];
  if(v==null||v===''){if(required)fail(400,'Required service detail: '+key);continue;}
  if(type==='text'){if(typeof v!=='string'||v.trim().length>rule||(!v.trim()&&required))fail(400,'Invalid '+key);if(v.trim())out[key]=v.trim();}
  if(type==='choice'){if(!rule.includes(v))fail(400,'Invalid '+key);out[key]=v;}
  if(type==='integer'){const n=Number(v);if(!Number.isInteger(n)||n<1||n>rule)fail(400,'Invalid '+key);out[key]=n;}
 }
 return out;
}
