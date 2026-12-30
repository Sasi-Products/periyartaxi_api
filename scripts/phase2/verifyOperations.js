import {readFile} from 'node:fs/promises';
import db from '../../src/config/dbConfig.js';
import {QueryTypes} from 'sequelize';
const schema=JSON.parse(await readFile(new URL('./operations-schema.json',import.meta.url),'utf8'));
const query=(sql,options={})=>db.query(sql,{type:QueryTypes.SELECT,...options});
try{
 await db.authenticate();const [database]=await query('SELECT DATABASE() AS name');
 const expected=process.env.PERIYAR_EXPECTED_DATABASE||'periyar_taxi_updated';
 if(database.name!==expected)throw new Error('Configured database differs from expected database. Review DB_NAME; do not create or import a replacement database.');
 const counts={};for(const [table,required] of Object.entries(schema)){
  const columns=await query('SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=:table',{replacements:{table}});
  const missing=required.filter(name=>!columns.some(c=>c.name===name));if(missing.length)throw new Error('Missing schema in '+table+': '+missing.join(', '));
  const [count]=await query('SELECT COUNT(*) AS count FROM `'+table+'`');counts[table]=String(count.count);
 }
 for(const [table,fields] of [['phase1_payment_attempts',['request_key']],['phase1_utr_claims',['utr']],['phase1_payment_evidence',['sha256']],['phase1_payment_evidence',['utr']],['attendance',['user_id','day']],['payroll',['user_id','period']]]){
  const indexes=await query('SHOW INDEX FROM `'+table+'`');const grouped=new Map();for(const index of indexes){if(Number(index.Non_unique)!==0)continue;const a=grouped.get(index.Key_name)||[];a[Number(index.Seq_in_index)-1]=index.Column_name;grouped.set(index.Key_name,a);}
  if(![...grouped.values()].some(columns=>columns.length===fields.length&&columns.every((v,i)=>v===fields[i])))throw new Error('Required unique constraint missing in '+table+': '+fields.join(', '));
 }
 const migrations=await query('SELECT name,applied_at FROM periyar_schema_migrations ORDER BY applied_at,name');
 console.log(JSON.stringify({status:'PASSED',database:database.name,schemaChangesRequired:false,recordCounts:counts,migrations,note:'Read-only validation. No DDL or record changes executed. Counts include concurrent production activity.'},null,2));
}finally{await db.close();}
