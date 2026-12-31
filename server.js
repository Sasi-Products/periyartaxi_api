import { validateConfig } from './src/services/authorizedOtpPolicy.js';
import './src/config/env.js';
import {start as startPaymentExceptionWorker} from './src/workers/paymentExceptionWorker.js';
import http from 'node:http';
import { localDriverDebugActive } from './src/services/localDriverDebugOtp.js';
import app from './src/index.js';
import { sequelize } from './src/models/index.js';
import { configure } from './src/services/socket.js';
import { start as startDispatchWorker } from './src/workers/dispatchWorker.js';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.includes('REPLACE_WITH')) {
  throw new Error('Set JWT_SECRET to a secure random value of at least 32 characters');
}
if (process.env.NODE_ENV === 'production' && process.env.OTP_DEV_MODE === 'true') {
  throw new Error('Disable OTP_DEV_MODE in production');
}
validateConfig();
const server = http.createServer(app);
configure(server);

async function startServer() {
  await sequelize.authenticate();
  console.log("MySQL connected");

  const port = Number(process.env.PORT || 8081);

  const onListening = () => {
    console.log(`Periyar Taxi API on port ${port}`);
    if (localDriverDebugActive()) console.log('Driver local debug OTP enabled on 127.0.0.1 only');
  };
  if (process.env.CUSTOMER_OTP_DELIVERY === 'local_console' || localDriverDebugActive()) server.listen(port, '127.0.0.1', onListening);
  else server.listen(port, onListening);

  startDispatchWorker();
  startPaymentExceptionWorker();
}

startServer().catch((error) => {
  console.error("Startup failed:", error);
  process.exit(1);
});

