export async function sendSms(mobile,otp){
 const masked=String(mobile).slice(-4).padStart(10,'*');
 const phone=String(mobile).replace(/^\+91|^91(?=\d{10}$)/,'');
 if(!/^[6-9]\d{9}$/.test(phone)||!/^\d{6}$/.test(String(otp)))throw new Error('Invalid SMS input');
 if(process.env.NODE_ENV==='development'&&process.env.OTP_DEV_MODE==='true'&&process.env.SMS_PROVIDER!=='vispl'){console.log('[DEV OTP]',otp);return;}
 if(process.env.SMS_PROVIDER==='vispl'){
 const {SMS_USERNAME,SMS_PASSWORD,SMS_SENDER,SMS_DLT_CONTENT_ID}=process.env;
 const SMS_OTP_TEMPLATE=process.env.SMS_OTP_TEMPLATE?.trim() || (SMS_SENDER==='UHAVAR' && SMS_DLT_CONTENT_ID==='1707170598573792383' ? '{otp} is Your Uzhavarmann Login OTP Please do not share it with anyone' : '');
 console.info('[SMS][VISPL] request', {mobile:masked,sender:SMS_SENDER,dlt:SMS_DLT_CONTENT_ID,usernameConfigured:!!SMS_USERNAME,passwordConfigured:!!SMS_PASSWORD,templateConfigured:!!SMS_OTP_TEMPLATE});
 if(!SMS_USERNAME||!SMS_PASSWORD||!SMS_SENDER||!SMS_DLT_CONTENT_ID||!SMS_OTP_TEMPLATE?.includes('{otp}'))throw new Error('SMS_PROVIDER_NOT_CONFIGURED');
 const url=new URL('https://pgapi.vispl.in/fe/api/v1/send');
 url.search=new URLSearchParams({username:SMS_USERNAME,password:SMS_PASSWORD,unicode:'false',from:SMS_SENDER,to:phone,text:SMS_OTP_TEMPLATE.replace('{otp}',String(otp)),dltContentId:SMS_DLT_CONTENT_ID}).toString();
 let response,body;
 try{response=await fetch(url,{method:'POST',signal:AbortSignal.timeout(15000)});body=await response.text();}catch(error){console.error('[SMS][VISPL] transport failure',{mobile:masked,type:error.name,cause:error.cause?.code});throw new Error('SMS transport unavailable');}
 // Do not log URLs, credentials, OTPs or untrusted raw response text.
 const rejected=/error|failed|invalid|reject|insufficient|denied|unauthori[sz]ed/i.test(body);
 const hints=['template','dlt','credit','balance','password','username','sender','mobile','success','accepted','queued','error','failed','invalid','reject','insufficient','denied'].filter(word=>body.toLowerCase().includes(word));
 console.info('[SMS][VISPL] gateway response',{mobile:masked,httpStatus:response.status,bodyLength:body.length,hints,rejected});
 if(!response.ok||rejected)throw new Error('SMS provider rejected request');
 console.info('[SMS][VISPL] HTTP accepted; handset delivery not verified',{mobile:masked});return;
 }
 if(!process.env.MSG91_AUTH_KEY||!process.env.MSG91_FLOW_ID)throw new Error('SMS_PROVIDER_NOT_CONFIGURED');
 const response=await fetch('https://control.msg91.com/api/v5/flow/',{method:'POST',headers:{'content-type':'application/json',authkey:process.env.MSG91_AUTH_KEY},body:JSON.stringify({flow_id:process.env.MSG91_FLOW_ID,sender:process.env.MSG91_SENDER_ID,mobiles:'91'+phone,OTP:otp})});
 if(!response.ok)throw new Error('SMS provider failed');const data=await response.json();if(data.type&&data.type!=='success')throw new Error('SMS_PROVIDER_ERROR');
}
