#!/usr/bin/env bash
# Serves a web build next to the running diploma stand, for an A/B page-load comparison without rebuilding the
# stand (docs/diploma/PERFORMANCE.md). The container is NOT part of the stand: it joins the stand network
# read-only (nginx proxies /api to the stand's gateway) and is removed with `stop`.
#
#   scripts/perf/serve-dist.sh build <web-dir> <out-dir>   # vite build with the stand's sign-in (localhost:8088/auth)
#   scripts/perf/serve-dist.sh start <dist-dir> [nginx.conf] # http://localhost:5181 (an origin the sign-in allows)
#   scripts/perf/serve-dist.sh stop
#   node scripts/perf/page-load.mjs --base http://localhost:5181 --runs 5 [--profile phone]
#
# The page signs in at the stand (another origin), so the copy of nginx.conf used here allows
# http://localhost:8088 in connect-src and form-action; nothing else of the site config changes.
set -euo pipefail

NAME=perf-web-ab
PORT=${PERF_AB_PORT:-5181}
NETWORK=${PERF_AB_NETWORK:-rozklad-diploma_default}
IMAGE=${PERF_AB_IMAGE:-rozklad/web:diploma}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CONF_DIR="${TMPDIR:-/tmp}/$NAME"   # the site config copy; removed by `stop`

host_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

case "${1:-}" in
  build)
    web=${2:?web directory}; out=${3:?output directory}
    (cd "$web" && VITE_OIDC_AUTHORITY=http://localhost:8088/auth npx vite build --outDir "$(host_path "$out")")
    ;;
  start)
    dist=$(cd "${2:?dist directory}" && pwd)
    conf=${3:-$ROOT/web/nginx.conf}
    work=$CONF_DIR
    mkdir -p "$work"
    sed "s#connect-src 'self';#connect-src 'self' http://localhost:8088;#; s#form-action 'self';#form-action 'self' http://localhost:8088;#" \
      "$conf" > "$work/default.conf"
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" --network "$NETWORK" -p "127.0.0.1:$PORT:80" \
      -v "$(host_path "$dist"):/usr/share/nginx/html:ro" -v "$(host_path "$work/default.conf"):/etc/nginx/conf.d/default.conf:ro" \
      "$IMAGE" >/dev/null
    for _ in $(seq 1 20); do
      if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/healthz"; then echo "serving $dist on http://localhost:$PORT"; exit 0; fi
      sleep 0.5
    done
    echo "the container did not answer on :$PORT" >&2; docker logs "$NAME" >&2; exit 1
    ;;
  stop)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    rm -rf "$CONF_DIR"
    ;;
  *)
    sed -n '2,12p' "$0"; exit 2
    ;;
esac
