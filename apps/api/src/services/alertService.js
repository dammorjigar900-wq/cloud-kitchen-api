'use strict';
const mongoose = require('mongoose');
const StockLevel = require('../models/StockLevel');
const PurchaseOrder = require('../models/PurchaseOrder');
const Alert = require('../models/Alert');
const Item = require('../models/Item');
const Outlet = require('../models/Outlet');
const AppError = require('../utils/AppError');
const { LOW_EXPR } = require('./stockService');
const { PO_OPEN_STATUSES } = require('@ckn/shared');
const { assertOutletAccess, isOutletScoped } = require('../middleware/auth');

const key = (o, i) => `${o}:${i}`;

/** Quantity still expected from open POs, grouped by (outlet, item). */
async function onOrderMap() {
  const rows = await PurchaseOrder.aggregate([
    { $match: { status: { $in: PO_OPEN_STATUSES } } },
    { $unwind: '$lines' },
    { $group: { _id: { outlet: '$outlet', item: '$lines.item' }, qty: { $sum: { $subtract: ['$lines.orderedQty', '$lines.receivedQty'] } } } },
  ]);
  return new Map(rows.map((r) => [key(r._id.outlet, r._id.item), Math.max(r.qty, 0)]));
}

/**
 * The low-stock job. Idempotent and safe to run on several instances:
 *  1. find active outlet/item pairs where quantity <= reorderLevel (reorderLevel 0 = alerts off)
 *  2. upsert ONE open alert per pair (partial unique index prevents duplicates / races)
 *  3. resolve open alerts whose stock has recovered or whose item/outlet was deactivated
 *  4. notify only about alerts created in THIS run (no repeat spam every 15 minutes)
 */
async function runLowStockCheck({ notifier, now = new Date() } = {}) {
  const [activeItems, activeOutlets] = await Promise.all([
    Item.find({ active: true }).distinct('_id'),
    Outlet.find({ active: true }).distinct('_id'),
  ]);

  const low = await StockLevel.find({
    outlet: { $in: activeOutlets }, item: { $in: activeItems }, $expr: LOW_EXPR,
  }).lean();
  const onOrder = await onOrderMap();
  const lowKeys = new Set(low.map((l) => key(l.outlet, l.item)));

  let created = 0;
  let updated = 0;
  const createdKeys = [];
  if (low.length) {
    const ops = low.map((l) => {
      const ordered = onOrder.get(key(l.outlet, l.item)) || 0;
      const target = l.parLevel > 0 ? l.parLevel : l.reorderLevel * 2;
      const suggested = Math.max(Math.round((target - l.quantity - ordered) * 1000) / 1000, 0);
      return { updateOne: {
        filter: { outlet: l.outlet, item: l.item, status: 'open' },
        update: {
          $set: { quantityAtDetection: l.quantity, reorderLevel: l.reorderLevel, parLevel: l.parLevel, onOrderQty: ordered, suggestedOrderQty: suggested, lastSeenAt: now },
          $setOnInsert: { openedAt: now, status: 'open' },
        },
        upsert: true,
      } };
    });
    try {
      const res = await Alert.bulkWrite(ops, { ordered: false });
      created = res.upsertedCount;
      updated = res.modifiedCount;
      createdKeys.push(...Object.values(res.upsertedIds));
    } catch (err) {
      // A concurrent instance won the race on the unique index: that's fine, it created the alert.
      if (!(err.writeErrors && err.writeErrors.every((e) => e.code === 11000))) throw err;
      created = err.result?.upsertedCount ?? 0;
      createdKeys.push(...Object.values(err.result?.upsertedIds || {}));
    }
  }

  const open = await Alert.find({ status: 'open' }).select('outlet item').lean();
  const staleIds = open.filter((a) => !lowKeys.has(key(a.outlet, a.item))).map((a) => a._id);
  let resolved = 0;
  if (staleIds.length) {
    resolved = (await Alert.updateMany({ _id: { $in: staleIds }, status: 'open' }, { $set: { status: 'resolved', resolvedAt: now } })).modifiedCount;
  }

  if (createdKeys.length && notifier) {
    const fresh = await Alert.find({ _id: { $in: createdKeys.map((k) => new mongoose.Types.ObjectId(String(k))) } })
      .populate('outlet', 'code name').populate('item', 'sku name').lean();
    const byOutlet = new Map();
    for (const a of fresh) {
      const k = String(a.outlet._id);
      if (!byOutlet.has(k)) byOutlet.set(k, { outlet: a.outlet, items: [] });
      byOutlet.get(k).items.push({ sku: a.item.sku, name: a.item.name, quantity: a.quantityAtDetection, reorderLevel: a.reorderLevel, suggestedOrderQty: a.suggestedOrderQty });
    }
    await notifier.notify([...byOutlet.values()]);
    await Alert.updateMany({ _id: { $in: fresh.map((a) => a._id) } }, { $set: { notifiedAt: now } });
  }

  return { checked: low.length, created, updated: Math.max(updated, 0), resolved };
}

async function list({ page, limit, status, outlet }, user) {
  const filter = {};
  if (status) filter.status = status;
  if (isOutletScoped(user)) filter.outlet = user.outlet;
  else if (outlet) filter.outlet = outlet;
  const [data, total] = await Promise.all([
    Alert.find(filter).sort({ openedAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('outlet', 'code name').populate('item', 'sku name unit').lean(),
    Alert.countDocuments(filter),
  ]);
  return { data, meta: { page, limit, total } };
}

async function acknowledge(id, user) {
  const alert = await Alert.findById(id);
  if (!alert) throw AppError.notFound('Alert');
  assertOutletAccess(user, alert.outlet);
  if (alert.status !== 'open') throw AppError.conflict('Alert is already resolved', 'INVALID_STATE');
  alert.acknowledgedBy = user._id;
  alert.acknowledgedAt = new Date();
  await alert.save();
  return alert;
}

module.exports = { runLowStockCheck, list, acknowledge };
