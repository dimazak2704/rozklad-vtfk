#!/usr/bin/env bash
# Hermetic checks of scripts/dev-stack.sh: project selection, the guards that keep the coursework stand's data
# safe, and the new subcommands. docker and git are stubs on PATH, so nothing touches a real stand.
#   bash scripts/dev-stack-test.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT

mkdir -p "$sandbox/repo/scripts" "$sandbox/bin"
cp "$here/dev-stack.sh" "$sandbox/repo/scripts/dev-stack.sh"

# git: the branch comes from $STUB_BRANCH
cat >"$sandbox/bin/git" <<'EOF'
#!/usr/bin/env bash
[[ " $* " == *" rev-parse --abbrev-ref HEAD "* ]] && { echo "${STUB_BRANCH:-develop}"; exit 0; }
exit 1
EOF
# docker: every call is logged; `ps` prints $STUB_RUNNING_PROJECTS for the project label format,
# `compose` exits with $STUB_COMPOSE_EXIT, inspects fail (nothing exists)
cat >"$sandbox/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >>"$STUB_LOG"
[[ $1 == compose ]] && echo "env TELEGRAM_ENABLED=${TELEGRAM_ENABLED-}" >>"$STUB_LOG"
case $1 in
  ps) [[ $* == *com.docker.compose.project* && $* == *--format* ]] && printf '%b' "${STUB_RUNNING_PROJECTS:-}"; exit 0 ;;
  compose) exit "${STUB_COMPOSE_EXIT:-0}" ;;
  inspect | network) exit 1 ;;
  *) exit 0 ;;
esac
EOF
chmod +x "$sandbox/bin/git" "$sandbox/bin/docker"

failures=0 out="" code=0
export STUB_LOG="$sandbox/docker.log"

# run <args...>: the script in the sandbox with a clean ROZKLAD_* environment plus the given VAR=value pairs
run() {
  local -a vars=()
  while [[ $1 == *=* ]]; do vars+=("$1"); shift; done
  : >"$STUB_LOG"
  out=$(cd "$sandbox/repo" && env -u ROZKLAD_PROJECT -u TELEGRAM -u ROZKLAD_IMAGE_TAG -u ROZKLAD_SUBNET -u ROZKLAD_IP_RANGE \
    -u ROZKLAD_GATEWAY -u ROZKLAD_WEB_IP -u ROZKLAD_GATEWAY_HOST_PORT -u API_URL PATH="$sandbox/bin:$PATH" "${vars[@]}" bash scripts/dev-stack.sh "$@" 2>&1)
  code=$?
}

check() { # check <name> <expected exit> <text that must appear in the output>
  if [[ $code -ne $2 || $out != *"$3"* ]]; then
    echo "FAIL $1: exit $code (expected $2), output:"
    sed 's/^/    /' <<<"$out"
    failures=$((failures + 1))
  else
    echo "ok   $1"
  fi
}

diploma_env() {
  printf '%s\n' 'SECRET_TOKEN=not-for-the-output' 'ROZKLAD_PROJECT=rozklad-diploma' 'ROZKLAD_IMAGE_TAG=diploma' \
    'ROZKLAD_SUBNET=172.30.0.0/16' 'ROZKLAD_IP_RANGE=172.30.1.0/24' 'ROZKLAD_GATEWAY=172.30.0.1' \
    'ROZKLAD_WEB_IP=172.30.2.2' 'ROZKLAD_GATEWAY_HOST_PORT=18080' >"$sandbox/repo/.env"
}

rm -f "$sandbox/repo/.env"
run STUB_BRANCH=lane/0a-1 config
check "config without .env is the coursework project" 0 "Project         rozklad   (containers rozklad-<service>-1"
check "config shows the coursework network" 0 "subnet 172.29.0.0/16, ip_range 172.29.1.0/24, gateway 172.29.0.1, web 172.29.2.2"
check "config shows the default gateway port" 0 "Gateway port    127.0.0.1:8080"

run STUB_BRANCH=diploma status
check "diploma branch refuses project rozklad" 2 "курсові томи належать курсовому стенду"
run STUB_BRANCH=lane/0b-7 up --no-build
check "lane branch refuses project rozklad" 2 "курсові томи належать курсовому стенду"
[[ ! -s $STUB_LOG ]] || { echo "FAIL refused up still called docker"; failures=$((failures + 1)); }
run STUB_BRANCH=diploma reset-data --yes
check "reset-data from a diploma checkout refuses rozklad" 2 "курсові томи"
grep -q 'DROP SCHEMA' "$STUB_LOG" && { echo "FAIL reset-data reached the database"; failures=$((failures + 1)); }

run STUB_BRANCH=develop status
check "develop keeps the coursework stand" 0 "Project         rozklad (images :dev"

run STUB_BRANCH=develop reset-data
check "reset-data names the project before asking for --yes" 2 "Project: rozklad"

run STUB_BRANCH=diploma ROZKLAD_PROJECT=rozklad-diploma status
check "another project with the dev tag is refused" 2 "тегом образів 'dev'"
run STUB_BRANCH=diploma ROZKLAD_PROJECT=rozklad-diploma ROZKLAD_IMAGE_TAG=diploma status
check "another project on the coursework subnet is refused" 2 "підмережею курсового стенду"
run STUB_BRANCH=diploma ROZKLAD_PROJECT=rozklad-diploma ROZKLAD_IMAGE_TAG=diploma ROZKLAD_SUBNET=172.30.0.0/16 \
  ROZKLAD_IP_RANGE=172.30.1.0/24 ROZKLAD_GATEWAY=172.30.0.1 status
check "another project with the coursework web address is refused" 2 "ROZKLAD_WEB_IP"
run "ROZKLAD_PROJECT=Bad Name" status
check "an invalid project name is refused" 2 "not a valid compose project name"

diploma_env
run STUB_BRANCH=diploma config
check "config reads the project from .env" 0 "Project         rozklad-diploma   (containers rozklad-diploma-<service>-1, volumes rozklad-diploma_*)"
check "config reads the image tag from .env" 0 "Images          rozklad/<service>:diploma"
check "config reads the network from .env" 0 "subnet 172.30.0.0/16, ip_range 172.30.1.0/24, gateway 172.30.0.1, web 172.30.2.2"
check "config reads the gateway port from .env" 0 "Gateway port    127.0.0.1:18080"
[[ $out != *not-for-the-output* ]] || { echo "FAIL config printed an unrelated .env value"; failures=$((failures + 1)); }

run STUB_BRANCH=diploma ROZKLAD_PROJECT=rozklad-other ROZKLAD_IMAGE_TAG=other config
check "the shell wins over .env" 0 "Images          rozklad/<service>:other"

printf '%s\r\n' 'export ROZKLAD_PROJECT="rozklad-diploma"' "ROZKLAD_IMAGE_TAG='diploma'" 'ROZKLAD_SUBNET=172.30.0.0/16' \
  'ROZKLAD_IP_RANGE=172.30.1.0/24' 'ROZKLAD_GATEWAY=172.30.0.1' 'ROZKLAD_WEB_IP=172.30.2.2' >"$sandbox/repo/.env"
run STUB_BRANCH=diploma config
check ".env with export, quotes and CRLF" 0 "Images          rozklad/<service>:diploma"
check ".env with CRLF keeps the project clean" 0 "volumes rozklad-diploma_*)"

diploma_env
run STUB_BRANCH=diploma STUB_RUNNING_PROJECTS='rozklad\nkness\n' up --no-build
check "up refuses while the coursework stand runs" 2 "docker compose -p rozklad stop"
grep -q '^docker compose' "$STUB_LOG" && { echo "FAIL refused up still ran compose"; failures=$((failures + 1)); }

run STUB_BRANCH=develop ROZKLAD_PROJECT=rozklad ROZKLAD_IMAGE_TAG=dev ROZKLAD_SUBNET=172.29.0.0/16 \
  ROZKLAD_IP_RANGE=172.29.1.0/24 ROZKLAD_GATEWAY=172.29.0.1 STUB_RUNNING_PROJECTS='rozklad-diploma\n' up --no-build
check "the coursework stand refuses while the diploma stand runs" 2 "docker compose -p rozklad-diploma stop"

run STUB_BRANCH=diploma STUB_RUNNING_PROJECTS='rozklad-diploma\nkness\nrozkladx\n' STUB_COMPOSE_EXIT=99 up --no-build
check "own and unrelated projects do not block up" 99 ""
grep -q -- '^docker compose -p rozklad-diploma --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.no-telegram.yml --profile infra up -d' \
  "$STUB_LOG" || { echo "FAIL up did not start the infrastructure of rozklad-diploma"; failures=$((failures + 1)); }

# Telegram defaults: the diploma stand with an allowlist runs the bot, flags override, the coursework stand does not
no_telegram_file() { grep -q -- '-f infra/docker-compose.no-telegram.yml' "$STUB_LOG"; }
check_telegram() { # check_telegram <name> on|off
  local enabled=false file=present ok=1
  [[ $2 == on ]] && enabled=true
  no_telegram_file || file=absent
  [[ $2 == on && $file == present ]] && ok=0
  [[ $2 == off && $file == absent ]] && ok=0
  grep -q "^env TELEGRAM_ENABLED=$enabled\$" "$STUB_LOG" || ok=0
  if ((!ok)); then
    echo "FAIL $1: expected telegram $2"
    failures=$((failures + 1))
  else
    echo "ok   $1"
  fi
}
check_telegram "diploma stand without an allowlist runs without the bot" off
diploma_env
echo 'TELEGRAM_CHAT_ALLOWLIST=-100' >>"$sandbox/repo/.env"
run STUB_BRANCH=diploma STUB_COMPOSE_EXIT=99 up --no-build
check_telegram "diploma stand with an allowlist runs the bot by default" on
run STUB_BRANCH=diploma STUB_COMPOSE_EXIT=99 up --no-build --no-telegram
check_telegram "--no-telegram switches the diploma bot off" off
run STUB_BRANCH=diploma TELEGRAM=off STUB_COMPOSE_EXIT=99 up --no-build
check_telegram "TELEGRAM=off switches the diploma bot off" off
run STUB_BRANCH=diploma STUB_COMPOSE_EXIT=99 config
check "config shows the diploma bot default" 0 "on unless up --no-telegram or TELEGRAM=off"
run STUB_BRANCH=develop ROZKLAD_PROJECT=rozklad ROZKLAD_IMAGE_TAG=dev ROZKLAD_SUBNET=172.29.0.0/16 \
  ROZKLAD_IP_RANGE=172.29.1.0/24 ROZKLAD_GATEWAY=172.29.0.1 ROZKLAD_WEB_IP=172.29.2.2 STUB_COMPOSE_EXIT=99 up --no-build
check_telegram "coursework stand runs without the bot by default" off
run STUB_BRANCH=develop ROZKLAD_PROJECT=rozklad ROZKLAD_IMAGE_TAG=dev ROZKLAD_SUBNET=172.29.0.0/16 \
  ROZKLAD_IP_RANGE=172.29.1.0/24 ROZKLAD_GATEWAY=172.29.0.1 ROZKLAD_WEB_IP=172.29.2.2 STUB_COMPOSE_EXIT=99 up --no-build --telegram
check_telegram "--telegram switches the coursework bot on" on
diploma_env

mkdir -p "$sandbox/repo/scripts/seed_diploma"
printf 'import os, sys\nprint("runner", *sys.argv[1:], os.environ.get("API_URL"))\n' \
  >"$sandbox/repo/scripts/seed_diploma/run.py"
run STUB_BRANCH=diploma seed-diploma w0b_7 w1_5a
check "seed-diploma passes the steps and the gateway port to the runner" 0 "runner w0b_7 w1_5a http://127.0.0.1:18080"
run STUB_BRANCH=diploma API_URL=http://example.test:1 seed-diploma
check "seed-diploma keeps an API_URL from the shell" 0 "runner http://example.test:1"

run STUB_BRANCH=diploma prune
check "prune runs" 0 "volumes untouched"
grep -q 'docker image prune -f' "$STUB_LOG" && grep -q 'docker builder prune -f --filter until=24h' "$STUB_LOG" ||
  { echo "FAIL prune did not prune images and build cache"; failures=$((failures + 1)); }
grep -q 'volume' "$STUB_LOG" && { echo "FAIL prune touched volumes"; failures=$((failures + 1)); }

echo
if ((failures)); then
  echo "$failures check(s) failed"
  exit 1
fi
echo "all checks passed"
