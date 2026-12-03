'use strict';
const { Schema, model } = require('mongoose');
const { ALERT_STATUSES } = require('@ckn/shared');

const alertSchema = new Schema({
  outlet: { type: Schema.Types.ObjectId, ref: 'Outlet', required: true },
  item: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
  status: { type: String, enum: ALERT_STATUSES, default: 'open', required: true },
  quantityAtDetection: { type: Number, required: true, min: 0 },
  reorderLevel: { type: Number, required: true, min: 0 },
  parLevel: { type: Number, default: 0, min: 0 },
  onOrderQty: { type: Number, default: 0, min: 0 },
  suggestedOrderQty: { type: Number, default: 0, min: 0 },
  openedAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date },
  notifiedAt: { type: Date },
  resolvedAt: { type: Date },
  acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  acknowledgedAt: { type: Date },
}, { timestamps: true });

// At most ONE open alert per (outlet,item): makes the job idempotent and race-safe across instances.
alertSchema.index({ outlet: 1, item: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
alertSchema.index({ status: 1, outlet: 1, openedAt: -1 });

module.exports = model('Alert', alertSchema);
