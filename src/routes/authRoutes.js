import { useLocalOtp, requestLocalOtp, verifyLocalOtp } from '../controllers/localCommonOtpController.js';
import { requestDriverOtp, verifyDriverOtp, issueDriverSupportOtp, issueDriverDemoGrant } from '../controllers/driverOtpController.js';
import driverOtpRateLimit from 'express-rate-limit';
import express from 'express';
import { issueSupportLoginOtp } from '../services/supportLoginOtp.js';
import * as c from "../controllers/authController.js";
import { auth, role } from "../middleware/auth.js";
import rateLimit from "express-rate-limit";
import { googleLogin, issueGoogleLink, resetDriverPassword, driverPassword, driverGoogleLogin, issueDriverGoogleLink } from '../controllers/smsFreeAuth.js';
const r=express.Router();
const smsFreeLimit=()=>rateLimit({windowMs:900000,limit:15,standardHeaders:'draft-7',legacyHeaders:false});
r.post('/driver-google',smsFreeLimit(),driverGoogleLogin);
r.post('/driver-google-link/:id',auth,role('SUPER_ADMIN'),smsFreeLimit(),issueDriverGoogleLink);
r.post('/google',smsFreeLimit(),googleLogin);
r.post('/driver-password',smsFreeLimit(),driverPassword);
r.post('/google-link/:id',auth,role('SUPER_ADMIN'),smsFreeLimit(),issueGoogleLink);
r.post('/driver-password-reset/:id',auth,role('SUPER_ADMIN'),smsFreeLimit(),resetDriverPassword);
r.post('/login',rateLimit({windowMs:15*60_000,limit:15,standardHeaders:'draft-7',legacyHeaders:false}),c.login);
r.post('/otp/request',rateLimit({windowMs:15*60_000,limit:5,standardHeaders:'draft-7',legacyHeaders:false}),useLocalOtp(requestLocalOtp('CUSTOMER'),'CUSTOMER'),c.otpRequest);
r.post('/support-otp/:id',auth,role('SUPER_ADMIN'),rateLimit({windowMs:15*60_000,limit:10,standardHeaders:'draft-7',legacyHeaders:false}),issueSupportLoginOtp);
r.post('/otp/verify',rateLimit({windowMs:15*60_000,limit:15,standardHeaders:'draft-7',legacyHeaders:false}),useLocalOtp(verifyLocalOtp('CUSTOMER'),'CUSTOMER'),c.otpVerify);
r.post('/refresh',rateLimit({windowMs:60_000,limit:120}),c.refresh);
r.post('/session/upgrade',auth,role('CUSTOMER'),c.upgradeLegacy);
r.get('/sessions',auth,role('CUSTOMER'),c.sessions);
r.delete('/sessions/:id',auth,role('CUSTOMER'),c.revokeDevice);
r.post('/logout',auth,c.logoutDevice);
r.get('/me',auth,c.me);r.patch('/me',auth,c.updateMe);r.post('/change-password',auth,c.password);r.post('/logout-all',auth,c.logoutAll);
r.post('/driver-otp/request',
    driverOtpRateLimit({windowMs:900000,limit:5}),
    useLocalOtp(requestLocalOtp('DRIVER'),'DRIVER'),requestDriverOtp);

r.post('/driver-otp/verify',
    driverOtpRateLimit({windowMs:900000,limit:15}),
    useLocalOtp(verifyLocalOtp('DRIVER'),'DRIVER'),verifyDriverOtp);

r.post('/driver-support-otp/:id',auth,role('SUPER_ADMIN'),rateLimit({windowMs:900000,limit:10}),issueDriverSupportOtp);
r.post('/driver-demo-grant/:id',auth,role('SUPER_ADMIN'),rateLimit({windowMs:900000,limit:10}),issueDriverDemoGrant);
export default r;

