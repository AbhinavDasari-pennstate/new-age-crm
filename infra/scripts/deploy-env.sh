#!/usr/bin/env bash
# Deploys one environment: platform and baseline stacks, the image, the app secrets, the college stacks,
# then database migrations. Runs only from a GitHub workflow, after the caller has configured AWS
# credentials through OIDC. Never run by hand against production.
#
# Needs in the environment: GITHUB_SHA, APP_SECRETS_JSON, ORIGIN_VERIFY_SECRETS (both JSON maps keyed by college id).
# Not yet run anywhere: it needs an AWS account.
set -euo pipefail

ENVIRONMENT="${1:?usage: deploy-env.sh <preview|staging|production>}"
case "$ENVIRONMENT" in preview | staging | production) ;; *) echo "unknown environment: $ENVIRONMENT" >&2; exit 2 ;; esac
: "${GITHUB_SHA:?GITHUB_SHA is not set}" "${APP_SECRETS_JSON:?APP_SECRETS_JSON is not set}" "${ORIGIN_VERIFY_SECRETS:?ORIGIN_VERIFY_SECRETS is not set}"

REGION="ap-south-1"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com"
export IMAGE_TAG="sha-${GITHUB_SHA:0:12}"
export ORIGIN_VERIFY_SECRETS
REPO="newage-${ENVIRONMENT}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

# Mask every secret value before anything can print it.
for v in $(jq -r '.. | strings' <<<"$APP_SECRETS_JSON") $(jq -r '.. | strings' <<<"$ORIGIN_VERIFY_SECRETS"); do echo "::add-mask::$v"; done

CDK=(pnpm --filter @newage/infra exec cdk)
COLLEGES="$(jq -r --arg env "$ENVIRONMENT" 'select(.deployTo | index($env)) | .id' infra/colleges/[!_]*.json 2>/dev/null || true)"

# 1. Network, registry and account baseline first: the image needs the registry.
LISTED="$("${CDK[@]}" list)"
for stack in "newage-platform-${ENVIRONMENT}" "newage-baseline-${ACCOUNT}"; do
  if ! grep -qx "$stack" <<<"$LISTED"; then
    echo "stack $stack is not in the plan: check infra/environments.json lists $ENVIRONMENT with account $ACCOUNT. Refusing to report a deploy that deployed nothing." >&2
    exit 1
  fi
done
"${CDK[@]}" deploy "newage-platform-${ENVIRONMENT}" "newage-baseline-${ACCOUNT}" --require-approval never

# 2. Image, built once per commit.
if ! aws ecr describe-images --repository-name "$REPO" --image-ids "imageTag=${IMAGE_TAG}" >/dev/null 2>&1; then
  aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
  docker build -t "${REGISTRY}/${REPO}:${IMAGE_TAG}" .
  docker push "${REGISTRY}/${REPO}:${IMAGE_TAG}"
fi

# 3. Each college's app secret, before its services start.
umask 077
SECRET_FILE="$(mktemp)"
trap 'rm -f "$SECRET_FILE"' EXIT
for id in $COLLEGES; do
  # A first deploy is one where the college stack, and so its KMS key, is not there yet. Any answer but a stack's status or
  # "does not exist" stops here.
  stack="newage-${id}-${ENVIRONMENT}"
  first=""
  if answer="$(aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].StackStatus' --output text 2>&1)"; then
    case "$answer" in ROLLBACK_COMPLETE | REVIEW_IN_PROGRESS) first="--first-deploy" ;; esac
  elif grep -qF "Stack with id ${stack} does not exist" <<<"$answer"; then
    first="--first-deploy"
  else
    echo "could not tell whether stack $stack exists: $answer" >&2
    exit 1
  fi
  # Checks the keys the college's tasks will reference and prints its entry. On a problem it names what is wrong, never a value.
  pnpm exec tsx infra/src/check-app-secret.ts "$ENVIRONMENT" "$id" ${first:+"$first"} >"$SECRET_FILE" || exit 1
  name="newage/${id}/${ENVIRONMENT}/app"
  if aws secretsmanager describe-secret --secret-id "$name" >/dev/null 2>&1; then
    aws secretsmanager put-secret-value --secret-id "$name" --secret-string "file://${SECRET_FILE}" >/dev/null
  else
    aws secretsmanager create-secret --name "$name" --secret-string "file://${SECRET_FILE}" >/dev/null
  fi
done

# 4. The college stacks.
if [ -n "$COLLEGES" ]; then
  "${CDK[@]}" deploy "newage-*-${ENVIRONMENT}" --exclusively --require-approval never
fi

# 5. Migrations run from here and nowhere else. Production also gets pgaudit.
for id in $COLLEGES; do
  DB_URL="$(jq -r --arg id "$id" '.[$id].DATABASE_URL' <<<"$APP_SECRETS_JSON")"
  pnpm exec supabase db push --db-url "$DB_URL" --yes
  if [ "$ENVIRONMENT" = "production" ]; then
    psql "$DB_URL" -v ON_ERROR_STOP=1 -f infra/supabase/production-pgaudit.sql
  fi
done
echo "deployed $ENVIRONMENT at ${IMAGE_TAG}: colleges: ${COLLEGES:-none}"
