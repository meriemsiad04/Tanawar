import { editDistance } from "./editDistance.js";
import { normalizeText } from "./normalizeText.js";

/** Score of each kind of match. Higher = more relevant. 0 = not a match. */
export const SCORES = {
  exact: 100, // the name is the query
  prefix: 90, // the name starts with the query
  wordPrefix: 80, // one word of the name starts with the query
  contains: 65, // the query appears somewhere inside the name
  typoBase: 50, // approximate match; each edit costs TYPO_PENALTY
};
const TYPO_PENALTY = 10;

/** How many typos are tolerated for a word of this length (short words must be exact). */
const maxTypos = (length) => (length < 4 ? 0 : length <= 5 ? 1 : 2);

/** Score of one word typed by the user against the words of a name. */
function scoreToken(text, words, token) {
  if (words.some((w) => w.startsWith(token))) return SCORES.wordPrefix;
  if (text.includes(token)) return SCORES.contains;

  // Numbers (matricules, years) are never matched approximately.
  const allowed = /^\d+$/.test(token) ? 0 : maxTypos(token.length);
  if (!allowed) return 0;

  // Compare with each whole word and with its beginning (so a half-typed, misspelled word still matches).
  let best = Infinity;
  for (const word of words) {
    best = Math.min(best, editDistance(token, word), editDistance(token, word.slice(0, token.length)));
  }
  return best <= allowed ? SCORES.typoBase - TYPO_PENALTY * best : 0;
}

/**
 * calculateRelevanceScore: how well a name matches what the user typed.
 *
 * Both texts are normalized first (case, accents and spaces are ignored).
 * Returns a number from 0 (no match) to 100 (identical).
 * Several typed words ("algo avan") must ALL match a word of the name.
 */
export function calculateRelevanceScore(name, query) {
  const text = normalizeText(name);
  const needle = normalizeText(query);
  if (!text || !needle) return 0;

  if (text === needle) return SCORES.exact;
  if (text.startsWith(needle)) return SCORES.prefix;

  const words = text.split(" ");
  if (words.some((w) => w.startsWith(needle))) return SCORES.wordPrefix;
  if (text.includes(needle)) return SCORES.contains;

  const tokens = needle.split(" ");
  if (tokens.length === 1) return scoreToken(text, words, needle);

  const scores = tokens.map((token) => scoreToken(text, words, token));
  if (scores.some((s) => s === 0)) return 0;
  const average = Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length);
  return Math.min(average, SCORES.prefix - 1); // a multi-word match never beats a real prefix match
}

export default calculateRelevanceScore;
