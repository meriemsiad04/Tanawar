/** Export of the authenticated student's personal data. */
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { getMyProfile } from "./profile.js";
import { getMySettings } from "./settings.js";

export async function exportMyData(user) {
  const userId = user.id;

  const [
    account,
    profile,
    settings,
    sessions,
    bookings,
    joinRequests,
    messages,
    resources,
    connections,
    studyTime,
    notifications,
    verification,
  ] = await Promise.all([
    queryOne(
      `SELECT public_id AS "publicId",
              matricule,
              email,
              full_name AS "fullName",
              auth_provider AS "authProvider",
              role,
              status,
              verification_status AS "verificationStatus",
              email_verified_at AS "emailVerifiedAt",
              last_login_at AS "lastLoginAt",
              created_at AS "createdAt",
              updated_at AS "updatedAt"
       FROM users
       WHERE id = $1
         AND deleted_at IS NULL`,
      [userId],
    ),

    getMyProfile(user),
    getMySettings(user),

    query(
      `SELECT s.public_id AS "publicId",
              m.name AS module,
              s.level,
              s.type,
              s.visibility,
              s.title,
              s.description,
              s.mode,
              s.meeting_url AS "meetingUrl",
              s.starts_at AS "startsAt",
              s.ends_at AS "endsAt",
              s.seats,
              s.status,
              s.created_at AS "createdAt",
              s.updated_at AS "updatedAt"
       FROM study_sessions s
       JOIN modules m ON m.id = s.module_id
       WHERE s.host_id = $1
       ORDER BY s.created_at DESC`,
      [userId],
    ),

    query(
      `SELECT s.public_id AS "sessionPublicId",
              s.title AS "sessionTitle",
              m.name AS module,
              s.level,
              s.type,
              s.mode,
              s.starts_at AS "startsAt",
              s.ends_at AS "endsAt",
              s.status AS "sessionStatus",
              sm.joined_at AS "joinedAt"
       FROM session_members sm
       JOIN study_sessions s ON s.id = sm.session_id
       JOIN modules m ON m.id = s.module_id
       WHERE sm.user_id = $1
       ORDER BY sm.joined_at DESC`,
      [userId],
    ),

    query(
      `SELECT s.public_id AS "sessionPublicId",
              s.title AS "sessionTitle",
              m.name AS module,
              jr.message,
              jr.status,
              jr.created_at AS "createdAt",
              jr.decided_at AS "decidedAt"
       FROM join_requests jr
       JOIN study_sessions s ON s.id = jr.session_id
       JOIN modules m ON m.id = s.module_id
       WHERE jr.user_id = $1
       ORDER BY jr.created_at DESC`,
      [userId],
    ),

    query(
      `SELECT s.public_id AS "sessionPublicId",
              s.title AS "sessionTitle",
              sm.body,
              sm.created_at AS "createdAt",
              sm.edited_at AS "editedAt",
              sm.deleted_at AS "deletedAt"
       FROM session_messages sm
       JOIN study_sessions s ON s.id = sm.session_id
       WHERE sm.sender_id = $1
       ORDER BY sm.created_at DESC`,
      [userId],
    ),

    query(
      `SELECT r.public_id AS "publicId",
              m.name AS module,
              r.kind,
              r.title,
              r.description,
              r.mime_type AS "mimeType",
              r.size_bytes AS "sizeBytes",
              r.url,
              r.status,
              r.rejection_reason AS "rejectionReason",
              r.created_at AS "createdAt",
              r.updated_at AS "updatedAt"
       FROM resources r
       JOIN modules m ON m.id = r.module_id
       WHERE r.uploader_id = $1
       ORDER BY r.created_at DESC`,
      [userId],
    ),

    query(
      `SELECT CASE
                WHEN requester_id = $1 THEN 'sent'
                ELSE 'received'
              END AS direction,
              status,
              created_at AS "createdAt",
              responded_at AS "respondedAt"
       FROM connections
       WHERE requester_id = $1 OR addressee_id = $1
       ORDER BY created_at DESC`,
      [userId],
    ),

    query(
      `SELECT sr.public_id AS "roomPublicId",
              sr.title AS "roomTitle",
              m.name AS module,
              ss.joined_at AS "joinedAt",
              ss.left_at AS "leftAt",
              ss.end_reason AS "endReason",
              ss.is_open AS "isOpen",
              GREATEST(
                0,
                EXTRACT(
                  EPOCH FROM (COALESCE(ss.left_at, now()) - ss.joined_at)
                )
              )::bigint AS "durationSeconds"
       FROM study_sittings_effective ss
       JOIN study_rooms sr ON sr.id = ss.room_id
       JOIN modules m ON m.id = sr.module_id
       WHERE ss.student_id = $1
       ORDER BY ss.joined_at DESC`,
      [userId],
    ),

    query(
      `SELECT type,
              read_at AS "readAt",
              created_at AS "createdAt"
       FROM notifications
       WHERE recipient_id = $1
       ORDER BY created_at DESC`,
      [userId],
    ),

    query(
      `SELECT full_name AS "submittedFullName",
              matricule AS "submittedMatricule",
              document_type AS "documentType",
              original_name AS "originalName",
              mime_type AS "mimeType",
              size_bytes AS "sizeBytes",
              status,
              rejection_reason AS "rejectionReason",
              submitted_at AS "submittedAt",
              reviewed_at AS "reviewedAt"
       FROM verification_submissions
       WHERE user_id = $1
       ORDER BY submitted_at DESC`,
      [userId],
    ),
  ]);

  if (!account) {
    throw new HttpError(404, "NOT_FOUND", "Account not found.");
  }

  return {
    exportedAt: new Date().toISOString(),
    account,
    profile,
    settings,
    sessions: sessions.rows,
    bookings: bookings.rows,
    joinRequests: joinRequests.rows,
    messages: messages.rows,
    resources: resources.rows,
    connections: connections.rows,
    studyTime: studyTime.rows,
    notifications: notifications.rows,
    verification: verification.rows,
  };
}
