const bcrypt = require('bcryptjs');
const User = require('../../src/models/User');
const Outlet = require('../../src/models/Outlet');
const Supplier = require('../../src/models/Supplier');
const Item = require('../../src/models/Item');
const StockLevel = require('../../src/models/StockLevel');
const { signToken } = require('../../src/middleware/auth');

let n = 0;
const next = () => ++n;

async function outlet(o = {}) {
  const i = next();
  return Outlet.create({ code: `TST-${String(i).padStart(2, '0')}`, name: `Outlet ${i}`, city: 'Bengaluru', ...o });
}
async function supplier(o = {}) {
  const i = next();
  return Supplier.create({ name: `Supplier ${i}`, contactEmail: `s${i}@example.com`, ...o });
}
async function item(o = {}) {
  const i = next();
  return Item.create({ sku: `SKU-${i}00`, name: `Item ${i}`, category: 'produce', unit: 'kg', unitCost: 10, ...o });
}
async function user(role, outletDoc, o = {}) {
  const i = next();
  const doc = await User.create({
    name: `${role} ${i}`, email: `${role}${i}@example.com`, role,
    passwordHash: await bcrypt.hash('Passw0rd!!x', 4), outlet: outletDoc && outletDoc._id, ...o,
  });
  return { doc, token: signToken(doc), auth: { Authorization: `Bearer ${signToken(doc)}` } };
}
async function stock(outletDoc, itemDoc, quantity, reorderLevel = 0, parLevel = 0) {
  return StockLevel.create({ outlet: outletDoc._id, item: itemDoc._id, quantity, reorderLevel, parLevel });
}
const futureDate = (days = 7) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

module.exports = { outlet, supplier, item, user, stock, futureDate };
