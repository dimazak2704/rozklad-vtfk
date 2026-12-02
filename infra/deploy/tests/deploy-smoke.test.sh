#!/usr/bin/env bash
# deploy.sh after the start: a failed smoke check or Caddy reload must fail the run (the GitHub deploy
# job turns red) while the new stack keeps running, and the image clean-up must keep the rollback image
# when the same commit is deployed again. docker and curl are stubs; the stubbed Caddy answers like a
# healthy server unless log/broken names a path (or "caddy" for the reload, "tls" for the certificate).
# shellcheck source-path=SCRIPTDIR disable=SC2016 # stub bodies are single-quoted on purpose
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=testlib.sh
source "$here/testlib.sh"

prefix=ghcr.io/dimazak2704/rozklad
sha=$(printf 'a%.0s' {1..40})
previous=$(printf 'b%.0s' {1..40})
older=$(printf 'c%.0s' {1..40})

setup() {
  sb=$(new_sandbox)
  cp "$SCRIPTS_DIR/deploy.sh" "$sb/repo/infra/deploy/scripts/"
  mkdir -p "$sb/repo/infra/deploy/secrets"
  printf -- '-----BEGIN PRIVATE KEY-----\nstub\n-----END PRIVATE KEY-----\n' >"$sb/repo/infra/deploy/secrets/auth-signing-key.pem"
  # three requests for the rate-limit probe instead of hundreds
  printf '%s\n' DOMAIN=rozklad.example.org ACME_EMAIL=admin@rozklad.example.org \
    IMAGE_PREFIX=$prefix IMAGE_TAG=$sha PUBLIC_RATE_LIMIT_PER_SECOND=1 PUBLIC_RATE_LIMIT_BURST=0 \
    >"$sb/repo/infra/deploy/.env"
  stub "$sb" docker '
printf "%s\n" "$*" >>"$STUB_LOG/docker"
case "$*" in
  "compose version"*) echo 2.30.0 ;;
  "image ls"*) cat "$STUB_LOG/images" 2>/dev/null || true ;;
  *" exec -T caddy caddy reload "*) [[ $(cat "$STUB_LOG/broken" 2>/dev/null) != caddy ]] ;;
  *) exit 0 ;;
esac'
  stub "$sb" curl '
url=${*: -1}
path=/${url#https://*/}
path=${path%%\?*}
w="" headers=0 insecure=0 prev=""
for a in "$@"; do
  [[ $prev == -w ]] && w=$a
  [[ $a == -D ]] && headers=1
  [[ $a == -k ]] && insecure=1
  prev=$a
done
broken=$(cat "$STUB_LOG/broken" 2>/dev/null || true)
if ((!insecure)); then [[ $broken != tls ]]; exit; fi
body="" redirect="" code=404 id=1
case $path in
  /) code=200 ;;
  /auth/.well-known/openid-configuration) code=200 body="{\"issuer\":\"https://rozklad.example.org/auth\"}" ;;
  /auth/oauth2/authorize) code=302 redirect=https://rozklad.example.org/auth/login ;;
esac
if [[ $path == "$broken" ]]; then code=502 body="" redirect="" id=0; fi
if ((headers)); then
  printf "HTTP/2 %s\r\n" "$code"
  ((id)) && printf "x-request-id: test\r\n"
  printf "\r\n"
fi
case $w in
  *http_code*) printf "%s\n" "$code" ;;
  *redirect_url*) printf "%s" "$redirect" ;;
  "") ((headers)) || printf "%s" "$body" ;;
esac'
}

# deploy [BROKEN]: a full run of deploy.sh with the stubs
deploy() {
  if [[ -n ${1:-} ]]; then printf '%s' "$1" >"$sb/log/broken"; else rm -f "$sb/log/broken"; fi
  rm -f "$sb/log/docker"
  run_script "$sb" deploy.sh --no-pull
  detail="exit $status; stdout: $(cat "$sb/log/out"); stderr: $(cat "$sb/log/err")"
}

finished() { grep -q 'Done' "$sb/log/out" && grep -q '^image prune' "$sb/log/docker"; }
stack_kept() { ! grep -Eq ' (down|stop|rm)( |$)' "$sb/log/docker"; }

# ---- smoke checks ------------------------------------------------------------------------------------
setup
deploy
check "a healthy server: exit 0" test "$status" = 0
check "a healthy server: no failed checks reported" eval '! grep -q "checks failed" "$sb/log/err"'

for path in / /api/public/deploy-check /auth/.well-known/openid-configuration /auth/oauth2/authorize \
  /auth/internal/accounts /api/internal/catalog/snapshot; do
  deploy "$path"
  check "a failed check of $path: exit non-zero" test "$status" != 0
  check "a failed check of $path: summary and clean-up still ran" finished
  check "a failed check of $path: the new stack keeps running" stack_kept
done
check "the error names the failed check" grep -q 'these checks failed: /api/internal closed' "$sb/log/err"

deploy caddy
check "a failed caddy reload: exit non-zero" test "$status" != 0
check "a failed caddy reload is named" grep -q 'these checks failed: caddy reload' "$sb/log/err"

deploy tls
check "a certificate not trusted yet only warns" test "$status" = 0
check "and says so" grep -q 'TLS certificate is not trusted' "$sb/log/err"
rm -rf "$sb"

# ---- clean-up of older images --------------------------------------------------------------------------
setup
printf '%s\n' "$prefix/core:$sha" "$prefix/core:$previous" "$prefix/core:$older" >"$sb/log/images"

printf 'IMAGE_PREFIX=%s\nIMAGE_TAG=%s\n' "$prefix" "$previous" >"$sb/repo/infra/deploy/.env.images"
deploy
check "a new commit: removes the images older than the previous deploy" \
  grep -qx "image rm $prefix/core:$older" "$sb/log/docker"

printf 'IMAGE_PREFIX=%s\nIMAGE_TAG=%s\n' "$prefix" "$sha" >"$sb/repo/infra/deploy/.env.images"
deploy
check "the same commit again (weekly rebuild): exit 0" test "$status" = 0
check "the same commit again: keeps the earlier tag for a rollback" eval '! grep -q "^image rm" "$sb/log/docker"'
rm -rf "$sb"

finish
