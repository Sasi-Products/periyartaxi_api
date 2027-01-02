import { registrationOnlyUser } from '../services/registrationToastPolicy.js';
import { Branch, Ride, User } from '../models/index.js';
import { wrap, fail, positive } from '../utils/http.js';
import { branchGuard } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { atomic, requestKey, auditedReason } from '../services/walletLedger.js';
import { program, enabled, balance, earnings, visibleOffers, rows, query, one, json, couponCode, adjustPoints } from '../services/rewards.js';
import { VEHICLE_CATEGORIES } from '../utils/vehicleCategories.js';

const services=['LOCAL','LOCAL_PACKAGE','OUTSTATION','DRIVER_RENT','VALET'];
const categories=[...VEHICLE_CATEGORIES,'MANUAL','AUTOMATIC','LUXURY'];
const list=(value,allowed)=>{
  if(!Array.isArray(value)||value.some(item=>!allowed.includes(item)))fail(400,'Invalid eligibility list');
  return [...new Set(value)];
};
const int=(value,min,max)=>{
  if(!Number.isSafeInteger(value)||value<min||value>max)fail(400,'Promotion settings contain an invalid number');
  return value;
};
const date=value=>{
  if(typeof value!=='string'||!/(Z|[-+]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value)))fail(400,'Use a valid date and timezone');
  return new Date(value).toISOString();
};
const ledger=async(customer,before=4294967296)=>rows(`SELECT id,ride_id AS rideId,kind,points,expires_at AS expiresAt,created_at AS createdAt
 FROM reward_entries WHERE customer_id=:customer AND id < :before AND kind<>'DEBT_REPAY' ORDER BY id DESC LIMIT 101`,{customer,before});

export const customer=wrap(async(req,res)=>{
  const id=req.user.id;
  const before=req.query.before?positive(req.query.before):undefined;
  const [rules,points,completed,entries,offers]=await Promise.all([
    program(),balance(id),Ride.findAll({where:{customerId:id,status:'COMPLETED',paymentStatus:['PARTIAL','UNPAID']},attributes:['quote','finalFare']}),
    ledger(id,before),
    visibleOffers(id,{branchId:req.query.branchId?positive(req.query.branchId):null,service:req.query.service,vehicleType:req.query.vehicleType})
  ]);
  res.json({enabled:!registrationOnlyUser(req.user)&&enabled()&&rules.active,availablePoints:points.available,
    pendingPoints:completed.reduce((n,r)=>n+earnings(r,Number(r.finalFare||0)),0),
    rules,entries:entries.slice(0,100).map(row=>({...row,points:Number(row.points)})),nextBefore:entries.length>100?entries[99].id:null,offers});
});

export const settings=wrap(async(req,res)=>{
  if(req.user.role!=='SUPER_ADMIN')fail(403,'Super Admin required');
  const body=req.body;
  const config={active:body.active===true,services:list(body.services,services),
    earnPoints:int(body.earnPoints,0,1000),earnPerPaise:int(body.earnPerPaise,100,10000000),
    paisePerPoint:int(body.paisePerPoint,1,10000),minimumPoints:int(body.minimumPoints,1,10000),
    maxPoints:int(body.maxPoints,1,10000),expiryDays:int(body.expiryDays,1,3650)};
  if(config.minimumPoints>config.maxPoints)fail(400,'Minimum exceeds maximum');
  const before=await program();
  await query('INSERT INTO reward_program (id,config) VALUES (1,:value) ON DUPLICATE KEY UPDATE config=VALUES(config)',{value:JSON.stringify(config)});
  await audit(req,'REWARDS_SETTINGS','RewardProgram',1,before,config);
  res.json(config);
});
export const campaign=wrap(async(req,res)=>{
  if(req.user.role!=='SUPER_ADMIN')fail(403,'Super Admin required to manage offers');
  const previous=req.params.id?await one('SELECT * FROM offers WHERE id=:id',{id:positive(req.params.id)}):null;
  if(req.params.id&&!previous)fail(404,'Campaign unavailable');
  const branch=req.body.branchId?positive(req.body.branchId):null;
  if(req.user.role==='ADMIN'&&(!branch||(previous&&!previous.branch_id)))fail(403,'Super Admin required for global campaigns');
  branchGuard(req,branch);
  if(previous)branchGuard(req,previous.branch_id);
  if(branch&&!await Branch.findByPk(branch))fail(400,'Select a valid branch');
  const code=couponCode(req.body.code), body=req.body;
  const title=typeof body.title==='string'?body.title.trim():'';
  const description=typeof body.description==='string'?body.description.trim():'';
  if(!title||title.length>100||description.length>500||!['FIXED','PERCENT'].includes(body.type))fail(400,'Invalid campaign details');
  const cfg={title,description,type:body.type,
    value:int(body.value,1,body.type==='PERCENT'?10000:10000000),
    minFarePaise:int(body.minFarePaise,0,100000000),maxDiscountPaise:int(body.maxDiscountPaise,0,10000000),
    totalLimit:int(body.totalLimit,0,1000000),perCustomerLimit:int(body.perCustomerLimit,0,100000),
    startsAt:date(body.startsAt),endsAt:date(body.endsAt),firstRide:body.firstRide===true,firstRideCount:int(body.firstRideCount??0,0,100),
    stackCoupons:body.stackCoupons===true,stackRewards:body.stackRewards===true,
    services:list(body.services,services),vehicles:list(body.vehicles,categories),
    customerId:body.customerId?positive(body.customerId):null};
  if(cfg.firstRideCount){cfg.firstRide=false;cfg.stackCoupons=false;}
  if(cfg.startsAt>=cfg.endsAt)fail(400,'Campaign end must be after start');
  if(cfg.customerId){
    const user=await User.findByPk(cfg.customerId);
    if(!user||user.role!=='CUSTOMER')fail(400,'Customer unavailable');
    if(req.user.role==='ADMIN'&&!await Ride.count({where:{customerId:cfg.customerId,branchId:branch}}))
      fail(403,'Customer is outside this branch');
  }
  if(previous&&(previous.code!==code||previous.branch_id!==branch))
    fail(409,'Create a new campaign to change its code or branch');
  const active=body.active===true, value=JSON.stringify(cfg);
  let id=previous?.id;
  if(id)await query('UPDATE offers SET active=:active,config=:value WHERE id=:id',{id,active,value});
  else [id]=await query('INSERT INTO offers (code,branch_id,active,config) VALUES (:code,:branch,:active,:value)',{code,branch,active,value});
  await audit(req,'CAMPAIGN_SAVED','Offer',id,previous,{active,code,branch,...cfg});
  res.status(previous?200:201).json({id,code,branchId:branch,active,...cfg});
});
export const admin=wrap(async(req,res)=>{
  const branch=req.user.role==='ADMIN'?positive(req.user.branchId):null;
  const customer=req.query.customerId?positive(req.query.customerId):null;
  const before=req.query.before?positive(req.query.before):4294967296;
  const filters={branch,customer,before};
  const [rules,campaigns,entries,uses,totals]=await Promise.all([
    program(),
    rows('SELECT * FROM offers WHERE (:branch IS NULL OR branch_id=:branch) ORDER BY id DESC LIMIT 500',filters),
    rows(`SELECT id,customer_id AS customerId,branch_id AS branchId,ride_id AS rideId,kind,points,actor_id AS actorId,
      reason,expires_at AS expiresAt,created_at AS createdAt FROM reward_entries
      WHERE (:branch IS NULL OR branch_id=:branch) AND (:customer IS NULL OR customer_id=:customer) AND id < :before ORDER BY id DESC LIMIT 100`,filters),
    rows(`SELECT u.ride_id AS rideId,u.customer_id AS customerId,o.code,u.discount_paise AS discountPaise,u.status
      FROM offer_uses u JOIN offers o ON o.id=u.offer_id WHERE (:branch IS NULL OR u.branch_id=:branch)
      AND (:customer IS NULL OR u.customer_id=:customer) ORDER BY u.ride_id DESC LIMIT 100`,filters),
    one(`SELECT COALESCE(SUM(u.discount_paise),0) AS discountPaise,COUNT(*) AS applied
      FROM offer_uses u WHERE u.status='APPLIED' AND (:branch IS NULL OR u.branch_id=:branch) AND (:customer IS NULL OR u.customer_id=:customer)`,filters)
  ]);
  const redemption=await one(`SELECT COALESCE(SUM(-points),0) AS points
    FROM reward_entries WHERE kind IN ('REDEEM','RESTORE') AND (:branch IS NULL OR branch_id=:branch)
    AND (:customer IS NULL OR customer_id=:customer)`,filters);
  const userIds=[...new Set([...entries.flatMap(r=>[r.customerId,r.actorId]),...uses.map(r=>r.customerId)].filter(Boolean))];
  const people=userIds.length?await User.findAll({where:{id:userIds},attributes:['id','name'],raw:true}):[];
  const names=new Map(people.map(u=>[String(u.id),u.name]));
  const branches=await Branch.findAll({where:branch?{id:branch}:{},attributes:['id','name'],raw:true});
  const branchNames=new Map(branches.map(b=>[String(b.id),b.name]));
  for(const r of [...entries,...uses]){r.customerName=names.get(String(r.customerId))||null;if(r.actorId)r.actorName=names.get(String(r.actorId))||null;if(r.branchId)r.branchName=branchNames.get(String(r.branchId))||null;}
  res.json({rules,branches,campaigns:campaigns.map(row=>({id:row.id,branchId:row.branch_id,branchName:branchNames.get(String(row.branch_id))||null,code:row.code,active:Boolean(row.active),...json(row.config)})),
    entries,uses,totals:{...totals,redeemedPoints:Number(redemption.points)},nextBefore:entries.length===100?entries.at(-1).id:null,enabled:enabled()});
});
export const adjustment=wrap(async(req,res)=>{
  if(req.user.role!=='SUPER_ADMIN'||!enabled())fail(403,'Reward adjustments require enabled Super Admin access');
  const customer=positive(req.params.id);
  const user=await User.findByPk(customer);
  if(!user?.active||user.role!=='CUSTOMER')fail(404,'Customer unavailable');
  const points=int(req.body.points,-100000,100000);
  if(!points)fail(400,'Adjustment points cannot be zero');
  const rules=await program();
  if(!rules.active)fail(409,'Save and activate rewards rules first');
  const reason=auditedReason(req.body.reason), reference='adjust:'+customer+':'+requestKey(req.get('Idempotency-Key'));
  await atomic(t=>adjustPoints({customer,actor:req.user.id,points,reason,reference,days:rules.expiryDays},t));
  res.json({availablePoints:(await balance(customer)).available});
});
