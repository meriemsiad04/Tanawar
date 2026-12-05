import assert from "node:assert/strict";
import { test } from "node:test";
import { validateProfileInput } from "../src/students/validateProfile.js";

const validProfile = {
  fullName: "Ayoub Belmaksene",
  major: "Informatique",
  level: "ING4",
  birthdate: "2003-05-15",
  bio: "Étudiant en informatique.",
  strongModules: ["Algorithmique", "Java"],
};

test("accepts a valid profile and cleans the name", () => {
  const result = validateProfileInput({
    ...validProfile,
    fullName: "  Ayoub   Belmaksene  ",
  });

  assert.equal(result.fullName, "Ayoub Belmaksene");
  assert.deepEqual(result.strongModules, ["Algorithmique", "Java"]);
});

test("rejects an empty full name", () => {
  assert.throws(
    () => validateProfileInput({ ...validProfile, fullName: "" }),
    (error) => error.status === 422 && Boolean(error.extra.fields.fullName),
  );
});

test("rejects an unsupported study level", () => {
  assert.throws(
    () => validateProfileInput({ ...validProfile, level: "ING6" }),
    (error) => error.status === 422 && Boolean(error.extra.fields.level),
  );
});

test("rejects an impossible birthdate", () => {
  assert.throws(
    () => validateProfileInput({ ...validProfile, birthdate: "2001-02-31" }),
    (error) => error.status === 422 && Boolean(error.extra.fields.birthdate),
  );
});

test("rejects a biography longer than 300 characters", () => {
  assert.throws(
    () => validateProfileInput({ ...validProfile, bio: "a".repeat(301) }),
    (error) => error.status === 422 && Boolean(error.extra.fields.bio),
  );
});

test("rejects more than 8 strong modules", () => {
  assert.throws(
    () => validateProfileInput({
      ...validProfile,
      strongModules: Array.from({ length: 9 }, (_, i) => `Module ${i}`),
    }),
    (error) => error.status === 422 && Boolean(error.extra.fields.strongModules),
  );
});

test("removes duplicate modules", () => {
  const result = validateProfileInput({
    ...validProfile,
    strongModules: ["Java", " Java ", "Algorithmique"],
  });

  assert.deepEqual(result.strongModules, ["Java", "Algorithmique"]);
});

test("accepts valid spoken languages", () => {
  const result = validateProfileInput({
    ...validProfile,
    spokenLanguages: ["Arabe", "Français", "Anglais"],
  });

  assert.deepEqual(result.spokenLanguages, ["Arabe", "Français", "Anglais"]);
});

test("removes duplicate spoken languages regardless of case", () => {
  const result = validateProfileInput({
    ...validProfile,
    spokenLanguages: ["Français", " français ", "Anglais"],
  });

  assert.deepEqual(result.spokenLanguages, ["Français", "Anglais"]);
});

test("rejects more than 8 spoken languages", () => {
  assert.throws(
    () => validateProfileInput({
      ...validProfile,
      spokenLanguages: Array.from({ length: 9 }, (_, i) => `Language ${i}`),
    }),
    (error) => error.status === 422 && Boolean(error.extra.fields.spokenLanguages),
  );
});

test("rejects a spoken language longer than 40 characters", () => {
  assert.throws(
    () => validateProfileInput({
      ...validProfile,
      spokenLanguages: ["A".repeat(41)],
    }),
    (error) => error.status === 422 && Boolean(error.extra.fields.spokenLanguages),
  );
});
