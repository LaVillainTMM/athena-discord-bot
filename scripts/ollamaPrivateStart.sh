#!/bin/sh
set -eu
model="${ATHENA_LOCAL_CHAT_MODEL:-qwen2.5:1.5b}"
case "$model" in qwen2.5:1.5b|qwen2.5:3b|qwen2.5:7b) ;; *) echo "Unsupported model"; exit 1;; esac
ollama serve &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
trap 'exit 0' INT TERM
cli() { OLLAMA_HOST="http://[::1]:11434" ollama "$@"; }
attempt=0
until cli list >/dev/null 2>&1; do
  kill -0 "$pid" || exit 1
  attempt=$((attempt+1)); [ "$attempt" -lt 60 ] || exit 1
  sleep 1
done
if ! cli show "$model" >/dev/null 2>&1; then
  if [ "${ATHENA_OLLAMA_BOOTSTRAP:-false}" != true ]; then
    echo "Model not present. Approve model download with ATHENA_OLLAMA_BOOTSTRAP=true."; exit 1
  fi
  cli pull "$model"
fi
cli show "$model" >/dev/null
echo "Private local model present; verify generation from Athena."
wait "$pid"
