const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

describe('master data CRUD + RBAC', () => {
  test('outlets: admin writes, everyone authenticated reads; code is immutable; unknown keys ignored', async () => {
    const admin = await f.user('admin'); const o = await f.outlet(); const staff = await f.user('staff', o);
    const created = await request(app).post('/api/v1/outlets').set(admin.auth).send({ code: 'hyd-02', name: 'Gachibowli', city: 'Hyderabad', active: 'yes' });
    expect(created.status).toBe(422); // 'yes' is not a boolean: same rule on client and server

    const ok = await request(app).post('/api/v1/outlets').set(admin.auth).send({ code: 'hyd-02', name: 'Gachibowli', city: 'Hyderabad', evil: 1 });
    expect(ok.status).toBe(201);
    expect(ok.body.data.code).toBe('HYD-02');
    expect(ok.body.data.evil).toBeUndefined();

    expect((await request(app).post('/api/v1/outlets').set(staff.auth).send({ code: 'HYD-03', name: 'x', city: 'y' })).status).toBe(403);
    expect((await request(app).get('/api/v1/outlets').set(staff.auth)).body.data).toHaveLength(2);

    const patched = await request(app).patch(`/api/v1/outlets/${ok.body.data._id}`).set(admin.auth).send({ code: 'ZZZ-99', name: 'Renamed', active: false });
    expect(patched.body.data).toMatchObject({ code: 'HYD-02', name: 'Renamed', active: false });
    expect((await request(app).get('/api/v1/outlets?active=true').set(admin.auth)).body.data).toHaveLength(1);
    expect((await request(app).get(`/api/v1/outlets/${'e'.repeat(24)}`).set(admin.auth)).status).toBe(404);
  });

  test('suppliers (case-insensitive unique name) and items (unique sku)', async () => {
    const proc = await f.user('procurement');
    const s = { name: 'Fresh Farms', contactEmail: 'Orders@Fresh.com' };
    const a = await request(app).post('/api/v1/suppliers').set(proc.auth).send(s);
    expect(a.status).toBe(201);
    expect(a.body.data.contactEmail).toBe('orders@fresh.com');
    expect((await request(app).post('/api/v1/suppliers').set(proc.auth).send({ ...s, name: 'fresh farms' })).status).toBe(409);

    const item = { sku: 'tom-001', name: 'Tomato', category: 'produce', unit: 'kg', unitCost: '42.50' };
    const i = await request(app).post('/api/v1/items').set(proc.auth).send(item);
    expect(i.status).toBe(201);
    expect(i.body.data).toMatchObject({ sku: 'TOM-001', unitCost: 42.5 });
    expect((await request(app).post('/api/v1/items').set(proc.auth).send(item)).status).toBe(409);
    expect((await request(app).patch(`/api/v1/items/${i.body.data._id}`).set(proc.auth).send({ unitCost: 1.234 })).status).toBe(422);
  });
});
