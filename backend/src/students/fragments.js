/**
 * SQL fragments about a student, shared by /students (suggestions, modules, friends) and /sessions (For you).
 * `userId` is SQL text ("$1" or "u.id"): always one of the fixed strings written in the calling files,
 * never user input, so these stay parameterized queries.
 */

/** A student's modules (strong first, then favorites), one row per module (module_id, rank), as a subquery. */
export const MODULES_OF = (userId) => `
  select module_id, min(rank) as rank from (
    select module_id, position as rank from user_strong_modules where user_id = ${userId}
    union all
    select module_id, 100 + position from user_favorite_modules where user_id = ${userId}
  ) x group by module_id`;
