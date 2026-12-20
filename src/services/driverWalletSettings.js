import {sequelize} from '../models/index.js';
import {QueryTypes} from 'sequelize';
import {fail} from '../utils/http.js';
import {paise,rupees} from './paise.js';
export function validateSettings(bps,minimum){
 if(typeof bps!=='number'||!Number.isInteger(bps)||bps<0||bps>10000)fail(400,'Commission must be 0–100 percent');
 const n=paise(minimum);if(n<1||n>10000000000)fail(400,'Invalid minimum payout');
 return {commission_bps:bps,min_payout_amount:rupees(n)};
}
export async function walletSettings(transaction){
 const [row]=await sequelize.query('SELECT commission_bps,min_payout_amount,updated_by,updated_at FROM driver_wallet_settings WHERE id=1',{type:QueryTypes.SELECT,transaction});
 if(row)return {...row,commission_bps:Number(row.commission_bps),min_payout_amount:String(row.min_payout_amount),configured:true};
 return {commission_bps:null,min_payout_amount:null,configured:false};
}
export async function requireWalletSettings(transaction){
 const settings=await walletSettings(transaction);if(!settings.configured)fail(503,'Super Admin must configure driver wallet settings');return settings;
}
