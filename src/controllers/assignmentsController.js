import _pkg_sequelize from "sequelize";
import { sequelize, Assignment, Vehicle, User, DriverProfile, DriverShift, Ride } from "../models/index.js";
import { wrap, fail, positive } from "../utils/http.js";
import { branchGuard } from "../middleware/auth.js";
import { audit } from "../services/audit.js";
const {Op} = _pkg_sequelize;
export const list =wrap(async(req,res)=>{let where={};if(req.user.role==='DRIVER')where.driverId=req.user.id;else if(req.user.role==='ADMIN')where.branchId=req.user.branchId;else if(req.query.branchId)where.branchId=positive(req.query.branchId);if(req.query.vehicleId)where.vehicleId=positive(req.query.vehicleId);if(req.query.driverId&&req.user.role!=='DRIVER')where.driverId=positive(req.query.driverId);res.json(await Assignment.findAll({where,order:[['startsAt','DESC']],limit:500}))});
export const create =wrap(async(req,res)=>{const driverId=positive(req.body.driverId,'driver'),vehicleId=positive(req.body.vehicleId,'vehicle'),startsAt=new Date(),endsAt=null;
 const a=await sequelize.transaction(async transaction=>{
 const d=await User.findByPk(driverId,{transaction,lock:transaction.LOCK.UPDATE}),v=await Vehicle.findByPk(vehicleId,{transaction,lock:transaction.LOCK.UPDATE}),p=await DriverProfile.findOne({where:{userId:driverId},transaction});
 if(!d||!d.active||d.role!=='DRIVER'||!v||d.branchId!==v.branchId)fail(422,'Driver and vehicle must belong to the same branch');branchGuard(req,d.branchId);if(p?.verification!=='APPROVED'||!p.adminEnabled||v.verification!=='APPROVED'||!v.active)fail(422,'Driver and vehicle must be approved');
 if(await Ride.count({where:{status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']},[Op.or]:[{assignedDriverId:driverId},{vehicleId}]},transaction}))fail(409,'Finish active rides before reassigning');
 await Assignment.update({active:false,endsAt:startsAt},{where:{active:true,[Op.or]:[{driverId},{vehicleId}]},transaction});
 return Assignment.create({driverId,vehicleId,branchId:d.branchId,startsAt,endsAt},{transaction});});await audit(req,'ASSIGNMENT_CREATED','Assignment',a.id);res.status(201).json(a)});
export const disable =wrap(async(req,res)=>{const a=await Assignment.findByPk(positive(req.params.id));if(!a)fail(404,'Assignment not found');branchGuard(req,a.branchId);await sequelize.transaction(async transaction=>{const locked=await Assignment.findByPk(a.id,{transaction,lock:transaction.LOCK.UPDATE});if(!locked.active)return;if(await Ride.count({where:{status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']},[Op.or]:[{assignedDriverId:locked.driverId},{vehicleId:locked.vehicleId}]},transaction}))fail(409,'Finish active rides before disabling');await locked.update({active:false,endsAt:new Date()},{transaction});});await audit(req,'ASSIGNMENT_DISABLED','Assignment',a.id);res.json(a)});
