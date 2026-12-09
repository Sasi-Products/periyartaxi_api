import { Branch, OutstationPlan, PricingRule, sequelize } from '../models/index.js';
import { wrap, fail, num, positive } from '../utils/http.js';
import { branchGuard } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { VEHICLE_CATEGORIES } from '../utils/vehicleCategories.js';
import { DEFAULTS } from '../services/fare.js';
import { isOverlap, planSnapshot } from '../utils/outstationPlans.js';

const VEHICLES = new Set(['ALL', ...VEHICLE_CATEGORIES]);
const BANDS = new Set(['BELOW', 'ABOVE']);
const toObject = value => {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
};

async function thresholdFor(branchId, vehicleType, transaction) {
  const rows = await PricingRule.findAll({
    where: { branchId, service: 'OUTSTATION', active: true }, transaction, lock: transaction.LOCK.UPDATE,
    order: [['version', 'DESC'], ['id', 'DESC']],
  });
  const match = rows.find(row => row.vehicleType === vehicleType) || rows.find(row => row.vehicleType === 'ALL');
  const threshold = Number(toObject(match?.config).shortThresholdKm ?? DEFAULTS.OUTSTATION.shortThresholdKm);
  if (!Number.isFinite(threshold) || threshold < 2) fail(422, 'Set a valid Outstation distance split before adding plans');
  return threshold;
}

function validate(body, threshold) {
  const vehicleType = String(body.vehicleType || 'ALL').toUpperCase();
  if (!VEHICLES.has(vehicleType)) fail(400, 'Select a valid taxi vehicle category');
  const band = String(body.band || '').toUpperCase();
  if (!BANDS.has(band)) fail(400, 'Select below or above threshold');
  const name = String(body.name || '').trim();
  if (!name || name.length > 120) fail(400, 'Enter a plan name (maximum 120 characters)');
  const minKm = num(body.minKm, 'from kilometre');
  // A blank upper bound means unlimited, but ONLY for the above-threshold band.
  const maxKm = body.maxKm === '' || body.maxKm === null || body.maxKm === undefined
    ? null : num(body.maxKm, 'up to kilometre');
  const minHours = num(body.minHours ?? 0, 'from hours');
  const maxHours = body.maxHours === '' || body.maxHours === null || body.maxHours === undefined
    ? null : num(body.maxHours, 'up to hours');
  if ([minKm,maxKm,minHours,maxHours].some(value => value !== null && Math.abs(value*100-Math.round(value*100))>1e-7))
    fail(400, 'Use up to two decimal places for plan boundaries');
  if (maxHours !== null && maxHours <= minHours) fail(400, 'Up to hours must exceed From hours');
  const includedKm = num(body.includedKm, 'included kilometres');
  const includedHours = num(body.includedHours, 'included hours');
  const baseFare = num(body.baseFare, 'base fare');
  const extraKm = num(body.extraKm, 'additional kilometre rate');
  const extraHour = num(body.extraHour, 'additional hour rate');
  if (!Number.isFinite(minKm) || minKm > 20000 || maxKm !== null && maxKm > 20000) fail(400, 'KM range is too large');
  if (maxKm !== null && maxKm <= minKm) fail(400, 'Up to KM must be greater than From KM');
  if (band === 'BELOW' && (minKm >= threshold || maxKm === null || maxKm > threshold)) {
    fail(400, `Below ${threshold} KM plans must have a From KM below ${threshold} and an Up to KM at most ${threshold}`);
  }
  if (band === 'ABOVE' && (minKm < threshold || maxKm !== null && maxKm <= threshold)) {
    fail(400, `Above ${threshold} KM plans must begin at or after ${threshold} KM`);
  }
  if (minHours > 1000 || maxHours !== null && maxHours > 1000 || includedKm > 20000 || includedHours > 1000 || baseFare > 1e7 || extraKm > 1e5 || extraHour > 1e5) fail(400, 'Plan values exceed allowed limits');
  if (includedKm > (maxKm ?? Infinity)) fail(400, 'Included KM cannot exceed the plan upper distance');
  return {
    vehicleType, band, name, minKm, maxKm, minHours, maxHours, includedKm, includedHours,
    baseFare, extraKm, extraHour, active: body.active === undefined ? true : body.active === true,
  };
}

export const list = wrap(async (req, res) => {
  const branchId = positive(req.query.branchId || req.user.branchId, 'branch ID');
  branchGuard(req, branchId);
  const rows = await OutstationPlan.findAll({
    where: { branchId },
    order: [['band', 'ASC'], ['vehicleType', 'ASC'], ['minKm', 'ASC'], ['id', 'ASC']],
  });
  res.json(rows.map(planSnapshot));
});

// Lock the branch while validating ranges, so concurrent edits cannot create overlaps.
async function save(req, editId = null) {
  const branchId = editId ? null : positive(req.body.branchId, 'branch ID');
  return sequelize.transaction(async transaction => {
    let existing = editId ? await OutstationPlan.findByPk(editId, { transaction }) : null;
    if (editId && !existing) fail(404, 'Outstation plan not found');
    const scopeBranch = existing?.branchId || branchId;
    branchGuard(req, scopeBranch);
    const branch = await Branch.findByPk(scopeBranch, { transaction, lock: transaction.LOCK.UPDATE });
    if (!branch) fail(404, 'Branch not found');
    if (editId) existing = await OutstationPlan.findByPk(editId, { transaction, lock: transaction.LOCK.UPDATE });
    const merged = { ...(existing?.toJSON() || {}), ...req.body };
    if (editId && req.body.branchId && Number(req.body.branchId) !== Number(scopeBranch)) fail(400, 'Cannot move a plan to another branch');
    const vehicleType = String(merged.vehicleType || 'ALL').toUpperCase();
    const threshold = await thresholdFor(scopeBranch, vehicleType, transaction);
    const data = validate(merged, threshold);
    if (data.active) {
      const plans = await OutstationPlan.findAll({
        where: { branchId: scopeBranch, band: data.band, vehicleType: data.vehicleType, active: true }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (plans.some(row => row.id !== editId && isOverlap(row, data))) {
        fail(409, 'Another active plan overlaps this KM and hour range for the same branch and vehicle category');
      }
    }
    const before = existing?.toJSON() ?? null;
    const row = existing ? await existing.update(data, { transaction })
      : await OutstationPlan.create({ ...data, branchId: scopeBranch }, { transaction });
    return { row, before };
  });
}

export const create = wrap(async (req, res) => {
  const { row } = await save(req);
  await audit(req, 'OUTSTATION_PLAN_CREATED', 'OutstationPlan', row.id, null, row.toJSON());
  res.status(201).json(planSnapshot(row));
});
export const update = wrap(async (req, res) => {
  const { row, before } = await save(req, positive(req.params.id));
  await audit(req, 'OUTSTATION_PLAN_UPDATED', 'OutstationPlan', row.id, before, row.toJSON());
  res.json(planSnapshot(row));
});
export const remove = wrap(async (req, res) => {
  const row = await OutstationPlan.findByPk(positive(req.params.id));
  if (!row) fail(404, 'Outstation plan not found');
  branchGuard(req, row.branchId);
  await row.update({ active: false });
  await audit(req, 'OUTSTATION_PLAN_DEACTIVATED', 'OutstationPlan', row.id);
  res.json({ id: row.id, active: false, message: 'Plan deactivated; historical booking rates preserved' });
});
