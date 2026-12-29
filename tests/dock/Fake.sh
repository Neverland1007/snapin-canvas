#!/bin/sh
set -eu
test "$1" = app-server
test "$CODEX_HOME" = /fixture/codex
printf '%s\n' "$$" > fake.pid
IFS= read -r init
case "$init" in *'"method":"initialize"'*) ;; *) exit 7;; esac
printf '%s\n' '{"id":1,"result":{"userAgent":"test"}}'
IFS= read -r initialized
test "$initialized" = '{"method":"initialized"}'
IFS= read -r method
test "$method" = '{"method":"account/rateLimits/read","id":2}'
printf '%s\n' '{"method":"account/updated","params":{}}'
case "$FIXTURE" in
  timeout) trap '' TERM; exec /bin/sleep 5;;
  error) printf '%s\n' '{"id":2,"error":{"message":"must not leak"}}';;
  empty) exit 2;;
  *) printf '%s\n' "{\"id\":2,\"result\":$FIXTURE}";;
esac
IFS= read -r ignored || true
