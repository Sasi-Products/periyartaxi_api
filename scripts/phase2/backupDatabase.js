import '../../src/config/env.js';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,chmod,rm,mkdir,stat} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
const name=process.env.DB_NAME;if(!name||!/^[A-Za-z0-9_]+$/.test(name))throw new Error('Review configured DB_NAME before backup');
if(name!==(process.env.PERIYAR_EXPECTED_DATABASE||'periyar_taxi_updated'))throw new Error('Database differs from the expected existing database');
const directory=path.resolve(process.argv[2]||'../PeriyarTaxi_Database_Backups');await mkdir(directory,{recursive:true,mode:0o700});
const temporary=await mkdtemp(path.join(os.tmpdir(),'periyar-db-'));await chmod(temporary,0o700);
const quote=v=>'"'+String(v).replaceAll('\\','\\\\').replaceAll('"','\\"').replaceAll('\n','\\n').replaceAll('\r','\\r')+'"';
const config=path.join(temporary,'client.cnf');
const target=path.join(directory,name+'_'+new Date().toISOString().replaceAll(':','-')+'.sql');
try{
 await writeFile(config,'[client]\nhost='+quote(process.env.DB_HOST||'127.0.0.1')+'\nport='+quote(process.env.DB_PORT||3306)+'\nuser='+quote(process.env.DB_USER||'root')+'\npassword='+quote(process.env.DB_PASSWORD||'')+'\n',{mode:0o600});
 const child=spawn(process.env.PERIYAR_MYSQLDUMP_BIN||'mysqldump',['--defaults-extra-file='+config,'--single-transaction','--skip-lock-tables','--routines','--triggers','--hex-blob',name],{stdio:['ignore','pipe','pipe']});
 const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error('Database dump failed; verify local MySQL client, credentials and permissions')))});
 // Never print client stderr, which can contain connection configuration.
 child.stderr.resume();
 await Promise.all([pipeline(child.stdout,createWriteStream(target,{flags:'wx',mode:0o600})),exited]);
 if((await stat(target)).size<100)throw new Error('Database backup is unexpectedly small');console.log('Database backup completed: '+target);
}catch(error){await rm(target,{force:true});throw error;}finally{await rm(temporary,{recursive:true,force:true});}
