import crypto from 'node:crypto';
export function appCode(rideId,stage,issuedAt,secret=process.env.JWT_SECRET){
 if(typeof secret!=='string'||!secret)throw new Error('OTP signing secret unavailable');
 return String(100000+crypto.createHmac('sha256',secret).update('ride-app-otp-v1:'+rideId+':'+stage+':'+new Date(issuedAt).getTime()).digest().readUInt32BE(0)%900000);
}
export function usesAppCode(ride,customer){
 const m=typeof ride.metadata==='string'?JSON.parse(ride.metadata||'{}'):(ride.metadata||{});
 const phone=v=>String(v||'').replace(/\D/g,'').slice(-10);
 const selfCRM=ride.bookingSource==='ADMIN_CRM'&&Number(customer?.id)===Number(ride.customerId)&&phone(customer?.mobile).length===10&&(!ride.guestMobile||phone(ride.guestMobile)===phone(customer.mobile));
 return !!ride.customerId&&m.passengerNoPhone!==true&&m.bookedForOthers!==true&&(ride.bookingSource==='CUSTOMER_MOBILE_APP'||m.bookingChannel==='APP'||selfCRM);
}
