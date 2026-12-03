const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const Alert = require('../src/models/Alert');
const StockLevel = require('../src/models/StockLevel');
const { runLowStockCheck } = require('../src/services/alertService');
const { createNotifier } = require('../src/services/notifier');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const fakeNotifier = () => ({ notify: jest.fn().mockResolvedValue() });

describe('low-stock alert job', () => {
  test('opens one alert per low (outlet,item), ignores healthy rows and rows with alerts off', async () => {
    const o = await f.outlet(); const [a, b, c] = [await f.item(), await f.item(), await f.item()];
    await f.stock(o, a, 3, 5, 20);   // low
    await f.stock(o, b, 50, 5, 20);  // healthy
    await f.stock(o, c, 0, 0);       // reorderLevel 0 => alerts off
    const notifier = fakeNotifier();

    const r = await runLowStockCheck({ notifier });
    expect(r).toMatchObject({ checked: 1, created: 1, resolved: 0 });
    const alert = await Alert.findOne({});
    expect(alert).toMatchObject({ status: 'open', quantityAtDetection: 3, reorderLevel: 5, suggestedOrderQty: 17 });
    expect(alert.notifiedAt).toBeInstanceOf(Date);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify.mock.calls[0][0][0].items[0]).toMatchObject({ sku: a.sku, quantity: 3 });
  });

  test('idempotent: a second run creates no duplicate and sends no repeat notification', async () => {
    const o = await f.outlet(); const i = await f.item();
    await f.stock(o, i, 1, 5);
    const notifier = fakeNotifier();
    await runLowStockCheck({ notifier });
    const second = await runLowStockCheck({ notifier });
    expect(second.created).toBe(0);
    expect(await Alert.countDocuments({ status: 'open' })).toBe(1);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
  });

  test('concurrent runs (two instances) still yield a single open alert', async () => {
    const o = await f.outlet(); const i = await f.item();
    await f.stock(o, i, 1, 5);
    await Promise.all([runLowStockCheck({}), runLowStockCheck({}), runLowStockCheck({})]);
    expect(await Alert.countDocuments({ status: 'open' })).toBe(1);
  });

  test('accounts for stock already on order when suggesting a quantity', async () => {
    const o = await f.outlet(); const i = await f.item(); const s = await f.supplier();
    const buyer = await f.user('outlet_manager', o); const proc = await f.user('procurement');
    await f.stock(o, i, 2, 10, 30);
    const po = (await request(app).post('/api/v1/purchase-orders').set(buyer.auth).send({
      supplier: String(s._id), outlet: String(o._id), expectedDate: f.futureDate(), lines: [{ item: String(i._id), orderedQty: 20 }],
    })).body.data;
    await request(app).post(`/api/v1/purchase-orders/${po._id}/submit`).set(buyer.auth).send({});
    await request(app).post(`/api/v1/purchase-orders/${po._id}/approve`).set(proc.auth).send({});

    await runLowStockCheck({});
    expect(await Alert.findOne({})).toMatchObject({ onOrderQty: 20, suggestedOrderQty: 8 }); // 30 - 2 - 20
  });

  test('auto-resolves when stock recovers (e.g. after a PO receipt) and re-opens on the next dip', async () => {
    const o = await f.outlet(); const i = await f.item();
    await f.stock(o, i, 1, 5);
    await runLowStockCheck({});
    await StockLevel.updateOne({ outlet: o._id, item: i._id }, { quantity: 40 });
    expect((await runLowStockCheck({})).resolved).toBe(1);
    expect(await Alert.countDocuments({ status: 'resolved' })).toBe(1);

    await StockLevel.updateOne({ outlet: o._id, item: i._id }, { quantity: 2 });
    expect((await runLowStockCheck({})).created).toBe(1);
    expect(await Alert.countDocuments({})).toBe(2); // history kept: one resolved + one open
  });

  test('deactivated items and outlets stop alerting', async () => {
    const o = await f.outlet(); const i = await f.item();
    await f.stock(o, i, 1, 5);
    await runLowStockCheck({});
    await i.updateOne({ active: false });
    const r = await runLowStockCheck({});
    expect(r).toMatchObject({ checked: 0, resolved: 1 });
  });

  test('a failing webhook never breaks the job', async () => {
    const o = await f.outlet(); const i = await f.item();
    await f.stock(o, i, 1, 5);
    const log = { warn: jest.fn(), error: jest.fn() };
    const realFetch = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('network down'));
    try {
      const r = await runLowStockCheck({ notifier: createNotifier({ webhookUrl: 'http://hooks.invalid/x', log }) });
      expect(r.created).toBe(1);
      expect(log.error).toHaveBeenCalled();
    } finally { global.fetch = realFetch; }
  });
});

describe('alert endpoints', () => {
  test('admin can trigger a run; others cannot; scoped listing + acknowledge', async () => {
    const mine = await f.outlet(); const other = await f.outlet(); const i = await f.item();
    await f.stock(mine, i, 1, 5); await f.stock(other, i, 1, 5);
    const admin = await f.user('admin'); const mgr = await f.user('outlet_manager', mine); const staff = await f.user('staff', mine);

    expect((await request(app).post('/api/v1/alerts/run').set(mgr.auth)).status).toBe(403);
    const run = await request(app).post('/api/v1/alerts/run').set(admin.auth);
    expect(run.body.data.created).toBe(2);

    const all = await request(app).get('/api/v1/alerts?status=open').set(admin.auth);
    expect(all.body.meta.total).toBe(2);
    const scoped = await request(app).get('/api/v1/alerts').set(mgr.auth);
    expect(scoped.body.data).toHaveLength(1);
    expect(scoped.body.data[0].outlet.code).toBe(mine.code);

    const id = scoped.body.data[0]._id;
    expect((await request(app).post(`/api/v1/alerts/${id}/acknowledge`).set(staff.auth)).status).toBe(403);
    const ack = await request(app).post(`/api/v1/alerts/${id}/acknowledge`).set(mgr.auth);
    expect(ack.status).toBe(200);
    expect(ack.body.data.acknowledgedBy).toBe(String(mgr.doc._id));
  });
});
