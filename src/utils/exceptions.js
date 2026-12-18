
/**
 * Creates an application error object with the specified properties.
 * 
 * @param {Number} statusValue 
 * @param {String} code 
 * @param {String} message 
 * @param {Array} details 
 * 
 * @returns {Object} 
 */
const AppError = (statusValue, code, message, details) => {
    let error = {};

    error.isAppError = true;
    error.status = statusValue;
    error.code = code;
    error.message = message;
    error.details = details;

    return error;
}

module.exports = { AppError };