#!/bin/sh
# Runs a fixed conversation through the live debug turn route and prints each reply bubble.
# Quiet turns can still incur provider charges. Set SERVICE_SECRET_FILE and APP_ORIGIN
# or pass the trusted HTTPS origin as the first argument to override APP_ORIGIN.
set -eu
ORIGIN="${1-${APP_ORIGIN:-}}"
case "$ORIGIN" in
  https://?*) ;;
  *) echo 'Set APP_ORIGIN or pass an HTTPS origin as the first argument.' >&2; exit 1 ;;
esac
case "${ORIGIN#https://}" in
  *[!a-zA-Z0-9.:-]*) echo 'Expected a hostname and optional port only.' >&2; exit 1 ;;
esac
SECRET="$(cat < "${SERVICE_SECRET_FILE:?Set SERVICE_SECRET_FILE to a file holding the service secret}")"
case "$SECRET" in
  ''|*[!0-9a-f]*) echo 'Expected a lowercase hexadecimal service secret.' >&2; exit 1 ;;
esac
turn() {
  printf '\n> %s\n' "$1"
  response="$(printf 'header = "x-service-secret: %s"\n' "$SECRET" |
    curl -q -sS -m 280 --config - -H 'content-type: application/json' \
      -X POST "$ORIGIN/api/debug/turn" -d "$2")"
  printf '%s\n' "$response" |
    jq -r '(.replies[] | "  [bubble] " + .), "  (" + ((.timings.totalMs // 0) | tostring) + " ms" + (if .error then ", error: " + .error else "" end) + ")"'
}
turn "ping" '{"text":"ping","reset":true,"send":false}'
turn "Who should I call?" '{"text":"Who should I call?","send":false}'
turn "Why Product?" '{"text":"Why Product?","send":false}'
turn "who else can I reach there?" '{"text":"who else can I reach there?","send":false}'
turn "what did we last say to them?" '{"text":"what did we last say to them?","send":false}'
turn "can you email him for me" '{"text":"can you email him for me","send":false}'
