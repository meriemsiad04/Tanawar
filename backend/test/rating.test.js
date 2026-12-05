
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateRatingInput } from "../src/students/validateRating.js";

test("accepts ratings from 1 to 5", () => {
  for (let value = 1; value <= 5; value++) {
    assert.deepEqual(validateRatingInput({ value }), {
      value,
      comment: null,
    });
  }
});

test("accepts a rating with a comment", () => {
  assert.deepEqual(
    validateRatingInput({ value: 5, comment: "Excellent student!" }),
    { value: 5, comment: "Excellent student!" },
  );
});

test("trims the comment", () => {
  assert.deepEqual(
    validateRatingInput({ value: 4, comment: "  Very helpful  " }),
    { value: 4, comment: "Very helpful" },
  );
});

test("converts an empty comment to null", () => {
  assert.deepEqual(
    validateRatingInput({ value: 3, comment: "   " }),
    { value: 3, comment: null },
  );
});

test("accepts a comment of 500 characters", () => {
  assert.equal(
    validateRatingInput({ value: 5, comment: "a".repeat(500) }).comment.length,
    500,
  );
});

test("rejects a comment longer than 500 characters", () => {
  assert.throws(
    () => validateRatingInput({ value: 5, comment: "a".repeat(501) }),
    (error) => error.status === 422,
  );
});

test("rejects a non-string comment", () => {
  assert.throws(
    () => validateRatingInput({ value: 5, comment: 123 }),
    (error) => error.status === 422,
  );
});

test("rejects a rating below 1", () => {
  assert.throws(() => validateRatingInput({ value: 0 }), (error) => error.status === 422);
});

test("rejects a rating above 5", () => {
  assert.throws(() => validateRatingInput({ value: 6 }), (error) => error.status === 422);
});

test("rejects a decimal rating", () => {
  assert.throws(() => validateRatingInput({ value: 4.5 }), (error) => error.status === 422);
});

test("rejects a missing rating", () => {
  assert.throws(() => validateRatingInput({}), (error) => error.status === 422);
});

test("rejects a string rating", () => {
  assert.throws(() => validateRatingInput({ value: "5" }), (error) => error.status === 422);
});
