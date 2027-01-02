import {ManualDriverPosition} from '../models/ManualDriverPosition.js';
import {confirmedPosition,currentGps} from '../services/manualDriverPosition.js';
import {businessInput} from '../business/driverInput.js';
import {inputLanguage,requireLanguage} from '../utils/i18n.js';
import {notifyLocalized} from '../services/fcm.js';
import bcrypt from 'bcryptjs';
import SequelizePkg from 'sequelize';
const { Op } = SequelizePkg;
import {
  sequelize, Branch, User, DriverProfile, DriverShift, DriverLocation, Vehicle, DriverMonthlyMark, Ride, RideDriver, Review, Assignment, AuditLog,
} from '../models/index.js';
import { wrap, fail, positive, num } from '../utils/http.js';
import { mobile } from '../utils/validate.js';
import { branchGuard,hasPermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { sessionEvents } from '../services/customerSessions.js';
import {
  REQUIRED_DRIVER_DOCS, DRIVER_DOC_KEYS, saveDriverDocuments,
  removeDriverDocuments, driverDocumentLinks, sendDriverDocument,
} from '../services/driverFiles.js';

const salaryTypes = ['MONTHLY', 'WEEKLY', 'DAILY', 'PER_TRIP', 'HOURLY'];
const LANGUAGES = ['Tamil','English','Hindi','Malayalam','Kannada','Telugu','Urdu','Other'];
const employmentKinds = ['PERMANENT', 'ACTING'];
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const optional = (v, max = 200) => text(v, max) || null;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

function date(v, key, required = false) {
  if (!v) {
    if (required) fail(400, `${key} required`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z')) ||
    new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v) fail(400, `Invalid ${key}`);
  return v;
}
function address(value, required = false) {
  let item = value;
  if (typeof item === 'string') {
    try { item = JSON.parse(item); } catch { fail(400, 'Invalid address JSON'); }
  }
  if (item == null || item === '') {
    if (required) fail(400, 'Permanent address is required');
    return null;
  }
  if (typeof item !== 'object' || Array.isArray(item)) fail(400, 'Invalid address');
  const result = {
    line1: text(item.line1, 180), line2: optional(item.line2, 180),
    city: text(item.city, 100), district: text(item.district, 100),
    state: text(item.state || 'Tamil Nadu', 100), pincode: text(item.pincode, 6),
  };
  if (required && (!result.line1 || !result.city || !result.district || !result.state || !/^\d{6}$/.test(result.pincode))) {
    fail(400, 'Complete permanent address and 6-digit pincode required');
  }
  if (!required && ['line1','line2','city','district','pincode'].every(k => !result[k])) return null;
  if (!result.line1 || !result.city || !result.district || !/^\d{6}$/.test(result.pincode)) {
    fail(400, 'Complete temporary address or leave it blank');
  }
  return result;
}
function selectedProfileFields(body, { isDriver = false } = {}) {
  const fields = [
    'licenseNumber','licenseExpiry','aadhaarLast4','homeLat','homeLng',
    'email','dateOfBirth','joinedOn','experienceYears','licenseClasses',
    'permanentAddress','temporaryAddress','emergencyName','emergencyMobile',
    'emergencyRelation','bloodGroup','languages','referenceName','referenceMobile',
    'onboardingNote','backgroundCheckStatus','backgroundCheckDate',
    'kind','salaryType','salaryRate','overtimeRate','emergencyContacts','rentCapabilities',
  ];
  const selfRestricted = ['backgroundCheckStatus','backgroundCheckDate','onboardingNote','kind','salaryType','salaryRate','overtimeRate','adminEnabled','joinedOn'];
  const result = {};
  for (const field of fields) {
    if (body[field] === undefined || (isDriver && selfRestricted.includes(field))) continue;
    const v = body[field];
    if (['permanentAddress','temporaryAddress'].includes(field)) result[field] = address(v, field === 'permanentAddress');
    else if (['licenseExpiry','dateOfBirth','joinedOn','backgroundCheckDate'].includes(field)) result[field] = date(v, field);
    else if (field === 'aadhaarLast4') {
      if (v && !/^\d{4}$/.test(String(v))) fail(400, 'Aadhaar: last four digits only');
      result[field] = v || null;
    } else if (['homeLat','homeLng','experienceYears','salaryRate','overtimeRate'].includes(field)) {
      if (v === '' || v == null) result[field] = null;
      else result[field] = num(v, field, field === 'homeLat' ? -90 : field === 'homeLng' ? -180 : 0);
    } else if (['emergencyMobile','referenceMobile'].includes(field)) result[field] = v ? mobile(v) : null;
    else if (field === 'emergencyContacts') {
      let contacts = v; if (typeof contacts === 'string') { try { contacts = JSON.parse(contacts); } catch { fail(400,'Invalid emergency contacts'); } }
      if (!Array.isArray(contacts)) fail(400,'Emergency contacts must be a list');
      result[field] = contacts.map((c,i) => {
        const name = text(c?.name,140), relation = text(c?.relation,60), phone = mobile(c?.mobile);
        if (!name || !relation || !phone) fail(400,`Complete emergency contact ${i+1}`);
        return {name,mobile:phone,relation};
      });
    } else if (field === 'rentCapabilities') {
      let caps=v; if(typeof caps==='string'){try{caps=JSON.parse(caps)}catch{fail(400,'Invalid driver rent capabilities')}}
      if(!Array.isArray(caps)||caps.some(c=>!['MANUAL','AUTOMATIC','LUXURY'].includes(c))) fail(400,'Choose valid driver rent capabilities');
      result[field]=[...new Set(caps)];
    } else if (field === 'languages') {
      const list=Array.isArray(v)?v:String(v||'').split(',').map(x=>x.trim()).filter(Boolean);
      if(list.length>12||list.some(x=>!LANGUAGES.includes(x)))fail(400,'Choose known languages');
      result.languages=[...new Set(list)].join(', ');
    } else if (field === 'salaryType') {
      if (!salaryTypes.includes(v)) fail(400, 'Invalid salary type');
      result[field] = v;
    } else if (field === 'kind') {
      if (!employmentKinds.includes(v)) fail(400, 'Invalid employment type');
      result[field] = v;
    } else if (field === 'backgroundCheckStatus') {
      if (!['NOT_STARTED','PENDING','CLEARED','FLAGGED'].includes(v)) fail(400, 'Invalid background check status');
      result[field] = v;
    } else result[field] = optional(v, field === 'onboardingNote' ? 2000 : 160);
  }
  if (result.salaryRate < 0 || result.overtimeRate < 0) fail(400,'Salary and overtime rate cannot be negative');
  if (result.experienceYears != null && (!Number.isInteger(result.experienceYears) || result.experienceYears > 75)) fail(400, 'Invalid driving experience');
  if (result.homeLat != null && result.homeLat > 90) fail(400, 'Invalid home latitude');
  if (result.homeLng != null && result.homeLng > 180) fail(400, 'Invalid home longitude');
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) fail(400, 'Invalid email address');
  if (result.licenseExpiry && result.licenseExpiry < today()) fail(400, 'Driving license has expired');
  return result;
}
async function findDriver(req, param = req.params.id) {
  const userId = param === 'me' ? req.user.id : positive(param, 'driver ID');
  const user = await User.findByPk(userId);
  if (!user || user.role !== 'DRIVER') fail(404, 'Driver not found');
  if (req.user.role === 'DRIVER') {
    if (user.id !== req.user.id) fail(403, 'Access denied');
  } else {
    if (!['SUPER_ADMIN', 'ADMIN'].includes(req.user.role)) fail(403, 'Access denied');
    if (req.user.role === 'ADMIN' && !hasPermission(req.user,'drivers.manage')) fail(403, 'Missing drivers.manage permission');
    branchGuard(req, user.branchId);
  }
  const profile = await DriverProfile.findOne({ where: { userId } });
  if (!profile) fail(404, 'Driver profile missing');
  return { user, profile };
}

export const list = wrap(async (req, res) => {
  const where = { role: 'DRIVER' };
  if(req.query.preferredLanguage||req.query.preferred_language)where.preferredLanguage=requireLanguage(req.query.preferredLanguage||req.query.preferred_language);
  if (req.user.role === 'ADMIN') where.branchId = req.user.branchId;
  else if (req.query.branchId) where.branchId = positive(req.query.branchId);
  const users = await User.findAll({ where, attributes: { exclude: ['passwordHash'] }, order: [['id', 'DESC']] });
  const profiles = await DriverProfile.findAll({ where: { userId: { [Op.in]: users.map((user) => user.id) } } });
  const lookup = new Map(profiles.map((p) => [p.userId, p.toJSON()]));
  if(req.query.businessModel&&!['REVIEW_REQUIRED','COMPANY','ATTACHED','ACTING'].includes(req.query.businessModel))fail(400,'Invalid business model filter');
  res.json(users.filter(user=>!req.query.businessModel||lookup.get(user.id)?.businessModel===req.query.businessModel).map((user) => ({ ...user.toJSON(), preferred_language:user.preferredLanguage, profile: lookup.get(user.id) || null })));
});
export const profile = wrap(async (req, res) => {
  const { user, profile: p } = await findDriver(req, req.user.role === 'DRIVER' ? 'me' : req.params.id);
  const safe = user.toJSON(); delete safe.passwordHash;
  res.json({ user: safe, profile: p, preferredLanguage:user.preferredLanguage });
});

// One transaction creates login and driver profile, and private files are cleaned up if it fails.
export const onboard = wrap(async (req, res) => {
  const body = req.body;
  if(req.user.role!=='SUPER_ADMIN'&&['salaryRate','salaryType','overtimeRate'].some(k=>body[k]!=null&&body[k]!==''))fail(403,'Only Super Admin can configure salary and overtime');
  const name = text(body.name, 140);
  const username = text(body.username, 80);
  const password = String(body.password || '');
  if (name.length < 3) fail(400, 'Driver full name required');
  if (!/^[a-zA-Z][a-zA-Z0-9_.-]{3,39}$/.test(username)) fail(400, 'Username must contain 4–40 letters, numbers, dots, underscores or hyphens');
  if (password.length < 12 || password.length > 128) fail(400, 'Temporary password must contain 12–128 characters');
  const driverMobile = mobile(body.mobile);
  const branchId = positive(body.branchId, 'branch ID');
  branchGuard(req, branchId);
  const branch = await Branch.findByPk(branchId);
  if (!branch?.active) fail(400, 'Choose an active branch');
  const kind = body.kind || 'PERMANENT';
  if (!employmentKinds.includes(kind)) fail(400, 'Invalid employment type');
  const values = selectedProfileFields(body);
  if(values.salaryType && !salaryTypes.includes(values.salaryType)) fail(400,'Invalid driver salary type');
  if (!values.permanentAddress) fail(400, 'Permanent address required');
  if (!values.emergencyContacts?.length && (!values.emergencyName || !values.emergencyMobile || !values.emergencyRelation)) fail(400, 'At least one emergency contact is required');
  if (values.emergencyContacts?.length) {
    values.emergencyName=values.emergencyContacts[0].name;values.emergencyMobile=values.emergencyContacts[0].mobile;values.emergencyRelation=values.emergencyContacts[0].relation;
  }
  if (!values.licenseNumber || !values.licenseExpiry) fail(400, 'Driving license number and expiry required');
  if (!values.joinedOn) fail(400, 'Joining date required');
  if (!values.dateOfBirth || values.dateOfBirth > new Date(Date.now() - 18 * 365.2425 * 86400000).toISOString().slice(0, 10)) {
    fail(400, 'Driver must be at least 18; verify commercial driving eligibility separately');
  }
  if (!values.aadhaarLast4 || !/^\d{4}$/.test(values.aadhaarLast4)) fail(400, 'Only last four Aadhaar digits required');
  const hasRequiredDocs = REQUIRED_DRIVER_DOCS.every((key) => req.files?.[key]?.length);
  let createdUserId = null;
  let stored = {};
  let result;
  try {
    result = await sequelize.transaction(async (transaction) => {
      const user = await User.create({
        name, username, mobile: driverMobile, branchId, role: 'DRIVER', active: true,
        passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true,
        permissions: [],
      }, { transaction });
      createdUserId = user.id;
      stored = await saveDriverDocuments(req.files, user.id);
      const classification=businessInput(req);
      const profileData = {
        ...values, userId: user.id, kind, ...classification, available: false,
        employeeCode: `PTD-${String(user.id).padStart(5, '0')}`,
        salaryType: values.salaryType || 'MONTHLY', salaryRate: values.salaryRate ?? 0, overtimeRate: values.overtimeRate ?? 0, adminEnabled: true,
        documents: driverDocumentLinks(user.id, stored), documentFiles: stored,
        verification: hasRequiredDocs ? 'PENDING' : 'NOT_SUBMITTED',
      };
      const driver = await DriverProfile.create(profileData, { transaction });
      if(classification.businessModel)await sequelize.models.DriverBusinessModelHistory.create({driverProfileId:driver.id,...classification,updatedBy:req.user.id,effectiveAt:new Date()},{transaction});
      if(classification.businessModel)await AuditLog.create({actorId:req.user.id,action:'DRIVER_BUSINESS_MODEL_CREATED',entity:'DriverProfile',entityId:String(driver.id),before:null,after:classification,ip:req.ip},{transaction});
      return { user, driver };
    });
  } catch (error) {
    if (createdUserId) await removeDriverDocuments(createdUserId, stored);
    throw error;
  }
  await audit(req, 'DRIVER_ONBOARDED', 'DriverProfile', result.driver.id, null, {
    driverId: result.user.id, branchId, kind, employeeCode: result.driver.employeeCode,
  });
  res.status(201).json({
    message: 'Driver created. Share temporary credentials securely; driver must change password at first login.',
    id: result.user.id, name: result.user.name, username: result.user.username,
    employeeCode: result.driver.employeeCode,
    verification: result.driver.verification,
    uploadedDocuments: Object.keys(stored),
  });
});

export const updateProfile = wrap(async (req, res) => {
  if(req.user.role!=='SUPER_ADMIN'&&['salaryRate','salaryType','overtimeRate'].some(k=>req.body[k]!==undefined))fail(403,'Only Super Admin can configure salary and overtime');
  const { profile: p, user } = await findDriver(req, req.user.role === 'DRIVER' ? 'me' : req.params.id);
  if (!user.active) fail(409,'Inactive driver cannot be edited');
  const fields = selectedProfileFields(req.body, { isDriver: req.user.role === 'DRIVER' });
  if (req.body.documents !== undefined) {
    // Retained for older driver app's own upload workflow. No arbitrary external URLs.
    const docs = req.body.documents;
    if (!docs || typeof docs !== 'object' || Array.isArray(docs)) fail(400, 'Invalid documents');
    for (const [key, value] of Object.entries(docs)) {
      if (!DRIVER_DOC_KEYS.includes(key) || !/^\/api\/uploads\/user_\d+_[a-f0-9]{32}\.(jpg|png|webp|pdf)$/.test(value)) fail(400, 'Invalid uploaded document URL');
      const owner = Number(value.split('_')[1]);
      if (owner !== req.user.id) fail(403, 'Document must belong to uploading account');
    }
    fields.documents = { ...(p.documents || {}), ...docs };
  }
  const sensitiveUpdate = ['licenseNumber', 'licenseExpiry', 'aadhaarLast4', 'documents'].some((key) => fields[key] !== undefined);
  if (sensitiveUpdate) Object.assign(fields, { verification: 'NOT_SUBMITTED', available: false });
  const lang=inputLanguage(req.body);
  await sequelize.transaction(async transaction=>{if(lang!==undefined)await user.update({preferredLanguage:lang},{transaction});await p.update(fields,{transaction});});
  await p.reload();
  await audit(req, 'DRIVER_PROFILE_UPDATED', 'DriverProfile', p.id, null, { fields: Object.keys(fields) });
  res.json(p);
});

export const uploadDocuments = wrap(async (req, res) => {
  const { profile: p, user } = await findDriver(req, req.params.id || 'me');
  if (!user.active) fail(409,'Inactive driver cannot upload documents');
  if (!Object.keys(req.files || {}).length) fail(400, 'Select at least one document');
  const stored = await saveDriverDocuments(req.files, user.id);
  const previous = p.documentFiles || {};
  const next = { ...previous, ...stored };
  const docs = { ...(p.documents || {}), ...driverDocumentLinks(user.id, stored) };
  try {
    await p.update({ documentFiles: next, documents: docs, verification: 'NOT_SUBMITTED', available: false });
  } catch (error) { await removeDriverDocuments(user.id, stored); throw error; }
  await removeDriverDocuments(user.id, Object.fromEntries(Object.keys(stored).filter((k) => previous[k]).map((k) => [k, previous[k]])));
  await audit(req, 'DRIVER_DOCUMENTS_UPLOADED', 'DriverProfile', p.id, null, { categories: Object.keys(stored) });
  res.json({ message: 'Private documents saved; submit for verification', documents: docs });
});

export const viewDocument = wrap(async (req, res) => {
  const { profile: p, user } = await findDriver(req, req.params.id);
  const key = req.params.key;
  if (!DRIVER_DOC_KEYS.includes(key)) fail(404, 'Document not found');
  const filename = p.documentFiles?.[key];
  if (!filename) fail(404, 'Private document not found');
  await sendDriverDocument(res, user.id, filename);
});

function hasDocuments(p) {
  return REQUIRED_DRIVER_DOCS.every((key) => !!p.documents?.[key]);
}
export const submit = wrap(async (req, res) => {
  const { profile: p, user } = await findDriver(req, req.params.id || 'me');
  if (!user.active) fail(409,'Inactive driver cannot submit for verification');
  if (!p.licenseNumber || !p.aadhaarLast4 || !hasDocuments(p)) fail(422, 'Driving license, masked Aadhaar and photo are required');
  if (!p.licenseExpiry || p.licenseExpiry < today()) fail(422, 'Valid driving license expiry is required');
  await p.update({ verification: 'PENDING', available: false });
  await audit(req, 'DRIVER_VERIFICATION_SUBMITTED', 'DriverProfile', p.id);
  res.json(p);
});
// Serialize administrative changes with dispatch acceptance/manual assignment.
async function lockManagedDriver(req, transaction, permission = 'drivers.manage') {
  if (!hasPermission(req.user,permission)) fail(403,'Missing driver permission');
  const user = await User.findByPk(positive(req.params.id, 'driver ID'), { transaction, lock: transaction.LOCK.UPDATE });
  if (!user || user.role !== 'DRIVER') fail(404, 'Driver not found');
  branchGuard(req, user.branchId);
  const profile = await DriverProfile.findOne({ where: { userId: user.id }, transaction, lock: transaction.LOCK.UPDATE });
  if (!profile) fail(404, 'Driver profile missing');
  return { user, profile };
}
async function ensureNoActiveRide(userId, transaction) {
  const status = { [Op.notIn]: ['COMPLETED','CANCELLED'] };
  const secondary = await RideDriver.findAll({ where: { driverId: userId, status: 'ASSIGNED' }, attributes: ['rideId'], transaction });
  const rideIds = secondary.map(row => row.rideId);
  if (await Ride.count({ where: { status, [Op.or]: [{ assignedDriverId: userId }, { id: { [Op.in]: rideIds } }] }, transaction })) {
    fail(409, 'Driver has an unfinished ride. Complete or reassign it before making this change.');
  }
}
async function recordDriverAudit(req, transaction, action, profileId, before, after) {
  await AuditLog.create({ actorId: req.user.id, action, entity: 'DriverProfile', entityId: String(profileId), before, after, ip: req.ip }, { transaction });
}

// Administrative editor: identity, login, onboarding fields and replacement documents in one save.
// Never accept a raw verification status or password hash through this endpoint.
export const editDetails = wrap(async (req, res) => {
  const body = req.body || {};
  if(req.user.role!=='SUPER_ADMIN'&&['salaryRate','salaryType','overtimeRate'].some(k=>body[k]!==undefined))fail(403,'Only Super Admin can configure salary and overtime');
  const fields = selectedProfileFields(body);
  if (fields.emergencyContacts !== undefined) {
    if (!fields.emergencyContacts.length) fail(400, 'At least one emergency contact is required');
    const first = fields.emergencyContacts[0];
    Object.assign(fields, { emergencyName: first.name, emergencyMobile: first.mobile, emergencyRelation: first.relation });
  }
  if (fields.dateOfBirth && fields.dateOfBirth > new Date(Date.now() - 18 * 365.2425 * 86400000).toISOString().slice(0,10)) fail(400,'Driver must be at least 18');
  if (fields.overtimeRate === null) fields.overtimeRate = 0;
  if (fields.salaryRate === null) fields.salaryRate = 0;
  const changes = {};
  const lang=inputLanguage(body);if(lang!==undefined)changes.preferredLanguage=lang;
  if (body.name !== undefined) { changes.name = text(body.name,140); if (changes.name.length < 3) fail(400,'Driver full name required'); }
  if (body.username !== undefined) { changes.username = text(body.username,80); if (!/^[a-zA-Z][a-zA-Z0-9_.-]{3,39}$/.test(changes.username)) fail(400,'Username must contain 4–40 letters, numbers, dots, underscores or hyphens'); }
  if (body.mobile !== undefined) changes.mobile = mobile(body.mobile);
  if (body.branchId !== undefined) changes.branchId = positive(body.branchId,'branch ID');
  const password = String(body.password || '');
  if (password && (password.length < 12 || password.length > 128)) fail(400,'Temporary password must contain 12–128 characters');
  if (password) Object.assign(changes,{ passwordHash: await bcrypt.hash(password,12), mustChangePassword:true });
  let stored = {}, previous = {}, driverId, revoke = false, result;
  try {
    result = await sequelize.transaction(async transaction => {
      const {user,profile} = await lockManagedDriver(req,transaction);
      driverId = user.id;
      const classification=businessInput(req,profile);
      if(Object.keys(classification).length){
       await ensureNoActiveRide(driverId,transaction);
       if(await Assignment.count({where:{driverId,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction}))fail(409,'End vehicle assignments before changing business configuration');
       Object.assign(fields,classification,{available:false});
      }
      if (!user.active) fail(409,'Inactive driver cannot be edited');
      const branchChanged = changes.branchId !== undefined && changes.branchId !== user.branchId;
      if (branchChanged) {
        branchGuard(req,changes.branchId);
        if (!(await Branch.findByPk(changes.branchId,{transaction}))?.active) fail(400,'Choose an active branch');
        if (await DriverShift.count({where:{driverId,active:true},transaction}) || await Assignment.count({where:{driverId,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction})) fail(409,'End duty and current/future vehicle assignments before transferring branch');
      }
      const changedIdentity = ['name','mobile'].some(k => changes[k] !== undefined && changes[k] !== user[k]);
      const reviewFields = ['licenseNumber','licenseExpiry','licenseClasses','aadhaarLast4','dateOfBirth','backgroundCheckStatus','backgroundCheckDate'];
      const needsReview = changedIdentity || reviewFields.some(k=>fields[k] !== undefined && String(fields[k]??'') !== String(profile[k]??'')) || Object.keys(req.files||{}).length > 0;
      const jobChanged = fields.kind !== undefined && fields.kind !== profile.kind;
      const capabilitiesChanged = fields.rentCapabilities !== undefined &&
        [...fields.rentCapabilities].sort().join(',') !== [...(profile.rentCapabilities || [])].sort().join(',');
      if (needsReview || branchChanged || password || jobChanged || capabilitiesChanged) await ensureNoActiveRide(driverId,transaction);
      if (Object.keys(req.files||{}).length) {
        previous = profile.documentFiles || {};
        stored = await saveDriverDocuments(req.files,driverId);
        fields.documentFiles = {...previous,...stored};
        fields.documents = {...(profile.documents||{}),...driverDocumentLinks(driverId,stored)};
      }
      if (needsReview) Object.assign(fields,{verification:'NOT_SUBMITTED',verifiedBy:null,verificationNote:null,available:false});
      if (branchChanged) fields.available = false;
      revoke = branchChanged || !!password || ['username','mobile'].some(k=>changes[k]!==undefined && changes[k]!==user[k]);
      if (revoke) changes.tokenVersion = user.tokenVersion + 1;
      const before = {branchId:user.branchId,verification:profile.verification};
      await user.update(changes,{transaction});
      await profile.update(fields,{transaction});
      if(Object.keys(classification).length)await sequelize.models.DriverBusinessModelHistory.create({driverProfileId:profile.id,...classification,updatedBy:req.user.id,effectiveAt:new Date()},{transaction});
      await recordDriverAudit(req,transaction,'DRIVER_DETAILS_EDITED',profile.id,before,{branchId:user.branchId,verification:profile.verification,fields:[...Object.keys(changes).filter(k=>k!=='passwordHash'),...Object.keys(fields)],passwordReset:!!password,documents:Object.keys(stored)});
      const safe = user.toJSON(); delete safe.passwordHash;
      return {user:safe,profile};
    });
  } catch(error) { if(driverId && Object.keys(stored).length) await removeDriverDocuments(driverId,stored); throw error; }
  if (Object.keys(stored).length) await removeDriverDocuments(driverId,Object.fromEntries(Object.keys(stored).filter(k=>previous[k]).map(k=>[k,previous[k]])));
  if (revoke) sessionEvents.emit('user',driverId);
  res.json(result);
});

// Soft deletion reuses the existing inactive-account state. Historical records remain linked.
export const archive = wrap(async (req,res) => {
  const id = await sequelize.transaction(async transaction => {
    const {user,profile} = await lockManagedDriver(req,transaction);
    if (!user.active) return user.id;
    await ensureNoActiveRide(user.id,transaction);
    await user.update({active:false,tokenVersion:user.tokenVersion+1},{transaction});
    await profile.update({adminEnabled:false,available:false},{transaction});
    await DriverShift.update({active:false,endsAt:new Date()},{where:{driverId:user.id,active:true},transaction});
    await Assignment.update({active:false},{where:{driverId:user.id,active:true,[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},transaction});
    await recordDriverAudit(req,transaction,'DRIVER_ARCHIVED',profile.id,{active:true},{active:false,driverId:user.id});
    return user.id;
  });
  sessionEvents.emit('user',id);
  res.json({message:'Driver removed from active directory. History retained.'});
});

export const verify = wrap(async (req, res) => {
  if (typeof req.body.approved !== 'boolean') fail(400,'approved must be true or false');
  const approved = req.body.approved;
  const p = await sequelize.transaction(async transaction => {
    const {user,profile:p} = await lockManagedDriver(req,transaction,'drivers.verify');
    if (!user.active) fail(409,'Inactive driver cannot be verified');
    if (approved) {
      if (!['PENDING','REJECTED'].includes(p.verification)) fail(422,'Submit documents before approval');
      if (!p.licenseNumber || !p.licenseExpiry || p.licenseExpiry < today() || !/^\d{4}$/.test(p.aadhaarLast4||'') || !hasDocuments(p)) fail(422,'Valid license, masked Aadhaar and driver photo are required');
      if (p.backgroundCheckStatus === 'FLAGGED') fail(422,'Resolve flagged background check before approval');
      if (p.joinedOn && !p.documents?.signedAgreement) fail(422,'Signed Periyar Taxi driver agreement is required for approval');
    }
    await ensureNoActiveRide(user.id,transaction);
    const before = {verification:p.verification};
    await p.update({verification:approved?'APPROVED':'REJECTED',verifiedBy:req.user.id,verificationNote:text(req.body.note,500),available:false},{transaction});
    await recordDriverAudit(req,transaction,'DRIVER_VERIFICATION',p.id,before,{verification:p.verification,approved});
    return p;
  });
  await notifyLocalized(p.userId,approved?'DRIVER_APPROVED':'DRIVER_REJECTED');
  res.json(p);
});
export const adminAvailability = wrap(async (req,res) => {
  const { user,profile } = await findDriver(req);
  if(!user.active) fail(409,'Inactive driver cannot be enabled for duty');
  if(typeof req.body.adminEnabled !== 'boolean') fail(400,'adminEnabled must be true/false');
  await profile.update({ adminEnabled: req.body.adminEnabled, available: req.body.adminEnabled ? profile.available : false });
  if(!req.body.adminEnabled) await DriverShift.update({active:false,endsAt:new Date()},{where:{driverId:user.id,active:true}});
  await audit(req,'DRIVER_ADMIN_AVAILABILITY','DriverProfile',profile.id,null,{adminEnabled:profile.adminEnabled});
  res.json({driverId:user.id,adminEnabled:profile.adminEnabled,available:profile.available});
});
export const availability = wrap(async (req, res) => {
  await sequelize.transaction(async transaction => {
  const user = await User.findByPk(req.user.id,{transaction,lock:transaction.LOCK.UPDATE});
  if(!user?.active) fail(403,'Inactive driver');
  const p = await DriverProfile.findOne({ where: { userId: req.user.id },transaction,lock:transaction.LOCK.UPDATE });
  if (!p || p.verification !== 'APPROVED') fail(403, 'Driver is not approved');
  if(typeof req.body.available !== 'boolean') fail(400,'available must be true or false');
  if(req.body.available && !p.adminEnabled) fail(403,'Driver disabled by admin');
  await p.update({ available: req.body.available },{transaction});
  res.json({ available: p.available });
  });
});
export const live = wrap(async (req, res) => {
  const branchId = req.user.role === 'ADMIN' ? req.user.branchId : req.query.branchId;
  const where = branchId ? { branchId: positive(branchId) } : {};
  const [users,rows,manual,trips,assignments]=await Promise.all([
    User.findAll({where:{...where,role:'DRIVER',active:true},attributes:['id','name','branchId']}),
    DriverLocation.findAll({where}),ManualDriverPosition.findAll({where}),
    Ride.findAll({where:{...where,status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']}},attributes:['assignedDriverId','vehicleId']}),
    Assignment.findAll({where:{...where,active:true,startsAt:{[Op.lte]:new Date()},[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:new Date()}}]},order:[['startsAt','DESC']]})
  ]);
  const gpsBy=new Map(rows.map(x=>[Number(x.driverId),x])),manualBy=new Map(manual.map(x=>[Number(x.driverId),x])),busy=new Set(trips.map(x=>Number(x.assignedDriverId)));
  const now=Date.now(),ttl=Math.max(1,Math.min(Number(process.env.LOCATION_STALE_SECONDS)||120,process.env.NODE_ENV==='development'?86400:120));
  res.set('Cache-Control','private, no-store');
  const vehicles=await Vehicle.findAll({where:{id:{[Op.in]:[...new Set([...assignments,...trips].map(x=>x.vehicleId).filter(Boolean))]}},attributes:['id','registration','brand','name']});
  const vehicleBy=new Map(vehicles.map(v=>[Number(v.id),v.toJSON()]));
  res.json(users.map(u=>{const id=Number(u.id),m=manualBy.get(id),gps=currentGps(gpsBy.get(id),u.branchId,now,ttl),pin=confirmedPosition(m,null,u.branchId,now);
    const fix=(!busy.has(id)&&m&&Number(m.confirmedBy)===id)?(pin||gps):(gps||pin);
    const old=gpsBy.get(id);const last=old&&Number(old.branchId)===Number(u.branchId)&&old.lat!=null&&old.lng!=null?{lat:old.lat,lng:old.lng,reportedAt:old.reportedAt,accuracy:old.accuracy}:null;
    const position=fix||last;const vehicleId=trips.find(t=>Number(t.assignedDriverId)===id)?.vehicleId||assignments.find(a=>Number(a.driverId)===id)?.vehicleId;
    return {...position,driverId:id,driverName:u.name,branchId:u.branchId,source:fix?(fix.source||'GPS'):last?'LAST_KNOWN':'NO_LOCATION',locationStatus:fix?'CURRENT':last?'STALE':'UNREPORTED',vehicle:vehicleBy.get(Number(vehicleId))||null};
  }));
});

const markFields=['punctuality','customerService','safety','vehicleCare','attendance'];
export const monthlyMarks=wrap(async(req,res)=>{
 const {user}=await findDriver(req);
 const marks=await DriverMonthlyMark.findAll({where:{driverId:user.id},order:[['month','DESC']],limit:36});
 const month=String(req.query.month||new Date().toISOString().slice(0,7));
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))fail(400,'Invalid month');
 const ids=(await RideDriver.findAll({where:{driverId:user.id},attributes:['rideId']})).map(r=>r.rideId);
 const completed=ids.length?await Ride.findAll({where:{id:ids,status:'COMPLETED'},attributes:['id','endedAt']}):[];
 const tripIds=completed.filter(r=>r.endedAt&&new Date(r.endedAt).toISOString().startsWith(month)).map(r=>r.id);
 const reviews=tripIds.length?await Review.findAll({where:{rideId:tripIds}}):[];
 res.json({marks,evidence:{month,completedTrips:tripIds.length,reviewCount:reviews.length,customerRating:reviews.length?Number((reviews.reduce((a,r)=>a+Number(r.rating||0),0)/reviews.length).toFixed(2)):null}});
});
export const saveMonthlyMarks=wrap(async(req,res)=>{
 const {user}=await findDriver(req);const month=String(req.body.month||'');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))fail(400,'Month must be YYYY-MM');
 const scores={};for(const key of markFields){const score=Number(req.body[key]);if(!Number.isInteger(score)||score<0||score>5)fail(400,`${key}: 0 to 5 required`);scores[key]=score;}
 const total=Number((Object.values(scores).reduce((a,b)=>a+b,0)/5).toFixed(2));
 const [row]=await DriverMonthlyMark.findOrCreate({where:{driverId:user.id,month},defaults:{...scores,total,month,driverId:user.id,branchId:user.branchId,notes:text(req.body.notes,1000),markedBy:req.user.id}});
 await row.update({...scores,total,notes:text(req.body.notes,1000),markedBy:req.user.id});
 await audit(req,'DRIVER_MONTHLY_MARK','DriverMonthlyMark',row.id,null,{driverId:user.id,month,total});res.json(row);
});
