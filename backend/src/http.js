/** Errors are always answered as { code, message, ...extra }, which is what the frontend's apiClient reads. */
export class HttpError extends Error {
  constructor(status, code, message = code, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Errors raised by the database functions (TWxxx = our own codes) and by constraints. */
const DB_STATUS = { TW400: 400, TW403: 403, TW404: 404, TW409: 409, TW429: 429, 23505: 409, 23514: 422, 23503: 422, 57014: 503 };

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof HttpError) {
    return res.status(err.status).json({ code: err.code, message: err.message, ...err.extra });
  }
  if (err.name === "MulterError") {
    return err.code === "LIMIT_FILE_SIZE"
      ? res.status(413).json({ code: "FILE_TOO_LARGE", message: "This file is too large." })
      : res.status(422).json({ code: "VALIDATION_ERROR", message: "Invalid upload.", fields: {} });
  }
  const dbStatus = DB_STATUS[err.code];
  if (dbStatus) {
    const code = String(err.code).startsWith("TW") ? err.message : "VALIDATION_ERROR";
    const message = code === "INVALID_OR_EXPIRED_TOKEN" ? "This link is invalid or has expired." : code;
    return res.status(dbStatus).json({ code, message });
  }
  // Body parser errors (bad JSON, body too large) carry their own 4xx status.
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ code: "BAD_REQUEST", message: "The request could not be read." });
  }
  console.error(err);
  res.status(500).json({ code: "SERVER_ERROR", message: "Something went wrong. Please try again." });
}
