#!/usr/bin/env bash
# =============================================================================
# Fires many transactions at the SAME time and checks the database stays
# correct. Run against a dev database (it creates test users and sessions):
#
#   PGHOST=localhost PGDATABASE=tanawar PGUSER=tanawar_app PGPASSWORD=... \
#     bash backend/db/tests/concurrency_test.sh
# =============================================================================
set -euo pipefail

N=20            # concurrent clients
CAPACITY=3
HASH='$2a$10$EuTqaSfD2SMRcqhKU/OSB.82s0x9C2.8KYvZJydeZZOUgqz/o.wE.'
RUN=$(date +%s%N)
PSQL=(psql -X -q -t -A -v ON_ERROR_STOP=1)
fail=0

check() {  # check "<label>" <expected> <actual>
  if [[ "$2" == "$3" ]]; then echo "PASS  $1 (expected $2, got $3)"
  else echo "FAIL  $1 (expected $2, got $3)"; fail=1; fi
}

# --- setup: 1 host, N students, 1 approved session with capacity 3 ----------
SESSION_ID=$("${PSQL[@]}" <<SQL
insert into users (email, password_hash)
select 'ct_${RUN}_' || g || '@test.dev', '$HASH' from generate_series(0, $N) g;
insert into users (email, password_hash, role)
values ('ct_${RUN}_admin1@test.dev', '$HASH', 'admin'), ('ct_${RUN}_admin2@test.dev', '$HASH', 'admin');

with s as (
  insert into study_sessions (host_id, module_id, language_code, title, mode, starts_at, ends_at, capacity)
  select (select id from users where email = 'ct_${RUN}_0@test.dev'),
         (select min(id) from modules), 'fr', 'Concurrency test', 'online',
         now() + interval '1 day', now() + interval '1 day 1 hour', $CAPACITY
  returning id
)
select id from s;
SQL
)
"${PSQL[@]}" -c "update study_sessions set status = 'approved' where id = $SESSION_ID and status = 'pending'" >/dev/null
HOST_ID=$("${PSQL[@]}" -c "select id from users where email = 'ct_${RUN}_0@test.dev'")

# Every student sends a join request.
"${PSQL[@]}" -c "select request_to_join($SESSION_ID, id) from users where email like 'ct_${RUN}_%' and id <> $HOST_ID and role = 'student'" >/dev/null

# --- test 1: host accepts N requests at the same time -----------------------
for rid in $("${PSQL[@]}" -c "select id from join_requests where session_id = $SESSION_ID"); do
  "${PSQL[@]}" -c "select accept_join_request($rid, $HOST_ID)" >/dev/null 2>&1 &
done
wait
check "capacity never exceeded with $N parallel accepts" "$CAPACITY" \
  "$("${PSQL[@]}" -c "select count(*) from session_members where session_id = $SESSION_ID")"
check "accepted requests == members (atomicity)" "$CAPACITY" \
  "$("${PSQL[@]}" -c "select count(*) from join_requests where session_id = $SESSION_ID and status = 'accepted'")"
check "accept notifications == members (atomicity)" "$CAPACITY" \
  "$("${PSQL[@]}" -c "select count(*) from notifications where session_id = $SESSION_ID and type = 'join_request_accepted'")"

# --- test 2: one student double-clicks "Join" 10 times on another session ---
SESSION2=$("${PSQL[@]}" -c "
  insert into study_sessions (host_id, module_id, language_code, title, mode, starts_at, ends_at, capacity)
  values ($HOST_ID, (select min(id) from modules), 'fr', 'Concurrency test 2', 'online',
          now() + interval '3 days', now() + interval '3 days 1 hour', 10)
  returning id")
"${PSQL[@]}" -c "update study_sessions set status = 'approved' where id = $SESSION2" >/dev/null
STUDENT=$("${PSQL[@]}" -c "select id from users where email = 'ct_${RUN}_1@test.dev'")
for i in $(seq 10); do
  "${PSQL[@]}" -c "select request_to_join($SESSION2, $STUDENT)" >/dev/null 2>&1 &
done
wait
check "only one pending request after 10 parallel clicks" 1 \
  "$("${PSQL[@]}" -c "select count(*) from join_requests where session_id = $SESSION2 and user_id = $STUDENT")"

# --- test 3: two admins review the same pending session at the same time ----
SESSION3=$("${PSQL[@]}" -c "
  insert into study_sessions (host_id, module_id, language_code, title, mode, starts_at, ends_at, capacity)
  values ($HOST_ID, (select min(id) from modules), 'fr', 'Concurrency test 3', 'online',
          now() + interval '5 days', now() + interval '5 days 1 hour', 5)
  returning id")
A1=$("${PSQL[@]}" -c "select id from users where email = 'ct_${RUN}_admin1@test.dev'")
A2=$("${PSQL[@]}" -c "select id from users where email = 'ct_${RUN}_admin2@test.dev'")
"${PSQL[@]}" -c "select review_session($SESSION3, $A1, true)" >/dev/null 2>&1 &
"${PSQL[@]}" -c "select review_session($SESSION3, $A2, false, 'duplicate')" >/dev/null 2>&1 &
wait
check "exactly one admin decision recorded" 1 \
  "$("${PSQL[@]}" -c "select count(*) from notifications where session_id = $SESSION3 and type in ('session_approved', 'session_rejected')")"

# --- test 4: two students click "Connect" on each other at the same time ----
U1=$("${PSQL[@]}" -c "select id from users where email = 'ct_${RUN}_2@test.dev'")
U2=$("${PSQL[@]}" -c "select id from users where email = 'ct_${RUN}_3@test.dev'")
"${PSQL[@]}" -c "select send_connection_request($U1, $U2)" >/dev/null 2>&1 &
"${PSQL[@]}" -c "select send_connection_request($U2, $U1)" >/dev/null 2>&1 &
wait
check "one connection row for the pair" 1 \
  "$("${PSQL[@]}" -c "select count(*) from connections where least(requester_id, addressee_id) = least($U1, $U2) and greatest(requester_id, addressee_id) = greatest($U1, $U2)")"
check "mutual requests become accepted" accepted \
  "$("${PSQL[@]}" -c "select status from connections where least(requester_id, addressee_id) = least($U1, $U2) and greatest(requester_id, addressee_id) = greatest($U1, $U2)")"

# --- test 5: optimistic locking — two tabs edit the same session ------------
V=$("${PSQL[@]}" -c "select version from study_sessions where id = $SESSION2")
R1=$("${PSQL[@]}" -c "with u as (update study_sessions set title = 'Tab 1 title' where id = $SESSION2 and version = $V returning 1) select count(*) from u")
R2=$("${PSQL[@]}" -c "with u as (update study_sessions set title = 'Tab 2 title' where id = $SESSION2 and version = $V returning 1) select count(*) from u")
check "second stale save is refused (rows updated)" "1,0" "$R1,$R2"

exit $fail
