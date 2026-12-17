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
# تحويلات دائمة لأي صفحة اتشالت (من removed.txt)
if [ -f removed.txt ]; then
  while read -r line; do
    [ -z "$line" ] && continue
    grep -qF "${line%% *}" _redirects || printf '%s\n' "$line" >> _redirects
  done < removed.txt
fi
# بوابة النشر: اقرأ رقم النشرة الحالية دلوقتي، ووقف لو اتغيّر قبل الرفع
proj_state() {
  curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/shuyukh" \
  | python3 -c "import sys,json;r=json.load(sys.stdin).get('result') or {};print((r.get('canonical_deployment') or {}).get('short_id',''))"
}
BASE_DEPLOY="$(proj_state)"
echo "النشرة الحالية قبل الرفع: ${BASE_DEPLOY:-?}"

CUR_DEPLOY="$(proj_state)"
if [ -n "$BASE_DEPLOY" ] && [ "$CUR_DEPLOY" != "$BASE_DEPLOY" ]; then
  echo "توقّف: النشرة اتغيرت من $BASE_DEPLOY إلى $CUR_DEPLOY — حد تاني نشر في نفس الوقت. ابدأ من الأول."
  exit 2
fi
npx --yes wrangler@3 pages deploy . --project-name shuyukh --branch main --commit-dirty=true
