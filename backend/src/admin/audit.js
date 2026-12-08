/** The audit log (admin_audit_log): written in the same transaction as the change it records. Append-only. */

/** `db` is a transaction client; `actor` is req.user. changes: [{ field, label, from, to }]. */
export async function audit(db, actor, { action, category, target, reason = null, changes = null }) {
  await db.query(
    `insert into admin_audit_log (actor_id, actor_name, action, category, target_type, target_id, target_label, reason, changes)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [actor.id, actor.full_name, action, category, target?.type ?? null, target?.id ?? null, target?.label ?? null, reason,
     changes?.length ? JSON.stringify(changes) : null],
  );
}
