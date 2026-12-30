import {processExceptions} from '../phase1/paymentService.js';
let running=false;
export function start(){
 if(process.env.PHASE1_PAYMENTS_ENABLED!=='true')return;
 const sweep=async()=>{if(running)return;running=true;try{await processExceptions();}catch(e){console.error('Payment exception sweep failed:',e.name);}finally{running=false;}};
 const timer=setInterval(sweep,60000);timer.unref();sweep();return ()=>clearInterval(timer);
}
