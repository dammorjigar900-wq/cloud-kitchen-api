'use strict';
const { Schema, model } = require('mongoose');
const { ROLES, OUTLET_SCOPED_ROLES } = require('@ckn/shared');

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ROLES, required: true },
  // REFERENCE: outlet-scoped roles (manager/staff) belong to exactly one outlet.
  outlet: {
    type: Schema.Types.ObjectId, ref: 'Outlet',
    required() { return OUTLET_SCOPED_ROLES.includes(this.role); },
  },
  active: { type: Boolean, default: true },
}, { timestamps: true });

userSchema.set('toJSON', {
  transform: (_d, ret) => { delete ret.passwordHash; delete ret.__v; return ret; },
});

module.exports = model('User', userSchema);
