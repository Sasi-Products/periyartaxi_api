import '../src/config/env.js';
import { issueManualCustomerOtp } from '../src/services/manualCustomerOtp.js';
import { sequelize } from '../src/models/index.js';

try {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/issueManualCustomerOtp.js <tester mobile>');
  const result = await issueManualCustomerOtp(process.argv[2]);
  // Private interactive administrator terminal only. Never print this in application logs.
  process.stdout.write(`One-time code: ${result.code}\nExpires in ${result.expiresInSeconds} seconds. Share privately with the approved tester only.\n`);
} catch (error) {
  console.error(error.status ? error.message : 'Could not issue test code. Check VPS database connection and configuration.');
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
