#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INFRA_DIR="${ROOT_DIR}/infra/main"
FRONTEND_DIR="${ROOT_DIR}/frontend"

usage() {
  cat <<'EOF'
Usage: ./scripts/deploy.sh [environment] [options]

Build backend Lambdas, apply Terraform infrastructure, generate frontend runtime
configuration from Terraform outputs, build and sync the PWA to S3, and invalidate CloudFront.

Options:
  --auto-approve    Pass -auto-approve to terraform apply
  --skip-infra      Skip terraform init/apply and only rebuild/sync the frontend
  -h, --help        Show this help message
EOF
}

ENV_NAME="prod"
AUTO_APPROVE=false
SKIP_INFRA=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --auto-approve)
      AUTO_APPROVE=true
      shift
      ;;
    --skip-infra)
      SKIP_INFRA=true
      shift
      ;;
    -*)
      echo "Error: Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      ENV_NAME="$1"
      shift
      ;;
  esac
done

echo "==> [1/5] Building Python Lambda package..."
"${ROOT_DIR}/scripts/build_backend.sh"

if [[ "${SKIP_INFRA}" == "false" ]]; then
  if [[ ! -f "${INFRA_DIR}/backend.hcl" ]]; then
    echo "Error: ${INFRA_DIR}/backend.hcl not found." >&2
    echo "Run terraform apply in infra/bootstrap/ first and export backend_hcl_snippet." >&2
    exit 1
  fi

  echo "==> [2/5] Applying Terraform stack (${ENV_NAME})..."
  terraform -chdir="${INFRA_DIR}" init -backend-config=backend.hcl
  TF_ARGS=(-var="environment=${ENV_NAME}")
  if [[ -f "${INFRA_DIR}/terraform.tfvars" ]]; then
    TF_ARGS+=(-var-file=terraform.tfvars)
  fi
  if [[ "${AUTO_APPROVE}" == "true" ]]; then
    TF_ARGS+=(-auto-approve)
  fi
  terraform -chdir="${INFRA_DIR}" apply "${TF_ARGS[@]}"
else
  echo "==> [2/5] Skipping Terraform apply (--skip-infra)."
fi

echo "==> [3/5] Generating frontend runtime config from Terraform outputs..."
TF_OUTPUT_JSON="$(terraform -chdir="${INFRA_DIR}" output -json)"

eval "$(python3 - "${FRONTEND_DIR}/.env.production.local" "${TF_OUTPUT_JSON}" <<'PY'
import json
import shlex
import sys
from pathlib import Path

env_path = Path(sys.argv[1])
outputs = json.loads(sys.argv[2])

def val(key: str) -> str:
    return str(outputs[key]["value"])

env_lines = [
    f"VITE_AWS_REGION={val('aws_region')}",
    f"VITE_API_ENDPOINT={val('api_endpoint')}",
    f"VITE_COGNITO_USER_POOL_ID={val('cognito_user_pool_id')}",
    f"VITE_COGNITO_CLIENT_ID={val('cognito_user_pool_client_id')}",
]
env_path.write_text("\n".join(env_lines) + "\n", encoding="utf-8")

print(f"WEB_BUCKET={shlex.quote(val('web_bucket_name'))}")
print(f"CF_DIST_ID={shlex.quote(val('cloudfront_distribution_id'))}")
print(f"WEB_URL={shlex.quote(val('web_url'))}")
print(f"AWS_REGION={shlex.quote(val('aws_region'))}")
PY
)"

echo "==> [4/5] Building and syncing frontend PWA to s3://${WEB_BUCKET}..."
(
  cd "${FRONTEND_DIR}"
  npm ci
  npm run build
)

# Sync hashed/immutable static assets first
aws s3 sync "${FRONTEND_DIR}/dist/" "s3://${WEB_BUCKET}/" \
  --region "${AWS_REGION}" \
  --delete \
  --exclude "index.html" \
  --exclude "manifest.webmanifest" \
  --exclude "sw.js" \
  --exclude "registerSW.js" \
  --cache-control "public, max-age=31536000, immutable"

# Upload SPA entrypoints and PWA metadata with no-cache
for entry in index.html manifest.webmanifest sw.js registerSW.js; do
  if [[ -f "${FRONTEND_DIR}/dist/${entry}" ]]; then
    aws s3 cp "${FRONTEND_DIR}/dist/${entry}" "s3://${WEB_BUCKET}/${entry}" \
      --region "${AWS_REGION}" \
      --cache-control "no-cache, no-store, must-revalidate"
  fi
done

echo "==> [5/5] Invalidating CloudFront cache (${CF_DIST_ID})..."
aws cloudfront create-invalidation \
  --distribution-id "${CF_DIST_ID}" \
  --paths "/index.html" "/manifest.webmanifest" "/sw.js" >/dev/null

echo "Deployment complete: ${WEB_URL}"
