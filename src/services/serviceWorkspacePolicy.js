import {fail} from '../utils/http.js';
export const serviceCodes=['LOCAL','LOCAL_PACKAGE','OUTSTATION','VALET','DRIVER_RENT'];
export const statuses=['REQUESTED','SEARCHING','OFFERED','ASSIGNED','ARRIVING','IN_PROGRESS','COMPLETED','CANCELLED','NO_DRIVER'];
export const payments=['UNPAID','PARTIAL','PAID'];
export const activeStatuses=['REQUESTED','SEARCHING','OFFERED','ASSIGNED','ARRIVING','IN_PROGRESS','NO_DRIVER'];
export const dayMs=86400000;
export const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
export function date(v, fallback){
 const s=v===undefined||v===''?fallback:String(v);
 const d=new Date(s+'T00:00:00Z');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)fail(400,'Invalid date');
 return s;
}
export function choice(value,allowed,label){if(value==null||value==='')return '';if(typeof value!=='string'||!allowed.includes(value))fail(400,'Invalid '+label);return value;}
export const integer=(v,fallback,max)=>{const n=v==null?fallback:Number(v);if(!Number.isSafeInteger(n)||n<1||n>max)fail(400,'Invalid pagination');return n;};

export function summarizeServices(grouped){
 const totals=Object.fromEntries([...serviceCodes,'OTHER'].map(k=>[k,{service:k,total:0,completed:0,active:0,cancelled:0,needsDriver:0,grossFare:0}]));
 for(const x of grouped){const t=totals[serviceCodes.includes(x.service)?x.service:'OTHER'],n=Number(x.count);t.total+=n;if(x.status==='COMPLETED'){t.completed+=n;t.grossFare+=Number(x.fare||0)}if(activeStatuses.includes(x.status))t.active+=n;if(x.status==='CANCELLED')t.cancelled+=n;if(x.status==='NO_DRIVER')t.needsDriver+=n;}
 return Object.values(totals);
}
