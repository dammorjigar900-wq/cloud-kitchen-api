'use strict';
const PurchaseOrder = require('../models/PurchaseOrder');
const Supplier = require('../models/Supplier');
const Outlet = require('../models/Outlet');
const Item = require('../models/Item');
const Counter = require('../models/Counter');
const AppError = require('../utils/AppError');
const { withTransaction } = require('../utils/transaction');
const { applyMovement } = require('./stockService');
const { PO_TRANSITIONS } = require('@ckn/shared');
const { assertOutletAccess, isOutletScoped } = require('../middleware/auth');

const round3 = (n) => Math.round(n * 1000) / 1000;
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const todayUtc = () => new Date().toISOString().slice(0, 10);

const populateAll = (q) => q.populate('supplier', 'name contactEmail').populate('outlet', 'code name');

/** State-dependent rules (cannot live in the shared schema because they need the clock / the DB). */
function assertNotPast(expectedDate) {
  if (expectedDate < todayUtc()) throw AppError.invalid({ expectedDate: 'Expected date cannot be in the past' });
}

async function buildLines(lines) {
  const items = await Item.find({ _id: { $in: lines.map((l) => l.item) } }).lean();
  const byId = new Map(items.map((i) => [String(i._id), i]));
  const errors = {};
  const built = lines.map((l, idx) => {
    const item = byId.get(String(l.item));
    if (!item || !item.active) { errors[`lines.${idx}.item`] = 'Item not found or inactive'; return null; }
    return {
      item: item._id, sku: item.sku, name: item.name, unit: item.unit,
      orderedQty: l.orderedQty, unitCost: l.unitCost ?? item.unitCost, receivedQty: 0,
    };
  });
  if (Object.keys(errors).length) throw AppError.invalid(errors);
  return built;
}

async function nextPoNumber() {
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const seq = await Counter.next(`po-${ym}`);
  return `PO-${ym}-${String(seq).padStart(4, '0')}`;
}

async function create(body, user) {
  assertOutletAccess(user, body.outlet);
  assertNotPast(body.expectedDate);
  const [supplier, outlet] = await Promise.all([Supplier.findById(body.supplier).lean(), Outlet.findById(body.outlet).lean()]);
  const errors = {};
  if (!supplier || !supplier.active) errors.supplier = 'Supplier not found or inactive';
  if (!outlet || !outlet.active) errors.outlet = 'Outlet not found or inactive';
  if (Object.keys(errors).length) throw AppError.invalid(errors);

  const po = await PurchaseOrder.create({
    poNumber: await nextPoNumber(),
    supplier: body.supplier, outlet: body.outlet,
    expectedDate: toDate(body.expectedDate), notes: body.notes,
    lines: await buildLines(body.lines),
    status: 'draft', createdBy: user._id,
    statusHistory: [{ status: 'draft', by: user._id }],
  });
  return po;
}

async function load(id, user) {
  const po = await PurchaseOrder.findById(id);
  if (!po) throw AppError.notFound('Purchase order');
  assertOutletAccess(user, po.outlet);
  return po;
}

async function get(id, user) {
  const po = await populateAll(PurchaseOrder.findById(id)).lean();
  if (!po) throw AppError.notFound('Purchase order');
  assertOutletAccess(user, po.outlet._id);
  return po;
}

async function list(query, user) {
  const { page, limit, status, supplier, outlet } = query;
  const filter = {};
  if (status) filter.status = status;
  if (supplier) filter.supplier = supplier;
  if (isOutletScoped(user)) filter.outlet = user.outlet;
  else if (outlet) filter.outlet = outlet;
  const [data, total] = await Promise.all([
    populateAll(PurchaseOrder.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)).lean(),
    PurchaseOrder.countDocuments(filter),
  ]);
  return { data, meta: { page, limit, total } };
}

async function update(id, body, user) {
  const po = await load(id, user);
  if (po.status !== 'draft') throw AppError.conflict(`Only draft purchase orders can be edited (current: ${po.status})`, 'INVALID_STATE');
  if (body.expectedDate) { assertNotPast(body.expectedDate); po.expectedDate = toDate(body.expectedDate); }
  if (body.notes !== undefined) po.notes = body.notes;
  if (body.lines) po.lines = await buildLines(body.lines);
  await po.save();
  return po;
}

/** Generic lifecycle step. The state machine lives in @ckn/shared so a UI can hide illegal buttons. */
async function transition(id, to, user, note) {
  const po = await load(id, user);
  if (!PO_TRANSITIONS[po.status].includes(to)) {
    throw AppError.conflict(`Cannot move a ${po.status} purchase order to ${to}`, 'INVALID_STATE_TRANSITION');
  }
  if (to === 'approved' && String(po.createdBy) === String(user._id) && user.role !== 'admin') {
    throw AppError.forbidden('You cannot approve a purchase order you created');
  }
  if (to === 'cancelled' && po.status === 'approved' && !['admin', 'procurement'].includes(user.role)) {
    throw AppError.forbidden('Only admin or procurement can cancel an approved purchase order');
  }
  po.status = to;
  po.statusHistory.push({ status: to, by: user._id, note });
  await po.save(); // optimisticConcurrency: a concurrent change => VersionError => 409
  return po;
}

async function receive(id, { lines, note }, user) {
  return withTransaction(async (session) => {
    const po = await PurchaseOrder.findById(id).session(session);
    if (!po) throw AppError.notFound('Purchase order');
    assertOutletAccess(user, po.outlet);
    if (!['approved', 'partially_received'].includes(po.status)) {
      throw AppError.conflict(`Cannot receive goods against a ${po.status} purchase order`, 'INVALID_STATE');
    }

    const errors = {};
    const plan = lines.map((l, idx) => {
      const line = po.lines.find((x) => String(x.item) === String(l.item));
      if (!line) { errors[`lines.${idx}.item`] = 'Item is not on this purchase order'; return null; }
      const remaining = round3(line.orderedQty - line.receivedQty);
      if (l.receivedQty > remaining) { errors[`lines.${idx}.receivedQty`] = `Only ${remaining} ${line.unit} still expected`; return null; }
      return { line, qty: l.receivedQty };
    });
    if (Object.keys(errors).length) throw AppError.invalid(errors);

    for (const { line, qty } of plan) {
      line.receivedQty = round3(line.receivedQty + qty);
      await applyMovement({
        outlet: po.outlet, item: line.item, type: 'po_receipt', quantity: qty,
        note: note || `Received against ${po.poNumber}`, userId: user._id, purchaseOrder: po._id, session,
      });
    }
    po.status = po.lines.every((l) => l.receivedQty >= l.orderedQty) ? 'received' : 'partially_received';
    po.statusHistory.push({ status: po.status, by: user._id, note });
    await po.save({ session });
    return po;
  });
}

module.exports = { create, get, list, update, transition, receive };
