/**
 * normalizeText: puts a string in a canonical form so two texts can be compared
 * without caring about case, accents or spacing.
 *
 *   "  Algorithmique   Avancée " -> "algorithmique avancee"
 *   "ÉCOLE"                      -> "ecole"
 *
 * - NFD splits "é" into "e" + a combining accent, then the accents are removed.
 *   The Arabic vowel marks (U+064B to U+065F) are removed too, so the app's
 *   Arabic locale behaves the same way.
 * - Anything that is not a string (null, undefined, number) is handled safely.
 */
export function normalizeText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f\u064b-\u065f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export default normalizeText;
