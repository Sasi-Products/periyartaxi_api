import test from 'node:test';
import assert from 'node:assert/strict';
import { activateLocalDriverDebug, issueLocalDriverOtp, consumeLocalDriverOtp } from '../src/services/localDriverDebugOtp.js';
import { localDriverRegistration, NEW_DRIVER } from '../src/services/localDriverRegistration.js';

test('new local driver signs up without changing existing customer identity', async () => {
  const IN=Symbol('in');
  const phone='9000000001';
  const users=[{id:1,role:'CUSTOMER',active:true,mobile:phone,username:null}];
  const profiles=[];
  const matches=(row,where)=>Object.entries(where).every(([k,v])=>v && typeof v==='object' && IN in v ? v[IN].includes(row[k]) : row[k]===v);
  const User={
    findAll:async({where})=>users.filter(u=>matches(u,where)),
    findOne:async({where})=>users.find(u=>matches(u,where)),
    create:async data=>{const row={id:users.length+1,...data};users.push(row);return row;}
  };
  const DriverProfile={
    findOne:async({where})=>profiles.find(p=>matches(p,where)),
    create:async data=>{profiles.push(data);return data;}
  };
  const Branch={findOne:async()=>({id:4})};
  const sequelize={transaction:async fn=>fn({LOCK:{UPDATE:'UPDATE'}})};
  const registration=localDriverRegistration({User,DriverProfile,Branch,sequelize,Op:{in:IN}});
  process.env.NODE_ENV='production';
  await assert.rejects(()=>registration.target(phone),{status:403});
  process.env.NODE_ENV='development'; process.env.DB_HOST='127.0.0.1';
  activateLocalDriverDebug('a'.repeat(64));
  const target=await registration.target(phone);
  assert.equal(target,NEW_DRIVER);
  const code=issueLocalDriverOtp(phone,target);
  assert.equal(users.length,1);
  assert.equal(consumeLocalDriverOtp(phone,'000000'),null);
  const verified=consumeLocalDriverOtp(phone,code);
  assert.equal(verified,NEW_DRIVER);
  const driver=await registration.complete(phone,verified);
  assert.equal(driver.role,'DRIVER');
  assert.equal(driver.mobile,null);
  assert.equal(driver.verifiedAt,null);
  assert.equal(driver.branchId,4);
  assert.equal(driver.mustChangePassword,false);
  assert.equal(users[0].role,'CUSTOMER');
  assert.equal(users[0].mobile,phone);
  assert.equal(profiles[0].verification,'NOT_SUBMITTED');
  assert.equal(profiles[0].available,false);
  assert.equal(profiles[0].adminEnabled,false);
  assert.equal(consumeLocalDriverOtp(phone,code),null);
  assert.equal(await registration.target(phone),String(driver.id));
  assert.equal((await registration.complete(phone,String(driver.id))).id,driver.id);
  assert.equal(users.length,2);
  await assert.rejects(()=>registration.complete(phone,NEW_DRIVER),{status:409});
  driver.active=false;
  await assert.rejects(()=>registration.target(phone),{status:403});
  users.push({id:3,role:'DRIVER',active:true,mobile:'9000000002',mustChangePassword:false});
  profiles.push({userId:3});
  assert.equal(await registration.target('9000000002'),'3');
  assert.equal((await registration.complete('9000000002','3')).id,3);
  process.env.NODE_ENV='production';
  await assert.rejects(()=>registration.complete(phone,NEW_DRIVER),{status:403});
});
