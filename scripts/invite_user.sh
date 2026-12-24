#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  cat <<'EOF'
Usage: ./scripts/invite_user.sh <email> [options]

Invite a new user to the invite-only Wildlife Dex Cognito User Pool.
Cognito emails the user a temporary password that must be changed on first sign-in.

Options:
  --env <name>             Environment name (default: prod)
  --region <aws-region>    AWS region (default: us-east-1)
  --user-pool-id <id>      Explicit Cognito User Pool ID (otherwise read from Terraform output)
  --dry-run                Validate inputs and print the AWS CLI command without executing it
  -h, --help               Show this help message
EOF
}

EMAIL=""
ENV_NAME="prod"
AWS_REGION="us-east-1"
USER_POOL_ID=""
DRY_RUN=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --env)
      ENV_NAME="${2:-}"
      shift 2
      ;;
    --region)
      AWS_REGION="${2:-}"
      shift 2
      ;;
    --user-pool-id)
      USER_POOL_ID="${2:-}"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    -*)
      echo "Error: Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [[ -z "${EMAIL}" ]]; then
        EMAIL="$1"
      else
        echo "Error: Unexpected positional argument: $1" >&2
        usage >&2
        exit 2
      fi
      shift
      ;;
  esac
done

if [[ -z "${EMAIL}" ]]; then
  echo "Error: Email address is required." >&2
  usage >&2
  exit 2
fi

if [[ ! "${EMAIL}" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; then
  echo "Error: '${EMAIL}' does not look like a valid email address." >&2
  exit 2
fi

if [[ -z "${USER_POOL_ID}" ]]; then
  if [[ "${DRY_RUN}" == "true" ]]; then
    USER_POOL_ID="<from-terraform-output:${ENV_NAME}>"
  else
    USER_POOL_ID="$(terraform -chdir="${ROOT_DIR}/infra/main" output -raw cognito_user_pool_id)"
  fi
fi

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "[dry-run] Environment: ${ENV_NAME}"
  echo "[dry-run] Region: ${AWS_REGION}"
  echo "[dry-run] Would check existing user and run:"
  echo "  aws cognito-idp admin-create-user --region ${AWS_REGION} --user-pool-id ${USER_POOL_ID} --username ${EMAIL} --user-attributes Name=email,Value=${EMAIL} Name=email_verified,Value=true --desired-delivery-mediums EMAIL"
  exit 0
fi

# Prevent overwriting or resetting an existing user
if aws cognito-idp admin-get-user \
  --region "${AWS_REGION}" \
  --user-pool-id "${USER_POOL_ID}" \
  --username "${EMAIL}" >/dev/null 2>&1; then
  echo "Error: A user with email '${EMAIL}' already exists in pool ${USER_POOL_ID}. No changes were made." >&2
  exit 1
fi

aws cognito-idp admin-create-user \
  --region "${AWS_REGION}" \
  --user-pool-id "${USER_POOL_ID}" \
  --username "${EMAIL}" \
  --user-attributes "Name=email,Value=${EMAIL}" "Name=email_verified,Value=true" \
  --desired-delivery-mediums EMAIL >/dev/null

echo "Invited '${EMAIL}' to Wildlife Dex (${ENV_NAME}). Cognito has emailed their temporary sign-in password."
