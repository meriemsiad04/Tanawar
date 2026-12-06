#!/usr/bin/env bash
# =============================================================================
# Fires many transactions at the SAME time and checks the database stays
# correct. Run against a dev database where seed.sql was loaded (it creates
# its own test users, sessions and rooms):
#
#   PGHOST=localhost PGDATABASE=tanawar PGUSER=tanawar_app PGPASSWORD=... \
#     bash backend/db/tests/concurrency_test.sh
# =============================================================================
set -euo pipefail

N=20            # concurrent clients
SEATS=3
HASH='$2a$10$FzT62LjPryLw/ACppYqnS.GVRI7kk7eOUEt5KKpzehS2NwE9gHorS'
RUN=$(date +%s%N | tail -c 9)            # 8 digits, unique per run
PSQL=(psql -X -q -t -A -v ON_ERROR_STOP=1)
fail=0

check() {  # check "<label>" <expected> <actual>
  if [[ "$2" == "$3" ]]; then echo "PASS  $1 (expected $2, got $3)"
  else echo "FAIL  $1 (expected $2, got $3)"; fail=1; fi
}
q() { "${PSQL[@]}" -c "$1"; }
mat() { printf '9%s%03d' "$RUN" "$1"; }   # unique 12-digit matricule per run

register() {  # register <n> -> registers + approves student n
  q "select register_user('email', 'ct${RUN}_$1@test.dev', '$HASH', null, 'Test Student $1', '$(mat "$1")',
       'student_card', 'test/$RUN/$1', 'card.jpg', 'image/jpeg', 1000, encode(sha256('$RUN$1'::bytea), 'hex'))" >/dev/null
}
uid() { q "select id from users where matricule = '$(mat "$1")'"; }

# --- setup ------------------------------------------------------------------
q "insert into users (email, full_name, matricule, password_hash, role, verification_status)
   values ('ct${RUN}_a1@test.dev', 'Admin One', '$(mat 901)', '$HASH', 'admin', 'approved'),
          ('ct${RUN}_a2@test.dev', 'Admin Two', '$(mat 902)', '$HASH', 'admin', 'approved')" >/dev/null
A1=$(uid 901); A2=$(uid 902)
for i in $(seq 0 $N); do register "$i"; done
q "select review_registration(vs.id, $A1, true) from verification_submissions vs
    join users u on u.id = vs.user_id where u.email like 'ct${RUN}_%' and vs.status = 'pending'" >/dev/null
HOST=$(uid 0)

new_session() {  # new_session <visibility> <seats> <days-ahead>
  q "insert into study_sessions (host_id, module_id, level, type, visibility, title, description, mode, meeting_url, starts_at, ends_at, seats)
     values ($HOST, (select id from modules where code = 'BDD'), 'L3', 'scheduled', '$1', 'Concurrency test', 'test',
             'online', 'https://meet.example.com/x', now() + interval '$3 days', now() + interval '$3 days 1 hour', $2)
     returning id"
}

# --- 1. host accepts N join requests on a private session at the same time --
S1=$(new_session private $SEATS 1)
for i in $(seq 1 $N); do q "select request_to_join($S1, $(uid "$i"))" >/dev/null; done
for rid in $(q "select id from join_requests where session_id = $S1"); do
  q "select accept_join_request($rid, $HOST)" >/dev/null 2>&1 &
done
wait
check "seats never exceeded: $N parallel accepts, $SEATS seats" "$SEATS" "$(q "select count(*) from session_members where session_id = $S1")"
check "accepted requests == members (atomicity)" "$SEATS" "$(q "select count(*) from join_requests where session_id = $S1 and status = 'accepted'")"

# --- 2. N students click "Join" on a public session at the same time -------
S2=$(new_session public $SEATS 2)
for i in $(seq 1 $N); do q "select join_session($S2, $(uid "$i"))" >/dev/null 2>&1 & done
wait
check "seats never exceeded: $N parallel public joins" "$SEATS" "$(q "select count(*) from session_members where session_id = $S2")"

# --- 3. one student double-clicks "Request to join" 10 times ----------------
S3=$(new_session private 10 3)
U1=$(uid 1)
for i in $(seq 10); do q "select request_to_join($S3, $U1)" >/dev/null 2>&1 & done
wait
check "one pending request after 10 parallel clicks" 1 "$(q "select count(*) from join_requests where session_id = $S3 and user_id = $U1")"

# --- 4. two admins review the same registration at the same time -----------
q "select register_user('email', 'ct${RUN}_r@test.dev', '$HASH', null, 'Review Race', '$(mat 950)',
     'student_card', 'test/$RUN/950', 'card.jpg', 'image/jpeg', 1000, encode(sha256('r$RUN'::bytea), 'hex'))" >/dev/null
SUB=$(q "select vs.id from verification_submissions vs join users u on u.id = vs.user_id where u.matricule = '$(mat 950)'")
q "select review_registration($SUB, $A1, true)" >/dev/null 2>&1 &
q "select review_registration($SUB, $A2, false, 'Document illisible, merci de renvoyer')" >/dev/null 2>&1 &
wait
check "one admin decision per registration" 1 "$(q "select count(*) from notifications where submission_id = $SUB")"
check "user status == submission status" t "$(q "select u.verification_status = vs.status from users u join verification_submissions vs on vs.user_id = u.id where vs.id = $SUB")"

# --- 5. the same matricule is registered twice at the same moment ----------
for k in 1 2 3 4 5; do
  q "select register_user('email', 'ct${RUN}_dup$k@test.dev', '$HASH', null, 'Dup $k', '$(mat 960)',
       'student_card', 'test/$RUN/dup$k', 'card.jpg', 'image/jpeg', 1000, encode(sha256('d$RUN$k'::bytea), 'hex'))" >/dev/null 2>&1 &
done
wait
check "one account per matricule after 5 parallel sign-ups" 1 "$(q "select count(*) from users where matricule = '$(mat 960)'")"
check "no orphan submissions (atomicity)" 1 "$(q "select count(*) from verification_submissions where matricule = '$(mat 960)'")"

# --- 6. two students click "Add friend" on each other at the same time -----
U2=$(uid 2); U3=$(uid 3)
q "select send_connection_request($U2, $U3)" >/dev/null 2>&1 &
q "select send_connection_request($U3, $U2)" >/dev/null 2>&1 &
wait
check "one connection row for the pair" 1 "$(q "select count(*) from connections where least(requester_id, addressee_id) = least($U2, $U3) and greatest(requester_id, addressee_id) = greatest($U2, $U3)")"
check "mutual requests become accepted" accepted "$(q "select status from connections where least(requester_id, addressee_id) = least($U2, $U3)")"

# --- 7. Study With Me: one student joins rooms from several tabs at once ---
U4=$(uid 4)
R1=$(q "insert into study_rooms (title, module_id, created_by) values ('Room one', (select id from modules where code = 'BDD'), $(uid 5)) returning id")
R2=$(q "insert into study_rooms (title, module_id, created_by) values ('Room two', (select id from modules where code = 'BDD'), $(uid 6)) returning id")
for i in $(seq 5); do
  q "select join_study_room($R1, $U4)" >/dev/null 2>&1 &
  q "select join_study_room($R2, $U4)" >/dev/null 2>&1 &
done
wait
check "one open sitting per student after 10 parallel joins" 1 "$(q "select count(*) from study_sittings where student_id = $U4 and left_at is null")"
q "select heartbeat_study_room($(q "select room_id from study_sittings where student_id = $U4 and left_at is null"), $U4)" >/dev/null
check "heartbeat in the other room is refused" NOT_IN_ROOM \
  "$(q "select heartbeat_study_room((select id from study_rooms where id in ($R1, $R2) and id <> (select room_id from study_sittings where student_id = $U4 and left_at is null)), $U4)" 2>&1 | sed -n 's/.*ERROR:  //p')"

# --- 8. a student creates 10 rooms at once (limit 3 per 24 h) --------------
U7=$(uid 7)
for i in $(seq 10); do
  q "insert into study_rooms (title, module_id, created_by) values ('Spam room $i', (select id from modules where code = 'BDD'), $U7)" >/dev/null 2>&1 &
done
wait
check "room limit holds under 10 parallel creates" 3 "$(q "select count(*) from study_rooms where created_by = $U7")"

# --- 9. optimistic locking: two tabs edit the same session -----------------
V=$(q "select version from study_sessions where id = $S3")
R1c=$(q "with u as (update study_sessions set title = 'Tab 1 title' where id = $S3 and version = $V returning 1) select count(*) from u")
R2c=$(q "with u as (update study_sessions set title = 'Tab 2 title' where id = $S3 and version = $V returning 1) select count(*) from u")
check "second stale save is refused (rows updated)" "1,0" "$R1c,$R2c"

exit $fail
