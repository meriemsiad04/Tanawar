import { getLang } from "../i18n/translate.js";

/**
 * Thin fetch wrapper for the TANAWAR backend.
 *
 * The backend isn't built yet. Once it exists, set VITE_API_URL in a `.env.local`
 * file (e.g. VITE_API_URL=http://localhost:8000/api) and every call goes there.
 * Until then, calls fail with an ApiError(code: "NOT_CONFIGURED"). Nothing is faked.
 */
const BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
const TIMEOUT_MS = 15000;
const TRANSFER_TIMEOUT_MS = 120000; // uploads and downloads

export class ApiError extends Error {
  constructor(message, { status = 0, code = "UNKNOWN", details } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const isApiConfigured = () => Boolean(BASE_URL);

/**
 * Fired on `window` when the server refuses a request because the student's registration isn't approved
 * (403 + code VERIFICATION_PENDING | VERIFICATION_REJECTED). authService listens and syncs the session,
 * so the verification status stays consistent everywhere without each page handling it.
 */
export const VERIFICATION_EVENT = "tanawar:verification-required";
const VERIFICATION_CODES = { VERIFICATION_PENDING: "pending", VERIFICATION_REJECTED: "rejected" };

/**
 * Fired on `window` when the server refuses a request because an admin suspended or banned the account
 * (403 + code ACCOUNT_SUSPENDED | ACCOUNT_BANNED). authService listens: it ends the session and explains why.
 */
export const ACCOUNT_BLOCKED_EVENT = "tanawar:account-blocked";
const BLOCKED_CODES = { ACCOUNT_SUSPENDED: "suspended", ACCOUNT_BANNED: "banned" };

/**
 * Fired on `window` when the platform is in maintenance (503 + code MAINTENANCE). The maintenance screen
 * (Components/sharedC/PlatformGate.jsx) listens and replaces the student area until it ends.
 */
export const MAINTENANCE_EVENT = "tanawar:maintenance";

/** `responseType: "blob"` returns the raw body (used for protected files such as verification documents). */
export async function apiRequest(path, { method = "GET", body, token, signal, responseType = "json" } = {}) {
  if (!BASE_URL) {
    throw new ApiError("The sign-in service isn't connected yet. Please try again later.", {
      code: "NOT_CONFIGURED",
    });
  }

  const isForm = typeof FormData !== "undefined" && body instanceof FormData; // multipart: browser sets the boundary header

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), isForm || responseType === "blob" ? TRANSFER_TIMEOUT_MS : TIMEOUT_MS);
  signal?.addEventListener("abort", () => controller.abort(), { once: true });

  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        "Accept-Language": getLang(), // notifications come back in the student's language
        ...(body !== undefined && !isForm && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(
      controller.signal.aborted && !signal?.aborted
        ? "The server took too long to respond. Please try again."
        : "Can't reach the server. Check your connection and try again.",
      { code: "NETWORK" }
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.ok && responseType === "blob") return res.blob();

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 403 && VERIFICATION_CODES[data?.code] && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(VERIFICATION_EVENT, {
          detail: { status: VERIFICATION_CODES[data.code], rejectionReason: data?.rejectionReason ?? null },
        })
      );
    }
    if (res.status === 503 && data?.code === "MAINTENANCE" && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(MAINTENANCE_EVENT, { detail: { message: data.maintenanceMessage ?? data.message, supportEmail: data.supportEmail ?? null } })
      );
    }
    if (res.status === 403 && BLOCKED_CODES[data?.code] && token && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(ACCOUNT_BLOCKED_EVENT, { detail: { status: BLOCKED_CODES[data.code] } }));
    }
    throw new ApiError(data?.message || `Request failed (${res.status}).`, {
      status: res.status,
      code: data?.code || "HTTP_ERROR",
      details: data,
    });
  }
  return data;
}
