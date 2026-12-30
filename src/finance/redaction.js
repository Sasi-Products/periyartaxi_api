// Remove internal configuration from customer/ordinary trip and event responses.
export function redactFinancialData(value){
 if(Array.isArray(value))return value.map(redactFinancialData);
 if(value instanceof Date||value==null||typeof value!=='object')return value;
 return Object.fromEntries(Object.entries(value).filter(([key])=>!['financialContext','financialEstimate'].includes(key)).map(([key,item])=>[key,redactFinancialData(item)]));
}
