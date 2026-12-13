#!/usr/bin/env bash
# نشر خدمة فورمات الموسوعة (shuyukh-forms) على Cloudflare Workers
# ------------------------------------------------------------------
# التوكن: ڤولت «Cloudflare API token — Workers»
#   tools vault write-file --name "Cloudflare API token — Workers" --key password
# مفتاح القراءة (READ_KEY) لازم يتحدد في البيئة، وهو نفسه اللي في forms.local.json
#
# ملاحظة: أول نشر على حساب جديد لازم يبعت migrations:
#   {"new_tag":"v1","new_sqlite_classes":["Inbox"]}
#   بعد كده سيبها فاضية (زي ما هي هنا) وإلا Cloudflare هيرفض بسبب tag قديم.
set -euo pipefail
cd "$(dirname "$0")"
: "${CLOUDFLARE_API_TOKEN:?ضع CLOUDFLARE_API_TOKEN}"
: "${READ_KEY:?ضع READ_KEY}"
ACC="${CLOUDFLARE_ACCOUNT_ID:-b78b62cb0dfd886b0eea19e52f3c6f06}"

META="$(mktemp)"
cat > "$META" <<EOF
{"main_module":"index.js","compatibility_date":"2026-12-01",
 "bindings":[
   {"type":"durable_object_namespace","name":"INBOX","class_name":"Inbox"},
   {"type":"plain_text","name":"READ_KEY","text":"$READ_KEY"}],
 "observability":{"enabled":true}}
EOF

curl -s -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/shuyukh-forms" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  -F "metadata=@$META;type=application/json" \
  -F "index.js=@worker/index.js;type=application/javascript+module" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print('تم النشر' if d.get('success') else d.get('errors'))"
rm -f "$META"
