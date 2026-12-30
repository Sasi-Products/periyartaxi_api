import {readFile} from 'node:fs/promises';
import db from '../../src/config/dbConfig.js';
await db.authenticate();const c=await db.connectionManager.getConnection({type:'WRITE'});
const q=(sql,v=[])=>new Promise((resolve,reject)=>c.query(sql,v,(e,r)=>e?reject(e):resolve(r)));
try{
 const locks=await q("SELECT GET_LOCK('periyar_phase2_finance',30) AS locked");if(!Number(locks[0].locked))throw new Error('Another Phase 2 migration is running');
 const tables=new Set((await q('SHOW TABLES')).map(x=>Object.values(x)[0]));
 for(const table of ['rides','ride_charges','driver_wallets','driver_wallet_transactions','business_financial_settings_versions','business_configuration_lock','attached_vehicle_owners','periyar_schema_migrations'])if(!tables.has(table))throw new Error('Required Phase 1 structure missing: '+table);
 if((await q("SELECT name FROM periyar_schema_migrations WHERE name='phase2_finance_v1'")).length){console.log('Phase 2 already migrated');}
 else{
  if(['trip_financial_snapshots','trip_financial_adjustments','trip_wallet_obligations'].some(t=>tables.has(t)))throw new Error('Partial Phase 2 schema detected; stop and review without deleting records');
  if((await q("SHOW COLUMNS FROM rides LIKE 'phase2_snapshot_id'")).length)throw new Error('Phase 2 column already exists without migration receipt');
  // Preflight actual key types used by the new constraints before any DDL.
  for(const table of ['rides','users','business_financial_settings_versions','attached_vehicle_owners']){const [id]=await q('SHOW COLUMNS FROM `'+table+'` WHERE Field=\'id\'');if(!id||!/^int(\(\d+\))?$/i.test(id.Type))throw new Error('Unexpected signed primary-key type for '+table);}
  const [ledgerId]=await q("SHOW COLUMNS FROM driver_wallet_transactions WHERE Field='id'");if(!/bigint(\(\d+\))? unsigned/i.test(ledgerId?.Type||''))throw new Error('Unexpected driver wallet ledger primary key');
  const counts={};for(const t of tables){if(!/^[a-zA-Z0-9_]+$/.test(t))throw new Error('Review unusual table name before migration');counts[t]=Number((await q('SELECT COUNT(*) AS n FROM `'+t+'`'))[0].n);}
  const sql=await readFile(new URL('../../sql/phase2/001_finance.sql',import.meta.url),'utf8');for(const s of sql.split(';').map(x=>x.trim()).filter(Boolean))await q(s);
  const [type]=await q("SHOW COLUMNS FROM ride_charges WHERE Field='type'");if(!type.Type.startsWith('enum('))throw new Error('Review ride charge type before extending');
  const additions=['PERMIT','EXTRA_HOUR','EMPTY_PICKUP'].filter(x=>!type.Type.includes("'"+x+"'"));
  if(additions.length)await q('ALTER TABLE ride_charges MODIFY COLUMN type '+type.Type.slice(0,-1)+','+additions.map(x=>"'"+x+"'").join(',')+')'+(type.Null==='YES'?' NULL':' NOT NULL')+(type.Default!=null?' DEFAULT '+c.escape(type.Default):''));
  for(const [t,n] of Object.entries(counts)){const after=Number((await q('SELECT COUNT(*) AS n FROM `'+t+'`'))[0].n);if(after!==n)throw new Error('Count changed in '+t+'; investigate concurrent writers before deployment');}
  await q('INSERT INTO periyar_schema_migrations(name,applied_at,preservation_report) VALUES (?,?,?)',['phase2_finance_v1',new Date(),JSON.stringify(counts)]);
  console.log('Additive Phase 2 migration completed. Existing record counts preserved:',JSON.stringify(counts));console.log('Tax activation remains disabled; CA approval is required.');
 }
}finally{await q("SELECT RELEASE_LOCK('periyar_phase2_finance')");await db.connectionManager.releaseConnection(c);await db.close();}
