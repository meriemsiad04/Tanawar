/**
 * Security headers for every API response (JSON, CSV and file downloads). Set by hand rather than with a helmet-style
 * package so the API keeps its dependency list short. X-Powered-By is disabled in app.js.
 */
export function securityHeaders(production) {
  return (req, res, next) => {
    res.set({
      // The API only returns data, never a page: nothing it sends may load scripts, styles or frames.
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Permitted-Cross-Domain-Policies": "none",
    });
    // HSTS only over HTTPS (production on Render). Not sent in development, where the API runs on plain http.
    if (production) res.set("Strict-Transport-Security", "max-age=31536000");
    next();
  };
}
