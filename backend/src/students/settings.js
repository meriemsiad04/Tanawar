/**
 * GET /students/me/settings → the settings object of docs/settings.md (src/services/settingsService.js).
 * PUT /students/me/settings { the whole object } → the saved object. 422 VALIDATION_ERROR { fields }.
 * favoriteModules are module names; they also count as "my modules" for suggestions and For you (MODULES_OF).
 */
import { Router } from "express";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { pool, query } from "../db.js";
import { HttpError } from "../http.js";
import { validateSettingsInput } from "./validateSettings.js";

/**
 * Ensures that the user has a settings row.
 * PostgreSQL defaults initialize all preferences.
 */
async function ensureSettingsRow(userId) {
  await query(
    `INSERT INTO user_settings (user_id)
     VALUES ($1)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
}

/**
 * Reads the complete settings object expected by the frontend.
 */
export async function getMySettings(user) {
  const userId = user.id;

  await ensureSettingsRow(userId);

  const [settingsResult, modulesResult, goalsResult, timesResult] =
    await Promise.all([
      query(
        `SELECT *
         FROM user_settings
         WHERE user_id = $1`,
        [userId],
      ),
      query(
        `SELECT m.name
         FROM user_favorite_modules fm
         JOIN modules m ON m.id = fm.module_id
         WHERE fm.user_id = $1
         ORDER BY fm.position`,
        [userId],
      ),
      query(
        `SELECT goal
         FROM user_learning_goals
         WHERE user_id = $1
         ORDER BY position`,
        [userId],
      ),
      query(
        `SELECT study_time
         FROM user_study_times
         WHERE user_id = $1
         ORDER BY array_position(
           ARRAY['morning', 'afternoon', 'evening', 'night']::text[],
           study_time::text
         )`,
        [userId],
      ),
    ]);

  const row = settingsResult.rows[0];

  if (!row) {
    throw new HttpError(500, "SETTINGS_NOT_FOUND");
  }

  return {
    language: row.language,
    appearance: {
      theme: row.theme,
      fontSize: row.font_size,
      reduceMotion: row.reduce_motion,
    },
    learning: {
      favoriteModules: modulesResult.rows.map((item) => item.name),
      goals: goalsResult.rows.map((item) => item.goal),
      dailyGoalMinutes: row.daily_goal_minutes,
      weeklyGoalHours: row.weekly_goal_hours,
      studyTimes: timesResult.rows.map((item) => item.study_time),
      studyWithMe: {
        confirmLeave: row.swm_confirm_leave,
        timerInTab: row.swm_timer_in_tab,
        showInRanking: row.swm_show_in_ranking,
      },
    },
    notifications: {
      sessions: row.notify_sessions,
      reminders: row.notify_reminders,
      friendRequests: row.notify_friend_requests,
      messages: row.notify_messages,
      studyWithMe: row.notify_study_with_me,
      resources: row.notify_resources,
      achievements: row.notify_achievements,
      email: row.notify_email,
    },
    privacy: {
      profileVisibility: row.profile_visibility,
      friendRequests: row.friend_requests,
      activityVisibility: row.activity_visibility,
      statsVisibility: row.stats_visibility,
    },
  };
}

/**
 * Saves all settings atomically.
 * The request must contain the complete settings object.
 */
export async function saveMySettings(user, body) {
  const userId = user.id;
  const settings = validateSettingsInput(body);
  const { appearance, learning, notifications, privacy } = settings;

  // Resolve favorite module names to database IDs.
  const modulesResult = await query(
    `SELECT id, name
     FROM modules
     WHERE name = ANY($1::text[])
       AND is_active = true`,
    [learning.favoriteModules],
  );

  const modulesByName = new Map(
    modulesResult.rows.map((module) => [module.name, module.id]),
  );

  const missingModules = learning.favoriteModules.filter(
    (name) => !modulesByName.has(name),
  );

  if (missingModules.length > 0) {
    throw new HttpError(
      422,
      "VALIDATION_ERROR",
      "Some favorite modules are not available.",
      {
        fields: {
          "learning.favoriteModules":
            `Unknown or inactive modules: ${missingModules.join(", ")}`,
        },
      },
    );
  }

  const moduleIds = learning.favoriteModules.map(
    (name) => modulesByName.get(name),
  );

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO user_settings (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );

    await client.query(
      `UPDATE user_settings
       SET
         language = $2::app_locale,
         theme = $3::theme_mode,
         font_size = $4::font_size,
         reduce_motion = $5,
         daily_goal_minutes = $6,
         weekly_goal_hours = $7,
         swm_confirm_leave = $8,
         swm_timer_in_tab = $9,
         swm_show_in_ranking = $10,
         notify_sessions = $11,
         notify_reminders = $12,
         notify_friend_requests = $13,
         notify_messages = $14,
         notify_study_with_me = $15,
         notify_resources = $16,
         notify_achievements = $17,
         notify_email = $18,
         profile_visibility = $19::audience,
         friend_requests = $20::friend_request_policy,
         activity_visibility = $21::audience,
         stats_visibility = $22::audience,
         updated_at = now()
       WHERE user_id = $1`,
      [
        userId,
        settings.language,
        appearance.theme,
        appearance.fontSize,
        appearance.reduceMotion,
        learning.dailyGoalMinutes,
        learning.weeklyGoalHours,
        learning.studyWithMe.confirmLeave,
        learning.studyWithMe.timerInTab,
        learning.studyWithMe.showInRanking,
        notifications.sessions,
        notifications.reminders,
        notifications.friendRequests,
        notifications.messages,
        notifications.studyWithMe,
        notifications.resources,
        notifications.achievements,
        notifications.email,
        privacy.profileVisibility,
        privacy.friendRequests,
        privacy.activityVisibility,
        privacy.statsVisibility,
      ],
    );

    await client.query(
      `DELETE FROM user_favorite_modules WHERE user_id = $1`,
      [userId],
    );

    if (moduleIds.length > 0) {
      await client.query(
        `INSERT INTO user_favorite_modules (user_id, position, module_id)
         SELECT $1, position::smallint, module_id
         FROM unnest($2::bigint[]) WITH ORDINALITY
           AS item(module_id, position)`,
        [userId, moduleIds],
      );
    }

    await client.query(
      `DELETE FROM user_learning_goals WHERE user_id = $1`,
      [userId],
    );

    if (learning.goals.length > 0) {
      await client.query(
        `INSERT INTO user_learning_goals (user_id, position, goal)
         SELECT $1, position::smallint, goal
         FROM unnest($2::text[]) WITH ORDINALITY
           AS item(goal, position)`,
        [userId, learning.goals],
      );
    }

    await client.query(
      `DELETE FROM user_study_times WHERE user_id = $1`,
      [userId],
    );

    if (learning.studyTimes.length > 0) {
      await client.query(
        `INSERT INTO user_study_times (user_id, study_time)
         SELECT $1, study_time
         FROM unnest($2::study_time[]) AS item(study_time)`,
        [userId, learning.studyTimes],
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return getMySettings(user);
}

export const settingsRouter = Router();

settingsRouter.get("/me/settings", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMySettings(req.user));
});

settingsRouter.put("/me/settings", requireAuth, requireVerified, async (req, res) => {
  res.json(await saveMySettings(req.user, req.body));
});
