import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { decodeAvatar, AVATAR_MAX_BYTES } from "../src/students/avatar.js";

// Dossier temporaire indépendant des vraies photos du projet.
const uploadDir = await mkdtemp(path.join(tmpdir(), "tanawar-avatar-test-"));

process.env.DATABASE_URL ||= "postgres://test:test@localhost:5432/tanawar_test";
process.env.UPLOAD_DIR = uploadDir;

const { storeAvatar, removeAvatar } = await import("../src/students/avatarStorage.js");

after(async () => {
  await rm(uploadDir, { recursive: true, force: true });
});

function dataUrl(mime, buffer) {
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

test("accepte les formats PNG, JPEG et WebP", () => {
  const images = [
    {
      mime: "image/png",
      bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ext: "png",
    },
    {
      mime: "image/jpeg",
      bytes: Buffer.from([0xff, 0xd8, 0xff]),
      ext: "jpg",
    },
    {
      mime: "image/webp",
      bytes: Buffer.from("RIFF0000WEBP"),
      ext: "webp",
    },
  ];

  for (const image of images) {
    const result = decodeAvatar(dataUrl(image.mime, image.bytes));

    assert.equal(result.mimeType, image.mime);
    assert.equal(result.ext, image.ext);
    assert.deepEqual(result.buffer, image.bytes);
  }
});

test("refuse une Data URL incorrecte", () => {
  assert.throws(
    () => decodeAvatar("not-an-image"),
    (error) => error.status === 422 && error.code === "VALIDATION_ERROR",
  );
});

test("refuse un faux fichier image", () => {
  const fakeImage = Buffer.from("THIS IS NOT AN IMAGE");

  assert.throws(
    () => decodeAvatar(dataUrl("image/png", fakeImage)),
    (error) => error.status === 415 && error.code === "UNSUPPORTED_FILE",
  );
});

test("refuse un type MIME différent du contenu réel", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff]);

  assert.throws(
    () => decodeAvatar(dataUrl("image/png", jpeg)),
    (error) => error.status === 415 && error.code === "UNSUPPORTED_FILE",
  );
});

test("refuse une image supérieure à 5 MB", () => {
  const largeImage = Buffer.alloc(AVATAR_MAX_BYTES + 1);
  largeImage.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  assert.throws(
    () => decodeAvatar(dataUrl("image/png", largeImage)),
    (error) => error.status === 413 && error.code === "FILE_TOO_LARGE",
  );
});

test("stocke une photo avec un nom unique puis la supprime", async () => {
  const image = {
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ext: "png",
  };

  const firstKey = await storeAvatar(image);
  const secondKey = await storeAvatar(image);

  assert.notEqual(firstKey, secondKey);
  assert.match(firstKey, /^avatars\/[0-9a-f-]+\.png$/);

  const savedImage = await readFile(path.join(uploadDir, firstKey));
  assert.deepEqual(savedImage, image.buffer);

  await removeAvatar(firstKey);

  await assert.rejects(
    readFile(path.join(uploadDir, firstKey)),
    (error) => error.code === "ENOENT",
  );

  await removeAvatar(secondKey);
});

test("refuse de supprimer un fichier en dehors du dossier avatars", async () => {
  const outsideFile = path.join(uploadDir, "outside.txt");
  await writeFile(outsideFile, "keep this file");

  await removeAvatar("avatars/../outside.txt");

  const content = await readFile(outsideFile, "utf8");
  assert.equal(content, "keep this file");
});
