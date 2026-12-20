import {t} from '../utils/i18n.js';
import fs from 'node:fs';
import admin from 'firebase-admin';
import {QueryTypes} from 'sequelize';
import {Notification,FcmDevice,User,sequelize} from '../models/index.js';

const path=process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
if(process.env.NODE_ENV!=='test'&&path&&fs.existsSync(path)&&!admin.apps.length){
  try{admin.initializeApp({credential:admin.credential.cert(JSON.parse(fs.readFileSync(path,'utf8')))})}
  catch(error){console.error('Firebase disabled:',error.name)}
}

export async function pushRecipients(userId,offer){
  return sequelize.query(`SELECT d.token,p.session_id AS sessionId,u.role
    FROM fcm_devices d JOIN users u ON u.id=d.user_id AND u.active=TRUE
    LEFT JOIN customer_account_preferences pref ON pref.user_id=u.id
    LEFT JOIN customer_push_sessions p ON p.token=d.token COLLATE utf8mb4_general_ci
    LEFT JOIN customer_sessions cs ON cs.id=p.session_id AND cs.user_id=u.id AND cs.version=u.token_version
      AND cs.revoked_at IS NULL AND cs.expires_at>CURRENT_TIMESTAMP
    WHERE d.user_id=:userId AND (u.role<>'CUSTOMER' OR (cs.id IS NOT NULL
      AND IF(:offer,COALESCE(pref.offers_push,FALSE),COALESCE(pref.ride_push,TRUE))))`,
    {type:QueryTypes.SELECT,replacements:{userId,offer}});
}

async function notify(userId,title,body,data={},eventKey){
  const notification=await sequelize.transaction(async transaction=>{
    if(eventKey){
      await User.findByPk(userId,{transaction,lock:transaction.LOCK.UPDATE});
      const markers=await sequelize.query('SELECT event_key FROM customer_notification_events WHERE user_id=:userId AND event_key=:eventKey',
        {replacements:{userId,eventKey},type:QueryTypes.SELECT,transaction});
      if(markers.length)return null;
      await sequelize.query('INSERT INTO customer_notification_events (user_id,event_key) VALUES (:userId,:eventKey)',
        {replacements:{userId,eventKey},transaction});
    }
    return Notification.create({userId,title,body,data},{transaction});
  });
  if(!notification||!admin.apps.length)return;
  const messages=await pushRecipients(userId,data.type==='offer');
  const payload=Object.fromEntries(Object.entries(data).map(([key,value])=>[key,String(value)]));
  try{
    const outgoing=messages.map(device=>device.role==='CUSTOMER' ? {
      token:device.token,android:{priority:'high',ttl:300000},
      data:{...payload,title,body,accountId:String(userId),sessionId:device.sessionId,notificationId:String(notification.id)}
    } : {token:device.token,notification:{title,body},data:payload});
    for(let offset=0;offset<outgoing.length;offset+=500){
      const batch=outgoing.slice(offset,offset+500);
      const result=await admin.messaging().sendEach(batch);
      await Promise.all(result.responses.flatMap((entry,index)=>entry.error?.code==='messaging/registration-token-not-registered'?
        [FcmDevice.destroy({where:{token:batch[index].token,userId}})]:[]));
    }
  }catch(error){console.error('FCM send failed:',error.name)}
}

export async function notifyLocalized(userId,key,data={},eventKey){
 try{const user=await User.findByPk(userId,{attributes:['preferredLanguage','active']});if(!user?.active)return;const lang=user.preferredLanguage;await notify(userId,t(lang,key),t(lang,'RIDE_DETAILS'),{...data,messageKey:key},eventKey);}catch(error){console.error('Localized notification unavailable:',error.name);}
}
const rideTitles={ASSIGNED:'RIDE_ACCEPTED',ARRIVING:'DRIVER_ARRIVED',IN_PROGRESS:'TRIP_STARTED',COMPLETED:'TRIP_COMPLETED',CANCELLED:'RIDE_CANCELLED'};
function notifyRide(ride){const key=rideTitles[ride.status];if(!ride.customerId||!key)return;return notifyLocalized(ride.customerId,key,{rideId:ride.id,type:'ride.status'},'ride:'+ride.id+':'+ride.status);}
export {notify,notifyRide};
