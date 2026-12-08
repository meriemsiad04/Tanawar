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

/** A student's friends (accepted connections, either direction), one row per friend (friend_id), as a subquery. */
export const FRIENDS_OF = (userId) => `
  select case when c.requester_id = ${userId} then c.addressee_id else c.requester_id end as friend_id
    from connections c
   where c.status = 'accepted' and (c.requester_id = ${userId} or c.addressee_id = ${userId})`;
