#!/usr/bin/env bash
# Air starts this from the backend module root, after the old process exits.
set -euo pipefail
service=$1
session=$2
root=$PWD
if [[ "$AIR_MODE" == file ]]; then
  "$root/$session/portcheck" file "$AIR_RUN_CONFIG"
  unset CONFIG_SOURCE_FILE
  export CONFIG_SOURCE=file CONFIG_FILE="$AIR_RUN_CONFIG"
else
  "$root/$session/portcheck" source "$AIR_RUN_CONFIG"
  "$root/$session/portcheck" addr "$AIR_LISTEN_ADDR"
  unset CONFIG_SOURCE CONFIG_FILE
  export CONFIG_SOURCE_FILE="$AIR_RUN_CONFIG"
fi
export SERVICE_NAME="$AIR_RUN_NAME" CONSUL_ENABLED=false DEPLOYMENT_MODE=dev
cd "$root/services/$service"
exec "$root/$session/server"
