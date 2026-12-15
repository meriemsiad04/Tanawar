import { DEMO_MODE } from "../config/demo.js";
import { apiRequest, isApiConfigured } from "./apiClient.js";
import { getSession } from "./authService.js";
import { LOCATIONS, LEVELS, MODULES_BY_LEVEL } from "../data/sessionOptions.js";
import { MAJORS } from "../data/profileOptions.js";

/**
 * Academic management (admin) and the catalog students pick from. Contract: docs/academic-management.md.
 *
 *   GET    /admin/academics → { levels, faculties, departments, modules, curriculum, locations }
 *   POST   /admin/academics/{faculties|departments|modules|locations}      → 201 { id }   (422/409 carry { fields })
 *   PATCH  /admin/academics/{kind}/:id                                    → 204
 *   DELETE /admin/academics/{kind}/:id                                    → 204 · 409 IN_USE (deactivate instead)
 *   PUT    /admin/academics/curriculum { departmentId, level, moduleIds } → 204
 *   GET    /catalog (any signed-in user) → { levels, faculties, majors: [{name, faculty}], modulesByLevel, curriculum, locations }
 *
 * Without VITE_API_URL, dev builds use demoAcademics.js (localStorage); the catalog falls back to the static lists in src/data.
 */
export const KIND_LABEL = { faculties: "Faculty", departments: "Major", modules: "Module", locations: "Room" };

const call = (path, opts) => apiRequest(path, { token: getSession()?.token, ...opts });
const demoActive = () => DEMO_MODE && !isApiConfigured();
// Same rule as config/demo.js, written inline: Vite fixes import.meta.env at build time, so in production this
// branch is removed and demoAcademics.js is not emitted.
const demo = () => (import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "true" ? import("./demoAcademics.js") : null);
export const ACADEMICS_CHANGED = "tanawar:academics-changed";
const announce = () => window.dispatchEvent(new Event(ACADEMICS_CHANGED));

export async function loadAcademics() {
  if (demoActive()) return (await demo()).demoAll();
  return call("/admin/academics");
}

/** Create (id == null) or update. Throws ApiError; `err.details.fields` has per-field messages. */
export async function saveEntity(kind, id, values) {
  if (demoActive()) return (await demo()).demoSave(kind, id, values);
  const result = await call(id == null ? `/admin/academics/${kind}` : `/admin/academics/${kind}/${id}`, { method: id == null ? "POST" : "PATCH", body: values });
  announce();
  return result;
}

export async function deleteEntity(kind, id) {
  if (demoActive()) return (await demo()).demoDelete(kind, id);
  await call(`/admin/academics/${kind}/${id}`, { method: "DELETE" });
  announce();
}

export async function setCurriculum(departmentId, level, moduleIds) {
  if (demoActive()) return (await demo()).demoCurriculum(departmentId, level, moduleIds);
  await call("/admin/academics/curriculum", { method: "PUT", body: { departmentId, level, moduleIds } });
  announce();
}

/** The fallback when the catalog can't be loaded: the lists the app shipped with. */
export const STATIC_CATALOG = {
  levels: LEVELS,
  faculties: [],
  majors: MAJORS.map((name) => ({ name, faculty: null })),
  modulesByLevel: MODULES_BY_LEVEL,
  curriculum: {},
  locations: LOCATIONS,
};

export async function loadCatalog() {
  if (demoActive()) return (await demo()).demoCatalog();
  if (!isApiConfigured()) return STATIC_CATALOG;
  return call("/catalog");
}
