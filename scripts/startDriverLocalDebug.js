import '../src/config/env.js';
import crypto from 'node:crypto';
import { activateLocalDriverDebug } from '../src/services/localDriverDebugOtp.js';

// A local debug session must never issue tokens accepted by a production server.
activateLocalDriverDebug(process.env.DRIVER_LOCAL_DEBUG_KEY);
process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
process.env.JWT_EXPIRES_IN = '2h';
process.env.PORT = '8081';
delete process.env.DRIVER_LOCAL_DEBUG_KEY;
await import('../server.js');
