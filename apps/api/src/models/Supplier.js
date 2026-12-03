'use strict';
const { Schema, model } = require('mongoose');
const { PATTERNS } = require('@ckn/shared');

const supplierSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  contactEmail: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  phone: { type: String, trim: true, match: [PATTERNS.PHONE, 'Phone number is invalid'] },
  paymentTermsDays: { type: Number, min: 0, max: 120, default: 30 },
  active: { type: Boolean, default: true },
}, { timestamps: true });

// Case-insensitive uniqueness ("Fresh Farms" == "fresh farms")
supplierSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

module.exports = model('Supplier', supplierSchema);
