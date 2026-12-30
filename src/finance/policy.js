import {validateRule,fail} from './engine.js';
export function validateFarePolicy(policy){
 if(policy===null)return null;
 if(!policy||typeof policy!=='object'||Array.isArray(policy)||typeof policy.enabled!=='boolean')fail('Fare policy requires enabled boolean');
 if(!policy.services||typeof policy.services!=='object'||Array.isArray(policy.services))fail('Configure per-service tax rules');
 for(const [service,rule] of Object.entries(policy.services)){
  if(!['LOCAL','LOCAL_PACKAGE','OUTSTATION','DRIVER_RENT','VALET'].includes(service))fail('Unsupported financial service');
  validateRule(rule);
  if(policy.enabled&&rule.caApproval?.approved!==true)fail('Obtain CA approval before enabling production tax posting',409);
  if(rule.emptyPickupAllocation!=null&&!['INCLUDED_NO_SEPARATE_CHARGE','ALLOCATE_CONFIGURED_RATE'].includes(rule.emptyPickupAllocation))fail('Invalid empty pickup allocation');
 }
 if(policy.enabled&&['LOCAL','LOCAL_PACKAGE','OUTSTATION','DRIVER_RENT','VALET'].some(s=>!policy.services[s]))fail('Configure CA-approved rules for every existing service before activation');
 if(policy.enabled&&!Object.keys(policy.services).length)fail('At least one approved service rule is required');
 return policy;
}
