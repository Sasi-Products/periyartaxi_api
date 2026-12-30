import {readFile} from 'node:fs/promises';
import db from '../../src/config/dbConfig.js';
import {DEFAULT_SETTINGS,validateSettings} from '../../src/business/policy.js';
await db.authenticate();
// Dedicated connection holds the advisory lock for the entire migration, including DDL.
const connection=await db.connectionManager.getConnection({type:'WRITE'});
const q=(sql,values=[])=>new Promise((resolve,reject)=>connection.query(sql,values,(e,r)=>e?reject(e):resolve(r)));
try{
 const locked=await q("SELECT GET_LOCK('periyar_phase1_migration',30) AS locked");if(!Number(locked[0].locked))throw new Error('Migration already running');
 await q('CREATE TABLE IF NOT EXISTS periyar_schema_migrations (name VARCHAR(100) PRIMARY KEY, applied_at DATETIME NOT NULL, preservation_report JSON NOT NULL) ENGINE=InnoDB');
 const done=await q("SELECT name FROM periyar_schema_migrations WHERE name='phase1_business_model_v1'");
 if(done.length){console.log('Phase 1 migration already applied');}
 else {
  const tables=await q('SHOW TABLES');const names=new Set(tables.map(r=>Object.values(r)[0]));
  if(['attached_vehicle_owners','business_configuration_lock','business_financial_settings_versions','driver_business_model_history'].some(t=>names.has(t)))throw new Error('Earlier/partial Phase 1 schema detected. Stop and review; automatic merging is unsafe.');
  const schema=JSON.parse(await readFile(new URL('../../sql/phase1/schema.json',import.meta.url),'utf8'));
  for(const [table,columns] of Object.entries(schema)){const actual=await q('SHOW COLUMNS FROM `'+table+'`');const existing=new Set(actual.map(c=>c.Field));if(Object.keys(columns).some(c=>existing.has(c)))throw new Error('Phase 1 column conflict in '+table);}
  const counts={};for(const table of names){if(!/^[a-zA-Z0-9_]+$/.test(table)||table==='periyar_schema_migrations')continue;const r=await q('SELECT COUNT(*) AS n FROM `'+table+'`');counts[table]=Number(r[0].n);}
  const sql=await readFile(new URL('../../sql/phase1/001_business_model.sql',import.meta.url),'utf8');
  for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean))await q(statement);
  const config={...DEFAULT_SETTINGS};
  if(names.has('driver_wallet_settings')){const r=await q('SELECT commission_bps FROM driver_wallet_settings WHERE id=1');if(r.length&&Number.isInteger(Number(r[0].commission_bps))&&Number(r[0].commission_bps)>=0&&Number(r[0].commission_bps)<=10000)config.attachedCommissionPct=(Number(r[0].commission_bps)/100).toFixed(2);}
  await q('INSERT INTO business_financial_settings_versions (effective_at,config,reason,created_at) VALUES (?,?,?,?)',[new Date(),JSON.stringify(validateSettings(config)),'Initial Phase 1 version; existing service pricing retained, GST inactive',new Date()]);
  for(const [table,n] of Object.entries(counts)){const r=await q('SELECT COUNT(*) AS n FROM `'+table+'`');if(Number(r[0].n)!==n)throw new Error('Record count changed in '+table+'; stop deployment and investigate concurrent writes');}
  await q('INSERT INTO periyar_schema_migrations(name,applied_at,preservation_report) VALUES (?,?,?)',['phase1_business_model_v1',new Date(),JSON.stringify(counts)]);
  console.log('Phase 1 applied. Existing table counts preserved:',JSON.stringify(counts));
 }
}finally{await q("SELECT RELEASE_LOCK('periyar_phase1_migration')");await db.connectionManager.releaseConnection(connection);await db.close();}
