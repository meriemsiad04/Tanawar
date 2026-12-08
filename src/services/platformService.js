/**
 * Platform status: what Admin > Settings decides for everyone (maintenance, open registrations, accepted documents,
 * limits, support e-mail). Read from the public GET /platform/status, cached for a short while.
 *
 *   GET /platform/status → { maintenanceMode, maintenanceMessage, registrationOpen, googleSignUp, acceptedDocuments,
 *                            maxDocumentMb, supportEmail, instantSessions, maxSeats, maxDurationMin, maxResourceMb,
 *                            studyRoomsEnabled }
 *
 * Without VITE_API_URL (dev demo) the defaults below are used: the platform is open with today's limits.
 * The server applies every rule itself; the frontend only uses these to explain them before a request fails.
 */
import { MAINTENANCE_EVENT, apiRequest, isApiConfigured } from "./apiClient.js";

export const DEFAULT_PLATFORM_STATUS = {
  maintenanceMode: false,
  maintenanceMessage: null,
  registrationOpen: true,
  googleSignUp: true,
  acceptedDocuments: ["student_card", "enrollment_certificate"],
  maxDocumentMb: 5,
  supportEmail: null,
  instantSessions: true,
  maxSeats: 200,
  maxDurationMin: 480,
  maxResourceMb: 10,
  studyRoomsEnabled: true,
};

const CACHE_MS = 30_000;
let cached = null; // { at, promise }
const listeners = new Set();
let current = DEFAULT_PLATFORM_STATUS;

function publish(next) {
  current = next;
  listeners.forEach((fn) => fn(next));
}

/** The status (fresh within CACHE_MS). Never throws: on any problem the last known (or default) status is returned. */
export function getPlatformStatus({ force = false } = {}) {
  if (!isApiConfigured()) return Promise.resolve(current);
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.promise;
  const promise = apiRequest("/platform/status")
    .then((data) => {
      const next = { ...DEFAULT_PLATFORM_STATUS, ...(data && typeof data === "object" ? data : {}) };
      publish(next);
      return next;
    })
    .catch(() => current);
  cached = { at: Date.now(), promise };
  return promise;
}

export const currentPlatformStatus = () => current;

/** Calls `fn(status)` on every change; returns the unsubscribe function. */
export function onPlatformStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Any API call answered with 503 MAINTENANCE switches the app to the maintenance screen at once.
if (typeof window !== "undefined") {
  window.addEventListener(MAINTENANCE_EVENT, (e) => {
    cached = null;
    publish({ ...current, maintenanceMode: true, maintenanceMessage: e.detail?.message ?? current.maintenanceMessage, supportEmail: e.detail?.supportEmail ?? current.supportEmail });
  });
}
