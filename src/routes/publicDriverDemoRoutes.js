import express from 'express';
import rateLimit from 'express-rate-limit';
import { randomInt, randomBytes, createHash } from 'node:crypto';
import { sequelize } from '../models/index.js';
const r=express.Router();
const hash=s=>createHash('sha256').update(s).digest('hex');
r.use((req,res,next)=>{res.set('Cache-Control','no-store');if(process.env.DRIVER_PUBLIC_DEMO_ENABLED!=='true')return res.status(404).json({error:'Demo disabled'});next();});
const limit=rateLimit({windowMs:60000,limit:10});
const wrap=fn=>async(req,res,next)=>{try{await fn(req,res)}catch(e){next(e)}};
r.post('/request',limit,wrap(async(req,res)=>{
 if(req.body?.mobile!=='9000000000')return res.status(400).json({error:'Use the synthetic demo number 9000000000'});
 const challenge=randomBytes(32).toString('hex'), code=String(randomInt(100000,1000000));
 await sequelize.query('DELETE FROM public_driver_demo_challenges WHERE expires_at < CURRENT_TIMESTAMP');
 await sequelize.query('INSERT INTO public_driver_demo_challenges (challenge_hash,code_hash,expires_at) VALUES (:challenge,:code,DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE))',{replacements:{challenge:hash(challenge),code:hash(challenge+code)}});
 res.json({challenge,developmentOtp:code,expiresInSeconds:300,message:'Demo verification code'});
}));
r.post('/verify',limit,wrap(async(req,res)=>{
 const {challenge,otp}=req.body||{};
 if(typeof challenge!=='string'||! /^[a-f0-9]{64}$/.test(challenge)||typeof otp!=='string'||! /^[0-9]{6}$/.test(otp))return res.status(400).json({error:'Invalid demo code'});
 const accepted=await sequelize.transaction(async transaction=>{
 const [rows]=await sequelize.query('SELECT code_hash, attempts FROM public_driver_demo_challenges WHERE challenge_hash=:id AND expires_at>CURRENT_TIMESTAMP FOR UPDATE',{replacements:{id:hash(challenge)},transaction});
 if(!rows.length||rows[0].attempts>=5)return false;
 if(rows[0].code_hash!==hash(challenge+otp)){await sequelize.query('UPDATE public_driver_demo_challenges SET attempts=attempts+1 WHERE challenge_hash=:id',{replacements:{id:hash(challenge)},transaction});return false;}
 await sequelize.query('DELETE FROM public_driver_demo_challenges WHERE challenge_hash=:id',{replacements:{id:hash(challenge)},transaction});return true;
 });
 if(!accepted)return res.status(400).json({error:'Invalid or expired demo code'});
 // Never issue a production JWT or query any real driver table.
 res.json({name:'Demo Driver',rides:3,earnings:450,mode:'synthetic_demo'});
}));
export default r;
