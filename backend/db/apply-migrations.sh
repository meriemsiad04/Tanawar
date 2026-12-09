#!/usr/bin/env bash
# Applies the migrations a database created earlier by setup-local.sh is missing (the catalog, 003), as tanawar_owner,
# so the objects belong to the right role and tanawar_app gets its default privileges.
# Run from backend/:  bash db/apply-migrations.sh      (asks for the PostgreSQL 'postgres' password once)
# Every migration here is safe to run more than once. Add a file name to FILES to apply a newer one.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN="${PG_BIN:-/Library/PostgreSQL/16/bin}"
HOST=localhost; PORT=5432; DB=tanawar
FILES=(003_catalog 005_operators 006_announcements_feedback 007_platform_settings 008_spoken_languages 009_moderation 010_file_storage)   # 004 is not re-runnable: apply it by hand if it is missing

read -r -s -p "Password of the PostgreSQL 'postgres' user: " PGPASSWORD; echo
export PGPASSWORD
for f in "${FILES[@]}"; do
  echo "Applying ${f} ..."
  { echo "set role tanawar_owner;"; cat "db/migrations/$f.sql"; } |
    "$BIN/psql" -h "$HOST" -p "$PORT" -U postgres -d "$DB" -v ON_ERROR_STOP=1 -q
done
echo "Done. Restart the API (npm run dev) if it isn't already watching."
