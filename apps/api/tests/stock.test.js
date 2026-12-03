const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const StockLevel = require('../src/models/StockLevel');
const StockMovement = require('../src/models/StockMovement');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const adjust = (auth, body) => request(app).post('/api/v1/stock/adjust').set(auth).send(body);

describe('stock movements', () => {
  test('stock_in creates the level, consumption reduces it, ledger rows are written', async () => {
    const o = await f.outlet(); const i = await f.item(); const u = await f.user('outlet_manager', o);
    const ids = { outlet: String(o._id), item: String(i._id) };

    expect((await adjust(u.auth, { ...ids, type: 'stock_in', quantity: 10 })).body.data.quantity).toBe(10);
    expect((await adjust(u.auth, { ...ids, type: 'consumption', quantity: 3.5 })).body.data.quantity).toBe(6.5);
    expect(await StockMovement.countDocuments({ outlet: o._id, item: i._id })).toBe(2);
  });

  test('never goes negative: over-consumption is a 409 and leaves stock untouched', async () => {
    const o = await f.outlet(); const i = await f.item(); const u = await f.user('staff', o);
    await f.stock(o, i, 2);
    const res = await adjust(u.auth, { outlet: String(o._id), item: String(i._id), type: 'consumption', quantity: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await StockLevel.findOne({ outlet: o._id })).quantity).toBe(2);
  });

  test('decimal arithmetic does not drift (0.1 + 0.2 === 0.3)', async () => {
    const o = await f.outlet(); const i = await f.item(); const u = await f.user('admin');
    const ids = { outlet: String(o._id), item: String(i._id), type: 'stock_in' };
    await adjust(u.auth, { ...ids, quantity: 0.1 });
    expect((await adjust(u.auth, { ...ids, quantity: 0.2 })).body.data.quantity).toBe(0.3);
  });

  test('concurrent consumption cannot oversell (atomic guard)', async () => {
    const o = await f.outlet(); const i = await f.item(); const u = await f.user('admin');
    await f.stock(o, i, 5);
    const body = { outlet: String(o._id), item: String(i._id), type: 'consumption', quantity: 3 };
    const results = await Promise.all([adjust(u.auth, body), adjust(u.auth, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await StockLevel.findOne({ outlet: o._id })).quantity).toBe(2);
  });

  test('count_correction sets an absolute quantity and records the delta', async () => {
    const o = await f.outlet(); const i = await f.item(); const u = await f.user('outlet_manager', o);
    await f.stock(o, i, 10);
    const res = await adjust(u.auth, { outlet: String(o._id), item: String(i._id), type: 'count_correction', quantity: 7, note: 'monthly count' });
    expect(res.body.data.quantity).toBe(7);
    expect(res.body.data.movement.delta).toBe(-3);
  });

  test('outlet-scoped users cannot touch other outlets', async () => {
    const mine = await f.outlet(); const other = await f.outlet(); const i = await f.item(); const u = await f.user('staff', mine);
    const res = await adjust(u.auth, { outlet: String(other._id), item: String(i._id), type: 'stock_in', quantity: 1 });
    expect(res.status).toBe(403);
  });

  test('transfer moves stock atomically between outlets', async () => {
    const a = await f.outlet(); const b = await f.outlet(); const i = await f.item(); const u = await f.user('outlet_manager', a);
    await f.stock(a, i, 10);
    const res = await request(app).post('/api/v1/stock/transfer').set(u.auth)
      .send({ fromOutlet: String(a._id), toOutlet: String(b._id), item: String(i._id), quantity: 4 });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ from: { quantity: 6 }, to: { quantity: 4 } });

    const fail = await request(app).post('/api/v1/stock/transfer').set(u.auth)
      .send({ fromOutlet: String(a._id), toOutlet: String(b._id), item: String(i._id), quantity: 100 });
    expect(fail.status).toBe(409);
    expect((await StockLevel.findOne({ outlet: b._id, item: i._id })).quantity).toBe(4); // untouched by failed transfer
  });

  test('settings: reorder/par levels upsert and validate', async () => {
    const o = await f.outlet(); const i = await f.item(); const u = await f.user('procurement');
    const url = `/api/v1/stock/${o._id}/${i._id}/settings`;
    expect((await request(app).put(url).set(u.auth).send({ reorderLevel: 10, parLevel: 5 })).status).toBe(422);
    const ok = await request(app).put(url).set(u.auth).send({ reorderLevel: 5, parLevel: 20 });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ reorderLevel: 5, parLevel: 20, quantity: 0 });
  });
});

describe('GET /stock/summary (aggregation per location)', () => {
  async function seed() {
    const a = await f.outlet({ code: 'AAA-01' }); const b = await f.outlet({ code: 'BBB-01' }); const empty = await f.outlet({ code: 'CCC-01' });
    const tomato = await f.item({ category: 'produce', unitCost: 20 });
    const chicken = await f.item({ category: 'meat', unitCost: 100 });
    const retired = await f.item({ category: 'meat', unitCost: 999, active: false });
    await f.stock(a, tomato, 10, 5);        // value 200, healthy
    await f.stock(a, chicken, 2, 5);        // value 200, LOW
    await f.stock(a, retired, 50);          // inactive items are excluded
    await f.stock(b, tomato, 0, 5);         // value 0, OUT + LOW
    await f.stock(b, chicken, 1, 0);        // value 100, alerts off => not low
    return { a, b, empty };
  }

  test('totals, low/out counts and category breakdown per outlet; empty outlets are zero-filled', async () => {
    const { a, b, empty } = await seed();
    const admin = await f.user('admin');
    const res = await request(app).get('/api/v1/stock/summary').set(admin.auth);
    expect(res.status).toBe(200);
    const [ra, rb, rc] = res.body.data;
    expect([ra.code, rb.code, rc.code]).toEqual(['AAA-01', 'BBB-01', 'CCC-01']);
    expect(ra).toMatchObject({ skuCount: 2, totalValue: 400, lowStockCount: 1, outOfStockCount: 0 });
    expect(ra.categories.find((c) => c.category === 'meat')).toMatchObject({ skuCount: 1, totalValue: 200, lowStockCount: 1 });
    expect(rb).toMatchObject({ skuCount: 2, totalValue: 100, lowStockCount: 1, outOfStockCount: 1 });
    expect(rc).toMatchObject({ skuCount: 0, totalValue: 0 });
    expect(res.body.totals).toMatchObject({ outlets: 3, skuCount: 4, totalValue: 500, lowStockCount: 2, outOfStockCount: 1 });
    expect(String(ra.outletId)).toBe(String(a._id)); expect(String(rc.outletId)).toBe(String(empty._id)); expect(b).toBeDefined();
  });

  test('filters: category and onlyLow', async () => {
    await seed();
    const admin = await f.user('admin');
    const meat = await request(app).get('/api/v1/stock/summary?category=meat').set(admin.auth);
    expect(meat.body.data.find((r) => r.code === 'AAA-01')).toMatchObject({ skuCount: 1, totalValue: 200 });
    const low = await request(app).get('/api/v1/stock/summary?onlyLow=true').set(admin.auth);
    expect(low.body.data.map((r) => r.code)).toEqual(['AAA-01', 'BBB-01']);
    expect(low.body.totals.lowStockCount).toBe(2);
  });

  test('outlet-scoped users only ever see their own outlet', async () => {
    const { b } = await seed();
    const mgr = await f.user('outlet_manager', b);
    const res = await request(app).get(`/api/v1/stock/summary`).set(mgr.auth);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].code).toBe('BBB-01');
    // even when asking for someone else's outlet explicitly
    const a = (await request(app).get('/api/v1/stock/summary?outlet=' + 'f'.repeat(24)).set(mgr.auth)).body.data;
    expect(a).toHaveLength(1);
  });
});
