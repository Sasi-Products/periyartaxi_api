'use strict';
const token=location.hash.slice(1);
const status=document.querySelector('#status');
const progress=document.querySelector('#progress');
const position=document.querySelector('#position');
const steps=['ASSIGNED','ARRIVING','IN_PROGRESS'];
async function refresh(){
  position.hidden=true;
  try{
    const response=await fetch('/public/trip-status',{method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
    if(response.status===404){
      status.textContent='This link has expired, sharing stopped, or the trip has ended.';
      progress.hidden=true;
      return;
    }
    if(!response.ok)throw new Error();
    const trip=await response.json(), index=steps.indexOf(trip.status);
    progress.hidden=false;
    [...progress.children].forEach((step,i)=>{
      if(i===index)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
    });
    status.textContent=trip.pickupEtaMinutes?'Estimated pickup in '+trip.pickupEtaMinutes+' min':
      trip.vehicle?'Status and latest available vehicle location':'Status only · recent vehicle location unavailable';
    if(trip.vehicle){
      document.querySelector('#updated').textContent='Approximate vehicle location, updated '+new Date(trip.vehicle.recordedAt)
        .toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'})+' IST';
      document.querySelector('#map-link').href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(trip.vehicle.lat+','+trip.vehicle.lng);
      position.hidden=false;
    }
  }catch{
    progress.hidden=true;
    status.textContent='Connection unavailable. Retrying…';
  }
  setTimeout(refresh,10000);
}
if(/^[A-Za-z0-9_-]{43}$/.test(token))refresh();
else status.textContent='This trip link is incomplete.';
