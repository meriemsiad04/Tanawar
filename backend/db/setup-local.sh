#!/usr/bin/env bash
# One-shot local setup: database + roles + migrations (no dev seed) + the real accounts from private/passwords-*.csv.
# Run from backend/:  bash db/setup-local.sh      (asks for the postgres superuser password once)
set -euo pipefail
cd "$(dirname "$0")/.."
BIN="${PG_BIN:-/Library/PostgreSQL/16/bin}"
HOST=localhost; PORT=5432; DB=tanawar

read -r -s -p "Password of the PostgreSQL 'postgres' user: " PGPASSWORD; echo
export PGPASSWORD
SU=("$BIN/psql" -h "$HOST" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)

if "${SU[@]}" -d postgres -tAc "select 1 from pg_database where datname='$DB'" | grep -q 1; then
  echo "Database '$DB' already exists: not touching it. Drop it first (dropdb) to start over." >&2; exit 1
fi

OWNER_PW=$(openssl rand -hex 16); APP_PW=$(openssl rand -hex 16)
"${SU[@]}" -d postgres -c "create database $DB"
"${SU[@]}" -d "$DB" -v owner_password="$OWNER_PW" -v app_password="$APP_PW" -f db/migrations/000_setup.sql
export PGPASSWORD="$OWNER_PW"
for f in 001_schema 002_functions 003_catalog 004_study_rooms_admin 005_operators 006_announcements_feedback 007_platform_settings 008_spoken_languages 009_moderation 010_file_storage; do
  "$BIN/psql" -h "$HOST" -p "$PORT" -U tanawar_owner -d "$DB" -v ON_ERROR_STOP=1 -q -f "db/migrations/$f.sql"
done

# Point the API at the app role (never the owner or postgres).
URL="postgres://tanawar_app:$APP_PW@localhost:$PORT/$DB"
sed -i '' "s|^DATABASE_URL=.*|DATABASE_URL=$URL|" .env
echo "backend/.env updated. Owner password (only needed for future migrations): $OWNER_PW"

npm run load-passwords
