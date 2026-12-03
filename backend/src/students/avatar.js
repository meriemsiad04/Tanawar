/** Reading and checking a profile picture sent as a data URL ("data:image/jpeg;base64,....") by the frontend. */
import { HttpError } from "../http.js";

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

const startsWith = (buffer, bytes, offset = 0) => buffer.subarray(offset, offset + bytes.length).equals(Buffer.from(bytes));

/** The type is decided by the file's first bytes ("magic bytes"), never by what the sender claims. */
function detectImageType(buffer) {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return { mimeType: "image/jpeg", ext: "jpg" };
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mimeType: "image/png", ext: "png" };
  if (startsWith(buffer, "RIFF") && startsWith(buffer, "WEBP", 8)) return { mimeType: "image/webp", ext: "webp" };
  return null;
}

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Returns { buffer, mimeType, ext } for a valid picture, or throws 422 / 413 / 415. */
export function decodeAvatar(dataUrl) {
  const match = typeof dataUrl === "string" ? DATA_URL.exec(dataUrl) : null;
  if (!match) {
    throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields: { avatarUrl: "Use a PNG, JPG or WebP image." } });
  }
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > AVATAR_MAX_BYTES) throw new HttpError(413, "FILE_TOO_LARGE", "This image is larger than 5 MB.");

  const type = detectImageType(buffer);
  if (!type || type.mimeType !== match[1]) throw new HttpError(415, "UNSUPPORTED_FILE", "Upload a real PNG, JPG or WebP image.");
  return { buffer, ...type };
}
