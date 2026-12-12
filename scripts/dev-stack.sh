#!/usr/bin/env bash
# Local stack of «Розклад ВТФК» in Docker: infrastructure, the Java services, the sign-in service auth and
# the web container (nginx: SPA, /api, /auth) (docs/RUNNING.md).
#
#   scripts/dev-stack.sh up [--telegram|--no-telegram] [--no-build] [--no-web] [--google-mock] [--time 2026-11-20T10:00]
#                           [--lan[=192.168.1.20]] [--real-mail]
#                                  build jars and images, start everything detached, wait until healthy;
#                                  --time starts core, importer and notification at that Kyiv date-time ("stand
#                                  time", development only) and lets it tick on; without it they run on real time
#                                  web starts by default (sign-in goes through it), --web is accepted as a no-op;
#                                  --google-mock adds «Увійти через Google» against a local mock-oauth2-server
#                                  (infra/docker-compose.google-mock.yml, http://localhost:8090/google);
#                                  GOOGLE_MOCK_HOSTED_DOMAIN=vtc.vn.ua turns the domain rule on;
#                                  --lan opens the stand to phones on the local network: https://<this PC's IP>
#                                  through Caddy with a local CA (infra/docker-compose.lan.yml); the address is
#                                  detected, or given as --lan=<ip>; sign-in then works only at that address
#                                  --real-mail sends letters through the SMTP server of .env (MAIL_*, e.g. Gmail)
#                                  instead of Mailpit, only to MAIL_RECIPIENT_ALLOWLIST (infra/docker-compose.real-mail.yml)
#   scripts/dev-stack.sh down      stop the app services (infrastructure and data stay)
#   scripts/dev-stack.sh down --all   stop everything incl. postgres/rabbitmq/redis (data kept in volumes)
#   scripts/dev-stack.sh status    containers, health, memory, URLs
#   scripts/dev-stack.sh seed [step ...]   real data through the API (scripts/seed_demo.py)
#   scripts/dev-stack.sh reset-data --yes  empty the core/importer/scheduler/notification databases
#                                  (accounts in auth stay); then `up` and `seed` again
#   scripts/dev-stack.sh reset-auth --yes  drop and recreate the auth database (accounts, sessions);
#                                  the next `up` creates the demo accounts again
#   scripts/dev-stack.sh logs <service>    follow the logs of one service
#   scripts/dev-stack.sh prune     drop dangling images and build cache older than 24 h (never volumes);
#                                  a building `up` runs it at the end
#   scripts/dev-stack.sh seed-diploma [step ...]   synthetic diploma demo data (scripts/seed_diploma/run.py)
#   scripts/dev-stack.sh config    the compose project, image tag and network this checkout uses
#
# Project: ROZKLAD_PROJECT from the shell, else from .env, else `rozklad` (the coursework stand). The diploma
# checkout sets rozklad-diploma with its own image tag and subnet in .env (docs/RUNNING.md «Diploma stand»).
# Only one stand runs at a time: `up` refuses while another rozklad* project has running containers.
#
# Telegram: the coursework stand runs without the bot by default (letters land in Mailpit, http://127.0.0.1:8025).
# Another stand (the diploma one) runs it by default when .env sets TELEGRAM_CHAT_ALLOWLIST, which notification
# enforces (diploma ROADMAP §5.6), and never without it: see telegram_default and telegram_block_reason.
# --telegram / --no-telegram (or TELEGRAM=on/off) override the default. With the bot on, notification polls the
# bot of TELEGRAM_BOT_TOKEN from .env (TELEGRAM_ENABLED=true); one token can be polled by one process only, so use
# --no-telegram when another copy runs the bot.
#
# Ports: ROZKLAD_GATEWAY_HOST_PORT (shell, else .env, else 8080) is the host port of the gateway, for a machine
# where 8080 is taken; the script's own checks and seeds use it.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

services=(auth core scheduler importer notification gateway)
compose_files=(-f infra/docker-compose.yml)
env_args=()
[[ -f .env ]] && env_args=(--env-file .env)

# A setting of the stand: the shell wins, then the last KEY= line of .env (quotes and CR stripped), then the
# default. Reads only the named key, so nothing else of .env (secrets) is ever echoed.
env_value() {
  local key=$1 default=${2-} value=""
  if [[ -n ${!key+x} ]]; then
    value=${!key}
  elif [[ -f .env ]]; then
    value=$(sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$key=//p" .env | tail -1 | tr -d '\r')
    value=${value%\"}; value=${value#\"}; value=${value%\'}; value=${value#\'}
  fi
  echo "${value:-$default}"
}

coursework_project=rozklad
project=$(env_value ROZKLAD_PROJECT "$coursework_project")
image_tag=$(env_value ROZKLAD_IMAGE_TAG dev)
subnet=$(env_value ROZKLAD_SUBNET 172.29.0.0/16)
ip_range=$(env_value ROZKLAD_IP_RANGE 172.29.1.0/24)
gateway_ip=$(env_value ROZKLAD_GATEWAY 172.29.0.1)
web_ip=$(env_value ROZKLAD_WEB_IP 172.29.2.2)
gateway_port=$(env_value ROZKLAD_GATEWAY_HOST_PORT 8080)
# compose reads the same values (name:, image tags, ipam): exporting what came from .env keeps `-p` and the
# interpolation in step
export ROZKLAD_PROJECT=$project ROZKLAD_IMAGE_TAG=$image_tag ROZKLAD_SUBNET=$subnet ROZKLAD_IP_RANGE=$ip_range \
  ROZKLAD_GATEWAY=$gateway_ip ROZKLAD_WEB_IP=$web_ip ROZKLAD_GATEWAY_HOST_PORT=$gateway_port
# the gateway as the host sees it (seed scripts read API_URL; the shell's own value wins)
gateway_url="http://127.0.0.1:$gateway_port"

# the container of a service in this project, e.g. rozklad-diploma-core-1
container() { echo "$project-$1-1"; }

compose_project() {
  docker compose -p "$project" "${env_args[@]}" "${compose_files[@]}" "$@"
}

compose() {
  compose_project --profile app "$@"
}

current_branch() {
  git -C "$root" rev-parse --abbrev-ref HEAD 2>/dev/null || true
}

# Guards that keep the coursework data with the coursework stand (docs/RUNNING.md «Diploma stand»).
check_project() {
  local branch
  if [[ ! $project =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
    echo "ROZKLAD_PROJECT '$project' is not a valid compose project name (a-z, 0-9, _ and -)" >&2
    exit 2
  fi
  branch=$(current_branch)
  if [[ $project == "$coursework_project" && ( $branch == diploma || $branch == lane/* ) ]]; then
    echo "Відмова: гілка $branch, а проєкт стенду '$coursework_project': курсові томи належать курсовому стенду." >&2
    echo "Задайте ROZKLAD_PROJECT=rozklad-diploma (з тегом образів і підмережею) у .env цього checkout-а:" \
      "docs/RUNNING.md «Diploma stand»." >&2
    exit 2
  fi
  if [[ $project != "$coursework_project" ]]; then
    # a second project with the coursework tag would replace the images the coursework stand starts with
    # --no-build, and with the coursework subnet Docker refuses its network
    if [[ $image_tag == dev ]]; then
      echo "Відмова: проєкт '$project' з тегом образів 'dev' перезаписав би образи курсового стенду;" \
        "задайте ROZKLAD_IMAGE_TAG (наприклад diploma)." >&2
      exit 2
    fi
    if [[ $subnet == 172.29.0.0/16 || $ip_range == 172.29.1.0/24 || $web_ip == 172.29.* ]]; then
      echo "Відмова: проєкт '$project' з підмережею курсового стенду (172.29.0.0/16); задайте ROZKLAD_SUBNET," \
        "ROZKLAD_IP_RANGE, ROZKLAD_GATEWAY і ROZKLAD_WEB_IP (наприклад 172.30.0.0/16, 172.30.1.0/24, 172.30.0.1," \
        "172.30.2.2)." >&2
      exit 2
    fi
  fi
}

# Only one stand at a time (same host ports, one Telegram poller): another rozklad* project with running
# containers stops `up`, with the command that stops it (its data stays).
check_no_other_stand() {
  local others other
  others=$(docker ps --format '{{.Label "com.docker.compose.project"}}' |
    grep -E '^rozklad([_-].*)?$' | grep -vxF -- "$project" | sort -u || true)
  if [[ -n $others ]]; then
    echo "Відмова: уже працює інший стенд. Спершу зупиніть його (дані лишаються):" >&2
    for other in $others; do
      echo "  docker compose -p $other stop" >&2
    done
    exit 2
  fi
}

# The compose network has a fixed ip_range: nginx trusts Caddy from it, and it keeps web's static 172.29.2.2
# (the only proxy auth trusts) out of the addresses Docker hands out. A network created
# before that cannot be changed in place, and compose cannot remove it while containers use it: stop the
# stack once (data stays in volumes) so the next `up` creates the network anew.
recreate_old_network() {
  local ranges
  ranges="$(docker network inspect "${project}_default" --format '{{range .IPAM.Config}}{{.IPRange}} {{end}}' 2>/dev/null)" ||
    return 0
  if [[ " $ranges " != *" $ip_range "* ]]; then
    echo "== the network ${project}_default lacks the ip_range $ip_range: stopping the stack once to recreate it"
    # `down` without -v: containers and the network go, the volumes (data) stay
    compose_project --profile app --profile infra down
  fi
}

python_cmd() {
  if command -v python >/dev/null 2>&1; then echo python; else echo python3; fi
}

wait_healthy() {
  local deadline=$((SECONDS + 300)) name state
  for name in "$@"; do
    while :; do
      state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
        "$(container "$name")" 2>/dev/null || echo missing)
      [[ $state == healthy ]] && { echo "  $name: healthy"; break; }
      if ((SECONDS > deadline)); then
        echo "  $name: $state after 5 min — see: scripts/dev-stack.sh logs $name" >&2
        return 1
      fi
      sleep 3
    done
  done
}

# Databases added after the postgres volume was created: init.sql runs only on an empty volume. Idempotent.
ensure_databases() {
  docker exec -i "$(container postgres)" psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null <<'SQL'
SELECT 'CREATE USER auth WITH PASSWORD ''auth''' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'auth')\gexec
SELECT 'CREATE DATABASE auth OWNER auth ENCODING ''UTF8''' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'auth')\gexec
REVOKE CONNECT ON DATABASE auth FROM PUBLIC;
SQL
  echo "  postgres: database auth is present"
}

# The sign-in service through nginx, the way a browser reaches it: discovery must name the fixed issuer and an
# authorize request without a session must land on /auth/login of the same origin (forwarded host and port).
auth_smoke() {
  local base=http://localhost:8088 issuer location
  issuer=$(curl -fsS --resolve localhost:8088:127.0.0.1 "$base/auth/.well-known/openid-configuration" |
    sed -n 's/.*"issuer":"\([^"]*\)".*/\1/p')
  if [[ $issuer != "$base/auth" ]]; then
    echo "  auth smoke: discovery issuer is '$issuer', expected $base/auth" >&2
    return 1
  fi
  location=$(curl -sS -o /dev/null -w '%{redirect_url}' --resolve localhost:8088:127.0.0.1 -H 'Accept: text/html' \
    "$base/auth/oauth2/authorize?response_type=code&client_id=rozklad-web&scope=openid&state=smoke&redirect_uri=http%3A%2F%2Flocalhost%3A8088%2Flogin%2Fcallback&code_challenge=47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU&code_challenge_method=S256")
  if [[ $location != "$base/auth/login" ]]; then
    echo "  auth smoke: authorize without a session redirects to '$location', expected $base/auth/login" >&2
    return 1
  fi
  echo "  auth: discovery and sign-in redirect through nginx are correct"
}

# The IPv4 address of this machine on the local network: the interface with the default route.
detect_lan_ip() {
  if command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { \$_.IPv4DefaultGateway -and \$_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress" 2>/dev/null |
      tr -d '\r' | head -1
  elif command -v ip >/dev/null 2>&1; then
    ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1
  fi
}

# auth treats an https issuer as development only on a private IPv4 address (ROZKLAD_LAN_DEV)
is_private_ipv4() {
  [[ $1 =~ ^(10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.[0-9]{1,3}\.[0-9]{1,3}$ ]]
}

lan_ca=infra/dev/certs/rozklad-dev-ca.crt
lan_key_file=infra/dev/certs/lan-key

# The key of the phone stand's gate (infra/dev/lan/Caddyfile): made once, kept in a gitignored file, so a phone
# unlocked once stays unlocked. Twelve letters and digits without look-alikes, in groups of four for typing.
lan_key() {
  local key=""
  if [[ ! -s $lan_key_file ]]; then
    mkdir -p "$(dirname "$lan_key_file")"
    while ((${#key} < 12)); do
      key+=$(head -c 256 /dev/urandom | LC_ALL=C tr -dc 'abcdefghjkmnpqrstuvwxyz23456789')
    done
    printf '%s-%s-%s\n' "${key:0:4}" "${key:4:4}" "${key:8:4}" >"$lan_key_file"
  fi
  tr -d '\r\n' <"$lan_key_file"
}

# Windows' category of the network that holds the address (Private, Public, DomainAuthenticated); empty elsewhere.
lan_network_category() {
  command -v powershell.exe >/dev/null 2>&1 || return 0
  powershell.exe -NoProfile -Command "(Get-NetConnectionProfile -InterfaceIndex (Get-NetIPAddress -IPAddress '$1' -ErrorAction SilentlyContinue).InterfaceIndex -ErrorAction SilentlyContinue).NetworkCategory" 2>/dev/null |
    tr -d '\r' | head -1
}

# The root of Caddy's local CA, for phones to trust: Caddy creates it with the first certificate.
export_lan_ca() {
  local deadline=$((SECONDS + 60))
  mkdir -p "$(dirname "$lan_ca")"
  until docker cp "$(container lan-edge)":/data/caddy/pki/authorities/local/root.crt "$lan_ca" >/dev/null 2>&1; do
    if ((SECONDS > deadline)); then
      echo "  lan-edge: no local CA after 60 s — see: docker logs $(container lan-edge)" >&2
      return 1
    fi
    sleep 2
  done
  echo "  lan-edge: local CA root copied to $lan_ca"
}

# The stand through Caddy the way a phone reaches it: the certificate verifies against the local CA, discovery
# names the LAN issuer, and an authorize request without a session lands on /auth/login of the same origin.
lan_smoke() {
  local base="https://$1" key issuer location code cookie
  key=$(lan_key)
  for path in / /auth/login /api/public/meta; do
    code=$(curl -sS --cacert "$lan_ca" -o /dev/null -w '%{http_code}' "$base$path")
    if [[ $code != 403 ]]; then
      echo "  lan smoke: $path without the key answered $code, expected 403 from the gate" >&2
      return 1
    fi
  done
  cookie=$(curl -sS --cacert "$lan_ca" -o /dev/null -D - "$base/?lan_key=$key" | tr -d '\r' |
    sed -n 's/^[Ss]et-[Cc]ookie: \(rozklad_lan=[^;]*\).*/\1/p')
  if [[ $cookie != "rozklad_lan=$key" ]]; then
    echo "  lan smoke: the unlock link did not set the gate cookie" >&2
    return 1
  fi
  issuer=$(curl -fsS --cacert "$lan_ca" -b "$cookie" "$base/auth/.well-known/openid-configuration" |
    sed -n 's/.*"issuer":"\([^"]*\)".*/\1/p')
  if [[ $issuer != "$base/auth" ]]; then
    echo "  lan smoke: discovery issuer is '$issuer', expected $base/auth" >&2
    return 1
  fi
  location=$(curl -sS --cacert "$lan_ca" -b "$cookie" -o /dev/null -w '%{redirect_url}' -H 'Accept: text/html' \
    "$base/auth/oauth2/authorize?response_type=code&client_id=rozklad-web&scope=openid&state=smoke&redirect_uri=https%3A%2F%2F$1%2Flogin%2Fcallback&code_challenge=47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU&code_challenge_method=S256")
  if [[ $location != "$base/auth/login" ]]; then
    echo "  lan smoke: authorize without a session redirects to '$location', expected $base/auth/login" >&2
    return 1
  fi
  echo "  lan: the key gate holds; certificate, discovery and sign-in redirect through Caddy are correct"
}

is_running() {
  [[ $(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null) == true ]]
}

# The Caddy of an earlier `up --lan`: stopped when the stack comes up or goes down without it.
stop_lan_edge() {
  if is_running "$(container lan-edge)"; then
    docker stop "$(container lan-edge)" >/dev/null
    echo "  lan-edge: stopped (https://<IP> is closed)"
  fi
}

# The mock of an earlier `up --google-mock`: stopped when the stack comes up without it.
stop_google_mock() {
  if is_running "$(container mock-oidc)"; then
    docker stop "$(container mock-oidc)" >/dev/null
    echo "  mock-oidc: stopped (started without --google-mock)"
  fi
}

cmd_up() {
  local build=1 web=1 telegram=${TELEGRAM:-$(telegram_default)} google_mock=0 time_flag=0 stand_time="" lan=0 lan_ip="" real_mail=0
  while (($#)); do
    case $1 in
      --google-mock) google_mock=1 ;;
      --telegram) telegram=on ;;
      --no-telegram) telegram=off ;;
      --no-build) build=0 ;;
      --web) web=1 ;;
      --no-web) web=0 ;;
      --time) time_flag=1; stand_time=${2:-}; (($# > 1)) && shift ;;
      --time=*) time_flag=1; stand_time=${1#--time=} ;;
      --lan) lan=1 ;;
      --lan=*) lan=1; lan_ip=${1#--lan=} ;;
      --real-mail) real_mail=1 ;;
      *) echo "unknown option $1" >&2; exit 2 ;;
    esac
    shift
  done
  if ((time_flag)) && [[ ! $stand_time =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?$ ]]; then
    echo "--time needs a Kyiv date-time like 2026-11-20T10:00, got '$stand_time'" >&2
    exit 2
  fi
  if ((lan)); then
    ((web)) || { echo "--lan needs the web container (Caddy passes everything to it)" >&2; exit 2; }
    if ((google_mock)); then
      echo "--lan turns Google sign-in off (Google refuses private addresses), so --google-mock has nothing to do" >&2
      exit 2
    fi
    [[ -n $lan_ip ]] || lan_ip=$(detect_lan_ip)
    if ! is_private_ipv4 "$lan_ip"; then
      echo "--lan needs this PC's private IPv4 address (10.x, 172.16-31.x, 192.168.x), got '$lan_ip';" \
        "give it as --lan=<ip>" >&2
      exit 2
    fi
    export ROZKLAD_LAN_IP=$lan_ip
    ROZKLAD_LAN_KEY=$(lan_key)
    export ROZKLAD_LAN_KEY
    if [[ $(lan_network_category "$lan_ip") == Public ]]; then
      echo "== warning: Windows marks this network as Public (a college or café Wi-Fi?). Docker Desktop still lets" \
        "port 443 in; only devices with the key get past the gate, but prefer a home network or the deployed site." >&2
    fi
  fi
  local blocked
  blocked=$(telegram_block_reason)
  if [[ $telegram == on && -n $blocked ]]; then
    echo "== telegram: off for project $project: $blocked" >&2
    telegram=off
  fi
  if [[ $telegram == on ]]; then
    export TELEGRAM_ENABLED=true
  else
    export TELEGRAM_ENABLED=false
    compose_files+=(-f infra/docker-compose.no-telegram.yml)
  fi
  ((google_mock)) && compose_files+=(-f infra/docker-compose.google-mock.yml)
  ((lan)) && compose_files+=(-f infra/docker-compose.lan.yml)
  if ((real_mail)); then
    compose_files+=(-f infra/docker-compose.real-mail.yml)
    # fails here, before anything starts, when a MAIL_* value or the allowlist is missing in .env
    compose config --quiet
  fi
  local targets=("${services[@]}")
  ((web)) && targets+=(web)
  ((lan)) && targets+=(lan-edge)
  check_no_other_stand
  ((google_mock)) || stop_google_mock
  ((lan)) || stop_lan_edge

  recreate_old_network
  echo "== infrastructure (project $project, images :$image_tag, network $subnet)"
  # --remove-orphans: containers of services that are no longer in the compose files
  compose_project --profile infra up -d --remove-orphans
  wait_healthy postgres rabbitmq redis
  ensure_databases

  if ((build)); then
    echo "== jars (mvn package, tests skipped)"
    # shellcheck source=env.sh
    source "$root/scripts/env.sh"
    mvn -q -DskipTests package -pl "$(printf 'services/%s,' "${services[@]}" | sed 's/,$//')" -am
    echo "== images"
    for service in "${targets[@]}"; do
      [[ $service == lan-edge ]] && continue # a stock image
      compose build "$service"
    done
  fi
  # stand time: one anchor (the real moment the stand time refers to) for every service, so their clocks agree;
  # without --time the variables are empty and override a value left in .env
  export ROZKLAD_STAND_TIME=$stand_time ROZKLAD_STAND_TIME_ANCHOR=""
  [[ -n $stand_time ]] && ROZKLAD_STAND_TIME_ANCHOR=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  echo "== services (telegram: $telegram, google mock: $( ((google_mock)) && echo on || echo off)," \
    "time: ${stand_time:-real}, lan: ${lan_ip:-off}, mail: $( ((real_mail)) && echo "real SMTP, allowlist only" || echo Mailpit))"
  ((google_mock)) && compose up -d mock-oidc
  compose up -d --no-build "${targets[@]}"
  wait_healthy "${services[@]}"
  if ((web)) && ((lan)); then
    wait_healthy lan-edge
    export_lan_ca
    lan_smoke "$lan_ip"
  elif ((web)); then
    wait_healthy web
    auth_smoke
  fi
  # the images this build replaced stay behind dangling, and the build cache grows with every build
  if ((build)); then cmd_prune; fi
  cmd_status
  if ((google_mock)); then
    echo "Mock Google     http://localhost:8090/google   (any name, claims e.g. {\"email\":\"krentsin@rozklad.local\"})"
  fi
}

# The phone stand: the address, the unlock link every device opens once, and the CA a phone has to trust.
lan_status() {
  local env ip key
  is_running "$(container lan-edge)" || return 0
  env=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$(container lan-edge)")
  ip=$(sed -n 's/^LAN_IP=//p' <<<"$env")
  key=$(sed -n 's/^LAN_KEY=//p' <<<"$env")
  cat <<EOF

PHONE STAND     https://$ip   (sign-in works only here; http://localhost:8088 shows the site without sign-in)
Unlock link     https://$ip/?lan_key=$key   (open once on each device; the key is in $lan_key_file)
Local CA        $lan_ca   (trust it once on the phone: docs/RUNNING.md «Phone on the LAN»)
EOF
}

cmd_down() {
  if [[ ${1:-} == --all ]]; then
    compose_project --profile app --profile infra stop
  else
    compose stop "${services[@]}" web
  fi
  stop_google_mock
  stop_lan_edge
}

# The stand time core runs with (empty = real time) and, when core already reports it, the current stand time.
stand_time_status() {
  local env standing anchor now
  env=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$(container core)" 2>/dev/null) || return 0
  standing=$(sed -n 's/^ROZKLAD_STAND_TIME=//p' <<<"$env")
  if [[ -z $standing ]]; then
    echo "Time            real (scripts/dev-stack.sh up --no-build --time 2026-11-20T10:00 shifts it)"
    return 0
  fi
  anchor=$(sed -n 's/^ROZKLAD_STAND_TIME_ANCHOR=//p' <<<"$env")
  now=$(curl -fsS --max-time 3 "$gateway_url/api/public/meta" 2>/dev/null |
    sed -n 's/.*"now":"\([^"]*\)".*/\1/p')
  echo "Time            STAND TIME: $standing Kyiv at ${anchor:-the start of core} (real, UTC);" \
    "on the stand now ${now:-unknown} (UTC); 'up' without --time returns to real time"
}

cmd_status() {
  local ids
  echo "Project         $project (images :$image_tag, network ${project}_default $subnet)"
  echo
  docker ps --filter "label=com.docker.compose.project=$project" --format 'table {{.Names}}\t{{.Status}}'
  echo
  ids=$(docker ps -q --filter "label=com.docker.compose.project=$project")
  if [[ -n $ids ]]; then
    # shellcheck disable=SC2086 # one argument per container id
    docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}' $ids 2>/dev/null || true
  fi
  echo
  stand_time_status
  lan_status
  echo
  echo "API (gateway)   http://localhost:$gateway_port   e.g. /api/public/meta, /api/public/schedule/group/{id}"
  cat <<'EOF'

core            http://localhost:8081/swagger-ui.html      scheduler :8082  importer :8083  notification :8084
Site            http://localhost:8088
Sign-in         http://localhost:8088/auth/login   (service auth; host-run services: http://localhost:8085/auth)
Token (scripts) python scripts/rozklad_auth.py token --user admin
RabbitMQ UI     http://localhost:15672  (rozklad / rozklad)    PostgreSQL localhost:5433 (postgres / postgres)
Demo users      infra/dev/demo-users.env (admin = ADMIN, krentsin / nepyivoda = TEACHER)
EOF
  mail_status
}

# Where the stand's letters go: Mailpit, or (up --real-mail) a real SMTP server, to the allowlist only.
mail_status() {
  local host
  host=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$(container notification)" 2>/dev/null |
    sed -n 's/^MAIL_HOST=//p' || true)
  if [[ -z $host || $host == mailpit ]]; then
    echo "Mail (Mailpit)  http://127.0.0.1:8025   (every letter of the stand lands here; nothing reaches real mailboxes)"
  else
    echo "Mail            REAL SMTP $host: letters reach real mailboxes, only those of MAIL_RECIPIENT_ALLOWLIST;"       "'up' without --real-mail returns to Mailpit"
  fi
}

cmd_reset_data() {
  echo "Project: $project"
  [[ ${1:-} == --yes ]] || { echo "reset-data deletes all data of core, importer, scheduler and notification of project $project; add --yes" >&2; exit 2; }
  compose stop "${services[@]}"
  local db
  for db in core importer scheduler notification; do
    docker exec "$(container postgres)" psql -q -U postgres -d "$db" -c \
      "DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION $db;"
    echo "  $db: emptied"
  done
  # події старого стану в чергах більше нікому не потрібні
  docker exec "$(container rabbitmq)" sh -c 'for q in $(rabbitmqctl -q list_queues --no-table-headers name); do rabbitmqctl -q purge_queue "$q"; done'

  docker exec "$(container redis)" redis-cli FLUSHALL >/dev/null
  echo "Done. Next: scripts/dev-stack.sh up --no-build && scripts/dev-stack.sh seed"
}

cmd_reset_auth() {
  echo "Project: $project"
  [[ ${1:-} == --yes ]] || { echo "reset-auth deletes every account, session and sign-in of auth of project $project; add --yes" >&2; exit 2; }
  compose stop auth
  docker exec "$(container postgres)" psql -q -U postgres -d postgres -c "DROP DATABASE IF EXISTS auth WITH (FORCE);"
  ensure_databases
  echo "Done. Next: scripts/dev-stack.sh up --no-build (the demo accounts are created again)"
}

# Dangling images and old build cache only; volumes are never pruned (they hold the stands' data).
cmd_prune() {
  echo "== prune: dangling images and build cache older than 24 h (volumes untouched)"
  docker image prune -f >/dev/null
  docker builder prune -f --filter until=24h >/dev/null
  echo "  done"
}

cmd_seed_diploma() {
  API_URL=${API_URL:-$gateway_url} PYTHONIOENCODING=utf-8 "$(python_cmd)" "$root/scripts/seed_diploma/run.py" "$@"
}

# Notification drops every chat outside TELEGRAM_CHAT_ALLOWLIST (diploma ROADMAP §5.6, enforced since lane 0b-3a:
# the outbound queue, immediate replies and the bot's conversation). A non-coursework stand still starts the bot
# only when .env sets the allowlist (telegram_block_reason).
telegram_allowlist_enforced=1

# Why this stand must run without Telegram; empty when it may start the bot.
telegram_block_reason() {
  [[ $project == "$coursework_project" ]] && return 0
  if ((!telegram_allowlist_enforced)); then
    echo "notification does not enforce TELEGRAM_CHAT_ALLOWLIST yet (diploma ROADMAP §5.6)"
  elif [[ -z $(env_value TELEGRAM_CHAT_ALLOWLIST) ]]; then
    echo "TELEGRAM_CHAT_ALLOWLIST is not set in .env"
  fi
}

# Telegram of `up` without --telegram/--no-telegram and TELEGRAM: off on the coursework stand (develop's default),
# on for another stand that may start the bot (the diploma stand with TELEGRAM_CHAT_ALLOWLIST in .env).
telegram_default() {
  if [[ $project != "$coursework_project" && -z $(telegram_block_reason) ]]; then echo on; else echo off; fi
}

telegram_status() {
  local blocked
  blocked=$(telegram_block_reason)
  if [[ -n $blocked ]]; then
    echo "always off ($blocked)"
  elif [[ $(telegram_default) == on ]]; then
    echo "on unless up --no-telegram or TELEGRAM=off"
  else
    echo "off unless up --telegram or TELEGRAM=on"
  fi
}

cmd_config() {
  local now
  now=$(docker network inspect "${project}_default" --format '{{range .IPAM.Config}}{{.Subnet}} {{.IPRange}}{{end}}' \
    2>/dev/null) || now="not created yet"
  cat <<EOF
Project         $project   (containers $project-<service>-1, volumes ${project}_*)
Branch          $(current_branch)
Images          rozklad/<service>:$image_tag
Network         ${project}_default   subnet $subnet, ip_range $ip_range, gateway $gateway_ip, web $web_ip
Gateway port    127.0.0.1:$gateway_port
Network now     $now
Telegram        $(telegram_status)
EOF
}

command=${1:-}
case $command in
  config | prune | '' | help | -h | --help) ;;
  *) check_project ;;
esac

case $command in
  up) shift; cmd_up "$@" ;;
  down) shift; cmd_down "$@" ;;
  status) cmd_status ;;
  seed) shift; API_URL=${API_URL:-$gateway_url} PYTHONIOENCODING=utf-8 "$(python_cmd)" "$root/scripts/seed_demo.py" "$@" ;;
  seed-diploma) shift; cmd_seed_diploma "$@" ;;
  prune) cmd_prune ;;
  config) cmd_config ;;
  reset-data) shift; cmd_reset_data "$@" ;;
  reset-auth) shift; cmd_reset_auth "$@" ;;
  logs) shift; compose logs -f --tail=200 "${1:?service}" ;;
  *) sed -n '2,44p' "$0"; exit 2 ;;
esac
