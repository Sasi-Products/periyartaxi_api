import test from 'node:test';
import assert from 'node:assert/strict';
import { selectOutstationPlan, isOverlap } from '../src/utils/outstationPlans.js';
import { quoteFare } from '../src/services/fare.js';

const plan = (overrides = {}) => ({
  id: 1, name: '100-250 KM / 5 hours', band: 'ABOVE', vehicleType: 'ALL',
  minKm: 100, maxKm: 250, includedKm: 100, includedHours: 5,
  baseFare: 1300, extraKm: 13, extraHour: 80, active: true,
  ...overrides,
});

test('Below-100 kilometres selects below plan using depot billable KM', () => {
  const short = plan({ id: 2, band: 'BELOW', minKm: 0, maxKm: 100, includedKm: 30,
    includedHours: 3, baseFare: 450 });
  const selected = selectOutstationPlan([short, plan()], 80, 100, 'SEDAN');
  assert.equal(selected.id, 2);
  const fare = quoteFare({ service: 'OUTSTATION', distanceKm: 80, hours: 5, outstationPlan: selected });
  assert.equal(fare.total, 450 + (80 - 30) * 13 + (5 - 3) * 80);
});

test('The 100 KM divider uses half-open ranges on both sides', () => {
  const below = plan({ id: 2, band: 'BELOW', minKm: 0, maxKm: 100, includedKm: 30 });
  for (const [km,id] of [[99.99,2],[100,1],[100.01,1]]) {
    assert.equal(selectOutstationPlan([below,plan()], km, 100, 'MINI')?.id, id);
  }
});

test('240 KM depot-to-depot fare does not multiply Sankagiri detours twice', () => {
  const tier = selectOutstationPlan([plan()], 240, 100, 'SUV');
  assert.equal(quoteFare({ service:'OUTSTATION', distanceKm: 240, hours:5, outstationPlan:tier }).total, 3120);
});

test('Exact vehicle category plan overrides ALL fallback', () => {
  const sedan = plan({ id: 3, vehicleType: 'SEDAN', baseFare: 1500 });
  assert.equal(selectOutstationPlan([plan(), sedan], 120, 100, 'SEDAN')?.id, 3);
  assert.equal(selectOutstationPlan([plan(), sedan], 120, 100, 'MINI')?.id, 1);
});

test('Adjacent distance ranges do not overlap; colliding ones do', () => {
  assert.equal(isOverlap(plan({minKm:100,maxKm:200}), plan({minKm:200,maxKm:300})), false);
  assert.equal(isOverlap(plan({minKm:100,maxKm:200}), plan({minKm:199,maxKm:300})), true);
});

test('Last open-ended plan covers any distance at or above its minimum', () => {
  const open=plan({id:10,minKm:250,maxKm:null,includedKm:250,baseFare:3250});
  assert.equal(selectOutstationPlan([plan(),open],400,100,'ALL')?.id,10);
});

test('Price snapshot stays unchanged when a current admin plan changes', () => {
  const original=plan({ id: 12, baseFare: 1300 });
  const saved = [structuredClone(original)];
  original.baseFare = 9000;
  assert.equal(selectOutstationPlan(saved,120,100,'ALL')?.baseFare,1300);
});

test('When a bracket has no plan, original Outstation fare remains available', () => {
  assert.equal(selectOutstationPlan([plan()],95,100,'ALL'),null);
  assert.equal(quoteFare({service:'OUTSTATION',distanceKm:95,hours:3}).total,450+(95-30)*13);
});

test('Different hour ranges can share the same KM range without conflicting', () => {
  const early=plan({id:15,minKm:100,maxKm:200,minHours:0,maxHours:3,includedHours:3});
  const later=plan({id:16,minKm:100,maxKm:200,minHours:3,maxHours:null,includedHours:5});
  assert.equal(isOverlap(early,later),false);
  assert.equal(selectOutstationPlan([early,later],140,100,'ALL',2)?.id,15);
  assert.equal(selectOutstationPlan([early,later],140,100,'ALL',4)?.id,16);
});

test('Time ranges overlapping inside same KM range are rejected', () => {
  const first=plan({minKm:100,maxKm:200,minHours:1,maxHours:5});
  const second=plan({minKm:150,maxKm:250,minHours:4,maxHours:8});
  assert.equal(isOverlap(first,second),true);
});
