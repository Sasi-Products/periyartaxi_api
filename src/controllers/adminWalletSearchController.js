import {rows,one,walletTestMode} from '../services/walletLedger.js';
import {enabled} from '../services/driverWallet.js';
import {wrap,fail} from '../utils/http.js';
const orders={newest:'DESC',oldest:'ASC',amount_high:'DESC',amount_low:'ASC'};
function filters(req,driver){
 const q=req.query,search=String(q.search||'').trim();if(search.length>140)fail(400,'Search too long');
 const sort=String(q.sortBy||'newest');if(!Object.hasOwn(orders,sort))fail(400,'Invalid sort');
 const date=v=>{if(!v)return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,'Invalid date');return v};
 const from=date(q.dateFrom||q.from),to=date(q.dateTo||q.to);if(from&&to&&from>to)fail(400,'Invalid date range');
 const page=Number(q.page||1);if(!Number.isSafeInteger(page)||page<1||page>100000)fail(400,'Invalid page');
 const id=req.params.driverId||q.customerId||q.driverId||null;if(id!==null&&!/^[1-9]\d{0,9}$/.test(String(id)))fail(400,'Invalid user ID');
 const type=q.type||q.kind||null;
 const args={offset:(page-1)*50,role:driver?'DRIVER':'CUSTOMER'};
 const predicates=['u.role = :role'];
 if(id!==null){args.id=Number(id);predicates.push('u.id = :id');}
 if(search){args.search=search;predicates.push(`(LOCATE(LOWER(:search),LOWER(u.name)) > 0 OR LOCATE(:search,COALESCE(u.mobile,'')) > 0 OR LOCATE(:search,CAST(u.id AS CHAR)) > 0)`);}
 const userWhere=predicates.join(' AND ');
 return {args,userWhere,page,sort,dir:orders[sort],from,to,type};
}
export const accounts=driver=>wrap(async(req,res)=>{
 const {args,userWhere,page,sort,dir}=filters(req,driver);
 const join=driver?'LEFT JOIN driver_wallets w ON w.driver_id=u.id LEFT JOIN driver_profiles p ON p.user_id=u.id LEFT JOIN vehicles v ON v.id=(SELECT a.vehicle_id FROM assignments a WHERE a.driver_id=u.id AND a.active=1 AND a.starts_at<=NOW() AND a.ends_at>NOW() ORDER BY a.starts_at DESC,a.id DESC LIMIT 1)':'LEFT JOIN wallet_accounts w ON w.customer_id=u.id';
 const balance=driver?'w.available_balance':'w.balance_paise';
 const fields=driver?`COALESCE(w.available_balance,0) AS balance,COALESCE(w.pending_payout_balance,0) AS pending,COALESCE(w.total_earned,0) AS totalEarned,p.verification,p.available,v.registration AS vehicle,v.name AS vehicleName`:`COALESCE(w.balance_paise,0)/100 AS balance,COALESCE(w.reserved_paise,0)/100 AS pending,w.frozen`;
 const items=await rows(`SELECT u.id,u.name,u.mobile,u.active,${fields} FROM users u ${join} WHERE ${userWhere} ORDER BY ${sort.startsWith('amount')?`COALESCE(${balance},0)`:'u.id'} ${dir},u.id ${dir} LIMIT 50 OFFSET :offset`,args);
 const total=await one(`SELECT COUNT(*) AS total FROM users u WHERE ${userWhere}`,Object.fromEntries(Object.entries(args).filter(([key])=>key!=='offset')));
 res.json({items,total:Number(total.total),page,mutationsEnabled:driver?enabled():walletTestMode()});
});
export const ledger=driver=>wrap(async(req,res)=>{
 const {args,userWhere,page,sort,dir,from,to,type}=filters(req,driver);
 const table=driver?'driver_wallet_transactions':'wallet_ledger',fk=driver?'driver_id':'customer_id',kind=driver?'type':'kind',amount=driver?'l.amount':'ABS(l.delta_paise)';
 const predicates=[userWhere];
 if(type){args.type=type;predicates.push(`l.${kind} = :type`);}
 if(from){args.from=from;predicates.push('l.created_at >= :from');}
 if(to){args.to=to;predicates.push('l.created_at < DATE_ADD(:to,INTERVAL 1 DAY)');}
 const where=predicates.join(' AND ');
 const fields=driver?`l.type,l.direction,l.amount,l.status,l.reference_id AS reference,l.note,NULL AS balanceBefore,NULL AS balanceAfter`:`l.kind AS type,CASE WHEN l.delta_paise>=0 THEN 'CREDIT' ELSE 'DEBIT' END AS direction,ABS(l.delta_paise)/100 AS amount,'COMPLETED' AS status,l.reference,l.reason AS note,(CAST(l.balance_after_paise AS DECIMAL(21,0))-CAST(l.delta_paise AS DECIMAL(21,0)))/100 AS balanceBefore,l.balance_after_paise/100 AS balanceAfter,l.actor_id AS actorId,l.related_id AS relatedId`;
 const source=`FROM ${table} l JOIN users u ON u.id=l.${fk} WHERE ${where}`;
 const items=await rows(`SELECT l.id,l.${fk} AS userId,u.name,u.mobile,l.created_at AS createdAt,${fields} ${source} ORDER BY ${sort.startsWith('amount')?amount:'l.created_at'} ${dir},l.id ${dir} LIMIT 50 OFFSET :offset`,args);
 const total=await one(`SELECT COUNT(*) AS total ${source}`,Object.fromEntries(Object.entries(args).filter(([key])=>key!=='offset')));
 res.json({items,total:Number(total.total),page});
});
