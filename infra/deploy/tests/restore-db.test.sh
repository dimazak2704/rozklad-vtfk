#!/usr/bin/env bash
# restore-db.sh: the two expected errors about the role "postgres" pass, any other SQL error stops the
# restore before the stack is started again (psql itself exits 0 and keeps going). docker is a stub.
# shellcheck source-path=SCRIPTDIR disable=SC2016,SC2034 # stubs are single-quoted, check reads the globals
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=testlib.sh
source "$here/testlib.sh"

setup() {
  sb=$(new_sandbox)
  cp "$SCRIPTS_DIR/restore-db.sh" "$sb/repo/infra/deploy/scripts/"
  printf 'DOMAIN=example.test\n' >"$sb/repo/infra/deploy/.env"
  printf 'select 1;\n' | gzip >"$sb/dump.sql.gz"
  # psql prints its errors to stderr; STUB_PSQL_ERRORS adds one more
  stub "$sb" docker '
printf "%s\n" "$*" >>"$STUB_LOG/docker"
if [[ $* == *"config --images"* ]]; then exit 0; fi
if [[ $* == *psql* ]]; then
  cat >/dev/null
  printf "%s\n" "psql:<stdin>:10: ERROR:  current user cannot be dropped" >&2
  printf "%s\n" "psql:<stdin>:12: ERROR:  role \"postgres\" already exists" >&2
  [[ -z ${STUB_PSQL_ERRORS:-} ]] || printf "%s\n" "$STUB_PSQL_ERRORS" >&2
fi
exit 0'
}

restore() {
  run_script "$sb" restore-db.sh "$sb/dump.sql.gz" --yes
  detail="exit $status; stderr: $(cat "$sb/log/err")"
}

started_again() { grep -q -- 'up -d --no-build --wait --wait-timeout' "$sb/log/docker"; }

setup
restore
check 'only the expected role errors: the restore finishes and starts the stack' \
  eval '((status == 0)) && started_again'

setup
STUB_PSQL_ERRORS='psql:<stdin>:99: ERROR:  relation "lesson" does not exist' restore
check 'another SQL error: the restore stops, names the error and does not start the stack' \
  eval '((status != 0)) && grep -q "relation \"lesson\" does not exist" "$sb/log/err" && ! started_again'

finish
