#!/usr/bin/env bash
# نشر موسوعة الشيوخ على Cloudflare Pages (shuyukh.pages.dev)
# التوكن: ڤولت «Cloudflare API token — Pages deploy» → tools vault write-file
set -euo pipefail
cd "$(dirname "$0")"
: "${CLOUDFLARE_API_TOKEN:?ضع CLOUDFLARE_API_TOKEN}"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-b78b62cb0dfd886b0eea19e52f3c6f06}"
# بصمة إصدار لملف البيانات عشان المتصفح ما يفضلش على نسخة قديمة
HASH=$(cat sheikhs-data.js sections.json | md5sum | cut -c1-8)
sed -i -E "s#sheikhs-data\.js\?v=[^\"']*#sheikhs-data.js?v=$HASH#g; s#sections-data\.js\?v=[^\"']*#sections-data.js?v=$HASH#g" index.html
grep -q '/series/النفاق/' _redirects || printf '\n/series/النفاق/ /sheikh/tarefe/ 301\n' >> _redirects
npx --yes wrangler@3 pages deploy . --project-name shuyukh --branch main --commit-dirty=true
