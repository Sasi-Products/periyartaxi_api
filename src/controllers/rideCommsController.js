import { QueryTypes } from 'sequelize';
import { Branch, Ride, sequelize } from '../models/index.js';
import { eligibleDrivers } from '../services/dispatch.js';
import { notify } from '../services/fcm.js';
import { emitUser } from '../services/socket.js';
import { positive, wrap, fail } from '../utils/http.js';
import { validPoint } from '../utils/geo.js';
import { aggregateTaxiAreas,nearestTaxiPreview } from '../services/nearbyTaxiAreas.js';
import { getRoute } from '../services/googleMaps.js';

const live = new Set(['ASSIGNED','ARRIVING','IN_PROGRESS']);
const fields = 'id, sender_id AS senderId, body, created_at AS createdAt, read_at AS readAt';
const select = (sql,replacements,transaction) => sequelize.query(sql,{type:QueryTypes.SELECT,replacements,transaction});

async function participants(req, transaction) {
  const ride = await Ride.findByPk(positive(req.params.id),transaction ? {transaction,lock:transaction.LOCK.UPDATE} : {});
  if (!ride || !ride.customerId || !ride.assignedDriverId ||
      !['CUSTOMER','DRIVER'].includes(req.user.role) ||
      (req.user.role==='CUSTOMER'?ride.customerId:ride.assignedDriverId)!==req.user.id)
    fail(404,'Ride conversation unavailable');
  return {ride, mine:req.user.id, peer:req.user.role==='CUSTOMER'?ride.assignedDriverId:ride.customerId};
}

export const nearby = wrap(async(req,res)=>{
  const branch = await Branch.findByPk(positive(req.query.branchId));
  if (!branch?.active) fail(404,'Branch unavailable');
  const point = {lat:Number(req.query.lat),lng:Number(req.query.lng)};
  if (!req.query.lat || !req.query.lng || !validPoint(point)) fail(400,'Pickup coordinates required');
  const pickup=point;
  const category = String(req.query.vehicleType || 'SEDAN');
  if (!/^[A-Z_]{2,32}$/.test(category)) fail(400,'Invalid vehicle category');
  const previews=process.env.NEARBY_TAXI_MARKERS_ENABLED==='true';
  const drivers = await eligibleDrivers({branchId:branch.id,pickup,service:'LOCAL',vehicleType:category,id:0},undefined,{previewPositions:previews||category==='ALL'});
  res.set('Cache-Control','private, no-store');
  // Nearest taxi is selected using the dispatch engine; publish only anonymous grid centres.
  const closest=previews?nearestTaxiPreview(drivers,point):null;
  const markers=previews?aggregateTaxiAreas(drivers):[];
  if(closest&&!markers.some(p=>p.lat===closest.point.lat&&p.lng===closest.point.lng))markers.unshift(closest.point);
  res.json({availability:drivers.length===0?'NONE':drivers.length<4?'LIMITED':'AVAILABLE',markers,nearest:closest});
});

// Read-only road geometry for legacy active bookings lacking the saved Google route.
export const roadRoute = wrap(async(req,res)=>{
  const ride=await Ride.findByPk(positive(req.params.id));
  if(!ride || Number(ride.customerId)!==Number(req.user.id) || !['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED','ARRIVING','IN_PROGRESS'].includes(ride.status))fail(404,'Ride unavailable');
  if(!validPoint(ride.pickup)||!validPoint(ride.dropoff))fail(422,'Pickup and destination required');
  const route=await getRoute(ride.pickup,ride.dropoff,(ride.stops||[]).map(s=>({lat:s.lat,lng:s.lng})));
  if(!route.overviewPolyline || route.routePoints.length<2)fail(503,'Road route unavailable','ROUTE_GEOMETRY_UNAVAILABLE');
  const current=await Ride.findByPk(ride.id);
  if(!current||Number(current.customerId)!==Number(req.user.id)||current.routeRevision!==ride.routeRevision||!['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED','ARRIVING','IN_PROGRESS'].includes(current.status))fail(409,'Booking changed; refresh');
  res.set('Cache-Control','private, no-store');
  res.json({overviewPolyline:route.overviewPolyline});
});

export const messages = wrap(async(req,res)=>{
  const {ride,mine,peer} = await participants(req);
  const pair = {ride:ride.id,mine,peer};
  const rows = await select(`SELECT ${fields} FROM ride_messages WHERE ride_id=:ride
    AND ((sender_id=:mine AND recipient_id=:peer) OR (sender_id=:peer AND recipient_id=:mine))
    AND id < :before ORDER BY id DESC LIMIT 50`,{...pair,before:req.query.before?positive(req.query.before):4294967296});
  const [count] = await select('SELECT COUNT(*) AS total FROM ride_messages WHERE ride_id=:ride AND sender_id=:peer AND recipient_id=:mine AND read_at IS NULL',pair);
  res.set('Cache-Control','private, no-store');
  res.json({messages:rows.reverse().map(row=>({...row,mine:row.senderId===mine})),unread:Number(count.total),writable:live.has(ride.status)});
});

export const send = wrap(async(req,res)=>{
  const {clientId} = req.body;
  const body = typeof req.body.body==='string'?req.body.body.trim():'';
  if (!body || body.length>1000 || typeof clientId!=='string' || !/^[A-Za-z0-9_-]{16,64}$/.test(clientId)) fail(400,'Provide a message and a valid request ID');
  const {row,mine,peer,rideId,created} = await sequelize.transaction(async transaction=>{
    const {ride,mine,peer} = await participants(req,transaction);
    const values = {ride:ride.id,mine,peer,clientId,body};
    const lookup = () => select(`SELECT ${fields}, recipient_id AS recipientId FROM ride_messages WHERE ride_id=:ride AND sender_id=:mine AND client_id=:clientId`,values,transaction);
    const [existing] = await lookup();
    if (existing) {
      if (existing.body!==body || existing.recipientId!==peer) fail(409,'Message request already used');
      return {row:existing,mine,peer,rideId:ride.id,created:false};
    }
    if (!live.has(ride.status)) fail(409,'Messaging is closed for this ride');
    await sequelize.query('INSERT INTO ride_messages (ride_id,sender_id,recipient_id,client_id,body) VALUES (:ride,:mine,:peer,:clientId,:body)',{replacements:values,transaction});
    const [row] = await lookup();
    return {row,mine,peer,rideId:ride.id,created:true};
  });
  if (created) {
    emitUser(peer,'ride.message',{rideId});
    notify(peer,'New ride message','Open the ride to read your message.',{rideId,type:'ride.message'})
      .catch(error=>console.error('Ride message notification failed',error.name));
  }
  const {recipientId,...data} = row;
  res.status(created?201:200).json({...data,mine:data.senderId===mine});
});

export const markRead = wrap(async(req,res)=>{
  const {ride,mine,peer} = await participants(req);
  await sequelize.query('UPDATE ride_messages SET read_at=CURRENT_TIMESTAMP() WHERE ride_id=:ride AND sender_id=:peer AND recipient_id=:mine AND id <= :id AND read_at IS NULL',
    {replacements:{ride:ride.id,mine,peer,id:positive(req.body.throughId)}});
  res.sendStatus(204);
});

export const retryDispatch = wrap(async(req,res)=>{
  const ride=await Ride.findByPk(positive(req.params.id));
  if (!ride || ride.customerId!==req.user.id) fail(404,'Ride unavailable');
  const {dispatch}=await import('../services/dispatch.js');
  await dispatch(ride.id,{retry:true});
  res.json({status:(await ride.reload()).status});
});

export const reportIssue = wrap(async(req,res)=>{
  const ride=await Ride.findByPk(positive(req.params.id));
  if (!ride || ride.customerId!==req.user.id || !['COMPLETED','CANCELLED'].includes(ride.status)) fail(404,'Ride unavailable');
  const message=typeof req.body.message==='string'?req.body.message.trim():'';
  if (message.length<8 || message.length>500) fail(400,'Describe the issue in 8 to 500 characters');
  const {RideEvent}=await import('../models/index.js');
  await RideEvent.create({rideId:ride.id,actorId:req.user.id,event:'CUSTOMER_REPORTED_ISSUE',message});
  res.status(201).json({reported:true});
});
