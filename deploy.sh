#!/usr/bin/env bash
# نشر موسوعة الشيوخ على Cloudflare Pages (shuyukh.pages.dev)
# التوكن: ڤولت «Cloudflare API token — Pages deploy» → tools vault write-file
set -euo pipefail
cd "$(dirname "$0")"
: "${CLOUDFLARE_API_TOKEN:?ضع CLOUDFLARE_API_TOKEN}"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-b78b62cb0dfd886b0eea19e52f3c6f06}"
npx --yes wrangler@3 pages deploy . --project-name shuyukh --branch main --commit-dirty=true
