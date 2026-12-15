import assert from "node:assert/strict";
import { test } from "node:test";

import { validateSettingsInput } from "../src/students/validateSettings.js";

const validSettings = {
  language: "fr",
  appearance: {
    theme: "system",
    fontSize: "default",
    reduceMotion: false,
  },
  learning: {
    favoriteModules: ["Analyse 1", "Algorithmique 1"],
    goals: ["  Réviser les examens  "],
    dailyGoalMinutes: 120,
    weeklyGoalHours: 10,
    studyTimes: ["morning", "evening"],
    studyWithMe: {
      confirmLeave: true,
      timerInTab: true,
      showInRanking: true,
    },
  },
  notifications: {
    sessions: true,
    reminders: true,
    friendRequests: true,
    messages: true,
    studyWithMe: false,
    resources: true,
    achievements: true,
    email: false,
  },
  privacy: {
    profileVisibility: "everyone",
    friendRequests: "sameMajor",
    activityVisibility: "friends",
    statsVisibility: "private",
  },
};

test("accepts valid settings and trims learning goals", () => {
  const result = validateSettingsInput(validSettings);

  assert.equal(result.language, "fr");
  assert.deepEqual(result.learning.favoriteModules, ["Analyse 1", "Algorithmique 1"]);
  assert.deepEqual(result.learning.goals, ["Réviser les examens"]);
});

test("rejects a daily goal that is not a multiple of 15", () => {
  assert.throws(
    () => validateSettingsInput({
      ...validSettings,
      learning: { ...validSettings.learning, dailyGoalMinutes: 100 },
    }),
    (error) =>
      error.status === 422 &&
      error.code === "VALIDATION_ERROR" &&
      Boolean(error.extra.fields["learning.dailyGoalMinutes"]),
  );
});

test("rejects a weekly goal smaller than the daily goal", () => {
  assert.throws(
    () => validateSettingsInput({
      ...validSettings,
      learning: {
        ...validSettings.learning,
        dailyGoalMinutes: 120,
        weeklyGoalHours: 1,
      },
    }),
    (error) =>
      error.status === 422 &&
      Boolean(error.extra.fields["learning.weeklyGoalHours"]),
  );
});

test("rejects more than 10 favorite modules", () => {
  assert.throws(
    () => validateSettingsInput({
      ...validSettings,
      learning: {
        ...validSettings.learning,
        favoriteModules: Array.from({ length: 11 }, (_, i) => `Module ${i}`),
      },
    }),
    (error) =>
      error.status === 422 &&
      Boolean(error.extra.fields["learning.favoriteModules"]),
  );
});

test("rejects an unsupported language", () => {
  assert.throws(
    () => validateSettingsInput({ ...validSettings, language: "de" }),
    (error) =>
      error.status === 422 &&
      Boolean(error.extra.fields.language),
  );
});

test("rejects a non-object request body", () => {
  assert.throws(
    () => validateSettingsInput(null),
    (error) => error.status === 422 && error.code === "VALIDATION_ERROR",
  );
});

test("rejects duplicate favorite modules after trimming spaces", () => {
  assert.throws(
    () => validateSettingsInput({
      ...validSettings,
      learning: {
        ...validSettings.learning,
        favoriteModules: ["Analyse 1", " Analyse 1 "],
      },
    }),
    (error) =>
      error.status === 422 &&
      Boolean(error.extra.fields["learning.favoriteModules"]),
  );
});
