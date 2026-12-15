import { HttpError } from "../http.js";

const LANGUAGES = ["en", "fr", "ar"];
const THEMES = ["light", "dark", "system"];
const FONT_SIZES = ["small", "default", "large"];
const STUDY_TIMES = ["morning", "afternoon", "evening", "night"];
const AUDIENCES = ["everyone", "friends", "private"];
const FRIEND_REQUEST_POLICIES = ["everyone", "sameMajor", "nobody"];

const NOTIFICATION_KEYS = [
  "sessions",
  "reminders",
  "friendRequests",
  "messages",
  "studyWithMe",
  "resources",
  "achievements",
  "email",
];

const STUDY_WITH_ME_KEYS = [
  "confirmLeave",
  "timerInTab",
  "showInRanking",
];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBoolean(value) {
  return typeof value === "boolean";
}

function isInteger(value) {
  return Number.isInteger(value);
}

function hasUniqueValues(values) {
  return new Set(values).size === values.length;
}

/**
 * Validates the complete settings object sent by PUT /students/me/settings.
 * Returns a clean object ready to be saved in PostgreSQL.
 */
export function validateSettingsInput(body) {
  const fields = {};

  if (!isObject(body)) {
    throw new HttpError(422, "VALIDATION_ERROR", "Some settings need your attention.", {
      fields: { settings: "Send a valid settings object." },
    });
  }

  const appearance = body.appearance;
  const learning = body.learning;
  const notifications = body.notifications;
  const privacy = body.privacy;

  if (!LANGUAGES.includes(body.language)) {
    fields.language = "Choose a supported language.";
  }

  if (!isObject(appearance)) {
    fields.appearance = "Appearance settings are required.";
  } else {
    if (!THEMES.includes(appearance.theme)) {
      fields["appearance.theme"] = "Choose a supported theme.";
    }
    if (!FONT_SIZES.includes(appearance.fontSize)) {
      fields["appearance.fontSize"] = "Choose a supported font size.";
    }
    if (!isBoolean(appearance.reduceMotion)) {
      fields["appearance.reduceMotion"] = "Choose a valid value.";
    }
  }

  if (!isObject(learning)) {
    fields.learning = "Learning settings are required.";
  } else {
    const daily = learning.dailyGoalMinutes;
    const weekly = learning.weeklyGoalHours;

    if (
      !isInteger(daily) ||
      daily < 15 ||
      daily > 720 ||
      daily % 15 !== 0
    ) {
      fields["learning.dailyGoalMinutes"] =
        "Choose a daily goal between 15 and 720 minutes, in steps of 15.";
    }

    if (!isInteger(weekly) || weekly < 1 || weekly > 80) {
      fields["learning.weeklyGoalHours"] =
        "Choose a whole number of hours between 1 and 80.";
    } else if (isInteger(daily) && weekly * 60 < daily) {
      fields["learning.weeklyGoalHours"] =
        "Your weekly goal cannot be smaller than your daily goal.";
    }

    if (
      !Array.isArray(learning.favoriteModules) ||
      learning.favoriteModules.length > 10 ||
      learning.favoriteModules.some((m) => typeof m !== "string" || !m.trim()) ||
      !hasUniqueValues(learning.favoriteModules.map((m) => typeof m === "string" ? m.trim() : m))
    ) {
      fields["learning.favoriteModules"] =
        "Choose up to 10 different valid modules.";
    }

    if (
      !Array.isArray(learning.goals) ||
      learning.goals.length > 3 ||
      learning.goals.some(
        (g) => typeof g !== "string" || !g.trim() || g.trim().length > 80,
      )
    ) {
      fields["learning.goals"] = "Each goal must contain 1 to 80 characters, with up to 3 goals.";
    }

    if (
      !Array.isArray(learning.studyTimes) ||
      learning.studyTimes.some((t) => !STUDY_TIMES.includes(t)) ||
      !hasUniqueValues(learning.studyTimes)
    ) {
      fields["learning.studyTimes"] = "Choose valid study times.";
    }

    if (!isObject(learning.studyWithMe)) {
      fields["learning.studyWithMe"] = "Study With Me settings are required.";
    } else {
      for (const key of STUDY_WITH_ME_KEYS) {
        if (!isBoolean(learning.studyWithMe[key])) {
          fields[`learning.studyWithMe.${key}`] = "Choose a valid value.";
        }
      }
    }
  }

  if (!isObject(notifications)) {
    fields.notifications = "Notification settings are required.";
  } else {
    for (const key of NOTIFICATION_KEYS) {
      if (!isBoolean(notifications[key])) {
        fields[`notifications.${key}`] = "Choose a valid value.";
      }
    }
  }

  if (!isObject(privacy)) {
    fields.privacy = "Privacy settings are required.";
  } else {
    if (!AUDIENCES.includes(privacy.profileVisibility)) {
      fields["privacy.profileVisibility"] = "Choose a valid visibility.";
    }
    if (!FRIEND_REQUEST_POLICIES.includes(privacy.friendRequests)) {
      fields["privacy.friendRequests"] = "Choose a valid friend request policy.";
    }
    if (!AUDIENCES.includes(privacy.activityVisibility)) {
      fields["privacy.activityVisibility"] = "Choose a valid visibility.";
    }
    if (!AUDIENCES.includes(privacy.statsVisibility)) {
      fields["privacy.statsVisibility"] = "Choose a valid visibility.";
    }
  }

  if (Object.keys(fields).length) {
    throw new HttpError(
      422,
      "VALIDATION_ERROR",
      "Some settings need your attention.",
      { fields },
    );
  }

  return {
    language: body.language,
    appearance: {
      theme: appearance.theme,
      fontSize: appearance.fontSize,
      reduceMotion: appearance.reduceMotion,
    },
    learning: {
      favoriteModules: learning.favoriteModules.map((m) => m.trim()),
      goals: learning.goals.map((g) => g.trim()),
      dailyGoalMinutes: learning.dailyGoalMinutes,
      weeklyGoalHours: learning.weeklyGoalHours,
      studyTimes: learning.studyTimes,
      studyWithMe: {
        confirmLeave: learning.studyWithMe.confirmLeave,
        timerInTab: learning.studyWithMe.timerInTab,
        showInRanking: learning.studyWithMe.showInRanking,
      },
    },
    notifications: Object.fromEntries(
      NOTIFICATION_KEYS.map((key) => [key, notifications[key]]),
    ),
    privacy: {
      profileVisibility: privacy.profileVisibility,
      friendRequests: privacy.friendRequests,
      activityVisibility: privacy.activityVisibility,
      statsVisibility: privacy.statsVisibility,
    },
  };
}
