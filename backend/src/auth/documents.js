/**
 * Verification documents (student card / enrollment certificate). They are personal data:
 * stored outside any public folder, under a random name, and the type is decided by the
 * file's first bytes ("magic bytes"), never by its name or the browser's Content-Type.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { config } from "../config.js";
import { HttpError } from "../http.js";
import { platformSettings } from "../system/settings.js";

// The largest "Maximum document size" an admin can choose (Admin > Settings). The setting itself is checked below.
const MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_RULES = { acceptedDocuments: ["student_card", "enrollment_certificate"], maxDocumentMb: 5 };
const DOCUMENT_LABELS = { student_card: "student card", enrollment_certificate: "certificate of enrollment" };

export const uploadDocument = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 10, fieldSize: 2000 },
}).single("document");

const startsWith = (buffer, bytes, offset = 0) => buffer.subarray(offset, offset + bytes.length).equals(Buffer.from(bytes));

/** The real type of an uploaded file, from its first bytes. null = not one we accept. */
export function detectType(buffer) {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return { mimeType: "image/jpeg", ext: "jpg" };
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mimeType: "image/png", ext: "png" };
  if (startsWith(buffer, "RIFF") && startsWith(buffer, "WEBP", 8)) return { mimeType: "image/webp", ext: "webp" };
  if (startsWith(buffer, "%PDF-")) return { mimeType: "application/pdf", ext: "pdf" };
  return null;
}

/** The platform's document rules (accepted types, size); the defaults if the settings can't be read. */
async function documentRules() {
  try {
    const s = await platformSettings();
    return { acceptedDocuments: s.acceptedDocuments, maxDocumentMb: s.maxDocumentMb };
  } catch {
    return DEFAULT_RULES;
  }
}

/**
 * Checks the uploaded file against the platform settings (accepted proof of enrollment, maximum size) and writes it
 * to disk. Returns what the database stores about it.
 */
export async function storeDocument(file, documentType) {
  if (!file?.size) {
    throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields: { document: "Add your document." } });
  }
  const rules = await documentRules();
  if (documentType && !rules.acceptedDocuments.includes(documentType)) {
    const accepted = rules.acceptedDocuments.map((d) => DOCUMENT_LABELS[d] ?? d).join(" or ");
    const message = `Only a ${accepted} is accepted for now.`;
    throw new HttpError(422, "VALIDATION_ERROR", message, { fields: { documentType: message } });
  }
  if (file.size > rules.maxDocumentMb * 1024 * 1024) {
    const message = `Use a file of ${rules.maxDocumentMb} MB at most.`;
    throw new HttpError(413, "FILE_TOO_LARGE", message, { fields: { document: message } });
  }
  const type = detectType(file.buffer);
  if (!type) throw new HttpError(415, "UNSUPPORTED_FILE", "Upload a JPG, PNG, WEBP or PDF file.");

  const storageKey = `verification/${randomUUID()}.${type.ext}`;
  const target = path.join(config.uploadDir, storageKey);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, file.buffer, { mode: 0o600, flag: "wx" });

  return {
    storageKey,
    originalName: path.basename(file.originalname).slice(0, 200) || `document.${type.ext}`,
    mimeType: type.mimeType,
    size: file.size,
    sha256: createHash("sha256").update(file.buffer).digest("hex"),
  };
}

export const removeDocument = (storageKey) => rm(path.join(config.uploadDir, storageKey), { force: true });
