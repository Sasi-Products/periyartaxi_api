import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {User,sequelize} from '../src/models/index.js';
import app from '../src/index.js';
test('corporate routes use authentication, enforce permissions and lock readonly mutations',async()=>{
 const old=User.findByPk,oldQuery=sequelize.query,oldSecret=process.env.JWT_SECRET;
 process.env.JWT_SECRET='corporate-test-only';const account={id:500,active:true,role:'ADMIN',branchId:6,tokenVersion:0,permissions:['fleet.view','management.readonly']};
 User.findByPk=async()=>account;
 const queries=[];sequelize.query=async(sql,options)=>{queries.push({sql,options});return []};
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port+'/api/corporate';
 const headers={Authorization:'Bearer '+jwt.sign({sub:account.id,role:account.role,ver:0},process.env.JWT_SECRET), 'Content-Type':'application/json'};
 try{
  assert.equal((await fetch(base+'/fleet')).status,401);
  assert.equal((await fetch(base+'/companies',{headers})).status,403);
  assert.equal((await fetch(base+'/fleet?branchId=999',{headers})).status,200);
  assert.equal(queries.at(-1).options.replacements.branch,6);
  assert.equal((await fetch(base+'/operations',{method:'POST',headers,body:'{}'})).status,403);
 }finally{User.findByPk=old;sequelize.query=oldQuery;if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;await new Promise(resolve=>server.close(resolve))}
});
