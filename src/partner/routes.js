import crypto from 'node:crypto';
import {sendSms} from '../services/sms.js';
import express from 'express';
import multer from 'multer';
import {VEHICLE_MEDIA,storeVehicleMedia,deleteVehicleMedia,sendVehicleMedia} from '../services/vehicleFiles.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import {Op} from 'sequelize';
import {sequelize as db,AttachedVehicleOwner as Owner,Branch,Vehicle,DriverProfile,User,Ride,VerifiedUpiDestination,UpiReferenceClaim,AuditLog} from '../models/index.js';
import {auth,adminOnly,branchGuard} from '../middleware/auth.js';
import {fail,wrap,positive} from '../utils/http.js';
import {parsePaise,formatPaise} from './money.js';
import {balance,entry,lockOwner} from './ledger.js';
const r=express.Router();
r.use((_q,res,next)=>{res.set('Cache-Control','private, no-store');next()});
const {PartnerAccount:Account,PartnerTopup:Topup,PartnerWalletEntry:Entry,PartnerVehicleApplication:Application}=db.models;
const text=(v,max,min=0)=>{const x=String(v??'').trim();if(x.length<min||x.length>max)fail(400,'Invalid field length');return x;};
const secret=()=>{const s=process.env.PARTNER_JWT_SECRET;if(!s||s.length<32||s===process.env.JWT_SECRET)fail(503,'Partner authentication not configured');return s;};
const admin=[auth,adminOnly('owners.manage')];
const moneyAdmin=[auth,adminOnly('payments.manage')];
async function scoped(req,id,transaction){const o=transaction?await lockOwner(id,transaction):await Owner.findByPk(id);if(!o)fail(404,'Partner not found');branchGuard(req,o.branchId);return o;}
async function audit(req,ownerId,action,after,transaction){await AuditLog.create({actorId:req.user.id,action,entity:'AttachedVehicleOwner',entityId:String(ownerId),after,ip:req.ip},{transaction});}
const partner=wrap(async(req,_res,next)=>{
 let token;try{token=jwt.verify(/^Bearer (.+)$/i.exec(req.headers.authorization||'')?.[1]||'',secret(),{algorithms:['HS256'],audience:'periyar-partner',issuer:'periyar-taxi'});}catch{fail(401,'Sign in to your partner account');}
 if(token.kind!=='PARTNER')fail(401,'Invalid partner session');
 const a=await Account.findByPk(token.sub),o=await Owner.findByPk(token.sub);
 if(!a?.active||!o?.active||a.version!==token.ver)fail(401,'Partner account unavailable. Contact the office.');req.owner=o;next();
});
r.get('/otp/health',(_req,res)=>res.json({status:'ok',registration:'public-otp-v2',request:'/api/partner/otp/request',verify:'/api/partner/otp/verify'}));
const otpLimit=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false});
const mobileOf=v=>{const m=String(v||'').trim().replace(/^\+91|^91(?=\d{10}$)/,'');if(!/^[6-9]\d{9}$/.test(m))fail(400,'Enter a valid mobile number');return m;};
const hashOtp=(m,code)=>crypto.createHmac('sha256',secret()).update('partner:'+m+':'+code).digest('hex');
r.post('/otp/request',otpLimit,wrap(async(req,res)=>{
 const m=mobileOf(req.body.mobile),code=String(crypto.randomInt(100000,1000000)),hash=hashOtp(m,code);
 await db.transaction(async t=>{
  await db.query('INSERT IGNORE INTO partner_public_otps (mobile,code_hash,issued_at,expires_at,attempts) VALUES (:m,:hash,DATE_SUB(NOW(),INTERVAL 61 SECOND),NOW(),0)',{replacements:{m,hash},transaction:t});
  const [rows]=await db.query('SELECT issued_at FROM partner_public_otps WHERE mobile=:m FOR UPDATE',{replacements:{m},transaction:t});
  if(Date.now()-new Date(rows[0].issued_at).getTime()<60000)fail(429,'Wait 60 seconds');
  await db.query('UPDATE partner_public_otps SET code_hash=:hash,issued_at=NOW(),expires_at=DATE_ADD(NOW(),INTERVAL 5 MINUTE),attempts=0 WHERE mobile=:m',{replacements:{m,hash},transaction:t});
 });
 try{console.info('[PARTNER OTP] requesting SMS',{mobile:'******'+m.slice(-4)});await sendSms(m,code);}catch(error){await db.query('DELETE FROM partner_public_otps WHERE mobile=:m AND code_hash=:hash',{replacements:{m,hash}});console.error('[PARTNER OTP] SMS failed',error.message);fail(503,'SMS delivery unavailable');}
 res.json({message:'OTP sent',expiresInSeconds:300});
}));
r.post('/otp/verify',otpLimit,wrap(async(req,res)=>{
 const m=mobileOf(req.body.mobile),code=String(req.body.otp||'');if(!/^\d{6}$/.test(code))fail(400,'Enter six digits');
 const result=await db.transaction(async t=>{
  const [rows]=await db.query('SELECT * FROM partner_public_otps WHERE mobile=:m AND expires_at>NOW() FOR UPDATE',{replacements:{m},transaction:t});const row=rows[0];if(!row||row.attempts>=5)return null;
  await db.query('UPDATE partner_public_otps SET attempts=attempts+1 WHERE mobile=:m',{replacements:{m},transaction:t});
  if(!crypto.timingSafeEqual(Buffer.from(row.code_hash,'hex'),Buffer.from(hashOtp(m,code),'hex')))return null;
  const owners=await Owner.findAll({where:{mobile:{[Op.in]:[m,'+91'+m,'91'+m]}},limit:2,transaction:t,lock:t.LOCK.UPDATE});
  if(owners.length>1)fail(409,'Duplicate partner accounts. Contact support');let o=owners[0];
  if(o&&!o.active)fail(403,'Partner account disabled');
  if(!o){const branch=await Branch.findOne({where:{name:process.env.DEFAULT_BRANCH_NAME||'Erode',active:true},transaction:t});if(!branch)fail(503,'Default branch unavailable');o=await Owner.create({name:'New Partner',mobile:m,branchId:branch.id,active:true},{transaction:t});}
  let a=await Account.findByPk(o.id,{transaction:t,lock:t.LOCK.UPDATE});if(a&&!a.active)fail(403,'Partner access disabled');
  if(!a)a=await Account.create({ownerId:o.id,passwordHash:await bcrypt.hash(crypto.randomBytes(32).toString('hex'),12),active:true},{transaction:t});
  await db.query('DELETE FROM partner_public_otps WHERE mobile=:m',{replacements:{m},transaction:t});return {o,a};
 });if(!result)fail(401,'Invalid or expired OTP');res.json({token:jwt.sign({kind:'PARTNER',ver:result.a.version},secret(),{algorithm:'HS256',audience:'periyar-partner',issuer:'periyar-taxi',subject:String(result.o.id),expiresIn:'8h'}),name:result.o.name});
}));
r.put('/admin/:id/account',...admin,wrap(async(req,res)=>{const id=positive(req.params.id);await db.transaction(async t=>{const o=await scoped(req,id,t);mobileOf(o.mobile);const a=await Account.findByPk(id,{transaction:t,lock:t.LOCK.UPDATE});const passwordHash=await bcrypt.hash(crypto.randomBytes(32).toString('hex'),12);if(a)await a.update({passwordHash,active:true,version:a.version+1},{transaction:t});else await Account.create({ownerId:id,passwordHash},{transaction:t});await audit(req,id,'PARTNER_OTP_ACCESS_ENABLED',{},t);});res.json({ok:true});}));
r.delete('/admin/:id/account',...admin,wrap(async(req,res)=>{const id=positive(req.params.id);await db.transaction(async t=>{await scoped(req,id,t);const a=await Account.findByPk(id,{transaction:t,lock:t.LOCK.UPDATE});if(a)await a.update({active:false,version:a.version+1},{transaction:t});await audit(req,id,'PARTNER_ACCESS_DISABLED',{},t);});res.json({ok:true});}));
function paging(req){const page=Math.min(100000,Math.max(1,parseInt(req.query.page)||1));return {page,limit:25,offset:(page-1)*25};}
const topupFields=['id','ownerId','amountPaise','method','reference','requestKey','status','note','decisionNote','decidedAt','createdAt'];
async function workspace(o,req){
 const {page,limit,offset}=paging(req),ownerId=o.id;
 const from=req.query.from,to=req.query.to;
 const dates={};for(const [value,op] of [[from,Op.gte],[to,Op.lt]]){if(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value)))fail(400,'Use YYYY-MM-DD');const d=new Date(value+'T00:00:00+05:30');if(op===Op.lt)d.setTime(d.getTime()+86400000);dates[op]=d;}}
 if(from&&to&&from>to)fail(400,'From date must not follow To date');
 const where={attachedOwnerId:ownerId,businessModel:'ATTACHED',status:'COMPLETED',...(from||to?{endedAt:dates}:{})};
 const vehicles=await Vehicle.findAll({where:{attachedOwnerId:ownerId},attributes:['id','registration','brand','name','type','fuelType','vehicleStatus','verification','insuranceExpiry','permitExpiry','fitnessExpiry','active','photos']});
 const profiles=await DriverProfile.findAll({where:{attachedOwnerId:ownerId},attributes:['userId','verification','available','licenseExpiry']});
 const rides=await Ride.findAndCountAll({where,attributes:['id','vehicleId','assignedDriverId','service','pickupAddress','dropoffAddress','distanceKm','durationMinutes','endedAt','finalFare','paymentStatus'],order:[['endedAt','DESC'],['id','DESC']],limit,offset});
 const ids=[...new Set([...profiles.map(p=>p.userId),...rides.rows.map(x=>x.assignedDriverId)].filter(Boolean))];
 const people=ids.length?await User.findAll({where:{id:ids},attributes:['id','name','mobile']}):[];
 const rideIds=rides.rows.map(x=>x.id);
 const commissions=rideIds.length?await Entry.findAll({where:{ownerId,rideId:rideIds,kind:'COMMISSION'}}):[];
 const rideVehicles=rides.rows.map(x=>x.vehicleId).filter(Boolean);const vehicleLabels=rideVehicles.length?await Vehicle.findAll({where:{id:rideVehicles},attributes:['id','registration']}):[];
 const gross=await Ride.sum('finalFare',{where})||0;
 const periodSql=(from?' AND r.ended_at >= :from':'')+(to?' AND r.ended_at < :to':'');
 const replacements={ownerId,...(from?{from:dates[Op.gte]}:{}),...(to?{to:dates[Op.lt]}:{})};
 const [collected]=await db.query("SELECT p.method, SUM(GREATEST(0, p.amount*100-COALESCE(p.refunded_paise,0))) AS paise FROM payments p JOIN rides r ON r.id=p.ride_id WHERE r.attached_owner_id=:ownerId AND r.business_model='ATTACHED' AND r.status='COMPLETED' AND p.status='SUCCESS'"+periodSql+" GROUP BY p.method",{replacements});
 const [commissionRows]=await db.query("SELECT COALESCE(-SUM(w.amount_paise),0) AS paise FROM partner_wallet_entries w JOIN rides r ON r.id=w.ride_id WHERE w.owner_id=:ownerId AND w.kind='COMMISSION'"+periodSql,{replacements});
 const collectedByMethod=Object.fromEntries(collected.map(p=>[p.method,Number(p.paise)/100]));
 const periodCommission=Number(commissionRows[0].paise)/100;
 const upi=await VerifiedUpiDestination.findOne({where:{driverId:null},order:[['createdAt','DESC'],['id','DESC']]});
 const account=await Account.findByPk(ownerId,{attributes:['active']});
 const [fleetRequests]=await db.query("SELECT id,kind,target_id AS targetId,status,decision_note AS decisionNote,created_at AS createdAt FROM partner_fleet_requests WHERE owner_id=:ownerId ORDER BY id DESC LIMIT 100",{replacements:{ownerId}});
 return {fleetRequests,partner:{id:ownerId,name:o.name,mobile:o.mobile},accountActive:!!account?.active,balance:await balance(ownerId),gross:String(gross),collectedByMethod,periodCommission,tripCount:rides.count,vehicles:vehicles.map(v=>{const {photos,...rest}=v.toJSON();return {...rest,photoKey:VEHICLE_MEDIA.photos.find(k=>typeof photos?.[k]==='string'&&photos[k])||''};}),drivers:profiles.map(p=>({...p.toJSON(),name:people.find(u=>u.id===p.userId)?.name||'Unavailable',mobile:people.find(u=>u.id===p.userId)?.mobile||''})),trips:rides.rows.map(x=>({...x.get({plain:true}),driverName:people.find(u=>u.id===x.assignedDriverId)?.name||'Unavailable',registration:vehicleLabels.find(v=>v.id===x.vehicleId)?.registration||'Unavailable',commission:commissions.find(c=>c.rideId===x.id)?formatPaise(-BigInt(commissions.find(c=>c.rideId===x.id).amountPaise)):null})),page,pageSize:limit,upi:upi?{address:upi.recipient,name:upi.recipientName}:null,ledger:await Entry.findAll({where:{ownerId},order:[['id','DESC']],limit,offset}),topups:await Topup.findAll({where:{ownerId},attributes:topupFields,order:[['id','DESC']],limit,offset}),applications:await Application.findAll({where:{ownerId},order:[['id','DESC']],limit,offset})};
}
r.get('/workspace',partner,wrap(async(req,res)=>res.json(await workspace(req.owner,req))));
r.get('/admin/:id/workspace',...admin,wrap(async(req,res)=>res.json(await workspace(await scoped(req,positive(req.params.id)),req))));
async function requestTopup(ownerId,body,t){
 const amount=parsePaise(body.amount);if(amount<=0n)fail(400,'Amount must be positive');
 const method=body.method;if(!['UPI','CASH'].includes(method))fail(400,'Choose online or cash');
 const reference=text(body.reference,60,5).toUpperCase(),requestKey=text(body.requestKey,64,16);
 if(!/^[A-Z0-9-]+$/.test(reference))fail(400,'Enter UTR or office receipt number (letters, digits or hyphen)');
 if(method==='UPI'&&(!/^\d{12}$/.test(reference)||!await VerifiedUpiDestination.findOne({where:{driverId:null},transaction:t})))fail(400,'Valid 12-digit UTR and configured company UPI required');
 await lockOwner(ownerId,t);
 let proofData=null;
 if(body.proofData){proofData=text(body.proofData,750000,20);if(!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(proofData))fail(400,'Choose a JPEG or PNG payment screenshot');const bytes=Buffer.from(proofData.split(',')[1],'base64');if(!(proofData.startsWith('data:image/png')?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216))fail(400,'Invalid image');}
 if(method==='UPI'&&!proofData)fail(400,'Payment screenshot required');
 const prior=await Topup.findOne({where:{requestKey},transaction:t});
 if(prior){if(prior.ownerId!==ownerId||BigInt(prior.amountPaise)!==amount||prior.method!==method||prior.reference!==method+':'+reference)fail(409,'Request key conflict');return prior;}
 return Topup.create({ownerId,amountPaise:String(amount),method,reference:method+':'+reference,requestKey,note:text(body.note,500),proofData},{transaction:t});
}
r.post('/topups',partner,wrap(async(req,res)=>res.status(201).json({id:(await db.transaction(t=>requestTopup(req.owner.id,req.body,t))).id})));
r.post('/admin/:id/topups',...moneyAdmin,wrap(async(req,res)=>{const id=positive(req.params.id);const row=await db.transaction(async t=>{await scoped(req,id,t);return requestTopup(id,req.body,t);});res.status(201).json(row);}));
r.get('/admin/:id/topups/:topupId/proof',...moneyAdmin,wrap(async(req,res)=>{const id=positive(req.params.id);await scoped(req,id);const row=await Topup.findOne({where:{id:positive(req.params.topupId),ownerId:id},attributes:['proofData']});if(!row)fail(404,'Top-up not found');res.json({proofData:row.proofData});}));
r.post('/admin/:id/topups/:topupId/decision',...moneyAdmin,wrap(async(req,res)=>{
 const id=positive(req.params.id),topupId=positive(req.params.topupId),decision=req.body.decision,note=text(req.body.note,500,5);
 if(!['APPROVED','REJECTED'].includes(decision))fail(400,'Choose approval or rejection');
 const row=await db.transaction(async t=>{await scoped(req,id,t);const x=await Topup.findOne({where:{id:topupId,ownerId:id},transaction:t,lock:t.LOCK.UPDATE});if(!x)fail(404,'Top-up not found');if(x.status===decision)return x;if(x.status!=='PENDING')fail(409,'Already reviewed');
 if(decision==='APPROVED'){
 if(x.method==='UPI')await db.query('SELECT id FROM business_configuration_lock WHERE id=1 FOR UPDATE',{transaction:t});
 if(x.method==='UPI'&&await UpiReferenceClaim.findByPk(x.reference.slice(4),{transaction:t}))fail(409,'UTR already used for a ride payment');
 await entry({ownerId:id,reference:'topup:'+x.id,kind:'TOPUP',amountPaise:x.amountPaise,note,actorId:req.user.id},t);}
 await x.update({status:decision,decisionNote:note,decidedBy:req.user.id,decidedAt:new Date()},{transaction:t});await audit(req,id,'PARTNER_TOPUP_'+decision,{topupId,reference:x.reference,amountPaise:x.amountPaise,note},t);return x;});res.json(row);
}));

const fullUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:20,fields:1,fieldSize:32768,parts:21}}).any();
const requiredFiles=[...VEHICLE_MEDIA.photos.map(k=>'photos.'+k),...['rc','insurance','permit','pollution'].map(k=>'documents.'+k)];
r.post('/applications/full',partner,rateLimit({windowMs:60000,limit:3}), (req,res,next)=>{
 const size=Number(req.headers['content-length']);if(!Number.isFinite(size)||size<=0||size>32*1024*1024)return res.status(413).json({error:'Upload must be under 30 MB total'});
 fullUpload(req,res,e=>e?res.status(400).json({error:'Invalid upload or file exceeds 5 MB'}):next());
},wrap(async(req,res)=>{
 let input;try{input=JSON.parse(req.body.details)}catch{fail(400,'Invalid application details')}
 if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'Invalid application');
 const registration=text(input.registration,30,6).toUpperCase().replace(/\s/g,'');if(!/^[A-Z0-9]{6,30}$/.test(registration))fail(400,'Invalid registration');
 const details={};
 for(const [k,max,min] of [['city',80,2],['type',40,2],['brand',80,2],['model',100,1],['fuel',40,2],['purchaseDate',10,10],['insuranceExpiry',10,10],['rcReference',100,3],['insuranceReference',100,3],['notes',500,0],['variant',80,0],['ownerName',120,2],['ownerMobile',10,10],['alternateMobile',15,0],['address',500,3],['ownerCity',80,0],['state',80,0],['pincode',10,0],['relation',80,0],['chassisLast6',6,0],['engineLast6',6,0],['insuranceProvider',100,0],...['registrationDate','pollutionExpiry','permitExpiry','fitnessExpiry','roadTaxExpiry','serviceDueDate'].map(k=>[k,10,0])])details[k]=text(input[k],max,min);
 if(!/^[6-9]\d{9}$/.test(details.ownerMobile))fail(400,'Invalid owner mobile');
 if(!['MINI','SEDAN','SUV','SUV_PLUS','TEMPO_TRAVELLER','COACH_VAN','MINI_BUS','BUS','URBANIA'].includes(details.type)||!['Petrol','Diesel','CNG','Petrol + CNG','Petrol + Electric','Electric','Hybrid'].includes(details.fuel))fail(400,'Invalid vehicle category or fuel');
 for(const k of ['purchaseDate','insuranceExpiry','registrationDate','pollutionExpiry','permitExpiry','fitnessExpiry','roadTaxExpiry','serviceDueDate'])if(details[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(details[k])||!Number.isFinite(Date.parse(details[k]))||new Date(details[k]).toISOString().slice(0,10)!==details[k]))fail(400,'Invalid '+k);
 for(const [k,min,max,integer] of [['modelYear',1980,new Date().getFullYear()+1,true],['seats',2,80,true],['odometerKm',0,100000000,false],['serviceDueKm',0,100000000,false]]){if(k==='serviceDueKm'&&!input[k])continue;const n=Number(input[k]);if(input[k]==null||input[k]===''||!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))fail(400,'Invalid '+k);details[k]=String(n);}
 const files=req.files||[], keys=files.map(f=>f.fieldname);if(new Set(keys).size!==keys.length||!requiredFiles.every(k=>keys.includes(k))||files.reduce((n,f)=>n+f.size,0)>30*1024*1024)fail(400,'Required documents missing, duplicate or total exceeds 30 MB');
 for(const key of keys){const [group,name,extra]=key.split('.');if(extra||!VEHICLE_MEDIA[group]?.includes(name))fail(400,'Invalid document slot');}
 const saved=[];let storageId;
 try{const row=await db.transaction(async t=>{await lockOwner(req.owner.id,t);if(await Vehicle.findOne({where:{registration},transaction:t})||await Application.findOne({where:{ownerId:req.owner.id,registration,status:'PENDING'},transaction:t}))fail(409,'Vehicle already registered or pending');const a=await Application.create({ownerId:req.owner.id,registration,details:{...details}},{transaction:t});storageId=-Number(a.id);for(const f of files){const [group,key]=f.fieldname.split('.');const filename=await storeVehicleMedia(storageId,group,key,f);saved.push(filename);details['file:'+f.fieldname]=filename;}await a.update({details:{...details}},{transaction:t});return a;});res.status(201).json({id:row.id});}catch(e){if(storageId)await Promise.all(saved.map(f=>deleteVehicleMedia(storageId,f)));throw e;}
}));
r.get('/admin/:id/applications/:applicationId/media/:group/:key',...admin,wrap(async(req,res)=>{const id=positive(req.params.id);await scoped(req,id);const a=await Application.findOne({where:{id:positive(req.params.applicationId),ownerId:id}});if(!a)fail(404,'Application not found');const {group,key}=req.params;if(!VEHICLE_MEDIA[group]?.includes(key))fail(404,'File not found');const details=typeof a.details==='string'?JSON.parse(a.details):a.details;await sendVehicleMedia(res,-Number(a.id),details['file:'+group+'.'+key]);}));

r.post('/applications',partner,wrap(async(req,res)=>{
 const registration=text(req.body.registration,30,6).toUpperCase().replace(/\s/g,'');if(!/^[A-Z0-9]+$/.test(registration))fail(400,'Invalid registration');
 const details={};for(const [k,max,min] of [['city',80,2],['type',40,2],['brand',80,2],['model',100,1],['fuel',40,2],['purchaseDate',10,10],['insuranceExpiry',10,10],['rcReference',100,3],['insuranceReference',100,3],['notes',500,0]])details[k]=text(req.body[k],max,min);
 for(const k of ['purchaseDate','insuranceExpiry'])if(!/^\d{4}-\d{2}-\d{2}$/.test(details[k])||!Number.isFinite(Date.parse(details[k]))||new Date(details[k]).toISOString().slice(0,10)!==details[k])fail(400,'Invalid '+k);
 const row=await db.transaction(async t=>{await lockOwner(req.owner.id,t);if(await Vehicle.findOne({where:{registration},transaction:t})||await Application.findOne({where:{ownerId:req.owner.id,registration,status:'PENDING'},transaction:t}))fail(409,'Vehicle already registered or pending');return Application.create({ownerId:req.owner.id,registration,details},{transaction:t});});res.status(201).json(row);
}));
r.post('/admin/:id/applications/:applicationId/decision',...admin,wrap(async(req,res)=>{
 const id=positive(req.params.id),decision=req.body.decision,note=text(req.body.note,500,5);if(!['APPROVED','REJECTED'].includes(decision))fail(400,'Invalid decision');
 const row=await db.transaction(async t=>{await scoped(req,id,t);const a=await Application.findOne({where:{id:positive(req.params.applicationId),ownerId:id},transaction:t,lock:t.LOCK.UPDATE});if(!a)fail(404,'Application not found');if(a.status===decision)return a;if(a.status!=='PENDING')fail(409,'Already reviewed');if(decision==='APPROVED'&&!await Vehicle.findOne({where:{attachedOwnerId:id,registration:a.registration,verification:'APPROVED'},transaction:t}))fail(409,'Register and verify vehicle in Fleet before approving application');await a.update({status:decision,decisionNote:note,decidedBy:req.user.id},{transaction:t});await audit(req,id,'PARTNER_APPLICATION_'+decision,{applicationId:a.id,note},t);return a;});res.json(row);
}));
const driverDocs=['photo','license','licenseBack','aadhaar','aadhaarBack','addressProof','policeVerification','medicalCertificate','experienceProof','qualificationProof','bankProof','signedAgreement'];
const fleetKinds=['DRIVER_ADD','DRIVER_EDIT','DRIVER_REMOVE','VEHICLE_EDIT','VEHICLE_REMOVE'];
const fleetFields=['name','mobile','email','bloodGroup','experienceYears','licenseNumber','licenseClasses','aadhaarLast4','languages','employmentType','line1','line2','city','district','state','pincode','temporaryAddress','emergencyName','emergencyMobile','emergencyRelation','referenceName','referenceMobile','dateOfBirth','joinedOn','licenseExpiry','brand','fuelType','insuranceExpiry','fitnessExpiry','permitExpiry','note'];
const storageIdFor=id=>-1000000000000-Number(id);
r.post('/fleet-requests',partner,rateLimit({windowMs:60000,limit:5}), (req,res,next)=>{if(Number(req.headers['content-length'])>32*1024*1024)return res.status(413).json({error:'Upload too large'});fullUpload(req,res,e=>e?res.status(400).json({error:'Invalid upload'}):next());},wrap(async(req,res)=>{
 let input;try{input=JSON.parse(req.body.details)}catch{fail(400,'Invalid details')}
 const kind=input.kind;if(!fleetKinds.includes(kind))fail(400,'Invalid request type');const add=kind==='DRIVER_ADD',driver=kind.startsWith('DRIVER'),remove=kind.endsWith('REMOVE');const targetId=add?null:positive(input.targetId);const details={};for(const k of fleetFields)if(k!=='kind'&&input[k]!=null)details[k]=text(input[k],k==='note'?2000:500);text(details.note,2000,5);
 const files=req.files||[],keys=files.map(f=>f.fieldname),allowed=driver?driverDocs:['insurance','fitness','permit','rc'];if(new Set(keys).size!==keys.length||keys.some(k=>!allowed.includes(k))||files.reduce((n,f)=>n+f.size,0)>30*1024*1024||remove&&files.length)fail(400,'Invalid attachments');
 if(add){for(const k of ['name','mobile','licenseNumber','dateOfBirth','joinedOn','licenseExpiry','aadhaarLast4','line1','city','district','state','pincode','emergencyName','emergencyMobile'])text(details[k],500,1);if(!/^[6-9]\d{9}$/.test(details.mobile)||!/^\d{4}$/.test(details.aadhaarLast4)||!['photo','license','aadhaar','signedAgreement'].every(k=>keys.includes(k)))fail(400,'Required identity details or proofs missing');}
 for(const k of ['dateOfBirth','joinedOn','licenseExpiry','insuranceExpiry','fitnessExpiry','permitExpiry'])if(details[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(details[k])||!Number.isFinite(Date.parse(details[k]))||new Date(details[k]).toISOString().slice(0,10)!==details[k]))fail(400,'Invalid date: '+k);
 let id;const saved=[];try{await db.transaction(async t=>{await lockOwner(req.owner.id,t);if(!add){const row=await (driver?DriverProfile:Vehicle).findOne({where:{[driver?'userId':'id']:targetId,attachedOwnerId:req.owner.id},transaction:t});if(!row)fail(404,'Fleet record not found');}const [result]=await db.query('INSERT INTO partner_fleet_requests (owner_id,kind,target_id,details) VALUES (:owner,:kind,:target,:details)',{replacements:{owner:req.owner.id,kind,target:targetId,details:JSON.stringify(details)},transaction:t});id=Number(result);if(!Number.isSafeInteger(id)||id<=0){const [rows]=await db.query('SELECT LAST_INSERT_ID() AS id',{transaction:t});id=Number(rows[0].id);}for(const f of files){if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(f.mimetype)||f.fieldname==='photo'&&!f.mimetype.startsWith('image/'))fail(400,'Invalid proof format');const filename=await storeVehicleMedia(storageIdFor(id),f.fieldname==='photo'?'photos':'documents',f.fieldname==='photo'?'front':'ownerKyc',f);saved.push(filename);details['file:'+f.fieldname]=filename;}await db.query('UPDATE partner_fleet_requests SET details=:details WHERE id=:id',{replacements:{id,details:JSON.stringify(details)},transaction:t});});}catch(e){if(id)await Promise.all(saved.map(f=>deleteVehicleMedia(storageIdFor(id),f)));throw e;}res.status(201).json({id});
}));
r.get('/admin/:id/fleet-requests',...admin,wrap(async(req,res)=>{const owner=positive(req.params.id);await scoped(req,owner);const [rows]=await db.query('SELECT * FROM partner_fleet_requests WHERE owner_id=:owner ORDER BY id DESC LIMIT 100',{replacements:{owner}});res.json(rows.map(x=>({...x,details:typeof x.details==='string'?JSON.parse(x.details):x.details})));}));
r.get('/admin/:id/fleet-requests/:requestId/media/:key',...admin,wrap(async(req,res)=>{const owner=positive(req.params.id),id=positive(req.params.requestId);await scoped(req,owner);const [rows]=await db.query('SELECT details FROM partner_fleet_requests WHERE owner_id=:owner AND id=:id',{replacements:{owner,id}});if(!rows.length)fail(404,'Request not found');const d=typeof rows[0].details==='string'?JSON.parse(rows[0].details):rows[0].details;await sendVehicleMedia(res,storageIdFor(id),d['file:'+req.params.key]);}));
r.post('/admin/:id/fleet-requests/:requestId/decision',...admin,wrap(async(req,res)=>{const owner=positive(req.params.id),id=positive(req.params.requestId),decision=req.body.decision,note=text(req.body.note,500,5);if(!['COMPLETED','REJECTED'].includes(decision))fail(400,'Invalid decision');await db.transaction(async t=>{await scoped(req,owner,t);const [rows]=await db.query('SELECT id FROM partner_fleet_requests WHERE owner_id=:owner AND id=:id AND status=\'PENDING\' FOR UPDATE',{replacements:{owner,id},transaction:t});if(!rows.length)fail(409,'Request already reviewed or missing');await db.query('UPDATE partner_fleet_requests SET status=:decision,decision_note=:note WHERE id=:id',{replacements:{decision,note,id},transaction:t});await audit(req,owner,'PARTNER_FLEET_REQUEST_'+decision,{id,note},t);});res.json({ok:true});}));
r.get('/vehicles/:id/photo/:key',partner,wrap(async(req,res)=>{const id=positive(req.params.id),key=req.params.key;if(!VEHICLE_MEDIA.photos.includes(key))fail(404,'Photo not found');const v=await Vehicle.findOne({where:{id,attachedOwnerId:req.owner.id}});if(!v)fail(404,'Vehicle not found');await sendVehicleMedia(res,id,v.photos?.[key]);}));
export default r;
