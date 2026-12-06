/**
 * Writing the admin activity log (table admin_activity_log, read back through the view admin_change_log).
 * Always call it with the transaction's client, so the entry and the change are kept or lost together.
 *
 * Other features can log their admin actions the same way:
 *   await logChange(db, req.user, { action: "note_added", category: "sessions",
 *                                   target: { type: "session", id: session.public_id, label: session.title }, reason });
 */

/**
 * @param db      a client from transaction() (or the pool)
 * @param actor   req.user ({ id, full_name })
 * @param entry   { action, category, target?: { type, id, label }, reason?, changes?: [{ field, label, from, to }] }
 */
export async function logChange(db, actor, { action, category, target = null, reason = null, changes = null }) {
  await db.query(
    `insert into admin_activity_log
       (actor_id, actor_name, action, category, target_type, target_public_id, target_label, reason, changes)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      actor.id,
      actor.full_name,
      action,
      category,
      target?.type ?? null,
      target?.id ?? null,
      target?.label ?? null,
      reason || null,
      changes ? JSON.stringify(changes) : null,
    ],
  );
}
