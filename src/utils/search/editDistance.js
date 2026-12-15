/**
 * editDistance: number of single-character edits needed to turn `a` into `b`.
 *
 * An edit is one of: insert a letter, delete a letter, replace a letter, or swap
 * two neighbouring letters (the usual typing mistake "algorihtm").
 * This is the "optimal string alignment" variant of the Levenshtein distance.
 *
 *   editDistance("sesion", "session")      -> 1
 *   editDistance("algorihtm", "algorithm") -> 1
 *   editDistance("abc", "abc")             -> 0
 *
 * Only two previous rows of the table are kept, so memory stays small.
 * Texts are expected to be normalized first (see normalizeText).
 */
export function editDistance(a, b) {
  const s = String(a ?? "");
  const t = String(b ?? "");
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;

  let beforePrevious = null;
  let previous = Array.from({ length: t.length + 1 }, (_, j) => j);

  for (let i = 1; i <= s.length; i++) {
    const current = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let distance = Math.min(
        previous[j] + 1, // deletion
        current[j - 1] + 1, // insertion
        previous[j - 1] + cost // replacement (or no change)
      );
      // Swap of two neighbouring letters counts as a single edit.
      if (beforePrevious && i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        distance = Math.min(distance, beforePrevious[j - 2] + 1);
      }
      current[j] = distance;
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[t.length];
}

export default editDistance;
