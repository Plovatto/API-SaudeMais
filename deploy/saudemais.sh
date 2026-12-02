#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/saudemais
CONFIG_DIR=/etc/saudemais
STATE_DIR=/var/lib/saudemais
REPOSITORY=ghcr.io/plovatto/api-saudemais

usage() {
  cat <<'EOF'
Usage: sudo saudemais <command>

  update            deploy the latest published image, unless updates are paused
  deploy <image>    deploy a specific image and pause updates
  rollback          return to the previous image and pause updates
  resume            allow updates again and run one now
  up                apply configuration changes to the current image
  status            containers, memory, swap and disk
  logs [service]    follow the logs
  job <name>        source-locales, machine-translations, maintenance, result-images, reset-simulated-images [--apply], lab-simulator or sign-simulator
EOF
}

state() {
  cat "$STATE_DIR/$1" 2>/dev/null || true
}

compose() {
  local image
  image=${API_IMAGE:-$(state current)}
  API_IMAGE=${image:-$REPOSITORY:latest} docker compose --project-directory "$APP_DIR" \
    --env-file "$CONFIG_DIR/site.env" "$@"
}

start() {
  API_IMAGE=$1 compose up --detach --wait --wait-timeout 240 --remove-orphans
}

lock() {
  exec 9>"$STATE_DIR/lock"
  flock --wait 600 9
}

deploy() {
  local image=$1 current
  current=$(state current)
  docker image inspect "$image" >/dev/null 2>&1 || docker pull --quiet "$image"
  if start "$image"; then
    if [[ -n $current && $current != "$image" ]]; then
      echo "$current" >"$STATE_DIR/previous"
    fi
    echo "$image" >"$STATE_DIR/current"
    echo "Deployed $image"
    return
  fi
  echo "$image" >"$STATE_DIR/failed"
  echo "Deploy failed for $image" >&2
  compose logs --tail 50 api >&2 || true
  if [[ -n $current ]]; then
    start "$current"
    echo "Restored $current" >&2
  fi
  return 1
}

publish_file() {
  local source=$1 target=$2 mode=$3
  if [[ -e $target ]] && cmp --silent "$source" "$target"; then
    return 1
  fi
  install --mode "$mode" "$source" "$target.new"
  mv --force "$target.new" "$target"
}

sync_deploy_files() {
  local image=$1 dir container unit reload=0
  dir=$(mktemp --directory "$STATE_DIR/sync.XXXXXX")
  container=$(docker create "$image")
  docker cp "$container:/app/deploy/." "$dir" >/dev/null
  docker rm "$container" >/dev/null
  if ! bash -n "$dir/saudemais.sh"; then
    rm --recursive --force "$dir"
    return 1
  fi
  publish_file "$dir/compose.yaml" "$APP_DIR/compose.yaml" 644 || true
  publish_file "$dir/Caddyfile" "$APP_DIR/Caddyfile" 644 || true
  for unit in "$dir"/systemd/*; do
    if publish_file "$unit" "/etc/systemd/system/$(basename "$unit")" 644; then
      reload=1
    fi
  done
  if [[ $reload -eq 1 ]]; then
    systemctl daemon-reload
  fi
  publish_file "$dir/saudemais.sh" /usr/local/bin/saudemais 755 || true
  rm --recursive --force "$dir"
}

update() {
  if [[ -e $STATE_DIR/hold ]]; then
    echo "Updates are paused; run: sudo saudemais resume"
    return
  fi
  local image
  docker pull --quiet "$REPOSITORY:latest" >/dev/null
  image=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$REPOSITORY:latest" |
    grep --max-count 1 "^$REPOSITORY@")
  if [[ $image == "$(state current)" || $image == "$(state failed)" || $image == "$(state rejected)" ]]; then
    return
  fi
  docker image inspect "$image" >/dev/null 2>&1 || docker pull --quiet "$image"
  sync_deploy_files "$image" || echo "Could not refresh the deployment files from $image" >&2
  deploy "$image"
  docker image prune --force >/dev/null
}

job() {
  local name=${1:-} key
  case $name in
    source-locales | machine-translations | maintenance | result-images | reset-simulated-images)
      compose run --rm --no-deps api node dist/jobs/run.js "$@"
      ;;
    lab-simulator | sign-simulator)
      key=LAB_API_KEY
      [[ $name == sign-simulator ]] && key=SIGN_API_KEY
      if ! grep --quiet "^$key=." "$CONFIG_DIR/jobs.env"; then
        echo "Skipped $name: $key is not set"
        return
      fi
      compose run --rm --no-deps simulator node "dist/scripts/$name.js"
      ;;
    *)
      usage >&2
      return 1
      ;;
  esac
}

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo" >&2
  exit 1
fi

case ${1:-} in
  update)
    lock
    update
    ;;
  deploy)
    lock
    image=${2:?Image is required}
    touch "$STATE_DIR/hold"
    deploy "$image"
    ;;
  rollback)
    lock
    previous=$(state previous)
    if [[ -z $previous ]]; then
      echo "There is no previous image" >&2
      exit 1
    fi
    touch "$STATE_DIR/hold"
    state current >"$STATE_DIR/rejected"
    deploy "$previous"
    ;;
  resume)
    lock
    rm --force "$STATE_DIR/hold" "$STATE_DIR/failed"
    update
    ;;
  up)
    lock
    current=$(state current)
    if [[ -z $current ]]; then
      echo "Nothing deployed yet" >&2
      exit 1
    fi
    API_IMAGE=$current compose up --detach --wait --wait-timeout 240 --force-recreate --remove-orphans
    ;;
  status)
    compose ps
    docker stats --no-stream
    free --human
    df --human-readable /
    echo "current:  $(state current)"
    echo "previous: $(state previous)"
    [[ -e $STATE_DIR/hold ]] && echo "updates:  paused" || echo "updates:  automatic"
    ;;
  logs)
    shift
    compose logs --follow --tail 200 "$@"
    ;;
  job)
    job "${@:2}"
    ;;
  *)
    usage
    ;;
esac
