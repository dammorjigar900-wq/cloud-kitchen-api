'use strict';
const { Schema, model } = require('mongoose');
const { LIMITS } = require('@ckn/shared');

/**
 * One document per (outlet, item): current on-hand quantity + thresholds.
 *
 * WHY A SEPARATE COLLECTION (not embedded in Outlet): 12 outlets x hundreds of SKUs would
 * make an unbounded, hot, frequently-updated array inside Outlet. As its own collection
 * every update is a single-document atomic $inc, and aggregations can $group by outlet.
 */
const stockLevelSchema = new Schema({
  outlet: { type: Schema.Types.ObjectId, ref: 'Outlet', required: true },
  item: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
  quantity: { type: Number, required: true, min: [0, 'Stock cannot go negative'], max: LIMITS.QTY_MAX, default: 0 },
  reorderLevel: { type: Number, min: 0, max: LIMITS.QTY_MAX, default: 0 }, // alert when quantity <= reorderLevel (0 = alerts off)
  parLevel: { type: Number, min: 0, max: LIMITS.QTY_MAX, default: 0 },     // target quantity after replenishment
  lastMovementAt: { type: Date },
}, { timestamps: true });

stockLevelSchema.index({ outlet: 1, item: 1 }, { unique: true }); // identity + outlet-prefix queries
stockLevelSchema.index({ item: 1 });                              // "where is this SKU stocked?"

module.exports = model('StockLevel', stockLevelSchema);
