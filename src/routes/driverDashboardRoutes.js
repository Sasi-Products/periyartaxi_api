import {eligibility} from '../business/policy.js';
import { requireApprovedDriver } from '../middleware/driverApproval.js';
import {wallet,deposit,verifyDeposit,withdraw} from '../controllers/driverWalletController.js';
import express from 'express';
import Sequelize from 'sequelize';
import {auth,role} from '../middleware/auth.js';
import {Ride,RideDriver,RideOffer,Review,Payroll,DriverProfile} from '../models/index.js';
import {wrap,fail} from '../utils/http.js';
const {Op}=Sequelize;
const router=express.Router();
router.use(auth,role('DRIVER'),requireApprovedDriver,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()});
const rideFields=['id','service','status','pickupAddress','dropoffAddress','pickup','dropoff','distanceKm','durationMinutes','estimatedFare','finalFare','paymentStatus','createdAt','updatedAt','scheduledAt','startedAt','endedAt','vehicleType','routeRevision','cancelReason'];
router.get('/history',wrap(async(req,res)=>{
 const page=Number(req.query.page||1);if(!Number.isSafeInteger(page)||page<1||page>10000)fail(400,'Invalid page');
 const filter=String(req.query.filter||'ALL');if(!['ALL','COMPLETED','CANCELLED','ACTIVE','REJECTED'].includes(filter))fail(400,'Invalid filter');
 const driverId=req.user.id;
 const links=await RideDriver.findAll({where:{driverId,status:{[Op.ne]:'REMOVED'}},attributes:['rideId'],raw:true});
 const ids=[...new Set(links.map(x=>x.rideId))];
 if(filter==='REJECTED'){
 const offers=await RideOffer.findAndCountAll({where:{driverId,status:'REJECTED'},attributes:['id','rideId','status','createdAt'],order:[['id','DESC']],limit:30,offset:(page-1)*30});
 const rejectedIds=[...new Set(offers.rows.map(x=>x.rideId))];
 const rejectedRides=await Ride.findAll({where:{id:{[Op.in]:rejectedIds}},attributes:['id','service','pickupAddress','dropoffAddress','distanceKm','durationMinutes','estimatedFare'],raw:true});
 const byId=new Map(rejectedRides.map(x=>[String(x.id),x]));
 const items=offers.rows.map(offer=>{const ride=byId.get(String(offer.rideId));return {...(ride||{}),...offer.toJSON()};});
 return res.json({items,total:offers.count,page});
 }
 const where={id:{[Op.in]:ids}};if(filter==='ACTIVE')where.status={[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']};else if(filter!=='ALL')where.status=filter;
 // Booking IDs do not represent the time a ride actually finished.
 const activityOrder=filter==='COMPLETED'?Sequelize.literal('COALESCE(ended_at, updated_at, created_at)'):Sequelize.literal('COALESCE(updated_at, created_at)');
 const result=await Ride.findAndCountAll({where,attributes:rideFields,order:[[activityOrder,'DESC'],['id','DESC']],limit:30,offset:(page-1)*30});res.json({items:result.rows,total:result.count,page});
}));
router.get('/ratings',wrap(async(req,res)=>{
 const links=await RideDriver.findAll({where:{driverId:req.user.id,status:'COMPLETED'},attributes:['rideId'],raw:true});
 const where={rideId:{[Op.in]:[...new Set(links.map(x=>x.rideId))]}};
 const count=await Review.count({where});const average=count?Number(await Review.aggregate('rating','avg',{where})):null;
 const recent=await Review.findAll({where,attributes:['rideId','rating','comment','createdAt'],order:[['id','DESC']],limit:30});res.json({count,average,recent});
}));
router.get('/finance',wrap(async(req,res)=>{
 const profile=await DriverProfile.findOne({where:{userId:req.user.id}});
 if(profile?.businessModel!=='COMPANY')return res.json({items:[],...eligibility(profile?.businessModel),limited:false});
 const period=String(req.query.period||'');if(period&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))fail(400,'Use YYYY-MM');
 const where={userId:req.user.id};if(period){const start=new Date(period+'-01T00:00:00Z');const end=new Date(start);end.setUTCMonth(end.getUTCMonth()+1);where[Op.or]=[{period},{paidAt:{[Op.gte]:start,[Op.lt]:end}}];}
 const rows=await Payroll.findAll({where,attributes:['id','period','baseAmount','incentives','overtimeAmount','deductions','netAmount','status','paidAt','paymentMethod'],order:[['id','DESC']],limit:500});
 res.json({items:rows,...eligibility(profile?.businessModel),limited:rows.length===500});
}));
router.get('/wallet',wallet);
router.post('/wallet/deposit',deposit);
router.post('/wallet/deposit/verify',verifyDeposit);
router.post('/wallet/withdraw',withdraw);
export default router;
