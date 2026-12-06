/** A random first password for accounts someone else creates (admin, class-list import). */
import { randomInt } from "node:crypto";

/** 12 characters without look-alikes (0/O, 1/l/I), always with a letter and a digit (the API's rule). */
export function newPassword() {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (;;) {
    const password = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
    if (/[A-Za-z]/.test(password) && /\d/.test(password)) return password;
  }
}
