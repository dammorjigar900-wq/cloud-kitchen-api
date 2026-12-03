'use strict';
/* eslint-disable no-console */
// Seeds 12 outlets, suppliers, items, stock + an admin. Safe to re-run (wipes only seeded collections).
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const User = require('../src/models/User');
const Outlet = require('../src/models/Outlet');
const Supplier = require('../src/models/Supplier');
const Item = require('../src/models/Item');
const StockLevel = require('../src/models/StockLevel');

const CITIES = ['Bengaluru', 'Bengaluru', 'Bengaluru', 'Hyderabad', 'Hyderabad', 'Chennai', 'Chennai', 'Mumbai', 'Mumbai', 'Pune', 'Delhi', 'Delhi'];
const ITEMS = [
  ['TOM-001', 'Tomato', 'produce', 'kg', 40], ['ONI-001', 'Onion', 'produce', 'kg', 30], ['CHK-001', 'Chicken breast', 'meat', 'kg', 220],
  ['PAN-001', 'Paneer', 'dairy', 'kg', 340], ['RIC-001', 'Basmati rice', 'dry_goods', 'kg', 95], ['OIL-001', 'Sunflower oil', 'dry_goods', 'l', 130],
  ['BOX-001', 'Meal box 750ml', 'packaging', 'pcs', 6], ['BEV-001', 'Cold coffee base', 'beverages', 'l', 180],
];

(async () => {
  await mongoose.connect(config.mongoUri);
  await Promise.all([User, Outlet, Supplier, Item, StockLevel].map((m) => m.deleteMany({})));
  const outlets = await Outlet.insertMany(CITIES.map((city, i) => ({ code: `${city.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, '0')}`, name: `Kitchen ${i + 1}`, city })));
  const suppliers = await Supplier.insertMany([
    { name: 'Green Valley Produce', contactEmail: 'orders@greenvalley.example' },
    { name: 'Metro Foods Wholesale', contactEmail: 'sales@metrofoods.example' },
  ]);
  const items = await Item.insertMany(ITEMS.map(([sku, name, category, unit, unitCost], i) => ({ sku, name, category, unit, unitCost, preferredSupplier: suppliers[i % 2]._id })));
  await StockLevel.insertMany(outlets.flatMap((o) => items.map((it) => ({
    outlet: o._id, item: it._id, quantity: Math.round(Math.random() * 60), reorderLevel: 15, parLevel: 60,
  }))));
  const hash = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD || 'ChangeMe-12345', 10);
  await User.create([
    { name: 'Admin', email: 'admin@example.com', role: 'admin', passwordHash: hash },
    { name: 'Procurement', email: 'procurement@example.com', role: 'procurement', passwordHash: hash },
    { name: 'Manager 1', email: 'manager1@example.com', role: 'outlet_manager', outlet: outlets[0]._id, passwordHash: hash },
  ]);
  console.log('Seeded: 12 outlets, 8 items, logins admin@/procurement@/manager1@example.com');
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
