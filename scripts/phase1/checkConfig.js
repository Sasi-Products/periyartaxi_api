import '../../src/config/env.js';
const required=['DB_NAME','DB_HOST','DB_USER','JWT_SECRET'];
const missing=required.filter(k=>!process.env[k]);
if(missing.length){console.error('Missing configuration keys:',missing.join(', '));process.exitCode=1;}
if(process.env.JWT_SECRET&&process.env.JWT_SECRET.length<32){console.error('JWT_SECRET must have at least 32 characters');process.exitCode=1;}
if(process.env.DB_PORT&&(!/^\d+$/.test(process.env.DB_PORT)||Number(process.env.DB_PORT)>65535)){console.error('Invalid DB_PORT');process.exitCode=1;}
if(!process.exitCode)console.log('Backend required configuration keys present; secret values not printed.');
