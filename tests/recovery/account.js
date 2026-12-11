import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import jwt from 'jsonwebtoken';
import { AuditLog, DriverLocation, Notification, Ride, User, sequelize } from '../../src/models/index.js';
import { notifyRide, pushRecipients } from '../../src/services/fcm.js';

const key=()=>({'Idempotency-Key':crypto.randomUUID()});
const access=user=>jwt.sign({sub:user.id,role:user.role,ver:user.tokenVersion},process.env.JWT_SECRET,{expiresIn:'15m'});

export async function verifyAccount({api,token,otherToken,userId,branch,packageDraft,port,login,otpFor}){
  const base='account/';
  const edit={name:'Synthetic customer',language:'ENGLISH',email:'fixture@example.test',ridePush:false,offersPush:true,photo:'/9j/2Q=='};
  const profile=await api(base+'profile',{token,method:'PATCH',body:{...edit,userId:99999}});
  assert.equal(profile.name,edit.name);assert.equal(profile.verified,true);
  assert.equal(profile.photo,edit.photo);assert.equal(profile.language,'ENGLISH');
  assert.notEqual((await api(base+'profile',{token:otherToken})).name,edit.name);
  await api(base+'profile/99999',{token,status:404});
  await api(base+'profile',{token,method:'PATCH',body:{...edit,photo:'PGh0bWw+'},status:400});
  assert.equal((await api(base+'settings',{token})).rateUrl,null);

  const put=(path,who,body,status)=>api(path,{token:who,body,method:'PUT',status});
  const saved=await api('places',{token,body:{label:'Home',lat:11.3,lng:77.7,address:'Synthetic pin'},status:[200,201]});
  const replaced=await api('places',{token,body:{label:'home',lat:11.5,lng:77.8,address:'Updated pin'}});
  assert.equal(replaced.id,saved.id);
  const a=await api('places',{token,body:{label:'Library',lat:11.4,lng:77.8},status:201});
  const b=await api('places',{token,body:{label:'Office annex',lat:11.4,lng:77.8},status:201});
  const replacement={label:'Library',lat:11.51,lng:77.72};
  await put('places/'+a.id,otherToken,replacement,404);
  assert.equal((await put('places/'+a.id,token,replacement,200)).id,a.id);
  assert.ok((await api('places',{token})).some(item=>item.id===b.id));
  assert.ok(!(await api('places',{token:otherToken})).some(item=>item.id===a.id));
  const reconnected=await login('12025550148');
  assert.ok((await api('places',{token:reconnected.token})).some(item=>item.id===a.id));

  const operator=await User.create({name:'Support fixture',role:'ADMIN',branchId:branch.id,permissions:['support.view','support.manage'],active:true});
  const viewer=await User.create({name:'Support view fixture',role:'ADMIN',branchId:branch.id,permissions:['support.view'],active:true});
  const superuser=await User.create({name:'Super fixture',role:'SUPER_ADMIN',active:true});
  const driver=await User.create({name:'Tracking fixture',role:'DRIVER',active:true});
  const me=await api('auth/me',{token:otherToken});
  const {pickup,dropoff}=packageDraft;
  const makeRide=(status,owner=userId)=>Ride.create({customerId:owner,branchId:branch.id,service:'LOCAL_PACKAGE',
    status,pickup,dropoff,estimatedFare:200,assignedDriverId:driver.id,scheduledAt:new Date(Date.now()+86400000)});
  const ride=await makeRide('ASSIGNED');
  const alien=await makeRide('ASSIGNED',me.user.id);
  await DriverLocation.create({driverId:driver.id,branchId:branch.id,lat:11.356789,lng:77.765432,accuracy:16,reportedAt:new Date()});
  const share='account/rides/'+ride.id+'/share';
  await api(share,{token:otherToken,status:404});
  await api(share,{token,status:400,body:{consent:false}});
  await api(share,{token:otherToken,status:404,body:{consent:true}});
  const origin='http://127.0.0.1:'+port;
  const page=await fetch(origin+'/track');
  assert.equal(page.status,200);assert.match(await page.text(),/Shared trip/);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  const asset=await fetch(origin+'/tracking-assets/trip-tracking.js');
  assert.equal(asset.status,200);
  const current=await api(share,{token,status:201,body:{consent:true}});
  const fragment=value=>new URL(value.url).hash.slice(1);
  const lookup=async(value,status)=>{
    const response=await fetch(origin+'/public/trip-status',{method:'POST',headers:{'Content-Type':'application/json','Origin':origin},body:JSON.stringify({token:value})});
    assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('access-control-allow-origin'),null);
    return response.json();
  };
  assert.equal(fragment(current).length,43);
  const first=await lookup(fragment(current),200);
  assert.deepEqual(Object.keys(first).sort(),['pickupEtaMinutes','status','vehicle']);
  assert.deepEqual(Object.keys(first.vehicle).sort(),['lat','lng','recordedAt']);
  assert.equal(first.vehicle.lat,11.3568);
  if(process.env.PT_TRACKING_CAPTURE){
    const capture=process.env.PT_TRACKING_CAPTURE;
    const flags=['--headless','--no-sandbox','--no-first-run','--hide-scrollbars','--disable-gpu',
      '--disable-dev-shm-usage','--window-size=412,820','--virtual-time-budget=5000'];
    const url=origin+'/track#'+fragment(current);
    const run=promisify(execFile);
    const {stdout}=await run('chromium',[...flags,'--dump-dom',url],{timeout:25000,maxBuffer:2000000});
    assert.match(stdout,/id="map-link"[^>]+href="https:\/\/www.google.com\/maps/);
    assert.match(stdout,/aria-current="step">Vehicle assigned/);
    await run('chromium',[...flags,'--screenshot='+capture,url],{timeout:25000,maxBuffer:2000000});
    console.log('PASS public tracking page rendered at a 412 px viewport');
  }

  await api(share,{token:otherToken,method:'DELETE',status:204});
  await lookup(fragment(current),200);
  const replacedShare=await api(share,{token,status:201,body:{consent:true}});
  await lookup(fragment(current),404);
  await api(share,{token,method:'DELETE',status:204});
  await lookup(fragment(replacedShare),404);
  const expiring=await api(share,{token,status:201,body:{consent:true}});
  await sequelize.query('UPDATE ride_share_links SET expires_at=CURRENT_TIMESTAMP-INTERVAL 1 SECOND WHERE ride_id=:ride',
    {replacements:{ride:ride.id}});
  await lookup(fragment(expiring),404);
  const complete=await api(share,{token,status:201,body:{consent:true}});
  await ride.update({status:'IN_PROGRESS'});
  assert.equal((await lookup(fragment(complete),200)).status,'IN_PROGRESS');
  await DriverLocation.update({reportedAt:new Date(Date.now()-100000)},{where:{driverId:driver.id}});
  assert.equal((await lookup(fragment(complete),200)).vehicle,null);
  await ride.update({status:'COMPLETED',endedAt:new Date()});
  await lookup(fragment(complete),404);
  await api(share,{token,status:404,body:{consent:true}});

  const history=await api(base+'bookings?filter=COMPLETED',{token});
  assert.ok(history.rides.some(row=>row.id===ride.id));
  assert.ok((await api(base+'bookings?filter=ACTIVE',{token:otherToken})).rides.some(row=>row.id===alien.id));
  await Promise.all(Array.from({length:21},()=>makeRide('REQUESTED')));
  const recent=await api(base+'bookings?filter=ALL',{token});
  assert.equal(recent.rides.length,20);
  const older=await api(base+'bookings?filter=ALL&before='+recent.nextBefore,{token});
  assert.ok(older.rides.length&&older.rides.every(row=>row.id<recent.rides.at(-1).id));

  const requestId=key();
  const request={category:'LOST_ITEM',rideId:ride.id,message:'Synthetic lost-item inquiry'};
  const support=await api(base+'support',{token,headers:requestId,body:request,status:201});
  assert.equal((await api(base+'support',{token,headers:requestId,body:request,status:201})).id,support.id);
  await api(base+'support',{token:otherToken,headers:key(),body:request,status:404});
  await api(base+'admin/support',{token,status:403});
  const statusPath=base+'admin/support/'+support.id;
  const reply={status:'IN_REVIEW',reply:'Your request is being reviewed.'};
  await api(statusPath,{token:access(viewer),method:'PATCH',body:reply,status:403});
  await api(statusPath,{token:access(operator),method:'PATCH',body:reply,status:204});
  assert.equal((await api(base+'support',{token})).requests[0].reply,reply.reply);
  assert.ok(!(await api(base+'support',{token:otherToken})).requests.some(row=>row.id===support.id));
  assert.equal(await AuditLog.count({where:{action:'SUPPORT_UPDATED',entityId:String(support.id)}}),1);
  const deletionRequest={category:'DELETE_ACCOUNT',message:'Synthetic account deletion request'};
  const deletion=await api(base+'support',{token,headers:key(),body:deletionRequest,status:201});
  assert.equal((await api(base+'support',{token,headers:key(),body:deletionRequest,status:201})).id,deletion.id);
  assert.ok(!(await api(base+'admin/support',{token:access(operator)})).requests.some(row=>row.id===deletion.id));
  assert.ok((await api(base+'admin/support',{token:access(superuser)})).requests.some(row=>row.id===deletion.id));
  assert.equal((await User.findByPk(userId)).active,true);

  await notifyRide(ride);
  await Promise.all([notifyRide(ride),notifyRide(ride)]);
  const completions=await Notification.findAll({where:{userId,title:'Trip completed'}});
  assert.equal(completions.filter(item=>item.data.rideId===ride.id).length,1);
  const feed=await api('notifications?paged=true',{token});
  const note=feed.entries.find(row=>row.data?.rideId===ride.id);
  assert.ok(note&&feed.unread>0);
  const mark=(who,read,status=200)=>api('notifications/'+note.id+'/read',{token:who,method:'PATCH',body:{read},status});
  await mark(otherToken,true,404);
  await mark(token,true);
  assert.equal((await api('notifications?paged=true',{token})).unread,feed.unread-1);
  await mark(token,false);
  const pushToken='synthetic-phase08-fcm';
  await api('notifications/device',{token,body:{token:pushToken,platform:'android'}});
  const [[binding]]=await sequelize.query('SELECT session_id FROM customer_push_sessions WHERE token=:token',{replacements:{token:pushToken}});
  assert.equal(binding.session_id,jwt.decode(token).sid);
  assert.equal((await pushRecipients(userId,false)).some(row=>row.token===pushToken),false);
  assert.equal((await pushRecipients(userId,true)).some(row=>row.token===pushToken),true);

  const owner=await login('12025550166'), second=await login('12025550166');
  const challenge=await api(base+'mobile/request',{token:owner.token,body:{mobile:'+12025550167'},status:201});
  const oldCode=otpFor('12025550166'),newCode=otpFor('12025550167');
  assert.ok(oldCode&&newCode);
  const validate=(who,body,status)=>api(base+'mobile/verify',{token:who,body:{id:challenge.id,...body},status});
  await validate(second.token,{oldCode,newCode},422);
  await validate(owner.token,{oldCode,newCode:newCode==='123456'?'123457':'123456'},422);
  await validate(owner.token,{oldCode,newCode},204);
  await api(base+'profile',{token:owner.token,status:401});
  await api(base+'profile',{token:second.token,status:401});
  assert.equal((await login('+12025550167')).user.id,owner.user.id);
  await api('notifications/device',{token:reconnected.token,body:{token:pushToken,platform:'android'}});
  await api('auth/logout',{token:reconnected.token,body:{},status:204});
  assert.equal((await pushRecipients(userId,true)).some(row=>row.token===pushToken),false);
  await api(base+'profile',{token:reconnected.token,status:401});
  console.log('PASS account profile and mobile ownership, session revocation, synced favorites, paged bookings, restricted share page, support isolation, and notification history');
}
