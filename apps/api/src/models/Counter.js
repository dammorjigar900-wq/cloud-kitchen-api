'use strict';
const { Schema, model } = require('mongoose');

/** Atomic sequence generator (used for PO numbers: PO-YYYYMM-0001). */
const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 0 } });

counterSchema.statics.next = async function next(key, session) {
  const doc = await this.findOneAndUpdate(
    { _id: key }, { $inc: { seq: 1 } }, { new: true, upsert: true, session },
  );
  return doc.seq;
};

module.exports = model('Counter', counterSchema);
