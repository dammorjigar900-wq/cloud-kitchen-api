const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

describe('authentication & authorisation', () => {
  test('login returns a JWT and never leaks the password hash', async () => {
    const u = await f.user('admin');
    const res = await request(app).post('/api/v1/auth/login').send({ email: u.doc.email.toUpperCase(), password: 'Passw0rd!!x' });
    expect(res.status).toBe(200);
    expect(res.body.token.split('.')).toHaveLength(3);
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  test('wrong password and unknown email give the same 401', async () => {
    const u = await f.user('admin');
    const a = await request(app).post('/api/v1/auth/login').send({ email: u.doc.email, password: 'wrong-password' });
    const b = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password' });
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  test('protected routes need a valid bearer token', async () => {
    expect((await request(app).get('/api/v1/outlets')).status).toBe(401);
    expect((await request(app).get('/api/v1/outlets').set('Authorization', 'Bearer garbage')).status).toBe(401);
  });

  test('disabled users are rejected even with a still-valid token', async () => {
    const u = await f.user('admin', null, { active: false });
    expect((await request(app).get('/api/v1/auth/me').set(u.auth)).status).toBe(401);
  });

  test('only admins can register users; outlet-scoped roles need an outlet', async () => {
    const o = await f.outlet();
    const admin = await f.user('admin');
    const mgr = await f.user('outlet_manager', o);
    const payload = { name: 'New Cook', email: 'cook@example.com', password: 'Sup3rSecret!!', role: 'staff', outlet: String(o._id) };

    expect((await request(app).post('/api/v1/auth/register').set(mgr.auth).send(payload)).status).toBe(403);
    expect((await request(app).post('/api/v1/auth/register').set(admin.auth).send({ ...payload, outlet: undefined })).status).toBe(422);
    const ok = await request(app).post('/api/v1/auth/register').set(admin.auth).send(payload);
    expect(ok.status).toBe(201);
    expect(ok.body.user.passwordHash).toBeUndefined();
    expect((await request(app).post('/api/v1/auth/register').set(admin.auth).send(payload)).status).toBe(409);
  });
});

describe('centralised error handling', () => {
  test('unknown route -> 404 JSON, malformed JSON -> 400, bad ObjectId -> 422', async () => {
    const admin = await f.user('admin');
    const nf = await request(app).get('/api/v1/nope');
    expect(nf.status).toBe(404);
    expect(nf.body.error.code).toBe('NOT_FOUND');

    const bad = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');

    const id = await request(app).get('/api/v1/outlets/not-an-id').set(admin.auth);
    expect(id.status).toBe(422);
    expect(id.body.error.fields.id).toBeDefined();
  });

  test('duplicate key -> 409 with the offending field', async () => {
    const admin = await f.user('admin');
    const body = { code: 'BLR-01', name: 'Indiranagar', city: 'Bengaluru' };
    expect((await request(app).post('/api/v1/outlets').set(admin.auth).send(body)).status).toBe(201);
    const dup = await request(app).post('/api/v1/outlets').set(admin.auth).send(body);
    expect(dup.status).toBe(409);
    expect(dup.body.error.fields.code).toBeDefined();
  });
});
