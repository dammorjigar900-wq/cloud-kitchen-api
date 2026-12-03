'use strict';
const { Schema, model } = require('mongoose');
const { UNITS, ITEM_CATEGORIES, PATTERNS, LIMITS } = require('@ckn/shared');

/** A purchasable/stockable SKU (ingredient or packaging). Catalogue is shared by all 12 outlets. */
const itemSchema = new Schema({
  sku: { type: String, required: true, unique: true, uppercase: true, trim: true, match: [PATTERNS.SKU, 'SKU is invalid'] },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  category: { type: String, enum: ITEM_CATEGORIES, required: true },
  unit: { type: String, enum: UNITS, required: true },
  unitCost: { type: Number, required: true, min: 0, max: LIMITS.COST_MAX },
  preferredSupplier: { type: Schema.Types.ObjectId, ref: 'Supplier' },
  active: { type: Boolean, default: true },
}, { timestamps: true });

itemSchema.index({ category: 1, active: 1 });

module.exports = model('Item', itemSchema);
