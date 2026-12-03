'use strict';
/**
 * Domain constants shared by client forms, Zod schemas AND Mongoose enums,
 * so a dropdown, a validation rule and a DB constraint can never drift apart.
 */
const ROLES = ['admin', 'procurement', 'outlet_manager', 'staff'];
const OUTLET_SCOPED_ROLES = ['outlet_manager', 'staff'];

const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack'];
const ITEM_CATEGORIES = ['produce', 'meat', 'seafood', 'dairy', 'dry_goods', 'beverages', 'packaging', 'other'];

const MOVEMENT_TYPES = [
  'stock_in', 'consumption', 'wastage', 'count_correction',
  'po_receipt', 'transfer_in', 'transfer_out',
];
/** Types a user may post directly via POST /stock/adjust */
const MANUAL_MOVEMENT_TYPES = ['stock_in', 'consumption', 'wastage', 'count_correction'];

const PO_STATUSES = ['draft', 'submitted', 'approved', 'partially_received', 'received', 'rejected', 'cancelled'];
/** Purchase-order state machine. Anything not listed is an illegal transition. */
const PO_TRANSITIONS = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'rejected', 'cancelled'],
  approved: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received'],
  received: [],
  rejected: [],
  cancelled: [],
};
/** PO statuses in which goods are still expected to arrive ("on order"). */
const PO_OPEN_STATUSES = ['submitted', 'approved', 'partially_received'];

const ALERT_STATUSES = ['open', 'resolved'];

const LIMITS = {
  NAME_MAX: 120,
  NOTE_MAX: 500,
  PASSWORD_MIN: 10,
  PO_MAX_LINES: 50,
  QTY_MAX: 1_000_000,
  COST_MAX: 10_000_000,
  PAGE_MAX: 100,
};

const PATTERNS = {
  OBJECT_ID: /^[a-f\d]{24}$/i,
  OUTLET_CODE: /^[A-Z]{2,4}-\d{2,3}$/,
  SKU: /^[A-Z0-9][A-Z0-9-]{2,19}$/,
  PHONE: /^\+?[0-9][0-9\s-]{6,14}$/,
  ISO_DATE: /^\d{4}-\d{2}-\d{2}$/,
};

module.exports = {
  ROLES, OUTLET_SCOPED_ROLES, UNITS, ITEM_CATEGORIES, MOVEMENT_TYPES, MANUAL_MOVEMENT_TYPES,
  PO_STATUSES, PO_TRANSITIONS, PO_OPEN_STATUSES, ALERT_STATUSES, LIMITS, PATTERNS,
};
