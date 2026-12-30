import Sequelize from 'sequelize';
import {sequelize} from '../models/index.js';
import {dateRange} from '../corporate/policy.js';
import {wrap,fail,positive} from '../utils/http.js';
import {hasPermission} from '../middleware/auth.js';
const {QueryTypes}=Sequelize;
const day=ms=>new Date(ms).toISOString().slice(0,10);
const today=()=>day(Date.now()+19800000);
export function dashboardRange(query,now=today()){
 const from=query.from||now.slice(0,8)+'01',to=query.to||now;
 const d=dateRange(from,to),days=(Date.parse(d.next)-Date.parse(from))/86400000;
 return {...d,days,previousFrom:day(Date.parse(from)-days*86400000),previousTo:from};
}
export function dashboardScope(user,requested){
 if(user.role==='ADMIN'){if(!user.branchId)fail(403,'Branch required');return positive(user.branchId,'branch')}
 return requested?positive(requested,'branch'):null;
}
const read=(sql,replacements)=>sequelize.query(sql,{replacements,type:QueryTypes.SELECT});
const num=v=>Number(v||0);
const normalize=row=>Object.fromEntries(Object.entries(row||{}).map(([k,v])=>[k,num(v)]));
const range=(alias)=>alias+'.created_at >= :from AND '+alias+'.created_at < :next';
const filter=(alias,branch)=>branch?' AND '+alias+'.branch_id = :branch':'';
const summarySql=(branch)=>`SELECT COUNT(*) AS bookings, COUNT(DISTINCT customer_id) AS riders, COUNT(DISTINCT assigned_driver_id) AS engagedDrivers, COALESCE(SUM(status='COMPLETED'),0) AS completed, COALESCE(SUM(status='CANCELLED'),0) AS cancelled, COALESCE(SUM(CASE WHEN status='COMPLETED' THEN final_fare ELSE 0 END),0) AS grossFare, COALESCE(SUM(status='COMPLETED' AND final_fare IS NULL),0) AS missingFare FROM rides r WHERE ${range('r')}${filter('r',branch)}`;
export const overview=wrap(async(req,res)=>{
 const d=dashboardRange(req.query),branch=dashboardScope(req.user,req.query.branchId),p={from:d.from,next:d.next,branch};
 const canTrips=hasPermission(req.user,'trips.view'),canDrivers=hasPermission(req.user,'drivers.manage')||hasPermission(req.user,'hr.view')||hasPermission(req.user,'analytics.view');
 const grain=d.days>62?'week':'day',group=grain==='week'?'DATE_SUB(DATE(r.created_at), INTERVAL WEEKDAY(r.created_at) DAY)':'DATE(r.created_at)';
 const [current,previous,series,statuses,pickups,drivers,recent,live]=await Promise.all([
 read(summarySql(branch),p),
 read(summarySql(branch),{...p,from:d.previousFrom,next:d.previousTo}),
 read(`SELECT CAST(${group} AS CHAR) AS day, COUNT(*) AS bookings, COUNT(DISTINCT customer_id) AS riders, COUNT(DISTINCT assigned_driver_id) AS drivers, COALESCE(SUM(status='COMPLETED'),0) AS completed, COALESCE(SUM(CASE WHEN status='COMPLETED' THEN final_fare ELSE 0 END),0) AS grossFare FROM rides r WHERE ${range('r')}${filter('r',branch)} GROUP BY ${group} ORDER BY ${group}`,p),
 read(`SELECT status, COUNT(*) AS count FROM rides r WHERE ${range('r')}${filter('r',branch)} GROUP BY status`,p),
 canTrips?read(`SELECT TRIM(pickup_address) AS address,COUNT(*) AS count FROM rides r WHERE ${range('r')}${filter('r',branch)} AND pickup_address IS NOT NULL AND TRIM(pickup_address)<>'' GROUP BY TRIM(pickup_address) ORDER BY count DESC,address LIMIT 5`,p):Promise.resolve([]),
 canDrivers?read(`SELECT u.id,u.name,COUNT(*) AS trips, COALESCE(SUM(r.status='COMPLETED'),0) AS completed, AVG(rv.rating) AS rating, COALESCE(SUM(CASE WHEN r.status='COMPLETED' THEN r.final_fare ELSE 0 END),0) AS grossFare FROM rides r JOIN users u ON u.id=r.assigned_driver_id LEFT JOIN reviews rv ON rv.ride_id=r.id WHERE ${range('r')}${filter('r',branch)} GROUP BY u.id,u.name ORDER BY completed DESC,trips DESC,u.id LIMIT 7`,p):Promise.resolve([]),
 canTrips?read(`SELECT r.id,COALESCE(NULLIF(r.guest_name,''),u.name,'Guest passenger') AS passenger,r.pickup_address AS pickup,r.dropoff_address AS dropoff,r.status,r.payment_status AS paymentStatus,r.final_fare AS finalFare,r.estimated_fare AS estimatedFare,r.created_at AS createdAt FROM rides r LEFT JOIN users u ON u.id=r.customer_id WHERE ${range('r')}${filter('r',branch)} ORDER BY r.created_at DESC,r.id DESC LIMIT 7`,p):Promise.resolve([]),
 read(`SELECT COUNT(*) AS activeTrips FROM rides r WHERE r.status IN ('ASSIGNED','ARRIVING','IN_PROGRESS')${filter('r',branch)}`,p)
 ]);
 res.set('Cache-Control','private, no-store');res.json({period:{from:d.from,to:d.to,previousFrom:d.previousFrom,previousTo:day(Date.parse(d.previousTo)-86400000),grain},current:normalize(current[0]),previous:normalize(previous[0]),series:series.map(x=>({...normalize({...x,day:0}),day:x.day})),statuses,pickups,drivers,recent,activeTrips:num(live[0]?.activeTrips),canTrips,canDrivers});
});
export const live=wrap(async(req,res)=>{
 const branch=dashboardScope(req.user,req.query.branchId),p={branch,cutoff:new Date(Date.now()-Math.max(1,Number(process.env.LOCATION_STALE_SECONDS)||120)*1000),now:new Date()};
 // Active drivers only. Valid manual positions take precedence over phone positions.
 const rows=await read(`SELECT u.id AS driverId,u.name,CASE WHEN m.driver_id IS NOT NULL THEN m.lat ELSE g.lat END AS lat,CASE WHEN m.driver_id IS NOT NULL THEN m.lng ELSE g.lng END AS lng,CASE WHEN m.driver_id IS NOT NULL THEN 'MANUAL' ELSE 'GPS' END AS source FROM users u JOIN driver_profiles dp ON dp.user_id=u.id LEFT JOIN manual_driver_positions m ON m.driver_id=u.id AND m.branch_id=u.branch_id AND m.expires_at > :now LEFT JOIN driver_locations g ON g.driver_id=u.id AND g.branch_id=u.branch_id AND g.reported_at >= :cutoff WHERE u.role='DRIVER' AND u.active=1 AND dp.available=1 AND dp.admin_enabled=1 AND dp.verification='APPROVED' AND (m.driver_id IS NOT NULL OR g.driver_id IS NOT NULL)${filter('u',branch)} ORDER BY u.id LIMIT 1001`,p);
 res.set('Cache-Control','private, no-store');res.json({markers:rows.slice(0,1000).filter(x=>Number.isFinite(Number(x.lat))&&Number.isFinite(Number(x.lng))&&Math.abs(Number(x.lat))<=90&&Math.abs(Number(x.lng))<=180),limited:rows.length>1000});
});
