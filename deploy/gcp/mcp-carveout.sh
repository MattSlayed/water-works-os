#!/usr/bin/env bash
# WaterOS MCP carve-out: a second Cloud Run service, from the main service's own image, that serves only /mcp and its
# OAuth discovery documents, without IAP, so outside assistants (Claude, ChatGPT, Gemini) can reach the plant tools with
# a token from your identity provider. See docs/MCP-CONNECT.md. Written for review; run it only when you mean to.
# Usage: deploy/gcp/mcp-carveout.sh PROJECT REGION MAIN_SERVICE ISSUER OPERATORS
#   PROJECT       novatek-wateros-prod
#   REGION        africa-south1
#   MAIN_SERVICE  water-works-os (its image and its state bucket are reused)
#   ISSUER        your identity provider's issuer URL, e.g. https://your-tenant.eu.auth0.com/ (with Auth0's trailing slash)
#   OPERATORS     the main service's WWOS_OPERATORS, e.g. "a@x.co=*,b@x.co=P-028|P-002": a binding counts only for these
# Optional env: MCP_SERVICE (default MAIN_SERVICE-mcp), WWOS_MCP_RATE (calls/min per user and client, default 60),
#   WWOS_MCP_EMAIL_CLAIM (the token's email claim, default email), STATE_BUCKET (default PROJECT-MAIN_SERVICE-state), PROJECT_NUMBER (skips the lookup), DRY_RUN=1 (print, run nothing).
# Safe to re-run: every create step looks first, the rest are idempotent in gcloud.
set -euo pipefail
export MSYS2_ARG_CONV_EXCL=--  # Git for Windows' bash must not rewrite --flag=/path arguments (as in front-door.sh)

if [[ $# -ne 5 ]]; then
  sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
fi
PROJECT=$1 REGION=$2 SERVICE=$3 ISSUER=$4 OPERATORS=$5
DRY_RUN=${DRY_RUN:-0}
MCP_SERVICE=${MCP_SERVICE:-$SERVICE-mcp}
RATE=${WWOS_MCP_RATE:-60}
STATE_BUCKET=${STATE_BUCKET:-$PROJECT-$SERVICE-state}
SA_NAME=wateros-mcp
SA_EMAIL=$SA_NAME@$PROJECT.iam.gserviceaccount.com
[[ $ISSUER =~ ^https:// ]] || { echo "mcp-carveout: ISSUER must be an https URL" >&2; exit 2; }
[[ $OPERATORS == *=* ]] || { echo "mcp-carveout: OPERATORS is the main service's WWOS_OPERATORS (email=persona,...)" >&2; exit 2; }
[[ $RATE =~ ^[0-9]+$ ]] || { echo "mcp-carveout: WWOS_MCP_RATE is a whole number of calls per minute" >&2; exit 2; }
EMAIL_CLAIM=${WWOS_MCP_EMAIL_CLAIM:-email}  # the access-token claim holding the email (docs/MCP-CONNECT.md, Auth0 step 3)
# '#' separates the env list below (operators hold ',' '|' '='), so no value may carry one
[[ "$ISSUER$OPERATORS$EMAIL_CLAIM$MCP_SERVICE" != *'#'* ]] || { echo "mcp-carveout: no argument may contain '#'" >&2; exit 2; }
[[ $DRY_RUN = 1 ]] || command -v gcloud >/dev/null || { echo "mcp-carveout: gcloud is not on PATH" >&2; exit 2; }

say() { printf '+'; local a; for a; do [[ $a =~ ^[A-Za-z0-9_@%+=:,./-]+$ ]] && printf ' %s' "$a" || printf " '%s'" "${a//\'/\'\\\'\'}"; done; printf '\n'; }
run() { if [[ $DRY_RUN = 1 ]]; then say "$@"; else "$@"; fi; }
get() {
  local var=$1 ph=$2 o; shift 2
  if [[ $DRY_RUN = 1 ]]; then say "$@"; printf -v "$var" '%s' "$ph"; return; fi
  o=$("$@"); printf -v "$var" '%s' "${o%%$'\n'*}"
}
retry() { local i; for i in 1 2 3 4 5 6; do "$@" && return 0; sleep 5; done; "$@"; }
run_retry() { if [[ $DRY_RUN = 1 ]]; then say "$@"; else retry "$@"; fi; }

if [[ -n ${PROJECT_NUMBER:-} ]]; then :; else get PROJECT_NUMBER '<PROJECT_NUMBER>' gcloud projects describe "$PROJECT" '--format=value(projectNumber)'; fi
HOST=$MCP_SERVICE-$PROJECT_NUMBER.$REGION.run.app
RESOURCE=https://$HOST/mcp  # the canonical resource: tokens must carry it as their audience (RFC 8707)

echo "== 1. the main service's image" >&2
get IMAGE '<IMAGE>' gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" '--format=value(spec.template.spec.containers[0].image)'
[[ -n $IMAGE ]] || { echo "mcp-carveout: $SERVICE has no image yet: run deploy/gcp/front-door.sh first" >&2; exit 2; }

echo "== 2. service account $SA_EMAIL: reads the state bucket, nothing else (no Claude key, no writes)" >&2
get found '' gcloud iam service-accounts list --project "$PROJECT" "--filter=email=$SA_EMAIL" '--format=value(email)'
[[ -n $found ]] || run gcloud iam service-accounts create "$SA_NAME" --project "$PROJECT" --display-name "$MCP_SERVICE runtime (read-only)"
run_retry gcloud storage buckets add-iam-policy-binding "gs://$STATE_BUCKET" "--member=serviceAccount:$SA_EMAIL" --role=roles/storage.objectViewer --format=none

echo "== 3. deploy $MCP_SERVICE: public, /mcp only, the state bucket mounted read-only" >&2
# The main service stays the one writer of the state file: this one rebuilds from each new save (checked every 30 s).
ENV_VARS="^#^WWOS_HOST=0.0.0.0#WWOS_MCP_ONLY=1#WWOS_MCP_ISSUER=$ISSUER#WWOS_MCP_RESOURCE=$RESOURCE#WWOS_MCP_RATE=$RATE#WWOS_MCP_EMAIL_CLAIM=$EMAIL_CLAIM#WWOS_OPERATORS=$OPERATORS#WWOS_STATE_FILE=/state/wateros-state.json"
run gcloud run deploy "$MCP_SERVICE" --project "$PROJECT" --region "$REGION" --image "$IMAGE" --allow-unauthenticated --no-iap \
  --service-account "$SA_EMAIL" --memory 1Gi --cpu 1 --min-instances 0 --max-instances 1 --concurrency 20 "--set-env-vars=$ENV_VARS" --clear-secrets \
  --clear-volumes "--add-volume=name=state,type=cloud-storage,bucket=$STATE_BUCKET,readonly=true" \
  --clear-volume-mounts --add-volume-mount=volume=state,mount-path=/state
# max-instances 1 keeps WWOS_MCP_RATE an honest per-user limit (each instance counts on its own) and caps the bill.

cat >&2 <<EOF
== done: $RESOURCE
Next, in your identity provider (docs/MCP-CONNECT.md):
  API identifier / audience  $RESOURCE
  scopes                     wateros.read, wateros.private
Rate limits: the app limits each user and client to $RATE calls a minute. Cloud Armor cannot sit on a run.app URL; for an
edge limit, put this service behind an external HTTPS load balancer with a Cloud Armor rate-based rule
(e.g. 120 requests a minute per IP on /mcp) and set --ingress=internal-and-cloud-load-balancing.
EOF
