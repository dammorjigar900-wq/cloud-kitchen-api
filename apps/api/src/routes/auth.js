'use strict';
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const User = require('../models/User');
const Outlet = require('../models/Outlet');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize, signToken } = require('../middleware/auth');
const { schemas } = require('@ckn/shared');

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10); // equalises timing for unknown emails
const loginLimiter = config.rateLimitEnabled
  ? rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } } })
  : (_req, _res, next) => next();

router.post('/login', loginLimiter, validate(schemas.loginSchema), asyncHandler(async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select('+passwordHash');
  const ok = await bcrypt.compare(req.body.password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok || !user.active) throw AppError.unauthorized('Invalid email or password');
  res.json({ token: signToken(user), user });
}));

router.post('/register', authenticate, authorize('admin'), validate(schemas.registerSchema), asyncHandler(async (req, res) => {
  const { password, ...rest } = req.body;
  if (rest.outlet && !(await Outlet.exists({ _id: rest.outlet }))) throw AppError.invalid({ outlet: 'Outlet not found' });
  const user = await User.create({ ...rest, passwordHash: await bcrypt.hash(password, 10) });
  res.status(201).json({ user });
}));

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));

module.exports = router;
