# Tanawar API

Node 22 + Express + PostgreSQL. So far: **authentication**.

## First run

1. Create the database once: follow `db/README.md` → Install.
2. In this folder:

```bash
npm install
cp .env.example .env     # then put your tanawar_app password in DATABASE_URL
npm run dev              # http://localhost:8000/api
```

3. Point the frontend at it: create `.env.local` in the project root with
   `VITE_API_URL=http://localhost:8000/api`, then restart `npm run dev` there.

Only sign-in and sign-up exist so far, so other pages that call the API will show errors.
Delete `.env.local` to go back to the in-browser demo.

## Routes

| Route | What it does |
|---|---|
| `POST /api/auth/register` | multipart sign-up with the verification document → pending account + token |
| `POST /api/auth/login` | `{ matricule, password }` → `{ token, user }` |
| `POST /api/auth/google` | `{ idToken }` (needs `GOOGLE_CLIENT_ID` and `APP_SECRET`) |
| `POST /api/auth/verify-email` | `{ token }` from the e-mail link |
| `POST /api/auth/resend-verification` | sends a new link (signed in) |
| `GET /api/auth/me` | the signed-in user |
| `POST /api/auth/logout` · `/logout-all` | revoke this token · every token |

## E-mail verification

Email sign-ups get a link (valid 30 minutes, single use). With `SMTP_URL` empty, the message is
**printed in the API terminal**: copy the link into your browser. Confirming the address does not
block or grant access; admin approval is still the gate.

## Layout

```
src/server.js         starts the app
src/app.js            Express setup and route mounting
src/auth/routes.js    the endpoints above: start reading here
src/auth/middleware.js  requireAuth, requireVerified, requireAdmin (use them on new routes)
src/auth/sessions.js  tokens (only their SHA-256 hash is stored)
src/auth/documents.js upload checks and private storage
```

A token lasts 30 days. The `refresh_tokens` table holds these session tokens (one row per
signed-in device); there is no separate access/refresh pair.

## Tests

They create accounts, so run them on a throwaway database with the migrations and `seed.sql`:

```bash
TEST_DATABASE_URL=postgres://tanawar_app:PASSWORD@localhost:5432/tanawar_test npm test
```

## Not done yet

Password and email change, password reset, device list, verification resubmission,
admin registration review, re-encoding uploaded images (to strip EXIF/GPS data).
Before deploying behind a proxy, set Express `trust proxy` so rate limits see real client IPs.
