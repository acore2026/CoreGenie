#!/usr/bin/env bash

set -Eeuo pipefail

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  cat <<'EOF'
Start a persistent AnythingLLM Docker container.

Environment overrides:
  STORAGE_LOCATION       Host data directory (default: $HOME/anythingllm)
  ANYTHINGLLM_IMAGE      Docker image (default: anythingllm:local)
  OFFLINE_GLOBAL_DATA_PACKAGE
                          Extracted global-data package to import before start
  CONTAINER_NAME         Container name (default: anythingllm)
  HOST_PORT              Host HTTP port (default: 7555)
  DATABASE_PROVIDER      Database backend (default: postgresql)
  DATABASE_URL           External PostgreSQL URL; unset uses the managed container
  POSTGRES_CONTAINER_NAME Managed PostgreSQL container (default: anythingllm-postgres)
  POSTGRES_IMAGE         PostgreSQL image (default: postgres:17-alpine)
  POSTGRES_PORT          Host PostgreSQL port (default: 55433)
  ANYTHINGLLM_PROXY      Optional container HTTP(S) proxy URL
  ANYTHINGLLM_NO_PROXY   Container proxy bypass list
  ANYTHINGLLM_CA_BUNDLE  Optional absolute PEM trust bundle for the application
  SANDBOX_CA_BUNDLE      Optional absolute PEM trust bundle for new runners
  SANDBOX_NO_PROXY       Runner bypass list (default: loopback addresses)
  ANYTHINGLLM_UID        Image user ID used for root-created storage (default: 1000)
  ANYTHINGLLM_GID        Image group ID used for root-created storage (default: 1000)
  APP_REBUILD            Rebuild the AnythingLLM image before start (default: false)
  APP_RECREATE           Recreate the AnythingLLM container (default: false)
  AGENT_MAX_CONCURRENCY  Maximum parallel Agent tasks (default: 12)
  AGENT_RUN_CONCURRENCY  Maximum simultaneous Agent runs (default: 8)
  AGENT_CONFIG_SYNC_ENABLED Enable prompt/Agent/Skill file sync (default: false)
  AGENT_CONFIG_SYNC_DIR  Existing writable host configuration directory
  PROMPTFOO_ENABLED      Start the live Agent evaluation UI (default: true)
  PROMPTFOO_IMAGE        Promptfoo image (default: anythingllm-promptfoo:0.122.2)
  PROMPTFOO_CONTAINER_NAME Container name (default: <CONTAINER_NAME>-promptfoo)
  PROMPTFOO_PORT         Public Promptfoo UI port (default: 7391)
  PROMPTFOO_REBUILD      Rebuild the pinned Promptfoo image (default: false)
  PROMPTFOO_RECREATE     Recreate the Promptfoo container (default: false)
  PROMPTFOO_UID          Promptfoo image user ID (default: 100)
  PROMPTFOO_GID          Promptfoo image group ID (default: 101)
  SANDBOX_ENABLED        Start the disposable code sandbox (default: true)
  SANDBOX_IMAGE          Sandbox runner image (default: anythingllm-sandbox:local)
  SANDBOX_BROKER_IMAGE   Sandbox broker image (default: anythingllm-sandbox-broker:local)
  SANDBOX_REBUILD        Rebuild sandbox images and recreate broker (default: false)
  SANDBOX_MAX_CONCURRENCY Maximum simultaneous executions (default: 12)
  SANDBOX_RUNNER_MEMORY  Memory limit for each execution container (default: 4g)
  SANDBOX_NETWORK        Runner network: bridge or none (default: bridge)
  SANDBOX_PROXY          Runner HTTP(S) proxy (default: ANYTHINGLLM_PROXY or
                         http://host.docker.internal:7890)

Example using a locally built image:
  ANYTHINGLLM_IMAGE=anythingllm:local ./start-anythingllm.sh
EOF
  exit 0
fi

STORAGE_LOCATION="${STORAGE_LOCATION:-${HOME}/anythingllm}"
ANYTHINGLLM_IMAGE="${ANYTHINGLLM_IMAGE:-anythingllm:local}"
OFFLINE_GLOBAL_DATA_PACKAGE="${OFFLINE_GLOBAL_DATA_PACKAGE:-}"
CONTAINER_NAME="${CONTAINER_NAME:-anythingllm}"
HOST_PORT="${HOST_PORT:-7555}"
APP_DATABASE_PROVIDER="${DATABASE_PROVIDER:-postgresql}"
APP_DATABASE_URL="${DATABASE_URL:-}"
POSTGRES_CONTAINER_NAME="${POSTGRES_CONTAINER_NAME:-anythingllm-postgres}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:17-alpine}"
POSTGRES_PORT="${POSTGRES_PORT:-55433}"
POSTGRES_NETWORK_NAME="${POSTGRES_NETWORK_NAME:-anythingllm-db}"
POSTGRES_VOLUME_NAME="${POSTGRES_VOLUME_NAME:-anythingllm-postgres-data}"
APP_POSTGRES_DB="${POSTGRES_DB:-anythingllm}"
APP_POSTGRES_USER="${POSTGRES_USER:-anythingllm}"
APP_POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-}"
# Langfuse's OTLP endpoint is reachable directly from this host. Bypassing the
# general-purpose proxy avoids a proxy path that can acknowledge OTLP batches
# without making them visible to the project.
ANYTHINGLLM_NO_PROXY="${ANYTHINGLLM_NO_PROXY:-localhost,127.0.0.1,::1,host.docker.internal,jp.cloud.langfuse.com}"

read_dotenv_value() {
  local key="$1"
  local file="$2"
  local value
  [[ -f "$file" ]] || return 0
  value="$(
    sed -n -E \
      "s/^[[:space:]]*${key}[[:space:]]*=[[:space:]]*(.*)$/\1/p" \
      "$file" | tail -n 1
  )"
  value="${value%$'\r'}"
  case "$value" in
    \"*\")
      value="${value#\"}"
      value="${value%%\"*}"
      ;;
    \'*\')
      value="${value#\'}"
      value="${value%%\'*}"
      ;;
    *)
      value="${value%%#*}"
      value="${value%"${value##*[![:space:]]}"}"
      ;;
  esac
  printf '%s' "$value"
}

langfuse_env_file="$STORAGE_LOCATION/.env"
langfuse_base_url="$(read_dotenv_value LANGFUSE_BASE_URL "$langfuse_env_file")"
langfuse_proxy_url="$(read_dotenv_value LANGFUSE_PROXY_URL "$langfuse_env_file")"
if [[ -n "$langfuse_base_url" && -z "$langfuse_proxy_url" ]]; then
  langfuse_no_proxy_host="${langfuse_base_url#*://}"
  langfuse_no_proxy_host="${langfuse_no_proxy_host%%/*}"
  langfuse_no_proxy_host="${langfuse_no_proxy_host##*@}"
  if [[ -n "$langfuse_no_proxy_host" ]]; then
    case ",$ANYTHINGLLM_NO_PROXY," in
      *",$langfuse_no_proxy_host,"*) ;;
      *) ANYTHINGLLM_NO_PROXY+=",$langfuse_no_proxy_host" ;;
    esac
  fi
fi
ANYTHINGLLM_UID="${ANYTHINGLLM_UID:-1000}"
ANYTHINGLLM_GID="${ANYTHINGLLM_GID:-1000}"
APP_REBUILD="${APP_REBUILD:-false}"
APP_RECREATE="${APP_RECREATE:-false}"
AGENT_MAX_CONCURRENCY="${AGENT_MAX_CONCURRENCY:-12}"
AGENT_RUN_CONCURRENCY="${AGENT_RUN_CONCURRENCY:-8}"
PROMPTFOO_ENABLED="${PROMPTFOO_ENABLED:-true}"
PROMPTFOO_IMAGE="${PROMPTFOO_IMAGE:-anythingllm-promptfoo:0.122.2}"
PROMPTFOO_CONTAINER_NAME="${PROMPTFOO_CONTAINER_NAME:-${CONTAINER_NAME}-promptfoo}"
PROMPTFOO_PORT="${PROMPTFOO_PORT:-7391}"
PROMPTFOO_REBUILD="${PROMPTFOO_REBUILD:-false}"
PROMPTFOO_RECREATE="${PROMPTFOO_RECREATE:-false}"
PROMPTFOO_UID="${PROMPTFOO_UID:-100}"
PROMPTFOO_GID="${PROMPTFOO_GID:-101}"
SANDBOX_ENABLED="${SANDBOX_ENABLED:-true}"
SANDBOX_IMAGE="${SANDBOX_IMAGE:-anythingllm-sandbox:local}"
SANDBOX_BROKER_IMAGE="${SANDBOX_BROKER_IMAGE:-anythingllm-sandbox-broker:local}"
SANDBOX_REBUILD="${SANDBOX_REBUILD:-false}"
SANDBOX_MAX_CONCURRENCY="${SANDBOX_MAX_CONCURRENCY:-12}"
SANDBOX_RUNNER_MEMORY="${SANDBOX_RUNNER_MEMORY:-4g}"
SANDBOX_NETWORK="${SANDBOX_NETWORK:-bridge}"
# Empty SANDBOX_PROXY disables the runner proxy; unset falls back to
# ANYTHINGLLM_PROXY. On offline installs the packaged value wins unless the
# operator sets SANDBOX_PROXY explicitly.
SANDBOX_PROXY="${SANDBOX_PROXY:-${OFFLINE_SANDBOX_PROXY:-${ANYTHINGLLM_PROXY:-http://host.docker.internal:7890}}}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

ANYTHINGLLM_CA_BUNDLE="${ANYTHINGLLM_CA_BUNDLE:-}"
SANDBOX_CA_BUNDLE="${SANDBOX_CA_BUNDLE:-$ANYTHINGLLM_CA_BUNDLE}"
SANDBOX_NO_PROXY="${SANDBOX_NO_PROXY:-localhost,127.0.0.1,::1}"
for certificate in "$ANYTHINGLLM_CA_BUNDLE" "$SANDBOX_CA_BUNDLE"; do
  if [[ -n "$certificate" && ( "$certificate" != /* || ! -f "$certificate" || "$certificate" == *,* ) ]]; then
    echo "CA bundle must be an existing absolute mount-safe path." >&2
    exit 2
  fi
done
PROXY_ARGS=()
if [[ -n "${ANYTHINGLLM_PROXY:-}" ]]; then
  PROXY_ARGS+=(
    --env "HTTP_PROXY=$ANYTHINGLLM_PROXY"
    --env "HTTPS_PROXY=$ANYTHINGLLM_PROXY"
    --env "http_proxy=$ANYTHINGLLM_PROXY"
    --env "https_proxy=$ANYTHINGLLM_PROXY"
    --env NODE_USE_ENV_PROXY=1
  )
fi

if [[ -n "$ANYTHINGLLM_CA_BUNDLE" ]]; then
  PROXY_ARGS+=(--mount "type=bind,src=$ANYTHINGLLM_CA_BUNDLE,dst=/etc/coregenie/ca-bundle.pem,readonly"
    --env NODE_EXTRA_CA_CERTS=/etc/coregenie/ca-bundle.pem)
fi
SANDBOX_CA_MOUNTS=()
SANDBOX_PROXY_ARGS=(--no-proxy "$SANDBOX_NO_PROXY")
if [[ -n "$SANDBOX_CA_BUNDLE" ]]; then
  SANDBOX_CA_MOUNTS+=(--mount "type=bind,src=$SANDBOX_CA_BUNDLE,dst=/etc/coregenie/ca-bundle.pem,readonly")
  SANDBOX_PROXY_ARGS+=(--ca-bundle /etc/coregenie/ca-bundle.pem --docker-ca-bundle "$SANDBOX_CA_BUNDLE")
fi
if [[ -n "$SANDBOX_PROXY" ]]; then
  SANDBOX_PROXY_ARGS+=(--proxy-url "$SANDBOX_PROXY")
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is not installed or is not available in PATH." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Error: cannot connect to the Docker daemon." >&2
  exit 1
fi

docker_env_value() {
  local container="$1"
  local key="$2"
  docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' \
    "$container" | sed -n "s/^${key}=//p" | tail -n 1
}

urlencode() {
  local input="$1"
  local output=""
  local character
  local encoded
  local index
  for ((index = 0; index < ${#input}; index += 1)); do
    character="${input:index:1}"
    case "$character" in
      [a-zA-Z0-9.~_-]) output+="$character" ;;
      *)
        printf -v encoded '%%%02X' "'$character"
        output+="$encoded"
        ;;
    esac
  done
  printf '%s' "$output"
}

start_postgres() {
  if ! docker network inspect "$POSTGRES_NETWORK_NAME" >/dev/null 2>&1; then
    echo "Creating PostgreSQL network '$POSTGRES_NETWORK_NAME'..."
    docker network create "$POSTGRES_NETWORK_NAME" >/dev/null
  fi

  if docker container inspect "$POSTGRES_CONTAINER_NAME" >/dev/null 2>&1; then
    if [[ "$(docker inspect --format '{{.State.Running}}' "$POSTGRES_CONTAINER_NAME")" != "true" ]]; then
      echo "Starting PostgreSQL container '$POSTGRES_CONTAINER_NAME'..."
      docker start "$POSTGRES_CONTAINER_NAME" >/dev/null
    else
      echo "PostgreSQL container is already running."
    fi
  else
    if [[ -z "$APP_POSTGRES_PASSWORD" ]]; then
      APP_POSTGRES_PASSWORD="$(openssl rand -hex 24)"
    fi
    echo "Creating PostgreSQL container '$POSTGRES_CONTAINER_NAME'..."
    docker run -d \
      --name "$POSTGRES_CONTAINER_NAME" \
      --restart unless-stopped \
      --network "$POSTGRES_NETWORK_NAME" \
      --publish "127.0.0.1:${POSTGRES_PORT}:5432" \
      --env "POSTGRES_DB=$APP_POSTGRES_DB" \
      --env "POSTGRES_USER=$APP_POSTGRES_USER" \
      --env "POSTGRES_PASSWORD=$APP_POSTGRES_PASSWORD" \
      --volume "$POSTGRES_VOLUME_NAME:/var/lib/postgresql/data" \
      --health-cmd "pg_isready -U $APP_POSTGRES_USER -d $APP_POSTGRES_DB" \
      --health-interval 5s \
      --health-timeout 5s \
      --health-retries 20 \
      "$POSTGRES_IMAGE" >/dev/null
  fi

  for _attempt in {1..60}; do
    if [[ "$(docker inspect --format '{{.State.Health.Status}}' "$POSTGRES_CONTAINER_NAME" 2>/dev/null)" == "healthy" ]]; then
      break
    fi
    if (( _attempt == 60 )); then
      echo "Error: PostgreSQL did not become healthy." >&2
      docker logs --tail 100 "$POSTGRES_CONTAINER_NAME" >&2
      exit 1
    fi
    sleep 0.5
  done

  APP_POSTGRES_DB="$(docker_env_value "$POSTGRES_CONTAINER_NAME" POSTGRES_DB)"
  APP_POSTGRES_USER="$(docker_env_value "$POSTGRES_CONTAINER_NAME" POSTGRES_USER)"
  APP_POSTGRES_PASSWORD="$(docker_env_value "$POSTGRES_CONTAINER_NAME" POSTGRES_PASSWORD)"
  if [[ -z "$APP_POSTGRES_DB" || -z "$APP_POSTGRES_USER" || -z "$APP_POSTGRES_PASSWORD" ]]; then
    echo "Error: PostgreSQL container credentials are incomplete." >&2
    exit 1
  fi
  APP_DATABASE_URL="postgresql://$(urlencode "$APP_POSTGRES_USER"):$(urlencode "$APP_POSTGRES_PASSWORD")@$POSTGRES_CONTAINER_NAME:5432/$(urlencode "$APP_POSTGRES_DB")"
}

if [[ ! "$HOST_PORT" =~ ^[0-9]+$ ]] || ((HOST_PORT < 1 || HOST_PORT > 65535)); then
  echo "Error: HOST_PORT must be an integer between 1 and 65535." >&2
  exit 1
fi

if [[ ! "$POSTGRES_PORT" =~ ^[0-9]+$ ]] || \
  ((POSTGRES_PORT < 1 || POSTGRES_PORT > 65535)); then
  echo "Error: POSTGRES_PORT must be an integer between 1 and 65535." >&2
  exit 1
fi

case "$APP_DATABASE_PROVIDER" in
  postgres | postgresql) APP_DATABASE_PROVIDER="postgresql" ;;
  sqlite) ;;
  *)
    echo "Error: DATABASE_PROVIDER must be 'postgresql' or 'sqlite'." >&2
    exit 1
    ;;
esac

if [[ ! "$PROMPTFOO_PORT" =~ ^[0-9]+$ ]] || \
  ((PROMPTFOO_PORT < 1 || PROMPTFOO_PORT > 65535)); then
  echo "Error: PROMPTFOO_PORT must be an integer between 1 and 65535." >&2
  exit 1
fi

if [[ "$PROMPTFOO_PORT" == "$HOST_PORT" ]]; then
  echo "Error: PROMPTFOO_PORT must differ from HOST_PORT." >&2
  exit 1
fi

if [[ ! "$ANYTHINGLLM_UID" =~ ^[0-9]+$ || ! "$ANYTHINGLLM_GID" =~ ^[0-9]+$ ]]; then
  echo "Error: ANYTHINGLLM_UID and ANYTHINGLLM_GID must be integers." >&2
  exit 1
fi

if [[ ! "$PROMPTFOO_UID" =~ ^[0-9]+$ || ! "$PROMPTFOO_GID" =~ ^[0-9]+$ ]]; then
  echo "Error: PROMPTFOO_UID and PROMPTFOO_GID must be integers." >&2
  exit 1
fi

for concurrency_setting in AGENT_MAX_CONCURRENCY AGENT_RUN_CONCURRENCY SANDBOX_MAX_CONCURRENCY; do
  concurrency_value="${!concurrency_setting}"
  if [[ ! "$concurrency_value" =~ ^[0-9]+$ ]] || \
    ((concurrency_value < 1 || concurrency_value > 64)); then
    echo "Error: $concurrency_setting must be an integer between 1 and 64." >&2
    exit 1
  fi
done

if [[ "$SANDBOX_NETWORK" != "bridge" && "$SANDBOX_NETWORK" != "none" ]]; then
  echo "Error: SANDBOX_NETWORK must be 'bridge' or 'none'." >&2
  exit 1
fi

if [[ ! "$SANDBOX_RUNNER_MEMORY" =~ ^[1-9][0-9]*[bkmg]?$ ]]; then
  echo "Error: SANDBOX_RUNNER_MEMORY must be a positive Docker memory value such as 512m or 1g." >&2
  exit 1
fi

if [[ "$APP_REBUILD" == "true" ]]; then
  echo "Building AnythingLLM image '$ANYTHINGLLM_IMAGE'..."
  DOCKER_BUILDKIT=1 docker build \
    --tag "$ANYTHINGLLM_IMAGE" \
    --file "$SCRIPT_DIR/docker/Dockerfile" \
    "$SCRIPT_DIR"
fi

mkdir -p -- "$STORAGE_LOCATION"
STORAGE_LOCATION="$(cd "$STORAGE_LOCATION" && pwd -P)"
touch "$STORAGE_LOCATION/.env"
mkdir -p \
  "$STORAGE_LOCATION/sandbox" \
  "$STORAGE_LOCATION/anythingllm-fs/workspaces" \
  "$STORAGE_LOCATION/agent-skills/global" \
  "$STORAGE_LOCATION/promptfoo"

# The official image runs as UID/GID 1000. Storage created by root must be
# writable by that unprivileged container user.
if ((EUID == 0)); then
  chown "$ANYTHINGLLM_UID:$ANYTHINGLLM_GID" \
    "$STORAGE_LOCATION" \
    "$STORAGE_LOCATION/.env" \
    "$STORAGE_LOCATION/sandbox" \
    "$STORAGE_LOCATION/anythingllm-fs" \
    "$STORAGE_LOCATION/anythingllm-fs/workspaces" \
    "$STORAGE_LOCATION/agent-skills" \
    "$STORAGE_LOCATION/agent-skills/global"
  chown "$PROMPTFOO_UID:$PROMPTFOO_GID" "$STORAGE_LOCATION/promptfoo"
fi

DATABASE_ARGS=()
APP_NETWORK_ARGS=()
if [[ "$APP_DATABASE_PROVIDER" == "postgresql" ]]; then
  if [[ -z "$APP_DATABASE_URL" ]]; then
    start_postgres
    APP_NETWORK_ARGS=(--network "$POSTGRES_NETWORK_NAME")
  fi
  DATABASE_ARGS=(
    --env DATABASE_PROVIDER=postgresql
    --env "DATABASE_URL=$APP_DATABASE_URL"
    --env LANGGRAPH_CHECKPOINT_BACKEND=postgresql
  )
else
  DATABASE_ARGS=(
    --env DATABASE_PROVIDER=sqlite
    --env LANGGRAPH_CHECKPOINT_BACKEND=sqlite
  )
fi

import_offline_global_data() {
  if [[ -z "$OFFLINE_GLOBAL_DATA_PACKAGE" ]]; then
    return
  fi
  if [[ "$APP_DATABASE_PROVIDER" != "postgresql" ]]; then
    echo "Error: offline global data import requires PostgreSQL." >&2
    exit 1
  fi
  if [[ ! -f "$OFFLINE_GLOBAL_DATA_PACKAGE/manifest.json" ]]; then
    echo "Error: OFFLINE_GLOBAL_DATA_PACKAGE must contain manifest.json." >&2
    exit 1
  fi
  if [[ ! -d "$OFFLINE_GLOBAL_DATA_PACKAGE/storage" ]]; then
    echo "Error: OFFLINE_GLOBAL_DATA_PACKAGE must contain a storage/ directory." >&2
    exit 1
  fi
  if [[ -f "$STORAGE_LOCATION/.offline-global-data-imported.json" ]]; then
    echo "Offline global data is already imported into '$STORAGE_LOCATION'."
    return
  fi

  echo "Importing offline global data into PostgreSQL..."
  docker run --rm \
    --network "$POSTGRES_NETWORK_NAME" \
    --volume "$OFFLINE_GLOBAL_DATA_PACKAGE:/offline:ro" \
    --volume "$STORAGE_LOCATION:/app/server/storage" \
    --env DATABASE_PROVIDER=postgresql \
    --env "DATABASE_URL=$APP_DATABASE_URL" \
    --env STORAGE_DIR=/app/server/storage \
    --entrypoint /bin/bash \
    "$ANYTHINGLLM_IMAGE" \
    -lc 'cd /app/server && ./node_modules/.bin/prisma migrate deploy --schema=./prisma/schema.prisma && node dist/scripts/offline/global-data.js import --package /offline --storage-root /app/server/storage'
}

import_offline_global_data

start_sandbox_broker() {
  local sandbox_socket="$STORAGE_LOCATION/sandbox/run.sock"
  local sandbox_broker_name="${CONTAINER_NAME}-sandbox-broker"
  local sandbox_image_guard_name="${CONTAINER_NAME}-sandbox-image-guard"
  local workspace_root="$STORAGE_LOCATION/anythingllm-fs/workspaces"
  local global_skills_root="$STORAGE_LOCATION/agent-skills/global"
  local docker_socket_gid
  local runner_image_id
  local guard_image_id
  docker_socket_gid="$(stat -c '%g' /var/run/docker.sock)"

  if [[ "$SANDBOX_REBUILD" == "true" ]] || \
    [[ "$(docker image inspect --format '{{index .Config.Labels "coregenie.sandbox.shared"}}' "$SANDBOX_IMAGE" 2>/dev/null || true)" != "1" ]]; then
    echo "Building sandbox runner image '$SANDBOX_IMAGE'..."
    docker build \
      --tag "$SANDBOX_IMAGE" \
      --build-arg "SANDBOX_UID=$ANYTHINGLLM_UID" \
      --build-arg "SANDBOX_GID=$ANYTHINGLLM_GID" \
      "$SCRIPT_DIR/sandbox"
  fi

  docker run --rm --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --tmpfs /tmp:rw,nosuid,nodev,size=128m \
    "$SANDBOX_IMAGE" python3 -I -B /opt/coregenie/apps_runner.py --check

  # The broker starts short-lived containers from the runner image, so the
  # image otherwise appears unused between calls and can be removed by broad
  # Docker prune commands. Keep one inert, locked-down container running from
  # the image so ordinary image/system pruning treats it as in use.
  runner_image_id="$(docker image inspect --format '{{.Id}}' "$SANDBOX_IMAGE")"
  if docker container inspect "$sandbox_image_guard_name" >/dev/null 2>&1; then
    guard_image_id="$(
      docker container inspect --format '{{.Image}}' "$sandbox_image_guard_name"
    )"
    if [[ "$guard_image_id" != "$runner_image_id" ]]; then
      echo "Replacing sandbox image guard for '$SANDBOX_IMAGE'..."
      docker rm --force "$sandbox_image_guard_name" >/dev/null
    fi
  fi

  if docker container inspect "$sandbox_image_guard_name" >/dev/null 2>&1; then
    if [[ "$(docker inspect --format '{{.State.Running}}' "$sandbox_image_guard_name")" != "true" ]]; then
      echo "Starting sandbox image guard '$sandbox_image_guard_name'..."
      docker start "$sandbox_image_guard_name" >/dev/null
    fi
  else
    echo "Creating sandbox image guard '$sandbox_image_guard_name'..."
    docker run -d \
      --name "$sandbox_image_guard_name" \
      --restart unless-stopped \
      --network none \
      --read-only \
      --user "$ANYTHINGLLM_UID:$ANYTHINGLLM_GID" \
      --cap-drop ALL \
      --security-opt no-new-privileges:true \
      --pids-limit 8 \
      --memory 16m \
      --memory-swap 16m \
      --cpus 0.01 \
      --label anythingllm.sandbox.image-guard=true \
      "$SANDBOX_IMAGE" \
      sleep infinity \
      >/dev/null
  fi

  if [[ "$SANDBOX_REBUILD" == "true" ]] || \
    [[ "$(docker image inspect --format '{{index .Config.Labels "coregenie.sandbox.shared"}}' "$SANDBOX_BROKER_IMAGE" 2>/dev/null || true)" != "1" ]]; then
    echo "Building sandbox broker image '$SANDBOX_BROKER_IMAGE'..."
    docker build \
      --tag "$SANDBOX_BROKER_IMAGE" \
      --file "$SCRIPT_DIR/sandbox/Dockerfile.broker" \
      "$SCRIPT_DIR/sandbox"
  fi

  if [[ "$SANDBOX_REBUILD" == "true" ]] && \
    docker container inspect "$sandbox_broker_name" >/dev/null 2>&1; then
    echo "Replacing sandbox broker '$sandbox_broker_name'..."
    docker rm --force "$sandbox_broker_name" >/dev/null
  fi

  if docker container inspect "$sandbox_broker_name" >/dev/null 2>&1 && \
    [[ "$(docker inspect --format '{{.Image}}' "$sandbox_broker_name")" != \
       "$(docker image inspect --format '{{.Id}}' "$SANDBOX_BROKER_IMAGE")" ]]; then
    echo "Replacing sandbox broker to apply the updated image..."
    docker rm --force "$sandbox_broker_name" >/dev/null
  fi

  if docker container inspect "$sandbox_broker_name" >/dev/null 2>&1 && \
    ! docker inspect --format '{{json .Config.Cmd}}' "$sandbox_broker_name" | \
      grep -q -- '--global-skills-root'; then
    echo "Replacing sandbox broker to enable Agent Skill mounts..."
    docker rm --force "$sandbox_broker_name" >/dev/null
  fi

  if docker container inspect "$sandbox_broker_name" >/dev/null 2>&1 && \
    ! docker inspect --format '{{json .Config.Cmd}}' "$sandbox_broker_name" | \
      grep -Fq -- "\"--max-concurrency\",\"$SANDBOX_MAX_CONCURRENCY\""; then
    echo "Replacing sandbox broker to apply concurrency $SANDBOX_MAX_CONCURRENCY..."
    docker rm --force "$sandbox_broker_name" >/dev/null
  fi


  if docker container inspect "$sandbox_broker_name" >/dev/null 2>&1 && \
    ! docker inspect --format '{{json .Config.Cmd}}' "$sandbox_broker_name" | \
      grep -Fq -- "\"--runner-memory\",\"$SANDBOX_RUNNER_MEMORY\""; then
    echo "Replacing sandbox broker to apply runner memory $SANDBOX_RUNNER_MEMORY..."
    docker rm --force "$sandbox_broker_name" >/dev/null
  fi

  if docker container inspect "$sandbox_broker_name" >/dev/null 2>&1 && \
    ! docker inspect --format '{{json .Config.Cmd}}' "$sandbox_broker_name" | \
      grep -Fq -- "\"--image\",\"$runner_image_id\""; then
    echo "Replacing sandbox broker to use the new shared runner..."
    docker rm --force "$sandbox_broker_name" >/dev/null
  fi

  # Each concurrent Docker CLI uses multiple OS threads in the broker cgroup.
  local broker_pids_limit=$((1024 + 64 * SANDBOX_MAX_CONCURRENCY))
  ((broker_pids_limit < 2048)) && broker_pids_limit=2048
  if docker container inspect "$sandbox_broker_name" >/dev/null 2>&1; then
    docker update --pids-limit "$broker_pids_limit" --memory 1g --memory-swap 2g --cpus 2 "$sandbox_broker_name" >/dev/null
    if [[ "$(docker inspect --format '{{.State.Running}}' "$sandbox_broker_name")" != "true" ]]; then
      echo "Starting existing sandbox broker '$sandbox_broker_name'..."
      docker start "$sandbox_broker_name" >/dev/null
    else
      echo "Sandbox broker container is already running."
    fi
  else
    rm -f -- "$sandbox_socket"
    echo "Creating sandbox broker container '$sandbox_broker_name'..."
    docker run -d \
      --name "$sandbox_broker_name" \
      --restart unless-stopped \
      --network none \
      --read-only \
      --user "$ANYTHINGLLM_UID:$ANYTHINGLLM_GID" \
      --group-add "$docker_socket_gid" \
      --cap-drop ALL \
      --security-opt no-new-privileges:true \
      --pids-limit "$broker_pids_limit" \
      --memory 1g \
      --memory-swap 2g \
      --cpus 2 \
      --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
      --volume /var/run/docker.sock:/var/run/docker.sock \
      --volume "$STORAGE_LOCATION/sandbox:/broker" \
      --volume "$workspace_root:/workspaces" \
      --volume "$global_skills_root:/global-skills:ro" \
      "${SANDBOX_CA_MOUNTS[@]}" \
      "$SANDBOX_BROKER_IMAGE" \
      --socket /broker/run.sock \
      --token-file /broker/token \
      --workspace-root /workspaces \
      --docker-workspace-root "$workspace_root" \
      --global-skills-root /global-skills \
      --docker-global-skills-root "$global_skills_root" \
      --image "$runner_image_id" \
      --max-concurrency "$SANDBOX_MAX_CONCURRENCY" \
      --runner-memory "$SANDBOX_RUNNER_MEMORY" \
      --network "$SANDBOX_NETWORK" \
      "${SANDBOX_PROXY_ARGS[@]}" \
      --socket-uid "$ANYTHINGLLM_UID" \
      --socket-gid "$ANYTHINGLLM_GID" \
      --workspace-uid "$ANYTHINGLLM_UID" \
      --workspace-gid "$ANYTHINGLLM_GID" \
      >/dev/null
  fi

  for _attempt in {1..50}; do
    if [[ -S "$sandbox_socket" ]]; then
      echo "Sandbox broker is ready."
      return
    fi
    if [[ "$(docker inspect --format '{{.State.Running}}' "$sandbox_broker_name")" != "true" ]]; then
      echo "Error: sandbox broker failed to start." >&2
      docker logs "$sandbox_broker_name" >&2
      exit 1
    fi
    sleep 0.1
  done
  echo "Error: sandbox broker did not create its socket." >&2
  docker logs "$sandbox_broker_name" >&2
  exit 1
}

if [[ "$SANDBOX_ENABLED" == "true" ]]; then
  start_sandbox_broker
fi

CONFIG_SYNC_ARGS=()
if [[ "${AGENT_CONFIG_SYNC_ENABLED:-false}" == "true" ]]; then
  if [[ "${AGENT_CONFIG_SYNC_DIR:-}" != /* || ! -d "$AGENT_CONFIG_SYNC_DIR" ]]; then
    echo "Error: AGENT_CONFIG_SYNC_DIR must be an existing absolute directory." >&2
    exit 1
  fi
  CONFIG_SYNC_ARGS=(
    --mount "type=bind,source=$AGENT_CONFIG_SYNC_DIR,target=/app/agent-config"
    --env AGENT_CONFIG_SYNC_ENABLED=true
    --env AGENT_CONFIG_SYNC_DIR=/app/agent-config
  )
fi

if docker container inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
  current_database_provider="$(
    docker_env_value "$CONTAINER_NAME" DATABASE_PROVIDER
  )"
  current_database_provider="${current_database_provider:-sqlite}"
  if [[ "$current_database_provider" == "postgres" ]]; then
    current_database_provider="postgresql"
  fi
  if [[ "$current_database_provider" != "$APP_DATABASE_PROVIDER" ]]; then
    echo "Replacing AnythingLLM container to use $APP_DATABASE_PROVIDER..."
    docker rm --force "$CONTAINER_NAME" >/dev/null
  fi
fi

if [[ "$APP_RECREATE" == "true" ]] && \
  docker container inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
  echo "Replacing AnythingLLM container '$CONTAINER_NAME'..."
  docker rm --force "$CONTAINER_NAME" >/dev/null
fi

if docker container inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
  if [[ "$(docker inspect --format '{{.State.Running}}' "$CONTAINER_NAME")" == "true" ]]; then
    echo "AnythingLLM is already running in container '$CONTAINER_NAME'."
  else
    echo "Starting existing AnythingLLM container '$CONTAINER_NAME'..."
    docker start "$CONTAINER_NAME" >/dev/null
  fi
else
  echo "Creating AnythingLLM container '$CONTAINER_NAME' from '$ANYTHINGLLM_IMAGE'..."
  docker run -d \
    --name "$CONTAINER_NAME" \
    --restart unless-stopped \
    "${APP_NETWORK_ARGS[@]}" \
    --publish "${HOST_PORT}:3001" \
    --add-host host.docker.internal:host-gateway \
    --volume "$STORAGE_LOCATION:/app/server/storage" \
    --volume "$STORAGE_LOCATION/.env:/app/server/.env" \
    --env STORAGE_DIR=/app/server/storage \
    "${CONFIG_SYNC_ARGS[@]}" \
    --env SANDBOX_BROKER_SOCKET=/app/server/storage/sandbox/run.sock \
    --env SANDBOX_BROKER_TOKEN_FILE=/app/server/storage/sandbox/token \
    --env "AGENT_MAX_CONCURRENCY=$AGENT_MAX_CONCURRENCY" \
    --env "AGENT_RUN_CONCURRENCY=$AGENT_RUN_CONCURRENCY" \
    --env "NO_PROXY=$ANYTHINGLLM_NO_PROXY" \
    --env "no_proxy=$ANYTHINGLLM_NO_PROXY" \
    "${DATABASE_ARGS[@]}" \
    "${PROXY_ARGS[@]}" \
    "$ANYTHINGLLM_IMAGE" >/dev/null
fi

wait_for_anythingllm() {
  for _attempt in {1..120}; do
    if curl --fail --silent --max-time 2 \
      "http://localhost:${HOST_PORT}/api/ping" >/dev/null; then
      return
    fi
    sleep 0.5
  done
  echo "Error: AnythingLLM did not become ready on port $HOST_PORT." >&2
  docker logs --tail 100 "$CONTAINER_NAME" >&2
  exit 1
}

start_promptfoo() {
  local promptfoo_storage="$STORAGE_LOCATION/promptfoo"
  local promptfoo_secret_file="$STORAGE_LOCATION/promptfoo-secrets.env"
  local promptfoo_secret_container_path="/app/server/storage/promptfoo-secrets.env"
  local expected_port_binding="${PROMPTFOO_PORT}:3000"

  wait_for_anythingllm
  docker exec \
    --env "PROMPTFOO_SECRET_FILE=$promptfoo_secret_container_path" \
    --env "PROMPTFOO_ANYTHINGLLM_BASE_URL=http://host.docker.internal:${HOST_PORT}/api" \
    "$CONTAINER_NAME" \
    node /app/server/dist/scripts/ensurePromptfooApiKey.js >/dev/null

  if [[ "$PROMPTFOO_REBUILD" == "true" ]] || \
    ! docker image inspect "$PROMPTFOO_IMAGE" >/dev/null 2>&1; then
    echo "Building Promptfoo image '$PROMPTFOO_IMAGE'..."
    docker build \
      --tag "$PROMPTFOO_IMAGE" \
      --file "$SCRIPT_DIR/evals/agent/Dockerfile" \
      "$SCRIPT_DIR"
  fi

  if docker container inspect "$PROMPTFOO_CONTAINER_NAME" >/dev/null 2>&1; then
    local current_image
    local current_binding
    current_image="$(docker inspect --format '{{.Config.Image}}' "$PROMPTFOO_CONTAINER_NAME")"
    current_binding="$(docker port "$PROMPTFOO_CONTAINER_NAME" 3000/tcp 2>/dev/null | head -1 | sed 's/.*://')"
    if [[ "$PROMPTFOO_RECREATE" == "true" || \
      "$current_image" != "$PROMPTFOO_IMAGE" || \
      "$current_binding" != "$PROMPTFOO_PORT" ]]; then
      echo "Replacing Promptfoo container '$PROMPTFOO_CONTAINER_NAME'..."
      docker rm --force "$PROMPTFOO_CONTAINER_NAME" >/dev/null
    fi
  fi

  if docker container inspect "$PROMPTFOO_CONTAINER_NAME" >/dev/null 2>&1; then
    if [[ "$(docker inspect --format '{{.State.Running}}' "$PROMPTFOO_CONTAINER_NAME")" != "true" ]]; then
      echo "Starting existing Promptfoo container '$PROMPTFOO_CONTAINER_NAME'..."
      docker start "$PROMPTFOO_CONTAINER_NAME" >/dev/null
    else
      echo "Promptfoo is already running."
    fi
  else
    echo "Creating Promptfoo container '$PROMPTFOO_CONTAINER_NAME'..."
    docker run -d \
      --name "$PROMPTFOO_CONTAINER_NAME" \
      --restart unless-stopped \
      --publish "$expected_port_binding" \
      --add-host host.docker.internal:host-gateway \
      --volume "$promptfoo_storage:/home/promptfoo/.promptfoo" \
      --env-file "$promptfoo_secret_file" \
      --env PROMPTFOO_DISABLE_TELEMETRY=true \
      --env PROMPTFOO_DISABLE_REMOTE_GENERATION=true \
      --env "NO_PROXY=$ANYTHINGLLM_NO_PROXY" \
      --env "no_proxy=$ANYTHINGLLM_NO_PROXY" \
      "${PROXY_ARGS[@]}" \
      "$PROMPTFOO_IMAGE" >/dev/null
  fi

  for _attempt in {1..120}; do
    if curl --fail --silent --max-time 2 \
      "http://localhost:${PROMPTFOO_PORT}" >/dev/null; then
      echo "Promptfoo:  http://localhost:${PROMPTFOO_PORT}"
      echo "Warning: Promptfoo has no authentication and is bound publicly."
      return
    fi
    if [[ "$(docker inspect --format '{{.State.Running}}' "$PROMPTFOO_CONTAINER_NAME")" != "true" ]]; then
      echo "Error: Promptfoo failed to start." >&2
      docker logs "$PROMPTFOO_CONTAINER_NAME" >&2
      exit 1
    fi
    sleep 0.5
  done
  echo "Error: Promptfoo did not become ready on port $PROMPTFOO_PORT." >&2
  docker logs --tail 100 "$PROMPTFOO_CONTAINER_NAME" >&2
  exit 1
}

if [[ "$PROMPTFOO_ENABLED" == "true" ]]; then
  start_promptfoo
fi

echo "AnythingLLM: http://localhost:${HOST_PORT}"
if [[ "$APP_DATABASE_PROVIDER" == "postgresql" ]]; then
  echo "Database:    PostgreSQL ($POSTGRES_CONTAINER_NAME)"
else
  echo "Database:    SQLite (deprecated)"
fi
echo "Storage:     $STORAGE_LOCATION"
echo "Logs:        docker logs -f $CONTAINER_NAME"
