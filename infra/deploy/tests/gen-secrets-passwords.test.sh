#!/usr/bin/env bash
# gen-secrets.sh: the generated admin and demo passwords always pass the password policy of auth (a letter,
# a digit and a symbol), or auth would refuse to start with them. Runs the generator functions only.
# shellcheck source-path=SCRIPTDIR
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=testlib.sh
source "$here/testlib.sh"

# shellcheck disable=SC1090 # the functions are cut out of the script under test
source <(sed -n '/^random_alnum()/,/^}/p;/^random_demo_password()/,/^}/p;/^random_admin_password()/,/^}/p' \
  "$SCRIPTS_DIR/gen-secrets.sh")

shape_ok() {
  local pattern=$1 count=$2 value i
  for ((i = 0; i < count; i++)); do
    value=$($3)
    if [[ ! $value =~ $pattern || $value != *[a-z]* || $value != *[0-9]* ]]; then
      detail="generated a password without a letter or a digit, or of another shape"
      return 1
    fi
  done
}

check "demo passwords are xxxx-xxxx-xxxx with a letter and a digit" \
  shape_ok '^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$' 40 random_demo_password
check "admin passwords are xxxx-xxxx-xxxx-xxxx with a letter and a digit" \
  shape_ok '^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$' 40 random_admin_password

finish
