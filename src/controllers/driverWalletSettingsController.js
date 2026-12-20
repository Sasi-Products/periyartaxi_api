import {sequelize,AuditLog} from '../models/index.js';
import {wrap} from '../utils/http.js';
import {walletSettings,validateSettings} from '../services/driverWalletSettings.js';
export const getSettings=wrap(async(req,res)=>res.json(await walletSettings()));
export const saveSettings=wrap(async(req,res)=>{
 const next=validateSettings(req.body.commission_bps,req.body.min_payout_amount);
 const result=await sequelize.transaction(async transaction=>{
 await sequelize.query('INSERT INTO driver_wallet_settings (id,commission_bps,min_payout_amount,updated_by) VALUES (1,:bps,:minimum,:actor) ON DUPLICATE KEY UPDATE id=id',{replacements:{bps:next.commission_bps,minimum:next.min_payout_amount,actor:req.user.id},transaction});
 const before=await walletSettings(transaction);
 await sequelize.query('UPDATE driver_wallet_settings SET commission_bps=:bps,min_payout_amount=:minimum,updated_by=:actor,updated_at=CURRENT_TIMESTAMP WHERE id=1',{replacements:{bps:next.commission_bps,minimum:next.min_payout_amount,actor:req.user.id},transaction});
 const after=await walletSettings(transaction);
 await AuditLog.create({actorId:req.user.id,action:'DRIVER_WALLET_SETTINGS_UPDATED',entity:'DriverWalletSettings',entityId:'1',before,after,ip:req.ip},{transaction});return after;
 });res.json(result);
});
