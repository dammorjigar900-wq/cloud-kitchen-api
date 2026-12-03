'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const User = require('../models/User');
const { OUTLET_SCOPED_ROLES } = require('@ckn/shared');

const signToken = (user) =>
  jwt.sign(
    { role: user.role, outlet: user.outlet ? String(user.outlet) : undefined },
    config.jwt.secret,
    { subject: String(user._id), expiresIn: config.jwt.expiresIn, algorithm: 'HS256' },
  );

/** Verifies the bearer token and loads the user (so deactivation takes effect immediately). */
const authenticate = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw AppError.unauthorized();

  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] });
  } catch (err) {
    throw AppError.unauthorized(err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token');
  }
  const user = await User.findById(payload.sub).lean();
  if (!user || !user.active) throw AppError.unauthorized('Account not found or disabled');
  req.user = user;
  next();
});

const authorize = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(AppError.forbidden());

const isOutletScoped = (user) => OUTLET_SCOPED_ROLES.includes(user.role);

/** Outlet-scoped roles may only touch their own outlet; admin/procurement see all 12. */
const assertOutletAccess = (user, outletId) => {
  if (isOutletScoped(user) && String(user.outlet) !== String(outletId)) {
    throw AppError.forbidden('You can only access your own outlet');
  }
};

module.exports = { signToken, authenticate, authorize, assertOutletAccess, isOutletScoped };
