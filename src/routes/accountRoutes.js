import express from 'express';
import rateLimit from 'express-rate-limit';
import {auth,role,adminOnly} from '../middleware/auth.js';
import * as c from '../controllers/accountController.js';

const router=express.Router();
const quota=(limit,windowMs=60000)=>rateLimit({limit,windowMs,keyGenerator:req=>String(req.user.id),
  standardHeaders:'draft-7',legacyHeaders:false,message:{error:'Too many requests. Try again shortly.',code:'RATE_LIMITED'}});
router.use(auth,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()});
router.get('/admin/support',adminOnly('support.view'),c.staffSupport,c.listSupport);
router.patch('/admin/support/:id',adminOnly('support.manage'),c.handleSupport);
router.get('/driver/settings',role('DRIVER'),c.settings);
router.get('/driver/vehicles',role('DRIVER'),c.driverVehicles);
router.get('/driver/support',role('DRIVER'),c.driverTickets);
router.post('/driver/support',role('DRIVER'),quota(8,900000),c.createDriverTicket);
router.post('/driver/deactivate',role('DRIVER'),quota(3),c.deactivateDriver);
router.use(role('CUSTOMER'));
router.get('/settings',c.settings);
router.get('/profile',c.getProfile);
router.patch('/profile',quota(12),c.updateProfile);
router.post('/mobile/request',quota(3,900000),c.requestMobile);
router.post('/mobile/verify',quota(12,900000),c.changeMobile);
router.get('/bookings',c.bookings);
router.get('/support',c.listSupport);
router.post('/support',quota(8,900000),c.createSupport);
router.get('/rides/:id/share',c.sharedState);
router.post('/rides/:id/share',quota(10),c.startShare);
router.delete('/rides/:id/share',c.revokeShare);
export default router;
