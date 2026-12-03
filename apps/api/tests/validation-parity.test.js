/**
 * Proves the special constraint: client + server validation use IDENTICAL rules.
 * For each invalid form payload we run (a) the shared schema exactly as a browser form would
 * and (b) the real HTTP endpoint, and require the same field->message map.
 */
const request = require('supertest');
const { schemas, validate } = require('@ckn/shared');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const oid = 'b'.repeat(24);
const cases = [
  ['POST /auth/login', 'post', '/auth/login', schemas.loginSchema, { email: 'nope', password: '' }, null],
  ['POST /auth/register', 'post', '/auth/register', schemas.registerSchema, { name: '', email: 'x', password: 'abc', role: 'chef' }, 'admin'],
  ['POST /outlets', 'post', '/outlets', schemas.outletCreateSchema, { code: 'bad code', name: '', city: 'x'.repeat(200) }, 'admin'],
  ['POST /suppliers', 'post', '/suppliers', schemas.supplierCreateSchema, { name: 'A', contactEmail: 'bad', phone: '12', paymentTermsDays: 999 }, 'admin'],
  ['POST /items', 'post', '/items', schemas.itemCreateSchema, { sku: '!', name: '', category: 'x', unit: 'x', unitCost: -1 }, 'admin'],
  ['POST /stock/adjust', 'post', '/stock/adjust', schemas.stockAdjustSchema, { outlet: 'x', item: oid, type: 'wastage', quantity: 0 }, 'admin'],
  ['POST /stock/transfer', 'post', '/stock/transfer', schemas.stockTransferSchema, { fromOutlet: oid, toOutlet: oid, item: oid, quantity: 1.0005 }, 'admin'],
  ['POST /purchase-orders', 'post', '/purchase-orders', schemas.poCreateSchema,
    { supplier: oid, outlet: oid, expectedDate: 'tomorrow', lines: [{ item: oid, orderedQty: 0 }, { item: oid, orderedQty: 'many' }] }, 'admin'],
];

describe.each(cases)('%s', (_name, method, path, schema, payload, role) => {
  test('server returns exactly the field errors the client-side schema produces', async () => {
    const client = validate(schema, payload);
    expect(client.success).toBe(false);

    const headers = role ? (await f.user(role)).auth : {};
    const res = await request(app)[method](`/api/v1${path}`).set(headers).send(payload);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields).toEqual(client.errors);
  });
});

test('query strings use the same shared schemas', async () => {
  const admin = await f.user('admin');
  const client = validate(schemas.poListQuerySchema, { status: 'weird', limit: '1000' });
  const res = await request(app).get('/api/v1/purchase-orders?status=weird&limit=1000').set(admin.auth);
  expect(res.status).toBe(422);
  expect(res.body.error.fields).toEqual(client.errors);
});
