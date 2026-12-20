import { fail } from '../utils/http.js';
import { localDriverDebugActive } from './localDriverDebugOtp.js';

export const NEW_DRIVER = 'new-driver';
const localUsername = mobile => 'local-driver-' + mobile;

// Keep test registrations separate from real mobile identities. A customer may
// have the same phone number, but the new driver never inherits that account.
export function localDriverRegistration({ User, DriverProfile, Branch, sequelize, Op }) {
  function ensureLocal() {
    if (!localDriverDebugActive()) fail(403, 'Local driver registration is disabled');
  }
  async function inspect(mobile, transaction) {
    ensureLocal();
    const options = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
    const drivers = await User.findAll({
      where: { role:'DRIVER', mobile:{[Op.in]:[mobile,'+91'+mobile,'91'+mobile]} },
      limit:2, ...options
    });
    const local = await User.findOne({where:{username:localUsername(mobile)}, ...options});
    if (drivers.length > 1 || (drivers.length && local && String(drivers[0].id)!==String(local.id))) {
      fail(409, 'Multiple driver accounts match this number. Contact your administrator.');
    }
    if (local && !drivers.length && (local.role!=='DRIVER' || local.mobile!=null || local.passwordHash!=null)) {
      fail(409, 'This local driver login is unavailable.');
    }
    const user = drivers[0] || local;
    if (!user) return null;
    if (!user.active || user.role!=='DRIVER') fail(403,'This driver account is inactive.');
    if (user.mustChangePassword) fail(403,'Complete the temporary password setup for this driver first.');
    return user;
  }
  async function target(mobile) {
    const user = await inspect(mobile);
    return user ? String(user.id) : NEW_DRIVER;
  }
  async function complete(mobile, expectedTarget) {
    ensureLocal();
    try {
      return await sequelize.transaction(async transaction => {
        const user = await inspect(mobile, transaction);
        const actualTarget = user ? String(user.id) : NEW_DRIVER;
        if (actualTarget !== expectedTarget) fail(409, 'Account changed. Request a new OTP.');
        if (user) {
          const profile = await DriverProfile.findOne({where:{userId:user.id},transaction});
          if (!profile) fail(409, 'Driver profile missing. Contact your administrator.');
          return user;
        }
        const defaultName = process.env.DEFAULT_BRANCH_NAME;
        const branch = (defaultName && await Branch.findOne({where:{name:defaultName,active:true},transaction})) ||
          await Branch.findOne({where:{active:true},order:[['id','ASC']],transaction});
        const created = await User.create({
          username:localUsername(mobile), name:'New Driver',
          mobile:null, unverifiedMobile:null, passwordHash:null, verifiedAt:null,
          branchId:branch?.id ?? null, role:'DRIVER', active:true,
          mustChangePassword:false, permissions:[], tokenVersion:0
        },{transaction});
        await DriverProfile.create({
          userId:created.id, employeeCode:'PTD-'+String(created.id).padStart(5,'0'),
          verification:'NOT_SUBMITTED', available:false, adminEnabled:false,
          documents:{}, documentFiles:{}, backgroundCheckStatus:'NOT_STARTED'
        },{transaction});
        return created;
      });
    } catch (error) {
      if (error.name==='SequelizeUniqueConstraintError') fail(409,'Registration changed. Request a new OTP.');
      throw error;
    }
  }
  return { target, complete };
}
