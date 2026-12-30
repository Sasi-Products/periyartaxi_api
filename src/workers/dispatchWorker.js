import _pkg_sequelize from "sequelize";
import { Ride, RideOffer } from "../models/index.js";
import { dispatch,automaticDispatchCutoff } from "../services/dispatch.js";
const {Op} = _pkg_sequelize;
let active=false,cursor=0;
async function cycle(){if(active)return;active=true;try{
 const expired=await RideOffer.findAll({where:{status:'PENDING',expiresAt:{[Op.lte]:new Date()}},limit:100});for(const o of expired)await RideOffer.update({status:'EXPIRED'},{where:{id:o.id,status:'PENDING',expiresAt:{[Op.lte]:new Date()}}});
 const rides=await Ride.findAll({where:{id:{[Op.gt]:cursor},[Op.or]:[{status:{[Op.in]:['REQUESTED','SEARCHING','OFFERED','NO_DRIVER']}},{status:'ASSIGNED',requiredDrivers:{[Op.gt]:1}}],scheduledAt:{[Op.between]:[automaticDispatchCutoff(),new Date(Date.now()+15*60_000)]}},order:[['id','ASC']],limit:100});
 cursor=rides.length===100?rides[rides.length-1].id:0;
 for(const ride of rides){try{await dispatch(ride.id)}catch(e){console.error('Dispatch:',e.message)}}
 }catch(e){console.error('Dispatch worker:',e.message)}finally{active=false}}
function start(){setInterval(cycle,15000).unref();cycle()}
export { start };
