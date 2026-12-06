import { calculateRelevanceScore } from "./calculateRelevanceScore.js";
import { normalizeText } from "./normalizeText.js";

const defaultGetName = (item) => item?.name;

/**
 * searchByName: filters a list by name and sorts it by relevance (best match first).
 *
 * @param items    array of anything (sessions, students, modules...)
 * @param query    what the user typed
 * @param options  getName  (item) => string, or an array of strings (the best score wins)
 *                          default: item.name
 *                 limit    maximum number of results (default: no limit)
 *                 minScore items scoring below this are dropped (default 1 = any match)
 * @returns a new array of the matching items. The input list is never modified.
 *
 * - An empty query returns []. The caller decides what an empty search means
 *   (a page can show its whole list, the global search shows nothing).
 * - Items with the same score are ordered alphabetically, so the order is stable.
 */
export function searchByName(items, query, { getName = defaultGetName, limit = Infinity, minScore = 1 } = {}) {
  if (!Array.isArray(items) || !normalizeText(query)) return [];

  const ranked = [];
  for (const item of items) {
    const names = [].concat(getName(item) ?? []);
    const score = Math.max(0, ...names.map((name) => calculateRelevanceScore(name, query)));
    if (score >= minScore) ranked.push({ item, score, label: normalizeText(names[0]) });
  }

  ranked.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return ranked.slice(0, limit).map((entry) => entry.item);
}

export default searchByName;
