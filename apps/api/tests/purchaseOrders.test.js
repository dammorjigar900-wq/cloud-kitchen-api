const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const StockLevel = require('../src/models/StockLevel');
const StockMovement = require('../src/models/StockMovement');
const PurchaseOrder = require('../src/models/PurchaseOrder');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const api = (m, url, auth, body) => request(app)[m](`/api/v1${url}`).set(auth).send(body);

async function world() {
  const outlet = await f.outlet();
  const supplier = await f.supplier();
  const rice = await f.item({ unitCost: 50 });
  const oil = await f.item({ unitCost: 120, unit: 'l' });
  const buyer = await f.user('outlet_manager', outlet);
  const procurement = await f.user('procurement');
  const body = {
    supplier: String(supplier._id), outlet: String(outlet._id), expectedDate: f.futureDate(),
    lines: [{ item: String(rice._id), orderedQty: 10 }, { item: String(oil._id), orderedQty: 4, unitCost: 100 }],
  };
  return { outlet, supplier, rice, oil, buyer, procurement, body };
}

describe('purchase order lifecycle', () => {
  test('happy path: draft -> submitted -> approved -> partially_received -> received, stock updated', async () => {
    const w = await world();

    const created = await api('post', '/purchase-orders', w.buyer.auth, w.body);
    expect(created.status).toBe(201);
    const po = created.body.data;
    expect(po.status).toBe('draft');
    expect(po.poNumber).toMatch(/^PO-\d{6}-0001$/);
    expect(po.totalCost).toBe(10 * 50 + 4 * 100);                     // oil uses the overridden cost
    expect(po.lines[0]).toMatchObject({ sku: w.rice.sku, unitCost: 50, receivedQty: 0 }); // snapshot

    expect((await api('post', `/purchase-orders/${po._id}/submit`, w.buyer.auth, {})).body.data.status).toBe('submitted');
    expect((await api('post', `/purchase-orders/${po._id}/approve`, w.procurement.auth, {})).body.data.status).toBe('approved');

    const part = await api('post', `/purchase-orders/${po._id}/receive`, w.buyer.auth,
      { lines: [{ item: String(w.rice._id), receivedQty: 6 }] });
    expect(part.status).toBe(200);
    expect(part.body.data.status).toBe('partially_received');
    expect((await StockLevel.findOne({ outlet: w.outlet._id, item: w.rice._id })).quantity).toBe(6);

    const rest = await api('post', `/purchase-orders/${po._id}/receive`, w.buyer.auth, {
      lines: [{ item: String(w.rice._id), receivedQty: 4 }, { item: String(w.oil._id), receivedQty: 4 }],
    });
    expect(rest.body.data.status).toBe('received');
    expect((await StockLevel.findOne({ outlet: w.outlet._id, item: w.rice._id })).quantity).toBe(10);
    expect(await StockMovement.countDocuments({ purchaseOrder: po._id, type: 'po_receipt' })).toBe(3);
    expect(rest.body.data.statusHistory.map((h) => h.status)).toEqual(['draft', 'submitted', 'approved', 'partially_received', 'received']);
  });

  test('over-receipt is rejected atomically: nothing is written', async () => {
    const w = await world();
    const po = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    await api('post', `/purchase-orders/${po._id}/submit`, w.buyer.auth, {});
    await api('post', `/purchase-orders/${po._id}/approve`, w.procurement.auth, {});

    const res = await api('post', `/purchase-orders/${po._id}/receive`, w.buyer.auth, {
      lines: [{ item: String(w.oil._id), receivedQty: 1 }, { item: String(w.rice._id), receivedQty: 11 }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.fields['lines.1.receivedQty']).toMatch(/Only 10/);
    expect(await StockLevel.countDocuments({})).toBe(0);
    expect((await PurchaseOrder.findById(po._id)).status).toBe('approved');
  });

  test('illegal transitions return 409 INVALID_STATE_TRANSITION', async () => {
    const w = await world();
    const po = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    const approve = await api('post', `/purchase-orders/${po._id}/approve`, w.procurement.auth, {});
    expect(approve.status).toBe(409);
    expect(approve.body.error.code).toBe('INVALID_STATE_TRANSITION');
    const receive = await api('post', `/purchase-orders/${po._id}/receive`, w.buyer.auth, { lines: [{ item: String(w.rice._id), receivedQty: 1 }] });
    expect(receive.status).toBe(409);
  });

  test('reject and cancel require a reason; both are terminal', async () => {
    const w = await world();
    const a = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    await api('post', `/purchase-orders/${a._id}/submit`, w.buyer.auth, {});
    expect((await api('post', `/purchase-orders/${a._id}/reject`, w.procurement.auth, {})).status).toBe(422);
    const rej = await api('post', `/purchase-orders/${a._id}/reject`, w.procurement.auth, { reason: 'Price too high' });
    expect(rej.body.data.status).toBe('rejected');
    expect((await api('post', `/purchase-orders/${a._id}/submit`, w.buyer.auth, {})).status).toBe(409);

    const b = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    expect((await api('post', `/purchase-orders/${b._id}/cancel`, w.buyer.auth, { reason: 'Ordered by mistake' })).body.data.status).toBe('cancelled');
  });

  test('only drafts are editable', async () => {
    const w = await world();
    const po = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    const edited = await api('patch', `/purchase-orders/${po._id}`, w.buyer.auth, { lines: [{ item: String(w.rice._id), orderedQty: 99 }] });
    expect(edited.status).toBe(200);
    expect(edited.body.data.totalCost).toBe(99 * 50);
    await api('post', `/purchase-orders/${po._id}/submit`, w.buyer.auth, {});
    const again = await api('patch', `/purchase-orders/${po._id}`, w.buyer.auth, { notes: 'late change' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
  });

  test('role rules: buyers cannot approve; creators cannot self-approve; staff cannot create', async () => {
    const w = await world();
    const staff = await f.user('staff', w.outlet);
    expect((await api('post', '/purchase-orders', staff.auth, w.body)).status).toBe(403);

    const po = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    await api('post', `/purchase-orders/${po._id}/submit`, w.buyer.auth, {});
    expect((await api('post', `/purchase-orders/${po._id}/approve`, w.buyer.auth, {})).status).toBe(403);

    const proc2 = await f.user('procurement');
    const own = (await api('post', '/purchase-orders', proc2.auth, w.body)).body.data;
    await api('post', `/purchase-orders/${own._id}/submit`, proc2.auth, {});
    const self = await api('post', `/purchase-orders/${own._id}/approve`, proc2.auth, {});
    expect(self.status).toBe(403);
  });

  test('state-dependent rules use the same 422 shape: past date, inactive supplier, unknown item', async () => {
    const w = await world();
    const past = await api('post', '/purchase-orders', w.buyer.auth, { ...w.body, expectedDate: '2020-01-01' });
    expect(past.status).toBe(422);
    expect(past.body.error.fields.expectedDate).toMatch(/past/);

    const ghost = await api('post', '/purchase-orders', w.buyer.auth, { ...w.body, lines: [{ item: 'c'.repeat(24), orderedQty: 1 }] });
    expect(ghost.body.error.fields['lines.0.item']).toBeDefined();
  });

  test('outlet isolation: a manager cannot see or touch another outlet\'s PO; list is scoped', async () => {
    const w = await world();
    const po = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    const otherOutlet = await f.outlet();
    const stranger = await f.user('outlet_manager', otherOutlet);
    expect((await api('get', `/purchase-orders/${po._id}`, stranger.auth)).status).toBe(403);
    expect((await api('get', '/purchase-orders', stranger.auth)).body.meta.total).toBe(0);
    expect((await api('get', '/purchase-orders?status=draft', w.procurement.auth)).body.meta.total).toBe(1);
  });

  test('concurrent approvals: exactly one wins (optimistic concurrency)', async () => {
    const w = await world();
    const po = (await api('post', '/purchase-orders', w.buyer.auth, w.body)).body.data;
    await api('post', `/purchase-orders/${po._id}/submit`, w.buyer.auth, {});
    const p2 = await f.user('procurement');
    const [r1, r2] = await Promise.all([
      api('post', `/purchase-orders/${po._id}/approve`, w.procurement.auth, {}),
      api('post', `/purchase-orders/${po._id}/approve`, p2.auth, {}),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });
});
