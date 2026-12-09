import {sequelize} from '../../src/models/index.js';
import assert from 'node:assert/strict';
const [columns]=await sequelize.query('SELECT TABLE_NAME t,COLUMN_NAME n,COLUMN_TYPE typ,IS_NULLABLE nullable FROM information_schema.columns WHERE table_schema=DATABASE()');
const [indexes]=await sequelize.query('SELECT TABLE_NAME t, INDEX_NAME n,NON_UNIQUE nu,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) fields FROM information_schema.statistics WHERE table_schema=DATABASE() GROUP BY TABLE_NAME,INDEX_NAME,NON_UNIQUE');
const norm=t=>t.toUpperCase().replace(/INTEGER/g,'INT').replace(/(BIGINT|SMALLINT|TINYINT|INT)\(\d+\)/g,'$1').replace('DOUBLE PRECISION','DOUBLE').replace(/\s+/g,'');
let total=0;
for(const m of Object.values(sequelize.models)){
 const idx=indexes.filter(i=>i.t===m.tableName);
 for(const a of Object.values(m.rawAttributes)){
  const c=columns.find(c=>c.t===m.tableName&&c.n===a.field);
  assert.ok(c,m.tableName+'.'+a.field);
  const expected=norm(a.type.toSql({escape:s=>"'"+s+"'"})),actual=norm(c.typ);
  if(expected!==actual && !(expected==='JSON'&&actual==='LONGTEXT')) assert.fail('Type mismatch: '+m.tableName+'.'+a.field+' '+expected+' / '+actual);
  if(a.allowNull===false&&c.nullable==='YES')assert.fail('Nullable required field: '+m.tableName+'.'+a.field);
  if(a.unique&&!idx.some(i=>!i.nu&&i.fields===a.field))assert.fail('Missing unique index: '+m.tableName+'.'+a.field);
  total++;
 }
 for(const key of m.options.indexes) assert.ok(idx.some(i=>i.fields===key.fields.join(',')&&(!key.unique||!i.nu)),m.tableName+' index');
}
console.log('Checked '+total+' fields across '+Object.keys(sequelize.models).length+' models');await sequelize.close();
