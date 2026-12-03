'use strict';

/** Operational (expected) error: safe to show to the client. */
class AppError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    Object.assign(this, extra); // e.g. { fields }
  }
  static badRequest(msg = 'Bad request', code = 'BAD_REQUEST') { return new AppError(400, code, msg); }
  static unauthorized(msg = 'Authentication required') { return new AppError(401, 'UNAUTHORIZED', msg); }
  static forbidden(msg = 'You do not have permission to do this') { return new AppError(403, 'FORBIDDEN', msg); }
  static notFound(what = 'Resource') { return new AppError(404, 'NOT_FOUND', `${what} not found`); }
  static conflict(msg, code = 'CONFLICT') { return new AppError(409, code, msg); }
  /** Business-rule failure that depends on server state; same shape as form validation errors. */
  static invalid(fields, message = 'Validation failed') {
    return new AppError(422, 'VALIDATION_ERROR', message, { fields });
  }
}

module.exports = AppError;
