import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerCanTrack, freshDriverFix, outstationPlan } from '../src/services/customerRideView.js';

test('driver artifacts require the owning customer, a driver and an active assignment', () => {
  const ride = {customerId: 10, assignedDriverId: 20, status: 'ARRIVING'};
  const owner = {id: 10, role: 'CUSTOMER'};
  assert.equal(customerCanTrack(ride, owner), true);
  assert.equal(customerCanTrack(ride, {...owner, id: 11}), false);
  assert.equal(customerCanTrack(ride, {...owner, role: 'DRIVER'}), false);
  assert.equal(customerCanTrack({...ride, assignedDriverId: null}, owner), false);
  for (const status of ['CANCELLED', 'NO_DRIVER', 'COMPLETED', 'OFFERED']) {
    assert.equal(customerCanTrack({...ride, status}, owner), false);
  }
});

test('tracking returns only current, valid coordinates', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const row = {lat: '11.3', lng: '77.7', reportedAt: new Date(now - 20_000), driverId: 80, accuracy: null};
  assert.deepEqual(freshDriverFix(row, now), {
    lat: 11.3, lng: 77.7, reportedAt: row.reportedAt, accuracy: null, heading: null
  });
  assert.equal(freshDriverFix(row, now, 10), null);
  assert.equal(freshDriverFix({...row, lat: null}, now), null);
  assert.equal(freshDriverFix({...row, lng: 181}, now), null);
  assert.equal(freshDriverFix({...row, reportedAt: new Date(now + 40_000)}, now), null);
});

test('the displayed plan switches at the configured distance threshold', () => {
  assert.equal(outstationPlan({shortThresholdKm: 113}, 112.99).name, 'Below 113 km');
  assert.equal(outstationPlan({shortThresholdKm: 113}, 113).name, '113 km and above');
});

test('cancellation locks the ride and retries leave one cancellation event', async t => {
  const { cancel } = await import('../src/controllers/tripsController.js');
  const { Ride, RideOffer, RideDriver, RideEvent, Notification, User, sequelize } = await import('../src/models/index.js');
  const trx = {LOCK: {UPDATE: 'UPDATE'}};
  const state = {id: 1, customerId: 10, branchId: 1, status: 'NO_DRIVER', startOtpHash: 'private'};
  const record = {
    ...state,
    async update(patch, options) {
      assert.equal(options.transaction, trx);
      Object.assign(this, patch);
    },
    toJSON() {
      const {update, toJSON, ...data} = this;
      return data;
    },
  };
  t.mock.method(sequelize, 'transaction', async (options,work) => {
    if (typeof options === 'function') return options(trx);
    assert.equal(options.isolationLevel,'READ COMMITTED');
    return work(trx);
  });
  t.mock.method(User,'findByPk',async (id,options)=>{
    assert.equal(id,10);
    if(options.attributes){
      assert.deepEqual(options.attributes,['preferredLanguage','active']);
      return {id,active:true,preferredLanguage:'en'};
    }
    assert.equal(options.lock,trx.LOCK.UPDATE);
    return {id};
  });
  t.mock.method(sequelize,'query',async (_sql,options)=>{
    assert.equal(options.transaction,trx);
    assert.equal(options.replacements.eventKey,'ride:1:CANCELLED');
    return [];
  });
  const notices=t.mock.method(Notification,'create',async (entry,options)=>{
    assert.equal(entry.userId,10);
    assert.equal(entry.data.rideId,1);
    assert.equal(options.transaction,trx);
    return entry;
  });
  t.mock.method(Ride, 'findByPk', async (id, options) => {
    assert.equal(id, 1);
    assert.deepEqual(options, {transaction: trx, lock: trx.LOCK.UPDATE});
    return record;
  });
  const offers = t.mock.method(RideOffer, 'update', async (_patch, options) => {
    assert.equal(options.transaction, trx);
  });
  const drivers = t.mock.method(RideDriver, 'update', async (_patch, options) => {
    assert.equal(options.transaction, trx);
  });
  const events = t.mock.method(RideEvent, 'create', async (data, options) => {
    assert.equal(options.transaction, trx);
    assert.equal(data.event, 'TRIP_CANCELLED');
  });
  const req = {params: {id: '1'}, user: {id: 10, role: 'CUSTOMER'}, body: {reason: 'Plans changed'}};
  const invoke = () => new Promise((resolve, reject) => cancel(req, {json: resolve}, reject));
  const first = await invoke();
  const retry = await invoke();
  assert.equal(first.status, 'CANCELLED');
  assert.equal(first.cancelReason, 'Plans changed');
  assert.equal(first.startOtpHash, undefined);
  assert.deepEqual(retry, first);
  for (const mock of [offers, drivers, events, notices]) assert.equal(mock.mock.callCount(), 1);
});
