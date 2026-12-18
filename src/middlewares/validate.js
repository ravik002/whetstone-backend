// src/middleware/validate.js
const { AppError } = require("../utils/exceptions");


/**
 * validate
 * 
 * Middleware to validate request body against a Zod schema. 
 * If validation fails, it throws an AppError with details.
 * 
 * @param {Object} schema Zod schema to validate against
 * 
 * @returns {Function} Express `next()` middleware function
 */
const validate = (schema) => (req, _res, next) => {
  const result = schema.safeParse(req.body);

  if (!result.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Invalid request",
      result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }))
    );
  }
  
  req.body = result.data;
  next();
};

module.exports = { validate };