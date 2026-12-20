import { DriverProfile } from '../models/index.js';
import { wrap, fail } from '../utils/http.js';
export const requireApprovedDriver = wrap(async (req,res,next) => {
 if (req.user?.role !== 'DRIVER') return next();
 const profile = await DriverProfile.findOne({where:{userId:req.user.id},attributes:['verification']});
 if (profile?.verification !== 'APPROVED') fail(403,'Driver approval required','DRIVER_NOT_APPROVED');
 next();
});
