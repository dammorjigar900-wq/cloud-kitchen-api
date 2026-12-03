'use strict';
const { Schema, model } = require('mongoose');
const { PO_STATUSES, UNITS, LIMITS } = require('@ckn/shared');

/**
 * EMBEDDED lines: a line has no life outside its PO, is always read with it, is bounded (<= 50)
 * and must be updated atomically with the status. Item sku/name/unit/unitCost are SNAPSHOTS so
 * later catalogue edits never rewrite history. `item` stays a reference for joins/on-order maths.
 * EMBEDDED statusHistory: bounded audit trail (a handful of entries per PO).
 */
const lineSchema = new Schema({
  item: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
  sku: { type: String, required: true },
  name: { type: String, required: true },
  unit: { type: String, enum: UNITS, required: true },
  orderedQty: { type: Number, required: true, min: [0.001, 'Ordered quantity must be greater than 0'], max: LIMITS.QTY_MAX },
  receivedQty: { type: Number, default: 0, min: 0, validate: { validator() { return this.receivedQty <= this.orderedQty; }, message: 'Received quantity cannot exceed ordered quantity' } },
  unitCost: { type: Number, required: true, min: 0, max: LIMITS.COST_MAX },
}, { _id: false });

const historySchema = new Schema({
  status: { type: String, enum: PO_STATUSES, required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, default: Date.now },
  note: { type: String, maxlength: 300 },
}, { _id: false });

const purchaseOrderSchema = new Schema({
  poNumber: { type: String, required: true, unique: true },
  supplier: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
  outlet: { type: Schema.Types.ObjectId, ref: 'Outlet', required: true },
  status: { type: String, enum: PO_STATUSES, default: 'draft', required: true },
  lines: {
    type: [lineSchema],
    validate: [(v) => v.length >= 1 && v.length <= LIMITS.PO_MAX_LINES, `A PO needs 1-${LIMITS.PO_MAX_LINES} lines`],
  },
  expectedDate: { type: Date, required: true },
  notes: { type: String, trim: true, maxlength: LIMITS.NOTE_MAX },
  totalCost: { type: Number, min: 0, default: 0 },
  statusHistory: { type: [historySchema], default: [] },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true }); // concurrent approve/receive => VersionError => 409

purchaseOrderSchema.pre('validate', function computeTotal(next) {
  this.totalCost = Math.round(this.lines.reduce((s, l) => s + l.orderedQty * l.unitCost, 0) * 100) / 100;
  next();
});

purchaseOrderSchema.index({ outlet: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ supplier: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ status: 1, expectedDate: 1 });
purchaseOrderSchema.index({ status: 1, outlet: 1, 'lines.item': 1 }); // on-order maths for the alert job

module.exports = model('PurchaseOrder', purchaseOrderSchema);
