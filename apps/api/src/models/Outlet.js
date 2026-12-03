'use strict';
const { Schema, model } = require('mongoose');
const { PATTERNS } = require('@ckn/shared');

const outletSchema = new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: [PATTERNS.OUTLET_CODE, 'Code must look like BLR-01'] },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  city: { type: String, required: true, trim: true, maxlength: 80 },
  address: { type: String, trim: true, maxlength: 250 },
  active: { type: Boolean, default: true },
}, { timestamps: true });

outletSchema.index({ city: 1, active: 1 });

module.exports = model('Outlet', outletSchema);
