
import { HttpError } from "../http.js";

export function validateRatingInput(body) {
  const value = body?.value;
  let comment = body?.comment ?? null;

  if (!Number.isInteger(value) || value < 1 || value > 5) {
    throw new HttpError(
      422,
      "VALIDATION_ERROR",
      "Rating must be an integer between 1 and 5.",
      { fields: { value: "Choose a rating from 1 to 5." } },
    );
  }

  if (comment !== null) {
    if (typeof comment !== "string") {
      throw new HttpError(
        422,
        "VALIDATION_ERROR",
        "Comment must be a string.",
        { fields: { comment: "Enter a valid comment." } },
      );
    }

    comment = comment.trim();

    if (comment.length > 500) {
      throw new HttpError(
        422,
        "VALIDATION_ERROR",
        "Comment must not exceed 500 characters.",
        { fields: { comment: "Maximum 500 characters." } },
      );
    }

    if (comment === "") comment = null;
  }

  return { value, comment };
}
