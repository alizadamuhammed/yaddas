#!/usr/bin/env bash
# Runs the schema twice on a throw-away local PostgreSQL 16 and checks RLS.
# Usage: supabase/test/run.sh   (needs /usr/lib/postgresql/16/bin; runs as the postgres user if root)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"   # PG_BIN: another version's bin folder
DIR="$(mktemp -d)"
PORT=54329
RUN=(); [ "$(id -u)" = 0 ] && { chown postgres "$DIR"; RUN=(runuser -u postgres --); }
cleanup() { "${RUN[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT
"${RUN[@]}" "$BIN/initdb" -D "$DIR/data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=''" -w start >/dev/null
PSQL=("${RUN[@]}" psql -X -q -h "$DIR" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -f "$HERE/00_mock_auth.sql"
"${PSQL[@]}" -f "$HERE/01_mock_storage.sql"
echo "== 001_schema.sql (1-ci dəfə)"; "${PSQL[@]}" -f "$HERE/../001_schema.sql"
echo "== 001_schema.sql (2-ci dəfə)"; "${PSQL[@]}" -f "$HERE/../001_schema.sql"
echo "== 002_storage.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../002_storage.sql"; "${PSQL[@]}" -f "$HERE/../002_storage.sql"
echo "== RLS testləri"; "${PSQL[@]}" -f "$HERE/10_rls_test.sql"
echo "== Eyni ad ilə eyni anda qeydiyyat"; "$HERE/20_race.sh" "${PSQL[@]}"
echo "== Storage testləri"; "${PSQL[@]}" -f "$HERE/30_storage_test.sql"
echo "== 003_profiles.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../003_profiles.sql"; "${PSQL[@]}" -f "$HERE/../003_profiles.sql"
echo "== Profil testləri"; "${PSQL[@]}" -f "$HERE/40_profiles_test.sql"
echo "== 004_friends.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../004_friends.sql"; "${PSQL[@]}" -f "$HERE/../004_friends.sql"
echo "== Dostluq testləri"; "${PSQL[@]}" -f "$HERE/50_friends_test.sql"
echo "== Eyni anda 10 dostluq sorğusu (limit)"; "$HERE/55_friend_race.sh" "${PSQL[@]}"
echo "== 005_sharing.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../005_sharing.sql"; "${PSQL[@]}" -f "$HERE/../005_sharing.sql"
echo "== Paylaşma testləri"; "${PSQL[@]}" -f "$HERE/60_sharing_test.sql"
echo "== 006_hardening.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../006_hardening.sql"; "${PSQL[@]}" -f "$HERE/../006_hardening.sql"
echo "== Bərkitmə testləri (006)"; "${PSQL[@]}" -f "$HERE/70_hardening_test.sql"
echo "== Eyni anda 10 yazı (kvota 5)"; "$HERE/75_quota_race.sh" "${PSQL[@]}"
echo "== 007_sends.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../007_sends.sql"; "${PSQL[@]}" -f "$HERE/../007_sends.sql"
echo "== Göndərmə testləri (007)"; "${PSQL[@]}" -f "$HERE/80_sends_test.sql"
echo "== 008_teams.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../008_teams.sql"; "${PSQL[@]}" -f "$HERE/../008_teams.sql"
echo "== Komanda testləri (008)"; "${PSQL[@]}" -f "$HERE/90_teams_test.sql"
echo "== 009_admin_teams.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../009_admin_teams.sql"; "${PSQL[@]}" -f "$HERE/../009_admin_teams.sql"
echo "== Admin baxışı testləri (009)"; "${PSQL[@]}" -f "$HERE/95_admin_teams_test.sql"
echo "== 010_admin_profiles.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../010_admin_profiles.sql"; "${PSQL[@]}" -f "$HERE/../010_admin_profiles.sql"
echo "== Admin profil testləri (010)"; "${PSQL[@]}" -f "$HERE/96_admin_profiles_test.sql"
echo "== 011_no_duplicates.sql (2 dəfə)"; "${PSQL[@]}" -f "$HERE/../011_no_duplicates.sql"; "${PSQL[@]}" -f "$HERE/../011_no_duplicates.sql"
echo "== Təkrar fakt testləri (011)"; "${PSQL[@]}" -f "$HERE/97_no_duplicates_test.sql"
echo "== 006-dan sonra 002, 003, 005 özləri dayanır (sızma qayıtmır)"
for f in 002_storage.sql 003_profiles.sql 005_sharing.sql; do
  if "${PSQL[@]}" -f "$HERE/../$f" >/dev/null 2>&1; then echo "YIXILDI: $f 006-dan sonra işlədi"; exit 1; fi
done
"${PSQL[@]}" -At -c "select case when count(*) = 0 then 'QORUYUCU TESTİ KEÇDİ' else 'YIXILDI' end from pg_policies where tablename = 'items' and policyname in ('items: public records', 'items: friends'' records')" | grep -q KEÇDİ && echo "QORUYUCU TESTİ KEÇDİ"
