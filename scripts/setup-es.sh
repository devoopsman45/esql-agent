#!/usr/bin/env bash
# Creates the `flights` index, loads the generated sample data, and creates a
# read-only API key scoped to that index, written to .dev.vars as ES_API_KEY.
#
# Usage: npm run setup:es [-- --reset]
# Env:   ES_URL (default http://localhost:9200), ES_ADMIN_USER / ES_ADMIN_PASS
#        (default elastic / password, the `./gradlew run` dev node credentials)
set -euo pipefail

ES_URL="${ES_URL:-http://localhost:9200}"
ES_ADMIN_USER="${ES_ADMIN_USER:-elastic}"
ES_ADMIN_PASS="${ES_ADMIN_PASS:-password}"
INDEX="flights"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$ROOT/data/flights.ndjson"
VARS="$ROOT/.dev.vars"

es() { curl -sS -u "$ES_ADMIN_USER:$ES_ADMIN_PASS" "$@"; }

echo "Checking Elasticsearch at $ES_URL ..."
es -f "$ES_URL" >/dev/null || { echo "Elasticsearch is not reachable at $ES_URL"; exit 1; }

if [[ ! -f "$DATA" ]]; then
  echo "Generating sample data ..."
  (cd "$ROOT" && npm run --silent gen:flights)
fi

if [[ "${1:-}" == "--reset" ]]; then
  echo "Deleting index $INDEX ..."
  es -X DELETE "$ES_URL/$INDEX" >/dev/null || true
fi

status=$(es -o /dev/null -w '%{http_code}' -I "$ES_URL/$INDEX")
if [[ "$status" == "404" ]]; then
  echo "Creating index $INDEX ..."
  es -f -X PUT "$ES_URL/$INDEX" -H 'Content-Type: application/json' \
    --data-binary "@$ROOT/scripts/flights-mapping.json" >/dev/null
  echo "Loading data ..."
  resp=$(es -X POST "$ES_URL/$INDEX/_bulk?refresh=true" -H 'Content-Type: application/x-ndjson' \
    --data-binary "@$DATA")
  if ! grep -q '"errors":false' <<<"$resp"; then
    echo "Bulk load reported errors:"; head -c 2000 <<<"$resp"; echo; exit 1
  fi
else
  echo "Index $INDEX already exists (use --reset to recreate it)."
fi
echo "Documents: $(es "$ES_URL/$INDEX/_count" | sed -n 's/.*"count":\([0-9]*\).*/\1/p')"

echo "Creating read-only API key ..."
key=$(es -f -X POST "$ES_URL/_security/api_key" -H 'Content-Type: application/json' -d '{
  "name": "esql-agent-readonly",
  "role_descriptors": {
    "esql_agent_read": {
      "indices": [ { "names": ["'"$INDEX"'"], "privileges": ["read", "view_index_metadata"] } ]
    }
  }
}' | sed -n 's/.*"encoded":"\([^"]*\)".*/\1/p')
[[ -n "$key" ]] || { echo "Could not create API key"; exit 1; }

[[ -f "$VARS" ]] || cp "$ROOT/.dev.vars.example" "$VARS"
if grep -q '^ES_API_KEY=' "$VARS"; then
  sed -i "s|^ES_API_KEY=.*|ES_API_KEY=$key|" "$VARS"
else
  echo "ES_API_KEY=$key" >>"$VARS"
fi
echo "Read-only API key written to .dev.vars (ES_API_KEY)."
