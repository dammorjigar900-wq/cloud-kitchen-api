'use strict';
const { Schema, model } = require('mongoose');
const { MOVEMENT_TYPES } = require('@ckn/shared');

/**
 * Append-only stock ledger. Separate collection because it grows without bound
 * (embedding it in StockLevel would hit the 16 MB limit and bloat hot documents).
 */
const stockMovementSchema = new Schema({
  outlet: { type: Schema.Types.ObjectId, ref: 'Outlet', required: true },
  item: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
  type: { type: String, enum: MOVEMENT_TYPES, required: true },
  delta: { type: Number, required: true },          // signed change applied to quantity
  balanceAfter: { type: Number, required: true, min: 0 },
  note: { type: String, trim: true, maxlength: 300 },
  purchaseOrder: { type: Schema.Types.ObjectId, ref: 'PurchaseOrder' },
  counterpartOutlet: { type: Schema.Types.ObjectId, ref: 'Outlet' }, // for transfers
  performedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

stockMovementSchema.index({ outlet: 1, item: 1, createdAt: -1 });
stockMovementSchema.index({ purchaseOrder: 1 }, { sparse: true });

module.exports = model('StockMovement', stockMovementSchema);
