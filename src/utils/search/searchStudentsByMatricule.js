// A Student ID (matricule) is a number: only digits, spaces and separators are accepted as a search.
const LOOKS_LIKE_AN_ID = /^[\d\s.\-_]+$/;
const digitsOf = (value) => String(value ?? "").replace(/\D/g, "");

/**
 * scoreMatricule: how well a matricule matches what the user typed. 0 = no match.
 * Spaces, dots and dashes are ignored, so "2021 3101" finds 202131012345.
 *
 *   exact 100  |  starts with 90  |  contains 65
 *
 * Matricules are never matched approximately: a wrong digit is a different student.
 */
export function scoreMatricule(matricule, query) {
  if (!LOOKS_LIKE_AN_ID.test(String(query ?? ""))) return 0;
  const id = digitsOf(matricule);
  const typed = digitsOf(query);
  if (!id || !typed) return 0;
  if (id === typed) return 100;
  if (id.startsWith(typed)) return 90;
  return id.includes(typed) ? 65 : 0;
}

/**
 * searchStudentsByMatricule: the students whose Student ID matches the query, best match first.
 * Each student needs a `matricule` field. Returns a new array and never changes the input.
 */
export function searchStudentsByMatricule(students, query, { limit = Infinity } = {}) {
  if (!Array.isArray(students)) return [];
  const ranked = [];
  for (const student of students) {
    const score = scoreMatricule(student?.matricule, query);
    if (score > 0) ranked.push({ student, score });
  }
  ranked.sort((a, b) => b.score - a.score); // the sort is stable: equal scores keep their order
  return ranked.slice(0, limit).map((entry) => entry.student);
}

export default searchStudentsByMatricule;
