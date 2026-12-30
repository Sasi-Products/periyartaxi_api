// Use only the latest offer per driver. Old declines must not override a newer,
// explicitly requested offer. Automatic retries never re-send a declined offer.
export function blockedOfferDrivers(offers,now=Date.now(),retry=false){
 const latest=new Map(),accepted=new Set();
 for(const offer of offers){
  const id=Number(offer.driverId);
  if(offer.status==='ACCEPTED')accepted.add(id);
  if(!latest.has(id)||Number(offer.id)>Number(latest.get(id).id))latest.set(id,offer);
 }
 for(const [id,offer] of latest){
  if(offer.status==='REJECTED'&&!retry){accepted.add(id);continue;}
  if(['PENDING','EXPIRED','REJECTED'].includes(offer.status)&&+new Date(offer.expiresAt)+(retry?0:60000)>now)accepted.add(id);
 }
 return accepted;
}
