'use strict';
const mongoose = require('mongoose');
const StockLevel = require('../models/StockLevel');
const StockMovement = require('../models/StockMovement');
const Item = require('../models/Item');
const Outlet = require('../models/Outlet');
const AppError = require('../utils/AppError');
const { withTransaction } = require('../utils/transaction');

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const ADD = new Set(['stock_in', 'po_receipt', 'transfer_in']);
const SUB = new Set(['consumption', 'wastage', 'transfer_out']);
const round3 = (n) => Math.round(n * 1000) / 1000;

async function assertOutletActive(id, field = 'outlet', session) {
  const o = await Outlet.findById(id).session(session || null).lean();
  if (!o) throw AppError.invalid({ [field]: 'Outlet not found' });
  if (!o.active) throw AppError.invalid({ [field]: 'Outlet is not active' });
  return o;
}
async function assertItemActive(id, session) {
  const i = await Item.findById(id).session(session || null).lean();
  if (!i) throw AppError.invalid({ item: 'Item not found' });
  if (!i.active) throw AppError.invalid({ item: 'Item is not active' });
  return i;
}

/**
 * Single choke-point for every quantity change. Each change is ONE atomic update
 * (pipeline form, so quantities are rounded to 3dp and never drift: 0.1 + 0.2 === 0.3)
 * plus an append-only ledger row. Callers wrap it in a transaction.
 */
async function applyMovement({ outlet, item, type, quantity, note, userId, purchaseOrder, counterpartOutlet, session }) {
  const key = { outlet: oid(outlet), item: oid(item) };
  const now = new Date();
  const base = {
    reorderLevel: { $ifNull: ['$reorderLevel', 0] },
    parLevel: { $ifNull: ['$parLevel', 0] },
    lastMovementAt: now,
    updatedAt: now,
    createdAt: { $ifNull: ['$createdAt', now] },
  };
  const opts = { session, new: true, upsert: true, updatePipeline: true, timestamps: false };
  let level;
  let delta;

  if (ADD.has(type)) {
    delta = quantity;
    level = await StockLevel.findOneAndUpdate(key, [
      { $set: { ...base, quantity: { $round: [{ $add: [{ $ifNull: ['$quantity', 0] }, delta] }, 3] } } },
    ], opts);
  } else if (SUB.has(type)) {
    delta = -quantity;
    // The $gte guard makes "never go negative" atomic: no read-then-write race between two cooks.
    level = await StockLevel.findOneAndUpdate({ ...key, quantity: { $gte: quantity } }, [
      { $set: { ...base, quantity: { $round: [{ $subtract: ['$quantity', quantity] }, 3] } } },
    ], { ...opts, upsert: false });
    if (!level) {
      const current = await StockLevel.findOne(key).session(session || null).lean();
      throw AppError.conflict(
        `Insufficient stock: ${current ? current.quantity : 0} on hand, ${quantity} requested`,
        'INSUFFICIENT_STOCK',
      );
    }
  } else if (type === 'count_correction') {
    const before = await StockLevel.findOneAndUpdate(key, [
      { $set: { ...base, quantity: round3(quantity) } },
    ], { ...opts, new: false });
    delta = round3(quantity - (before ? before.quantity : 0));
    level = { quantity: round3(quantity) };
  } else {
    throw new Error(`Unsupported movement type ${type}`);
  }

  const [movement] = await StockMovement.create([{
    outlet: key.outlet, item: key.item, type, delta, balanceAfter: level.quantity,
    note, purchaseOrder, counterpartOutlet, performedBy: userId,
  }], { session });
  return { level, movement };
}

async function adjust({ outlet, item, type, quantity, note }, user) {
  await assertOutletActive(outlet);
  await assertItemActive(item);
  return withTransaction((session) =>
    applyMovement({ outlet, item, type, quantity, note, userId: user._id, session }));
}

async function transfer({ fromOutlet, toOutlet, item, quantity, note }, user) {
  await Promise.all([assertOutletActive(fromOutlet, 'fromOutlet'), assertOutletActive(toOutlet, 'toOutlet')]);
  await assertItemActive(item);
  return withTransaction(async (session) => {
    const out = await applyMovement({ outlet: fromOutlet, item, type: 'transfer_out', quantity, note, userId: user._id, counterpartOutlet: toOutlet, session });
    const inn = await applyMovement({ outlet: toOutlet, item, type: 'transfer_in', quantity, note, userId: user._id, counterpartOutlet: fromOutlet, session });
    return { from: out.level, to: inn.level };
  });
}

async function setSettings(outlet, item, { reorderLevel, parLevel }) {
  await assertOutletActive(outlet);
  await assertItemActive(item);
  return StockLevel.findOneAndUpdate(
    { outlet, item }, { $set: { reorderLevel, parLevel } },
    { upsert: true, new: true, runValidators: true },
  );
}

const LOW_EXPR = { $and: [{ $gt: ['$reorderLevel', 0] }, { $lte: ['$quantity', '$reorderLevel'] }] };

async function listLevels({ outlet, onlyLow, page, limit }) {
  const filter = {};
  if (outlet) filter.outlet = outlet;
  if (onlyLow) filter.$expr = LOW_EXPR;
  const [data, total] = await Promise.all([
    StockLevel.find(filter).sort({ outlet: 1, item: 1 }).skip((page - 1) * limit).limit(limit)
      .populate('outlet', 'code name').populate('item', 'sku name unit category').lean(),
    StockLevel.countDocuments(filter),
  ]);
  return { data, meta: { page, limit, total } };
}

/**
 * Aggregation-based stock summary per location.
 *   StockLevel -> $lookup Item (cost/category) -> per-row value & low/out flags
 *   -> $group (outlet, category) -> $group outlet (category breakdown) -> $lookup Outlet -> $sort
 * Outlets with no stock rows are zero-filled so all 12 locations always appear.
 */
async function summaryPerLocation({ outlet, category, onlyLow }) {
  const match = outlet ? { outlet: oid(outlet) } : {};
  const itemColl = Item.collection.name;
  const outletColl = Outlet.collection.name;

  const pipeline = [
    { $match: match },
    { $lookup: { from: itemColl, localField: 'item', foreignField: '_id', as: 'item' } },
    { $unwind: '$item' },
    { $match: { 'item.active': true, ...(category ? { 'item.category': category } : {}) } },
    { $addFields: {
      value: { $multiply: ['$quantity', '$item.unitCost'] },
      isOut: { $lte: ['$quantity', 0] },
      isLow: LOW_EXPR,
    } },
    ...(onlyLow ? [{ $match: { isLow: true } }] : []),
    { $group: {
      _id: { outlet: '$outlet', category: '$item.category' },
      skuCount: { $sum: 1 },
      totalValue: { $sum: '$value' },
      lowStockCount: { $sum: { $cond: ['$isLow', 1, 0] } },
      outOfStockCount: { $sum: { $cond: ['$isOut', 1, 0] } },
    } },
    { $group: {
      _id: '$_id.outlet',
      skuCount: { $sum: '$skuCount' },
      totalValue: { $sum: '$totalValue' },
      lowStockCount: { $sum: '$lowStockCount' },
      outOfStockCount: { $sum: '$outOfStockCount' },
      categories: { $push: {
        category: '$_id.category', skuCount: '$skuCount',
        totalValue: { $round: ['$totalValue', 2] }, lowStockCount: '$lowStockCount',
      } },
    } },
    { $lookup: { from: outletColl, localField: '_id', foreignField: '_id', as: 'outlet' } },
    { $unwind: '$outlet' },
    { $project: {
      _id: 0, outletId: '$_id', code: '$outlet.code', name: '$outlet.name', city: '$outlet.city', active: '$outlet.active',
      skuCount: 1, totalValue: { $round: ['$totalValue', 2] }, lowStockCount: 1, outOfStockCount: 1, categories: 1,
    } },
    { $sort: { code: 1 } },
  ];

  const rows = await StockLevel.aggregate(pipeline);

  if (!onlyLow) {
    const outlets = await Outlet.find(outlet ? { _id: outlet } : {}).select('code name city active').lean();
    const have = new Set(rows.map((r) => String(r.outletId)));
    for (const o of outlets) {
      if (!have.has(String(o._id))) {
        rows.push({ outletId: o._id, code: o.code, name: o.name, city: o.city, active: o.active,
          skuCount: 0, totalValue: 0, lowStockCount: 0, outOfStockCount: 0, categories: [] });
      }
    }
    rows.sort((a, b) => a.code.localeCompare(b.code));
  }

  const totals = rows.reduce((t, r) => ({
    outlets: t.outlets + 1,
    skuCount: t.skuCount + r.skuCount,
    totalValue: Math.round((t.totalValue + r.totalValue) * 100) / 100,
    lowStockCount: t.lowStockCount + r.lowStockCount,
    outOfStockCount: t.outOfStockCount + r.outOfStockCount,
  }), { outlets: 0, skuCount: 0, totalValue: 0, lowStockCount: 0, outOfStockCount: 0 });

  return { data: rows, totals };
}

module.exports = { applyMovement, adjust, transfer, setSettings, listLevels, summaryPerLocation, LOW_EXPR };
