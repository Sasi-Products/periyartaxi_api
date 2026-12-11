import '../src/config/env.js';
import { activateStagingOtp, STAGING_DB, STAGING_DB_USER } from '../src/services/stagingOtpPolicy.js';
import http from 'node:http';

// Validate before loading the database or any application services.
activateStagingOtp();
const { sequelize } = await import('../src/models/index.js');
try {
  await sequelize.authenticate();
  const [rows] = await sequelize.query('SELECT DATABASE() AS db, CURRENT_USER() AS dbUser');
  if (rows[0]?.db !== STAGING_DB || rows[0]?.dbUser?.split('@')[0] !== STAGING_DB_USER) {
    throw new Error('Unexpected database identity. Refusing to start.');
  }
  // Never alter or reset schema. This operation is only for a new isolated database.
  if (process.argv.includes('--init')) {
    await sequelize.sync();
    await sequelize.close();
    console.log('Private test database schema initialized.');
  } else {
    const { default: app } = await import('../src/index.js');
    const { configure } = await import('../src/services/socket.js');
    const server = http.createServer((req,res) => {
      // Avoid accidental exposure through the normal public Plesk reverse proxy.
      const host = req.headers.host || '';
      const forwarded = Object.keys(req.headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-') || key === 'x-real-ip');
      if (req.socket.remoteAddress !== '127.0.0.1' || forwarded || !/^127\.0\.0\.1:(8081|8082)$/.test(host)) {
        res.writeHead(403, {'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify({error:'Private test API is not available through a public proxy.'}));
        return;
      }
      app(req,res);
    });
    configure(server);
    server.listen(8082, '127.0.0.1', () => console.log('Private test API: 127.0.0.1:8082 (SSH tunnel only)'));
    server.on('error', error => { console.error('Private test server failed:',error.message); process.exit(1); });
  }
} catch (error) {
  console.error('Private OTP test startup failed:', error.message);
  await sequelize.close();
  process.exitCode = 1;
}
