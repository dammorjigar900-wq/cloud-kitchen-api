const { schemas, validate } = require('@ckn/shared');
const oid = 'a'.repeat(24);

describe('shared schemas (the rules both client forms and the API use)', () => {
  test('numbers accept form strings and JSON numbers alike', () => {
    const base = { outlet: oid, item: oid, type: 'consumption', note: '' };
    expect(validate(schemas.stockAdjustSchema, { ...base, quantity: '2.5' }).success).toBe(true);
    expect(validate(schemas.stockAdjustSchema, { ...base, quantity: 2.5 }).data.quantity).toBe(2.5);
    expect(validate(schemas.stockAdjustSchema, { ...base, quantity: 'abc' }).errors.quantity).toMatch(/number/);
  });

  test('cross-field rules: wastage needs a note, count_correction may be 0, others must be > 0', () => {
    const base = { outlet: oid, item: oid };
    expect(validate(schemas.stockAdjustSchema, { ...base, type: 'wastage', quantity: 1 }).errors.note).toBeDefined();
    expect(validate(schemas.stockAdjustSchema, { ...base, type: 'count_correction', quantity: 0, note: 'recount' }).success).toBe(true);
    expect(validate(schemas.stockAdjustSchema, { ...base, type: 'consumption', quantity: 0 }).errors.quantity).toMatch(/greater than 0/);
  });

  test('par level must be >= reorder level', () => {
    expect(validate(schemas.stockSettingsSchema, { reorderLevel: 10, parLevel: 5 }).errors.parLevel).toBeDefined();
    expect(validate(schemas.stockSettingsSchema, { reorderLevel: 5, parLevel: 10 }).success).toBe(true);
  });

  test('purchase order: duplicate items and bad dates are reported with indexed paths', () => {
    const r = validate(schemas.poCreateSchema, {
      supplier: oid, outlet: oid, expectedDate: '2026-02-31',
      lines: [{ item: oid, orderedQty: 1 }, { item: oid, orderedQty: -2 }],
    });
    expect(r.success).toBe(false);
    expect(r.errors.expectedDate).toMatch(/real calendar date/);
    expect(r.errors['lines.1.item']).toMatch(/more than once/);
    expect(r.errors['lines.1.orderedQty']).toMatch(/greater than 0/);
  });

  test('register: outlet required for outlet-scoped roles; weak passwords rejected', () => {
    const r = validate(schemas.registerSchema, { name: 'A', email: 'A@B.com', password: 'short', role: 'staff' });
    expect(r.errors.password).toBeDefined();
    expect(r.errors.outlet).toMatch(/required/);
    expect(validate(schemas.registerSchema, { name: 'A', email: 'A@B.com', password: 'longenough1', role: 'admin' }).data.email).toBe('a@b.com');
  });

  test('unknown keys are stripped (no mass assignment)', () => {
    const r = validate(schemas.outletCreateSchema, { code: 'blr-01', name: 'X', city: 'Y', role: 'admin', _id: 'x' });
    expect(r.data).toEqual({ code: 'BLR-01', name: 'X', city: 'Y', active: true });
  });
});
