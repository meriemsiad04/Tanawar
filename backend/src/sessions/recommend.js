/**
 * "For you" ranking on the server. Same signals and weights as recommendSessions() in
 * src/services/sessionsService.js (frontend), plus "Shares your modules": the host has at least one module in common
 * with the student ("recommends sessions based on shared modules with other students").
 * Pure function: no database. GET /sessions/for-you (routes.js) loads the sessions and what it needs to know about the
 * student, then calls it, so the rules can be tested on their own.
 */

/** Points per signal (also read by the tests and the README). */
export const FOR_YOU_WEIGHTS = { yourModule: 3, sameLevel: 2, friendHost: 2, sharedModules: 1, spotsAvailable: 1 };

/**
 * sessions: session objects in the API shape (publicSession in sessions.js).
 * me.modules: the student's module names; me.level: their level; me.friendIds: their friends' public ids;
 * me.sharedHostIds: public ids of the students who share at least one module with them.
 * → the sessions the student doesn't host, each with reasons[] and score, best first, then soonest first.
 */
export function recommendSessions(sessions, { modules = [], level = "", friendIds = [], sharedHostIds = [] } = {}) {
  const mine = new Set(modules.map((m) => m.toLowerCase()));
  const friends = new Set(friendIds);
  const sharing = new Set(sharedHostIds);
  const w = FOR_YOU_WEIGHTS;
  return sessions
    .filter((s) => s.myStatus !== "host")
    .map((s) => {
      const signals = [
        [mine.has(s.module?.toLowerCase()), "Your module", w.yourModule],
        [Boolean(level) && s.level === level, `Level ${level}`, w.sameLevel],
        [friends.has(s.host?.id), "From a friend", w.friendHost],
        [sharing.has(s.host?.id), "Shares your modules", w.sharedModules],
        [s.seats - s.joined > 0, "Spots available", w.spotsAvailable],
      ].filter(([match]) => match);
      return { ...s, reasons: signals.map(([, label]) => label), score: signals.reduce((total, [, , points]) => total + points, 0) };
    })
    .sort((a, b) => b.score - a.score || new Date(a.startsAt) - new Date(b.startsAt));
}
