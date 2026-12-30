import { Op } from 'sequelize';
import { Notification, FcmDevice, SavedPlace, Review, Ride, AuditLog, User, sequelize } from "../models/index.js";
import { wrap, positive, fail, num } from "../utils/http.js";
import { placeId } from "../services/googlePlaces.js";
import { scopedCustomer } from "../services/customerAccess.js";
import { notify } from "../services/fcm.js";

export const list=wrap(async(req,res)=>{
  const where={userId:req.user.id};
  if(req.query.before)where.id={[Op.lt]:positive(req.query.before)};
  if(req.query.paged!=='true')return res.json(await Notification.findAll({where,order:[['id','DESC']],limit:100}));
  const [entries,unread]=await Promise.all([
    Notification.findAll({where,order:[['id','DESC']],limit:31}),
    Notification.count({where:{userId:req.user.id,readAt:null}})
  ]);
  res.set('Cache-Control','private, no-store');
  res.json({entries:entries.slice(0,30),unread,nextBefore:entries.length>30?entries[29].id:null});
});
export const read=wrap(async(req,res)=>{
  const notification=await Notification.findOne({where:{id:positive(req.params.id),userId:req.user.id}});
  if(!notification)fail(404,'Notification not found');
  if(req.body?.read!==undefined&&typeof req.body.read!=='boolean')fail(400,'Select read or unread');
  await notification.update({readAt:req.body?.read===false?null:new Date()});
  res.json(notification);
});
export const registerDevice=wrap(async(req,res)=>{
  const token=req.body.token, platform=String(req.body.platform||'web').toLowerCase();
  if(typeof token!=='string'||!token.trim()||token.length>512||!['android','ios','web'].includes(platform))
    fail(400,'Valid FCM token and platform required');
  if(req.user.role==='CUSTOMER'&&!req.sessionId)fail(409,'Sign in again to register notifications');
  await sequelize.transaction(async t=>{
    await FcmDevice.upsert({token,platform,userId:req.user.id},{transaction:t});
    if(req.sessionId){
      await sequelize.query('DELETE FROM customer_push_sessions WHERE session_id=:session AND token<> :token',
        {replacements:{session:req.sessionId,token},transaction:t});
      await sequelize.query(`INSERT INTO customer_push_sessions (token,session_id) VALUES (:token,:session)
        ON DUPLICATE KEY UPDATE session_id=VALUES(session_id)`,{replacements:{session:req.sessionId,token},transaction:t});
    }
  });
  res.json({ok:true});
});
export const send=wrap(async(req,res)=>{
  const userId=positive(req.body.userId);
  const user=await User.findByPk(userId);
  if(!user?.active)fail(404,'Recipient unavailable');
  if(req.user.role==='ADMIN'){
    if(!req.user.branchId)fail(404,'Recipient unavailable');
    if(user.role==='CUSTOMER')await scopedCustomer(req,user.id);
    else if(user.branchId!==req.user.branchId)fail(404,'Recipient unavailable');
  }
  const data={type:req.body.data?.type==='offer'?'offer':'announcement'};
  await notify(userId,String(req.body.title||'Periyar Taxi').slice(0,180),String(req.body.body||'').slice(0,1000),data);
  res.json({sent:true});
});
export const places =wrap(async(req,res)=>{
  const where={userId:req.user.id,...(req.query.includeGoogleIds==='true' ? {} : {placeId:null})};
  res.json(await SavedPlace.findAll({where,order:[['id','DESC']],limit:100}));
});
function savedPlace(body) {
  const label=String(body.label||'Favorite').trim().slice(0,100)||'Favorite';
  const reserved=['Home','Work'].find(value=>value.toLowerCase()===label.toLowerCase());
  if(body.placeId!=null)return {label:reserved||label,placeId:placeId(body.placeId),address:'',lat:null,lng:null};
  const {lat,lng}=body;
  if(lat==null||lng==null||lat===''||lng===''||!Number.isFinite(Number(lat))||Math.abs(Number(lat))>90||
    !Number.isFinite(Number(lng))||Math.abs(Number(lng))>180)fail(400,'Valid coordinates required');
  return {label:reserved||label,placeId:null,address:String(body.address||'').slice(0,1000),lat:Number(lat),lng:Number(lng)};
}
async function savePlace(req,id){
  const userId=req.user.id, place=savedPlace(req.body);
  return sequelize.transaction(async t=>{
    await User.findByPk(userId,{transaction:t,lock:t.LOCK.UPDATE});
    const owned=await SavedPlace.findAll({where:{userId},order:[['id','DESC']],transaction:t,lock:t.LOCK.UPDATE});
    const slot=['Home','Work'].includes(place.label)?owned.find(row=>row.label.toLowerCase()===place.label.toLowerCase()):null;
    const existing=id?owned.find(row=>row.id===id):slot||owned.find(row=>row.label===place.label&&place.placeId&&row.placeId===place.placeId);
    if(id&&!existing)fail(404,'Favorite not found');
    if(slot&&existing&&slot.id!==existing.id)fail(409,'Edit this saved address from its own slot');
    if(existing)return {record:await existing.update(place,{transaction:t}),created:false};
    if(owned.length>=100)fail(422,'Remove a saved address before adding another');
    return {record:await SavedPlace.create({...place,userId},{transaction:t}),created:true};
  });
}
export const addPlace=wrap(async(req,res)=>{
  const result=await savePlace(req);
  res.status(result.created?201:200).json(result.record);
});
export const editPlace=wrap(async(req,res)=>res.json((await savePlace(req,positive(req.params.id))).record));
export const deletePlace =wrap(async(req,res)=>{const deleted=await SavedPlace.destroy({where:{id:positive(req.params.id),userId:req.user.id}});if(!deleted)fail(404,'Favorite not found');res.json({success:true})});
export const review =wrap(async(req,res)=>{const ride=await Ride.findOne({where:{id:positive(req.params.id),customerId:req.user.id,status:'COMPLETED'}});if(!ride)fail(404,'Completed trip not found');const rating=num(req.body.rating,'rating',1);if(!Number.isInteger(rating)||rating>5)fail(400,'Rating must be 1–5');const [r,created]=await Review.findOrCreate({where:{rideId:ride.id},defaults:{customerId:req.user.id,rating,comment:String(req.body.comment||'').slice(0,2000)}});if(!created)fail(409,'Already reviewed');res.status(201).json(r)});
export const audit =wrap(async(req,res)=>{const where=req.user.role==='ADMIN'?{actorId:req.user.id}:{};res.json(await AuditLog.findAll({where,order:[['id','DESC']],limit:200}))});
