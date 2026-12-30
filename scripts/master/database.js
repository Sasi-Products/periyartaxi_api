import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import db from '../../src/config/dbConfig.js';
const operation=process.argv[2]||'preflight';
const steps=JSON.parse(fs.readFileSync(new URL('../../sql/master/steps.json',import.meta.url),'utf8'));
const expectedDatabase='periyar_taxi_updated';
let c;
const q=(sql,v=[])=>new Promise((resolve,reject)=>c.query(sql,v,(e,r)=>e?reject(e):resolve(r)));
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
async function preflight(){
 const database=(await q('SELECT DATABASE() name'))[0].name;if(database!==expectedDatabase)throw new Error('Database differs from submitted baseline; expected '+expectedDatabase+'; refusing to migrate another database');
 for(const t of ['users','rides','payments','attendance','payroll','trip_financial_snapshots','periyar_schema_migrations'])if(!(await q('SHOW TABLES LIKE ?',[t])).length)throw new Error('Baseline table missing: '+t);
 for(const [t,group] of [['payroll','user_id,period'],['attendance','user_id,day']]){const rows=await q('SELECT COUNT(*) n FROM (SELECT '+group+' FROM '+t+' GROUP BY '+group+' HAVING COUNT(*)>1) duplicates');if(Number(rows[0].n))throw new Error('Duplicate '+t+' business keys detected; reviewed non-destructive consolidation is required before adding constraints');}
 for(const t of ['users','rides','payments']){const id=(await q('SHOW COLUMNS FROM '+t+" WHERE Field='id'"))[0];if(!/^int(?:\(\d+\))?$/.test(id?.Type||''))throw new Error('Unexpected signed primary key type: '+t);}
 const orphan=(await q('SELECT COUNT(*) n FROM attendance a LEFT JOIN users u ON u.id=a.user_id WHERE u.id IS NULL'))[0];if(Number(orphan.n))throw new Error('Attendance has orphaned staff references; review before migration');
 console.log('Preflight passed; no records changed.');
}
async function counts(){const result={};for(const row of await q('SHOW TABLES')){const t=Object.values(row)[0];if(!/^[a-zA-Z0-9_]+$/.test(t))throw new Error('Unusual table name requires review');result[t]=Number((await q('SELECT COUNT(*) n FROM `'+t+'`'))[0].n);}return result;}
async function post(){for(const step of steps){const a=await q('SELECT checksum FROM phase1_master_migration_steps WHERE step=?',[step.id]);if(a[0]?.checksum!==hash(step.sql)||!Number((await q(step.probe))[0].n))throw new Error('Missing or changed migration step: '+step.id);}const orphan=(await q('SELECT COUNT(*) n FROM phase1_payment_attempts a LEFT JOIN rides r ON r.id=a.ride_id LEFT JOIN phase1_upi_destinations u ON u.id=a.recipient_id WHERE r.id IS NULL OR u.id IS NULL'))[0];if(Number(orphan.n))throw new Error('Payment relationship validation failed');console.log('Post-migration schema, checksum and payment relationships passed.');console.log(await q("SELECT name,applied_at FROM periyar_schema_migrations WHERE name='phase1_master_20261226'"));}
async function backup(){const dir=path.resolve(process.env.PHASE1_BACKUP_DIR||'../PeriyarTaxi_Database_Backups');fs.mkdirSync(dir,{recursive:true,mode:0o700});const file=path.join(dir,'periyar_taxi_updated_'+new Date().toISOString().replaceAll(':','-')+'.sql');const stream=fs.createWriteStream(file,{flags:'wx',mode:0o600});await new Promise((resolve,reject)=>{let finished=false,closed=false;const complete=()=>{if(finished&&closed)resolve();};stream.on('error',reject);stream.on('finish',()=>{finished=true;complete();});const child=spawn('mysqldump',['--single-transaction','--routines','--triggers','--hex-blob','--host',process.env.DB_HOST||'127.0.0.1','--port',process.env.DB_PORT||'3306','--user',process.env.DB_USER||'root','--databases',expectedDatabase],{env:{...process.env,MYSQL_PWD:process.env.DB_PASSWORD||''},stdio:['ignore','pipe','pipe']});child.stdout.pipe(stream);let stderr='';child.stderr.on('data',s=>stderr+=s);child.on('error',reject);child.on('close',code=>{if(code!==0)reject(new Error('mysqldump failed; confirm the installed client and DB permissions. '+stderr.replaceAll(process.env.DB_PASSWORD||'\0','[redacted]')));else{closed=true;complete();}});});const bytes=fs.readFileSync(file);if(bytes.length<100||!bytes.toString().includes('Dump completed'))throw new Error('Backup validation failed; do not migrate');fs.writeFileSync(file+'.sha256',hash(bytes)+'  '+path.basename(file)+'\n',{mode:0o600});console.log('Validated backup:',file);}
try{
 await db.authenticate();c=await db.connectionManager.getConnection({type:'WRITE'});
 if(operation==='backup'){if((await q('SELECT DATABASE() name'))[0].name!==expectedDatabase)throw new Error('Backup database differs from submitted baseline');await backup();}
 else if(operation==='preflight')await preflight();
 else if(operation==='postflight')await post();
 else if(operation==='rollback'){console.log('Additive schema is retained. Disable PHASE1_PAYMENTS_ENABLED and PHASE1_BOUNDARY_PICKUP_ENABLED. Restore prior application files using deploy_phase1.py rollback. No financial rows are deleted. Full DB restore requires an approved outage/recovery plan and reconciliation of all records written after backup.');}
 else if(operation==='migrate'){
  await preflight();const lock=(await q("SELECT GET_LOCK('periyar_phase1_master',30) locked"))[0];if(!Number(lock.locked))throw new Error('Another master migration is running');
  try{
   await q('CREATE TABLE IF NOT EXISTS phase1_master_migration_steps (step VARCHAR(100) PRIMARY KEY, checksum CHAR(64) NOT NULL, applied_at DATETIME NOT NULL) ENGINE=InnoDB');
   const before=await counts();
   for(const step of steps){const done=await q('SELECT checksum FROM phase1_master_migration_steps WHERE step=?',[step.id]);if(done.length){if(done[0].checksum!==hash(step.sql))throw new Error('Migration checksum conflict: '+step.id);continue;}if(Number((await q(step.probe))[0].n))throw new Error('Unreceipted partial DDL detected: '+step.id+'. Stop for schema review; do not drop tables or rerun SQL manually.');await q(step.sql);await q('INSERT INTO phase1_master_migration_steps(step,checksum,applied_at) VALUES (?,?,?)',[step.id,hash(step.sql),new Date()]);}
   const after=await counts();for(const [t,n] of Object.entries(before)){if(t==='phase1_master_migration_steps'||t==='periyar_schema_migrations')continue;if(after[t]!==n)throw new Error('Record count changed in '+t+'; stop deployment and investigate concurrent writers');}
   await q('INSERT IGNORE INTO periyar_schema_migrations(name,applied_at,preservation_report) VALUES (?,?,?)',['phase1_master_20261226',new Date(),JSON.stringify(before)]);await post();
  }finally{await q("SELECT RELEASE_LOCK('periyar_phase1_master')");}
 }else throw new Error('Use backup, preflight, migrate, postflight or rollback');
}catch(e){console.error(e.message);process.exitCode=1;}finally{if(c)await db.connectionManager.releaseConnection(c);await db.close();}
