#!/usr/bin/env bash
set -euo pipefail
version=v1.69.0
service=${1:-}
name=${2:-}
[[ "$service" =~ ^[a-z][a-z0-9-]*$ && "$name" =~ ^[a-z][a-z0-9-]*$ ]] || { echo "air: invalid service name" >&2; exit 2; }
root=$(cd "$(dirname "$0")/../.." && pwd -P)
service_dir="$root/services/$service"
[[ -d "$service_dir/cmd/server" ]] || { echo "air: no cmd/server for $service" >&2; exit 2; }
export AIR_MODE=${AIR_MODE:-file}
if [[ "$AIR_MODE" == file ]]; then
  config=${AIR_CONFIG:-configs/dev.yml}
elif [[ "$AIR_MODE" == source ]]; then
  config=${AIR_SOURCE_CONFIG:-configs/source.dev.yaml}
  [[ -n "${AIR_LISTEN_ADDR:-}" ]] || { echo "air: AIR_MODE=source also requires AIR_LISTEN_ADDR matching the remote dev server.addr" >&2; exit 2; }
else
  echo "air: AIR_MODE must be file or source" >&2; exit 2
fi
if [[ "$config" != /* ]]; then config="$service_dir/$config"; fi
[[ -f "$config" && -r "$config" ]] || { echo "air: missing readable development configuration: $config" >&2; exit 2; }
export AIR_RUN_CONFIG="$config" AIR_RUN_NAME="$name"
# Service Makefiles default GOOS=linux/GOARCH=amd64 for Docker. Air always
# builds a native process, and keeps the normal shared Go build/module cache.
unset GOOS GOARCH
mkdir -p "$root/.air/locks" "$root/.air/run" "$root/.air/tools/$version"
lock="$root/.air/locks/$service"
mkdir "$lock" 2>/dev/null || { echo "air: $service is already locked in this checkout; check the existing session before clearing a stale lock" >&2; exit 1; }
session=""
install_lock=""
install_dir=""
air_pid=""
cleanup() {
  if [[ -n "$session" && "$session" == "$root/.air/run/$service."* ]]; then rm -rf -- "$session"; fi
  if [[ -n "$install_dir" && "$install_dir" == "$root/.air/tools/$version/.install."* ]]; then rm -rf -- "$install_dir"; fi
  if [[ -n "$install_lock" ]]; then rmdir "$install_lock" 2>/dev/null || true; fi
  rmdir "$lock" 2>/dev/null || true
}
trap cleanup EXIT
trap 'if [[ -n "$air_pid" ]]; then kill -INT "$air_pid" 2>/dev/null || true; else exit 130; fi' INT
trap 'if [[ -n "$air_pid" ]]; then kill -TERM "$air_pid" 2>/dev/null || true; else exit 143; fi' TERM
session=$(mktemp -d "$root/.air/run/$service.XXXXXX")
rel=${session#"$root/"}
mkdir "$session/tmp"
export TMPDIR="$session/tmp"
cd "$root"
go build -o "$session/portcheck" ./tools/air/portcheck.go
if [[ "$AIR_MODE" == file ]]; then
  "$session/portcheck" file "$AIR_RUN_CONFIG"
else
  "$session/portcheck" source "$AIR_RUN_CONFIG"
  "$session/portcheck" addr "$AIR_LISTEN_ADDR"
fi
tool="$root/.air/tools/$version/air"
valid_tool() {
  [[ -x "$tool" ]] && go version -m "$tool" | awk -v version="$version" '$1 == "mod" && $2 == "github.com/air-verse/air" && $3 == version {ok=1} END{exit !ok}'
}
if ! valid_tool; then
  candidate_lock="$root/.air/tools/$version/.install-lock"
  mkdir "$candidate_lock" 2>/dev/null || { echo "air: another service is installing $version; retry after it finishes" >&2; exit 1; }
  install_lock="$candidate_lock"
  if ! valid_tool; then
    install_dir=$(mktemp -d "$root/.air/tools/$version/.install.XXXXXX")
    GOBIN="$install_dir" go install "github.com/air-verse/air@$version"
    mv "$install_dir/air" "$tool"
    valid_tool || { echo "air: unable to verify pinned Air binary" >&2; exit 1; }
  fi
  rmdir "$install_lock"; install_lock=""
fi
sed -e "s|__SERVICE__|$service|g" -e "s|__SESSION__|$rel|g" tools/air/air.toml > "$session/air.toml"
echo "air: $service ($AIR_MODE) using $version; Ctrl+C stops this session"
"$tool" -c "$session/air.toml" &
air_pid=$!
# Bash wait can return on the signal trap before Air finishes its own
# graceful cleanup. Wait until the same child really exits before deleting
# the lock or temp directory.
set +e
while :; do
  wait "$air_pid"
  status=$?
  if ! kill -0 "$air_pid" 2>/dev/null; then break; fi
done
set -e
air_pid=""
exit "$status"
