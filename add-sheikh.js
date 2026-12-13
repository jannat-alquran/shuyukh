#!/usr/bin/env node
/*
 * إضافة شيوخ جداد للموسوعة في خطوة واحدة
 * ------------------------------------
 *   node add-sheikh.js new-sheikhs.json          # يضيف فعلًا
 *   node add-sheikh.js new-sheikhs.json --dry     # فحص بس من غير كتابة
 *
 * صيغة الملف:
 * {
 *   "sheikhs": [
 *     {
 *       "id": "example",                      // لاتيني صغير، فريد
 *       "name": "الشيخ فلان",
 *       "tag": "الفقه والفتوى",
 *       "ch": "https://www.youtube.com/@official",   // القناة/الموقع الرسمي
 *       "bio": "سطرين تعريف",
 *       "grad": "linear-gradient(135deg,#1e3a8a,#0f172a)",  // اختياري
 *       "sections": ["fiqh", "fatwa"],        // من أقسام sections.json
 *       "groups": { "سلاسل علمية": [["عنوان السلسلة", "PLxxxx"]] },
 *       "manifest": ["e29.json"]              // ملفات الحلقات اللي فيها سلاسله (اختياري)
 *     }
 *   ]
 * }
 *
 * بعدها: node build-static.js ثم النشر (deploy.sh).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const dry = args.includes('--dry');
if (!file) {
  console.error('استخدم: node add-sheikh.js new-sheikhs.json [--dry]');
  process.exit(1);
}

const input = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
const incoming = input.sheikhs || [];
if (!incoming.length) { console.error('الملف مفيهوش "sheikhs"'); process.exit(1); }

/* 1) بيانات الشيوخ */
const dataPath = path.join(ROOT, 'sheikhs-data.js');
const raw = fs.readFileSync(dataPath, 'utf8');
const SHEIKHS = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
const byId = new Map(SHEIKHS.map(s => [s.id, s]));

/* 2) الأقسام */
const secPath = path.join(ROOT, 'sections.json');
const secData = JSON.parse(fs.readFileSync(secPath, 'utf8'));
const validSections = new Set(secData.sections.map(s => s.id));

/* 3) MANIFEST */
const idxPath = path.join(ROOT, 'index.html');
const idx = fs.readFileSync(idxPath, 'utf8');
const mManifest = idx.match(/var MANIFEST = (\{.*?\});/s);
const MANIFEST = JSON.parse(mManifest[1]);

const problems = [];
let added = 0, updated = 0;

for (const sh of incoming) {
  if (!sh.id || !/^[a-z0-9_]+$/.test(sh.id)) problems.push('id غير صالح: ' + JSON.stringify(sh.id));
  if (!sh.name) problems.push('اسم ناقص للشيخ: ' + sh.id);
  if (!sh.ch) problems.push('رابط رسمي ناقص: ' + sh.id);
  (sh.sections || []).forEach(x => { if (!validSections.has(x)) problems.push('قسم غير معروف («' + x + '») في ' + sh.id); });
  if (!(sh.sections || []).length) problems.push('مفيش قسم للشيخ: ' + sh.id);
  for (const g of Object.keys(sh.groups || {})) {
    for (const it of sh.groups[g]) {
      if (!Array.isArray(it) || it.length < 2 || !it[0] || !it[1]) problems.push('سلسلة غير صالحة في ' + sh.id + ': ' + JSON.stringify(it));
    }
  }
  if (byId.has(sh.id) && !args.includes('--update')) problems.push('الشيخ موجود بالفعل (استخدم --update للتحديث): ' + sh.id);
}
if (problems.length) {
  console.error('مشاكل لازم تتصلح قبل الإضافة:\n- ' + problems.join('\n- '));
  process.exit(2);
}

for (const sh of incoming) {
  const entry = {
    id: sh.id, name: sh.name, tag: sh.tag || '', grad: sh.grad || 'linear-gradient(135deg,#1e3a8a,#0f172a)',
    ch: sh.ch, bio: sh.bio || '', groups: sh.groups || {}
  };
  if (byId.has(sh.id)) { Object.assign(byId.get(sh.id), entry); updated++; }
  else { SHEIKHS.push(entry); byId.set(sh.id, entry); added++; }
  secData.sheikhs[sh.id] = sh.sections;
  if (sh.manifest) {
    MANIFEST[sh.id] = {
      f: sh.manifest,
      s: Object.values(sh.groups || {}).reduce((a, g) => a + g.length, 0),
      e: sh.episodes || 0
    };
  }
}

if (dry) {
  console.log('فحص سليم: هيضيف ' + added + ' ويحدّث ' + updated + ' — مفيش كتابة (--dry)');
  process.exit(0);
}

fs.writeFileSync(dataPath, 'window.__SHEIKHS_DATA__=' + JSON.stringify(SHEIKHS, null, 0) + ';');
secData.sheikhs = SHEIKHS.reduce((acc, s) => { acc[s.id] = secData.sheikhs[s.id] || []; return acc; }, {});
fs.writeFileSync(secPath, JSON.stringify(secData, null, 1));
fs.writeFileSync(idxPath, idx.replace(mManifest[0], 'var MANIFEST = ' + JSON.stringify(MANIFEST) + ';'));

console.log('اتضاف ' + added + ' واتحدّث ' + updated + '. الخطوة الجاية: node build-static.js ثم ./deploy.sh');
