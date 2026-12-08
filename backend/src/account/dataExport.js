/**
 * "Download my data" (Settings → Privacy & Security → Your data): everything TANAWAR stores about the student,
 * as one JSON document. Internal ids, password hashes, token hashes and file storage keys are never included.
 * Other people appear by name only where the student already sees them in the app.
 */
import { query, queryOne } from "../db.js";
import { publicUser } from "../auth/users.js";

/** Runs a query and returns its rows (each query selects one json column named "item"). */
const list = async (sql, userId) => (await query(sql, [userId])).rows.map((r) => r.item);

export async function buildExport(user) {
  const id = user.id;
  const [account, profile, settings] = await Promise.all([
    queryOne("select created_at, last_login_at, email_verified_at from users where id = $1", [id]),
    queryOne(
      `select json_build_object('major', d.name, 'faculty', f.name, 'level', p.level, 'birthdate', p.birthdate, 'bio', p.bio,
                                'hasPhoto', p.avatar_key is not null, 'updatedAt', p.updated_at) as item
         from user_profiles p join departments d on d.id = p.department_id join faculties f on f.id = d.faculty_id
        where p.user_id = $1`,
      [id],
    ),
    queryOne("select to_jsonb(s) - 'user_id' as item from user_settings s where user_id = $1", [id]),
  ]);

  const [strongModules, favoriteModules, learningGoals, studyTimes, verification, sessionsHosted, sessionsJoined,
    joinRequests, messages, resources, connections, ratingsGiven, ratingsReceived, studySittings, notifications, devices] =
    await Promise.all([
      list(`select m.name as item from user_strong_modules x join modules m on m.id = x.module_id where x.user_id = $1 order by x.position`, id),
      list(`select m.name as item from user_favorite_modules x join modules m on m.id = x.module_id where x.user_id = $1 order by x.position`, id),
      list(`select goal as item from user_learning_goals where user_id = $1 order by position`, id),
      list(`select study_time as item from user_study_times where user_id = $1 order by study_time`, id),
      list(
        `select json_build_object('fullName', full_name, 'matricule', matricule, 'documentType', document_type,
                                  'fileName', original_name, 'status', status, 'rejectionReason', rejection_reason,
                                  'submittedAt', submitted_at, 'reviewedAt', reviewed_at) as item
           from verification_submissions where user_id = $1 order by submitted_at`, id),
      list(
        `select json_build_object('title', s.title, 'description', s.description, 'module', m.name, 'level', s.level,
                                  'type', s.type, 'visibility', s.visibility, 'mode', s.mode, 'startsAt', s.starts_at,
                                  'endsAt', s.ends_at, 'seats', s.seats, 'status', s.status, 'createdAt', s.created_at) as item
           from study_sessions s join modules m on m.id = s.module_id where s.host_id = $1 order by s.starts_at`, id),
      list(
        `select json_build_object('title', s.title, 'module', m.name, 'startsAt', s.starts_at, 'joinedAt', sm.joined_at) as item
           from session_members sm join study_sessions s on s.id = sm.session_id join modules m on m.id = s.module_id
          where sm.user_id = $1 order by s.starts_at`, id),
      list(
        `select json_build_object('session', s.title, 'message', jr.message, 'status', jr.status,
                                  'createdAt', jr.created_at, 'decidedAt', jr.decided_at) as item
           from join_requests jr join study_sessions s on s.id = jr.session_id where jr.user_id = $1 order by jr.created_at`, id),
      list(
        `select json_build_object('session', s.title, 'text', msg.body, 'sentAt', msg.created_at,
                                  'editedAt', msg.edited_at, 'deletedAt', msg.deleted_at) as item
           from session_messages msg join study_sessions s on s.id = msg.session_id where msg.sender_id = $1 order by msg.created_at`, id),
      list(
        `select json_build_object('title', r.title, 'description', r.description, 'kind', r.kind, 'module', m.name,
                                  'url', r.url, 'status', r.status, 'sharedAt', r.created_at) as item
           from resources r join modules m on m.id = r.module_id where r.uploader_id = $1 order by r.created_at`, id),
      list(
        `select json_build_object('student', u.full_name, 'status', c.status,
                                  'direction', case when c.requester_id = $1 then 'sent' else 'received' end,
                                  'createdAt', c.created_at, 'respondedAt', c.responded_at) as item
           from connections c join users u on u.id = case when c.requester_id = $1 then c.addressee_id else c.requester_id end
          where $1 in (c.requester_id, c.addressee_id) order by c.created_at`, id),
      list(
        `select json_build_object('student', u.full_name, 'value', r.value, 'comment', r.comment, 'updatedAt', r.updated_at) as item
           from student_ratings r join users u on u.id = r.rated_id where r.rater_id = $1 order by r.created_at`, id),
      // Ratings stay anonymous to the person rated, as in the app.
      list(
        `select json_build_object('value', value, 'comment', comment, 'updatedAt', updated_at) as item
           from student_ratings where rated_id = $1 order by created_at`, id),
      list(
        `select json_build_object('room', r.title, 'joinedAt', x.joined_at, 'leftAt', x.left_at, 'endReason', x.end_reason) as item
           from study_sittings x join study_rooms r on r.id = x.room_id where x.student_id = $1 order by x.joined_at`, id),
      list(`select json_build_object('type', type, 'createdAt', created_at, 'readAt', read_at) as item
              from notifications where recipient_id = $1 order by id`, id),
      list(
        `select json_build_object('device', device, 'browser', browser, 'os', os, 'location', location,
                                  'signedInAt', created_at, 'lastActiveAt', last_used_at, 'signedOutAt', revoked_at) as item
           from refresh_tokens where user_id = $1 order by created_at`, id),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    account: {
      ...publicUser(user),
      createdAt: account.created_at,
      lastLoginAt: account.last_login_at,
      emailVerifiedAt: account.email_verified_at,
    },
    profile: profile && { ...profile.item, strongModules },
    settings: settings && { ...settings.item, favoriteModules, learningGoals, studyTimes },
    verification,
    sessions: { hosted: sessionsHosted, joined: sessionsJoined, joinRequests, messages },
    resources,
    connections,
    ratings: { given: ratingsGiven, received: ratingsReceived },
    studyWithMe: studySittings,
    notifications,
    devices,
  };
}
