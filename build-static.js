#!/usr/bin/env node
/*
 * مولد الصفحات الثابتة لموقع «موسوعة الشيوخ» (shuyukh.pages.dev)
 * ---------------------------------------------------------------
 * يقرأ: sheikhs-data.js + sections.json + MANIFEST من index.html + ملفات e*.json
 * ينتج:
 *   /site.css                        ستايل الموقع نفسه للصفحات الثابتة
 *   /sheikh/ و /sheikh/<id>/          فهرس الشيوخ + صفحة لكل شيخ
 *   /series/<عنوان-عربي>/             صفحة لكل سلسلة بقائمة الحلقات
 *   /sections/ و /section/<id>/       الأقسام العلمية
 *   /latest/                          آخر الإضافات (additions.json)
 *   /suggest/ و /report/              فورمات مقترح شيخ وبلاغ لينك مكسور
 *   /sitemap.xml، /robots.txt، /_redirects
 *   /sections-data.js                 خريطة الأقسام لموقع SPA
 *   (اختياري) /inbox-xxxx/            صفحة قراءة الرسايل لو forms.local.json موجود
 *
 * التشغيل:  node build-static.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SITE = 'https://shuyukh.pages.dev';
const WORKER = 'https://shuyukh-forms.samisaleh875.workers.dev';
const TODAY = new Date().toISOString().slice(0, 10);

/* ---------------- البيانات ---------------- */
const rawSheikhs = fs.readFileSync(path.join(ROOT, 'sheikhs-data.js'), 'utf8');
const SHEIKHS = JSON.parse(rawSheikhs.slice(rawSheikhs.indexOf('['), rawSheikhs.lastIndexOf(']') + 1));
const SHEIKH_BY_ID = {};
SHEIKHS.forEach(sh => { SHEIKH_BY_ID[sh.id] = sh; });
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const MANIFEST = JSON.parse(indexHtml.match(/var MANIFEST = (\{.*?\});/s)[1]);

/* ---------------- أدوات نصية ---------------- */
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const num = n => String(n);
function plural(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return num(n) + ' ' + few;
  return num(n) + ' ' + many;
}
const pl = n => plural(n, 'حلقة واحدة', 'حلقتان', 'حلقات', 'حلقة');
const sl = n => plural(n, 'سلسلة واحدة', 'سلسلتان', 'سلاسل', 'سلسلة');

/* ---------- تنظيف عناوين الحلقات من بقايا يوتيوب ---------- */
const HONORIFIC_WORDS = ['الشيخ', 'الشيخان', 'الدكتور', 'الدكتورة', 'د', 'أ', 'أ.', 'د.', 'أ.د', 'أ.د.', 'فضيلة', 'العلامة', 'الإمام', 'المهندس', 'الحاج', 'الأستاذ', 'استاذ'];
let HONORIFIC = null;
function normWords(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function honorificSet() {
  if (!HONORIFIC) HONORIFIC = new Set(HONORIFIC_WORDS.map(w => normWords(w)).filter(Boolean));
  return HONORIFIC;
}
const isHonorific = w => honorificSet().has(w);
function nameWords(name) {
  return new Set(normWords(name).split(' ').filter(w => w && !isHonorific(w)));
}
function cleanTitle(title, sheikhName) {
  const raw = String(title == null ? '' : title).trim();
  if (!raw) return raw;
  const nset = nameWords(sheikhName);
  const parts = raw.split(/\s*\|+\s*/).map(p => p.trim()).filter(Boolean);
  const kept = [];
  for (const p of parts) {
    const noHash = p.replace(/#[^\s#|]*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!noHash) continue;                                     // مقطع هاشتاجات فقط
    const words = normWords(noHash).split(' ').filter(Boolean).filter(w => !isHonorific(w));
    if (!words.length) continue;                               // ألقاب/علامات فقط
    if (nset.size && words.every(w => nset.has(w))) continue;  // اسم الشيخ فقط
    kept.push(noHash);
  }
  let out = kept.join(' | ').replace(/\s*#+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  out = out.replace(/^[\s|]+|[\s|]+$/g, '').trim();
  if (!out) {
    out = parts.map(p => p.replace(/#[^\s#|]*/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ').trim();
  }
  return out || raw;
}

/* ---------- روابط عربية للسلاسل ---------- */
function arabicSlug(title) {
  let s = String(title || '')
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (s.length > 70) {
    let cut = s.slice(0, 70);
    const d = cut.lastIndexOf('-');
    if (d > 30) cut = cut.slice(0, d);
    s = cut.replace(/-+$/g, '');
  }
  return s;
}
function oldSlugOfPid(pid) {
  let s = String(pid).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'series';
}

/* ---------------- الحلقات ---------------- */
const EP_CACHE = {};
function episodesFor(sid) {
  if (EP_CACHE[sid]) return EP_CACHE[sid];
  const m = MANIFEST[sid];
  let acc = [];
  if (m && m.f) {
    for (const f of m.f) {
      const p = path.join(ROOT, f);
      if (!fs.existsSync(p)) continue;
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      acc = acc.concat((j.d && j.d[sid]) || []);
    }
  }
  const byPid = {}, order = [];
  acc.forEach(s => {
    if (!byPid[s.p]) { byPid[s.p] = { t: s.t, g: s.g, p: s.p, n: 0, e: [] }; order.push(s.p); }
    byPid[s.p].e = byPid[s.p].e.concat(s.e || []);
    byPid[s.p].n += (s.n || (s.e || []).length);
  });
  const out = {};
  order.forEach(p => { out[p] = byPid[p]; });
  EP_CACHE[sid] = out;
  return out;
}

/* ---------- تنظيف ملفات e*.json نفسها ---------- */
function cleanDataFiles() {
  const files = fs.readdirSync(ROOT).filter(f => /^e\d+\.json$/.test(f));
  let changed = 0, total = 0;
  for (const f of files) {
    const p = path.join(ROOT, f);
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    let dirty = false;
    for (const sid of Object.keys(j.d || {})) {
      const sh = SHEIKH_BY_ID[sid];
      const name = sh ? sh.name : '';
      for (const s of j.d[sid]) {
        for (const e of (s.e || [])) {
          if (!e || typeof e[1] !== 'string') continue;
          total++;
          const c = cleanTitle(e[1], name);
          if (c !== e[1]) { e[1] = c; dirty = true; changed++; }
        }
      }
    }
    if (dirty) fs.writeFileSync(p, JSON.stringify(j));
  }
  console.log('عناوين اتنضفت: ' + changed + ' من ' + total);
}
cleanDataFiles();

/* ---------- كتب مرجعية ---------- */
const BOOKS_PATH = path.join(ROOT, 'books.json');
const BOOKS = fs.existsSync(BOOKS_PATH) ? (JSON.parse(fs.readFileSync(BOOKS_PATH, 'utf8')).items || []) : [];
function booksFor(sectionId) { return BOOKS.filter(b => (b.sections || []).indexOf(sectionId) > -1); }

/* ---------- فحص سلامة سكربتات index.html قبل النشر ---------- */
(function checkInlineScripts() {
  const blocks = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  let bad = 0;
  blocks.forEach((code, i) => {
    try { new Function(code); } catch (e) { bad++; console.log('خطأ في سكربت index.html #' + i + ': ' + e.message); }
  });
  if (!bad) console.log('سكربتات index.html سليمة (' + blocks.length + ')');
})();

/* ---------------- الأقسام ---------------- */
const SEC_DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'sections.json'), 'utf8'));
const SECS = SEC_DATA.sections.filter(s => !s.hidden);
// عدّاد عناوين السلاسل لكل شيخ عشان نمنع تكرار <title>
const TITLE_COUNTS = {};
SHEIKHS.forEach(sh => {
  Object.keys(sh.groups || {}).forEach(g => {
    (sh.groups[g] || []).forEach(([t]) => {
      const k = sh.id + '|' + t;
      TITLE_COUNTS[k] = (TITLE_COUNTS[k] || 0) + 1;
    });
  });
});
const TITLE_SEEN = {};
const SEC_BY_ID = {};
SECS.forEach(s => { SEC_BY_ID[s.id] = s; });
const SHEIKH_SECS = SEC_DATA.sheikhs;
function secsOf(sid) { return (SHEIKH_SECS[sid] || []).filter(id => SEC_BY_ID[id]); }
function secChipsHtml(sid, plain) {
  const ids = secsOf(sid);
  if (!ids.length) return '';
  return '<div class="secrow">' + ids.map(id => plain
    ? '<span class="secchip">' + esc(SEC_BY_ID[id].name) + '</span>'
    : '<a class="secchip" href="/section/' + id + '/">' + esc(SEC_BY_ID[id].name) + '</a>').join('') + '</div>';
}

/* ---------------- صفحة كتب مرجعية ---------------- */
function booksPage() {
  const url = SITE + '/books/';
  const title = 'موسوعة الشيوخ — كتب مرجعية';
  const desc = 'كتب مرجعية في التفسير والسيرة والفقه وعلوم القرآن، بلينك صفحة الناشر مباشرةً — الموقع مفيش فيه أي ملف مرفوع.';
  let body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a><a class="crumb" href="/sections/">الأقسام</a></div>\n';
  body += '<h3 class="sec">كتب مرجعية (' + num(BOOKS.length) + ')</h3>\n';
  body += '<p class="secsum">' + esc('الكتب هنا للتعريف فقط، وكل بطاقة بتوصل لصفحة الكتاب عند ناشره — مفيش أي نسخة مرفوعة على الموقع.') + '</p>\n';
  body += '<div class="grid">\n';
  for (const b of BOOKS) {
    body += '<a class="sheikh" href="' + esc(b.url) + '" target="_blank" rel="noopener">'
      + '<div class="avatar" style="background:linear-gradient(135deg,#7c2d12,#3b0a06)">' + esc(b.title.charAt(0)) + '</div>'
      + '<div class="info"><h4>' + esc(b.title) + '</h4>'
      + '<div class="tag">' + esc(b.author) + ' — ' + esc(b.publisher) + '</div>'
      + '<div class="bio">' + esc(b.bio) + '</div></div></a>\n';
  }
  body += '</div>\n';
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description: desc, url: url, inLanguage: 'ar' },
    breadcrumbs([['الرئيسية', '/'], ['كتب مرجعية', '/books/']])];
  return shell({ title, desc, canonical: url, body, ld, active: '' });
}

/* ---------------- آخر الإضافات ---------------- */
const ADD_PATH = path.join(ROOT, 'additions.json');
let ADDITIONS = { updated: TODAY, order: 0, series: {} };
if (fs.existsSync(ADD_PATH)) {
  try { ADDITIONS = JSON.parse(fs.readFileSync(ADD_PATH, 'utf8')); } catch (e) { /* ملف جديد */ }
}
if (!ADDITIONS.series) ADDITIONS.series = {};
if (!ADDITIONS.order) ADDITIONS.order = 0;

/* ---------------- فهرسة السلاسل ---------------- */
const SERIES = [];
const USED_SLUGS = new Set();
for (const sh of SHEIKHS) {
  sh._series = [];
  sh._eps = 0;
  const eps = episodesFor(sh.id);
  for (const g of Object.keys(sh.groups || {})) {
    for (const it of sh.groups[g]) {
      const title = it[0], pid = it[1];
      const base = arabicSlug(title) || 'series';
      let slug = base;
      if (USED_SLUGS.has(slug)) slug = base + '-' + sh.id;
      let k = 2;
      while (USED_SLUGS.has(slug)) slug = base + '-' + sh.id + '-' + (k++);
      USED_SLUGS.add(slug);
      const ep = eps[pid] || null;
      const rawEps = ep ? (ep.e || []) : [];
      const episodes = rawEps.map(e => [e[0], cleanTitle(e[1], sh.name), e[2] || '', e[3] || '']);
      if (!ADDITIONS.series[pid]) {
        ADDITIONS.order++;
        ADDITIONS.series[pid] = { added: TODAY, order: ADDITIONS.order };
      }
      const item = {
        sid: sh.id, sname: sh.name, g: g, title: title, pid: pid,
        slug: slug, slugEnc: encodeURIComponent(slug), oldSlug: oldSlugOfPid(pid),
        epCount: episodes.length, episodes: episodes,
        added: ADDITIONS.series[pid].added, order: ADDITIONS.series[pid].order
      };
      sh._series.push(item);
      sh._eps += item.epCount;
      SERIES.push(item);
    }
  }
}
ADDITIONS.updated = TODAY;
fs.writeFileSync(ADD_PATH, JSON.stringify(ADDITIONS));

/* ---------------- ستايل الموقع نفسه ---------------- */
const styles = [...indexHtml.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const extraCss = `
/* ---- صفحات ثابتة (مولّدة) ---- */
a.row{text-decoration:none}
.staticwrap{max-width:1000px}
.sheikhhead .lat{font-size:.8rem}
a.ep{text-decoration:none}
a.ep:hover{background:var(--card2)}
.crumbbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px}
a.sheikh{text-decoration:none}
.secsum{font-size:.95rem;font-weight:700;color:#2c4655;margin:0 0 6px}
.sharelinks{display:flex;flex-wrap:wrap;gap:9px;justify-content:center;margin:26px 0 4px}
`;
// بصمة إصدار لملفات البيانات عشان المتصفح ما يفضلش على نسخة قديمة
try {
  const dHash = require('crypto').createHash('md5')
    .update(fs.readFileSync(path.join(ROOT, 'sheikhs-data.js')))
    .update(fs.readFileSync(path.join(ROOT, 'sections.json')))
    .digest('hex').slice(0, 8);
  const idxPath = path.join(ROOT, 'index.html');
  let idx = fs.readFileSync(idxPath, 'utf8');
  const before = idx;
  idx = idx.replace(/sheikhs-data\.js\?v=[^"']*/g, 'sheikhs-data.js?v=' + dHash)
           .replace(/sections-data\.js\?v=[^"']*/g, 'sections-data.js?v=' + dHash);
  if (idx !== before) fs.writeFileSync(idxPath, idx);
} catch (e) { console.log('تحذير: تعذر تحديث بصمة البيانات', e.message); }

fs.writeFileSync(path.join(ROOT, 'site.css'),
  styles.replace(/url\("cairo-ar\.woff2"\)/g, 'url("/cairo-ar.woff2")') + extraCss);

/* ---------------- أجزاء الصفحة ---------------- */
const LOGO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 15.2A9 9 0 1 1 8.8 3.5a7.2 7.2 0 0 0 11.7 11.7z" fill="#fff" stroke="none"/><circle cx="17.6" cy="7.4" r="1.3" fill="#ffd166" stroke="none"/></svg>';
const PLAY_SVG = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
const AUDIO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const YT_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M23 12s0-3.9-.5-5.7a3 3 0 0 0-2.1-2.1C18.6 3.7 12 3.7 12 3.7s-6.6 0-8.4.5A3 3 0 0 0 1.5 6.3C1 8.1 1 12 1 12s0 3.9.5 5.7a3 3 0 0 0 2.1 2.1c1.8.5 8.4.5 8.4.5s6.6 0 8.4-.5a3 3 0 0 0 2.1-2.1C23 15.9 23 12 23 12zM9.8 15.6V8.4l6.2 3.6-6.2 3.6z"/></svg>';

const NAV = [['/', 'home', 'الرئيسية'], ['/sections/', 'sections', 'الأقسام'], ['/#/sheikhs', 'sheikhs', 'الشيوخ'],
  ['/#/lessons', 'lessons', 'الدروس'], ['/#/texts', 'texts', 'المتون'], ['/#/tools', 'tools', 'أدوات']];

function headerHtml(active) {
  const nav = NAV.map(([href, k, label]) =>
    '<a href="' + href + '"' + (active === k ? ' class="on"' : '') + '>' + label + '</a>').join('');
  return '<header class="top">\n  <div class="wrap">\n    <div class="top-in">\n'
    + '      <a href="/" class="logo" aria-label="الرئيسية">' + LOGO_SVG + '</a>\n'
    + '      <a class="brand" href="/" aria-label="الرئيسية"><h1>موسوعة الشيوخ</h1><p>الخطب والدروس والسلاسل من القنوات الرسمية</p></a>\n'
    + '      <a class="iconbtn" id="dlBtn" href="https://shuyukh-forms.samisaleh875.workers.dev/api/dl" aria-label="تحميل التطبيق" title="تحميل التطبيق"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5a1.2 1.2 0 0 1 1.2 1.2v8.1l2.6-2.6a1.2 1.2 0 0 1 1.7 1.7l-4.6 4.6a1.2 1.2 0 0 1-1.7 0L6.5 10.9a1.2 1.2 0 0 1 1.7-1.7l2.6 2.6V3.7A1.2 1.2 0 0 1 12 2.5zM4.5 18.2a1.2 1.2 0 0 1 1.2 1.2v.6h12.6v-.6a1.2 1.2 0 0 1 2.4 0v1.2a1.8 1.8 0 0 1-1.8 1.8H5.1a1.8 1.8 0 0 1-1.8-1.8v-1.2a1.2 1.2 0 0 1 1.2-1.2z"/></svg></a>\n'
    + '    </div>\n    <nav class="navrow">' + nav + '</nav>\n  </div>\n</header>\n';
}

function footerHtml() {
  return '<footer>\n'
    + '  <a class="appdl" href="https://shuyukh-forms.samisaleh875.workers.dev/api/dl"><svg viewBox="0 0 24 24"><path d="M12 3v10.5l3.5-3.5 1.4 1.4L12 16.3l-4.9-4.9 1.4-1.4L12 13.5V3zM5 19h14v2H5z"/></svg> تحميل التطبيق</a>\n'
    + '  <div class="counters"><span>👁 <b id="c-visits-v2">—</b> <span>زائر</span></span><span>⬇ <b id="c-installs">—</b> <span>تحميل</span></span></div>\n'
    + '  <div class="footlinks"><a href="/sheikh/">فهرس الشيوخ</a><a href="https://rawabti.pages.dev/" target="_blank" rel="noopener">كل روابطي</a><a href="/privacy/">سياسة الخصوصية</a><a href="/terms/">الشروط والأحكام</a><a href="/contact/">اتصل بنا</a><a href="mailto:samisaleh875@gmail.com">samisaleh875@gmail.com</a></div>\n'
    + '  <div class="footnote">موسوعة الشيوخ — صدقة جارية • جميع المواد تُعرض من قنوات أصحابها الرسمية</div>\n'
    + '  <div class="footnote" id="foot-rights">المحتوى من القنوات الرسمية على يوتيوب والحقوق لأصحابها، والموقع مجاني وبلا إعلانات.</div>\n'
    + '  <div class="footcopy">© 2026 سامي صالح — جميع الحقوق محفوظة</div>\n'
    + '</footer>\n';
}

function countersScript() {
  return '<script>(function(){fetch("' + WORKER + '/api/counter",{cache:"no-store"}).then(function(r){return r.json();})'
    + '.then(function(d){var v=document.getElementById("c-visits-v2");if(v&&d&&typeof d.total==="number")v.textContent=d.total;})'
    + '.catch(function(){});'
    + 'fetch("' + WORKER + '/api/dlc",{cache:"no-store"}).then(function(r){return r.json();})'
    + '.then(function(d){var i=document.getElementById("c-installs");if(i&&d&&typeof d.total==="number")i.textContent=d.total;})'
    + '.catch(function(){});})();</script>\n';
}
function shell(opts) {
  const ld = (opts.ld || []).filter(Boolean)
    .map(o => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>').join('\n');
  return '<!DOCTYPE html>\n<html lang="ar" dir="rtl" data-theme="light">\n<head>\n'
    + '<script>/* GHMIRROR */if(/\.github\.io$/i.test(location.hostname)){location.replace("https://shuyukh.pages.dev"+(location.pathname.replace(/^\\/shuyukh/,"")||"/")+location.search+location.hash);}</script>\n'
    + '<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
    + '<title>' + esc(opts.title) + '</title>\n'
    + '<meta name="description" content="' + esc(opts.desc) + '">\n'
    + '<link rel="canonical" href="' + esc(opts.canonical) + '">\n'
    + '<meta name="theme-color" content="#0f766e">\n'
    + '<meta name="robots" content="' + (opts.robots || 'index,follow') + '">\n'
    + '<meta property="og:type" content="' + (opts.ogType || 'website') + '">\n'
    + '<meta property="og:site_name" content="موسوعة الشيوخ">\n'
    + '<meta property="og:locale" content="ar_AR">\n'
    + '<meta property="og:title" content="' + esc(opts.title) + '">\n'
    + '<meta property="og:description" content="' + esc(opts.desc) + '">\n'
    + '<meta property="og:url" content="' + esc(opts.canonical) + '">\n'
    + '<meta property="og:image" content="' + SITE + '/og.png">\n'
    + '<meta name="twitter:card" content="summary_large_image">\n'
    + '<meta name="twitter:title" content="' + esc(opts.title) + '">\n'
    + '<meta name="twitter:description" content="' + esc(opts.desc) + '">\n'
    + '<meta name="twitter:image" content="' + SITE + '/og.png">\n'
    + '<link rel="manifest" href="/manifest.webmanifest">\n'
    + '<link rel="icon" href="/icon.svg" type="image/svg+xml">\n'
    + '<link rel="apple-touch-icon" href="/icon.svg">\n'
    + '<link rel="stylesheet" href="/site.css">\n'
    + ld + '\n'
    + '</head>\n<body>\n'
    + headerHtml(opts.active)
    + '<main class="wrap staticwrap">\n' + opts.body + '\n'
    + (opts.noShare ? '' : '<div class="sharelinks"><a class="btn" href="/suggest/">اقترح شيخ</a><a class="btn" href="/report/">بلّغ عن لينك مكسور</a><a class="btn" href="/latest/">آخر الإضافات</a><a class="btn" href="/sections/">الأقسام</a></div>\n')
    + '</main>\n'
    + footerHtml()
    + '<script defer src="/sami-a11y.js?v=2.3"></script>\n'
    + countersScript()
    + '</body>\n</html>\n';
}

function avatarLetter(name) {
  return name.replace(/^(الشيخ|د\.|الدكتور|فضيلة)\s*/, '').charAt(0);
}
function avatarHtml(sh) {
  return '<div class="avatar" style="background:' + esc(sh.grad) + '">' + esc(avatarLetter(sh.name)) + '</div>';
}
function seriesRow(s) {
  return '<a class="row" href="/series/' + s.slugEnc + '/">'
    + '<div class="play">' + PLAY_SVG + '</div>'
    + '<div class="t"><b>' + esc(s.title) + '</b><small>' + (s.epCount ? pl(s.epCount) : 'قائمة التشغيل على القناة') + '</small></div>'
    + '</a>';
}
function cardState(sh) {
  if (sh.kind === 'alim') return (sh.era ? sh.era + ' · ' : '') + 'ترجمة فقط';
  if (sh._series.length) return sl(sh._series.length) + ' • ' + pl(sh._eps);
  if (sh.ch) return 'دروسه على قناته الرسمية — لسه بنفهرس سلاسله';
  return 'ترجمة فقط — مفيش له دروس على يوتيوب';
}
function sheikhCard(sh) {
  return '<a class="sheikh" href="/sheikh/' + sh.id + '/">' + avatarHtml(sh)
    + '<div class="info"><h4>' + esc(sh.name) + '</h4>'
    + (sh.tag ? '<div class="tag">' + esc(sh.tag) + '</div>' : '')
    + secChipsHtml(sh.id, true)
    + '<div class="cnt">' + esc(cardState(sh)) + '</div>'
    + (sh.bio ? '<div class="bio">' + esc(sh.bio) + '</div>' : '')
    + '</div></a>';
}
function secAvatar(sec) {
  const PALETTE = ['linear-gradient(135deg,#0f766e,#0b1520)', 'linear-gradient(135deg,#1e3a8a,#0f172a)',
    'linear-gradient(135deg,#92400e,#451a03)', 'linear-gradient(135deg,#4c1d95,#1e1b4b)',
    'linear-gradient(135deg,#065f46,#052e26)', 'linear-gradient(135deg,#7c2d12,#3b0a06)',
    'linear-gradient(135deg,#155e75,#082f49)', 'linear-gradient(135deg,#3f6212,#1a2e05)',
    'linear-gradient(135deg,#831843,#3b0716)', 'linear-gradient(135deg,#3730a3,#1e1b4b)',
    'linear-gradient(135deg,#134e4a,#062925)'];
  const idx = Math.max(0, SECS.findIndex(x => x.id === sec.id));
  const letter = sec.name.replace(/^ال/, '').charAt(0);
  return '<div class="avatar" style="background:' + PALETTE[idx % PALETTE.length] + '">' + esc(letter) + '</div>';
}
function breadcrumbs(items) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it[0], item: SITE + it[1] }))
  };
}
const RIGHTS = 'الموسوعة لا تستضيف ولا تعيد رفع أي مادة مرئية أو مسموعة. كل المشغلات تعرض المحتوى مباشرة من القنوات الرسمية لأصحابه على يوتيوب، والحقوق تعود لهم. الموسوعة مجانية وبلا إعلانات.';

/* ---------------- صفحة شيخ ---------------- */
function sheikhPage(sh) {
  const url = SITE + '/sheikh/' + sh.id + '/';
  const title = 'موسوعة الشيوخ — ' + sh.name;
  const desc = (sh.bio || '').slice(0, 140) + (sh.bio && sh.bio.length > 140 ? '…' : '')
    + (sh.kind === 'alim'
      ? ' — بطاقة عالم موثقة في موسوعة الشيوخ: التخصص والبلد والزمن وأهم الأعمال ومصادرها.'
      : ' سلاسل وخطب ' + sh.name + ' من قناته الرسمية على يوتيوب: ' + sl(sh._series.length) + ' و' + pl(sh._eps) + '.');

  let body = '<div class="crumbbar"><a class="crumb" href="/sheikh/">→ كل الشيوخ</a>'
    + (secsOf(sh.id)[0] ? '<a class="crumb" href="/section/' + secsOf(sh.id)[0] + '/">→ ' + esc(SEC_BY_ID[secsOf(sh.id)[0]].name) + '</a>' : '')
    + '</div>\n';
  body += '<section class="sheikhhead">\n';
  body += '  <div class="top">' + avatarHtml(sh) + '<div><h2>' + esc(sh.name) + '</h2>'
    + (sh.tag ? '<div class="tag">' + esc(sh.tag) + '</div>' : '') + secChipsHtml(sh.id) + '</div></div>\n';
  if (sh.kind !== 'alim') {
    body += '  <div class="shstats">'
      + '<div class="cs"><b>' + num(sh._series.length) + '</b><span>سلسلة</span></div>'
      + '<div class="cs"><b>' + num(sh._eps) + '</b><span>حلقة</span></div>'
      + '<div class="cs"><b>' + num(Object.keys(sh.groups || {}).length) + '</b><span>مجموعة</span></div>'
      + '</div>\n';
  }
  if (sh.bio) body += '  <div class="bio">' + esc(sh.bio) + '</div>\n';
  if (!sh._series.length) {
    body += sh.ch
      ? '  <div class="note" style="background:#ecfdf5;border:1px solid #99f6e4;border-radius:12px;padding:12px 14px;margin:10px 0"><b>الدروس لسه مش مفهرسة هنا.</b> الشيخ عنده قناة رسمية على يوتيوب وفيها دروسه، لكن سلاسلها لسه ما اتضافتش للموسوعة. تقدر تتابعها من زرار «القناة الرسمية» تحت.</div>\n'
      : '  <div class="note" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin:10px 0"><b>ترجمة فقط.</b> دي صفحة تعريف بعَلَم من أعلام المسلمين، مفيش له دروس صوتية أو مرئية على يوتيوب، فالصفحة فيها نبذة ومصدرها بس.</div>\n';
  }

  if (Array.isArray(sh.facts) && sh.facts.length) {
    body += '  <div class="facts"><h4>' + (sh.kind === 'alim' ? 'بطاقة العالم' : 'بطاقة الشيخ') + '</h4><ul>';
    for (const f of sh.facts) {
      body += '<li><span>' + esc(f[0]) + '</span> ' + (f[2]
        ? '<a class="bsrc" href="' + esc(f[2]) + '" target="_blank" rel="noopener">' + esc(/wikipedia\.org/.test(f[2]) ? 'ويكيبيديا — مصدر عام' : f[1]) + '</a>'
        : '<b>' + esc(f[1]) + '</b>') + '</li>';
    }
    body += '</ul></div>\n';
  }
  body += '  <div class="links">'
    + (sh.ch ? '<a class="btn primary" href="' + esc(sh.ch) + '" target="_blank" rel="noopener">' + YT_SVG + ' القناة الرسمية</a>' : '')
    + '<a class="btn" href="/#/sheikh/' + encodeURIComponent(sh.id) + '">صفحة الشيخ التفاعلية</a>'
    + '<a class="btn" href="/sheikh/">كل الشيوخ</a>'
    + '</div>\n';
  body += '</section>\n';

  if (sh.kind !== 'alim') body += '<h3 class="sec">السلاسل والدروس (' + num(sh._series.length) + ')</h3>\n';
  for (const g of Object.keys(sh.groups || {})) {
    const list = sh._series.filter(s => s.g === g);
    if (!list.length) continue;
    body += '<div class="group"><h4>' + esc(g) + ' <span class="n">(' + num(list.length) + ')</span></h4>\n<div class="rows">\n';
    for (const s of list) body += seriesRow(s) + '\n';
    body += '</div></div>\n';
  }

  body += '<div class="note">الشيخ: <b>' + esc(sh.name) + '</b>' + (sh.tag ? ' • التخصص: ' + esc(sh.tag) : '')
    + '<br>' + esc(RIGHTS) + '</div>\n';
  body += '<div class="links"><a class="btn" href="/">→ الرئيسية</a><a class="btn" href="/sheikh/">→ كل الشيوخ</a>'
    + '<a class="btn" href="/suggest/">اقترح شيخ</a><a class="btn" href="/report/">بلّغ عن لينك مكسور</a></div>\n';

  const ld = [{
    '@context': 'https://schema.org', '@type': 'Person',
    name: sh.name, alternateName: sh.name.replace(/^(الشيخ|د\.|الدكتور|فضيلة)\s*/, ''),
    description: sh.bio || '', url: url, jobTitle: sh.tag || 'داعية',
    sameAs: sh.ch ? [sh.ch] : undefined, mainEntityOfPage: url
  }, breadcrumbs([['الرئيسية', '/'], ['كل الشيوخ', '/sheikh/'], [sh.name, '/sheikh/' + sh.id + '/']])];

  return shell({ title, desc, canonical: url, body, ld, active: 'sheikhs', ogType: 'profile' });
}

/* ---------------- صفحة سلسلة ---------------- */
function seriesPage(s, sh) {
  const url = SITE + '/series/' + s.slugEnc + '/';
  let titleBase = s.title;
  const tkey = sh.id + '|' + s.title;
  if ((TITLE_COUNTS[tkey] || 0) > 1) {
    const n = (TITLE_SEEN[tkey] = (TITLE_SEEN[tkey] || 0) + 1);
    titleBase = s.title + ' (' + (s.g ? s.g + ' ' : '') + n + ')';
  }
  const title = 'موسوعة الشيوخ — ' + titleBase + ' — ' + sh.name;
  const isIw = /^(iw:|UC:)/.test(String(s.pid)); // iw: تسجيلات إسلام ويب، UC: سلسلة مبنية من قناة (مفيش قائمة تشغيل)
  const desc = s.title + ' — ' + sh.name + (s.g ? ' (' + s.g + ')' : '') + ': ' + pl(s.epCount)
    + (isIw ? ' من تسجيلات إسلام ويب الصوتية، مجانية وبلا إعلانات.'
      : ' تُعرض من قناة الشيخ الرسمية على يوتيوب، مجانية وبلا إعلانات.');
  const playlistUrl = isIw ? (sh.ch || SITE + '/sheikh/' + sh.id + '/') : 'https://www.youtube.com/playlist?list=' + s.pid;

  let body = '<div class="crumbbar"><a class="crumb" href="/sheikh/' + sh.id + '/">→ ' + esc(sh.name) + '</a>'
    + '<a class="crumb" href="/sheikh/">كل الشيوخ</a></div>\n';
  body += '<h3 class="sec">' + esc(s.title) + '</h3>\n';
  body += '<div class="links">'
    + '<a class="btn primary" href="' + esc(playlistUrl) + '" target="_blank" rel="noopener">' + (isIw ? AUDIO_SVG + ' المصدر على إسلام ويب' : YT_SVG + ' شاهد السلسلة على يوتيوب') + '</a>'
    + '<a class="btn" href="/#/series/' + encodeURIComponent(s.sid) + '/' + encodeURIComponent(s.pid) + '">المشغّل على الموقع</a>'
    + '<a class="btn" href="/sheikh/' + sh.id + '/">كل سلاسل ' + esc(sh.name) + '</a>'
    + '</div>\n';
  body += '<div class="note">الشيخ: <b><a href="/sheikh/' + sh.id + '/">' + esc(sh.name) + '</a></b>'
    + (s.g ? ' • المجموعة: ' + esc(s.g) : '') + ' • ' + pl(s.epCount) + '<br>'
    + (isIw ? esc('تسجيلات صوتية منشورة على إسلام ويب، والحقوق لأصحابها. الموسوعة لا تستضيف أي مادة، وهي مجانية وبلا إعلانات.')
      : esc(RIGHTS)) + '</div>\n';
  if (secsOf(sh.id).length) {
    body += '<div class="secsum">أقسام الشيخ: ' + secsOf(sh.id).map(id =>
      '<a class="secchip" href="/section/' + id + '/">' + esc(SEC_BY_ID[id].name) + '</a>').join(' ') + '</div>\n';
  }

  body += '<h4 class="ephead">الحلقات <span>(' + num(s.epCount) + ')</span></h4>\n';
  body += '<div class="eplist">\n';
  s.episodes.forEach((e, i) => {
    const vid = e[0], et = e[1] || '', dur = e[2] || '', aud = e[3] || '';
    const href = aud ? aud : ('https://www.youtube.com/watch?v=' + encodeURIComponent(vid));
    body += '<a class="ep" href="' + esc(href) + '" target="_blank" rel="noopener">'
      + '<span class="epi">' + num(i + 1) + '</span>'
      + '<span class="ept2">' + esc(et) + '</span>'
      + '<span class="epd">' + esc(dur || (aud ? 'صوت' : '')) + '</span></a>\n';
  });
  if (!s.episodes.length) body += '<div class="note">قائمة الحلقات متاحة على القناة الرسمية.</div>\n';
  body += '</div>\n';

  const others = sh._series.filter(x => x.pid !== s.pid).slice(0, 6);
  if (others.length) {
    body += '<h3 class="sec">سلاسل أخرى لنفس الشيخ</h3>\n<div class="rows">\n';
    for (const o of others) body += seriesRow(o) + '\n';
    body += '</div>\n';
  }

  const ld = [{
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: s.title, description: desc, url: url, inLanguage: 'ar',
    isPartOf: { '@type': 'WebSite', name: 'موسوعة الشيوخ', url: SITE + '/' },
    about: { '@type': 'Person', name: sh.name, url: SITE + '/sheikh/' + sh.id + '/' },
    mainEntity: {
      '@type': 'ItemList', numberOfItems: s.epCount,
      itemListElement: s.episodes.slice(0, 20).map((e, i) => ({
        '@type': 'ListItem', position: i + 1, name: e[1] || ('الحلقة ' + (i + 1)),
        url: e[3] || ('https://www.youtube.com/watch?v=' + e[0])
      }))
    }
  }, breadcrumbs([['الرئيسية', '/'], ['كل الشيوخ', '/sheikh/'], [sh.name, '/sheikh/' + sh.id + '/'], [s.title, '/series/' + s.slugEnc + '/']])];

  return shell({ title, desc, canonical: url, body, ld, active: '', ogType: 'article' });
}

/* ---------------- فهرس الشيوخ ---------------- */
function sheikhIndexPage() {
  const url = SITE + '/sheikh/';
  const title = 'موسوعة الشيوخ — كل الشيوخ (' + num(SHEIKHS.length) + ')';
  const desc = 'فهرس كل شيوخ ودعاة الموسوعة (' + num(SHEIKHS.length) + ' شيخًا): ' + num(SERIES.length)
    + ' سلسلة و' + num(SHEIKHS.reduce((a, s) => a + s._eps, 0)) + ' حلقة، تُعرض من قنواتهم الرسمية على يوتيوب، مجانية وبلا إعلانات.';
  let body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a><a class="crumb" href="/sections/">→ الأقسام</a></div>\n';
  body += '<h3 class="sec">كل الشيوخ (' + num(SHEIKHS.length) + ')</h3>\n';
  body += '<div class="grid">\n';
  for (const sh of SHEIKHS) body += sheikhCard(sh) + '\n';
  body += '</div>\n';
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description: desc, url: url, inLanguage: 'ar' },
    breadcrumbs([['الرئيسية', '/'], ['كل الشيوخ', '/sheikh/']])];
  return shell({ title, desc, canonical: url, body, ld, active: 'sheikhs' });
}

/* ---------------- الأقسام ---------------- */
function sectionStats(id) {
  const list = SHEIKHS.filter(sh => secsOf(sh.id).indexOf(id) > -1);
  const series = list.reduce((a, sh) => a + sh._series.length, 0);
  const eps = list.reduce((a, sh) => a + sh._eps, 0);
  return { sheikhs: list, series: series, eps: eps };
}
function sectionsIndexPage() {
  const url = SITE + '/sections/';
  const title = 'موسوعة الشيوخ — أقسام الموسوعة';
  const desc = 'أقسام موسوعة الشيوخ: ' + SECS.map(s => s.name).join('، ') + '. كل قسم فيه شيوخه وسلاسله من القنوات الرسمية، مجانًا وبلا إعلانات.';
  let body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a><a class="crumb" href="/sheikh/">كل الشيوخ</a></div>\n';
  body += '<h3 class="sec">أقسام الموسوعة (' + num(SECS.length) + ')</h3>\n';
  body += '<div class="grid">\n';
  for (const sec of SECS) {
    const st = sectionStats(sec.id);
    body += '<a class="sheikh" href="/section/' + sec.id + '/">'
      + secAvatar(sec)
      + '<div class="info"><h4>' + esc(sec.name) + '</h4>'
      + '<div class="tag">' + num(st.sheikhs.length) + ' شيخًا • ' + num(st.series) + ' سلسلة</div>'
      + '<div class="bio">' + esc(sec.desc) + '</div></div></a>\n';
  }
  body += '</div>\n';
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description: desc, url: url, inLanguage: 'ar' },
    breadcrumbs([['الرئيسية', '/'], ['الأقسام', '/sections/']])];
  return shell({ title, desc, canonical: url, body, ld, active: 'sections' });
}
function sectionPage(sec) {
  const url = SITE + '/section/' + sec.id + '/';
  const st = sectionStats(sec.id);
  const title = 'موسوعة الشيوخ — قسم ' + sec.name;
  const onlyAlim = st.series === 0;
  const desc = onlyAlim
    ? 'قسم ' + sec.name + ' في موسوعة الشيوخ: ' + sec.desc + '. ' + num(st.sheikhs.length)
      + ' عالمًا موثقًا ببطاقات فيها التخصص والبلد والزمن وأهم الأعمال ومصادرها، مجانًا وبلا إعلانات.'
    : 'قسم ' + sec.name + ' في موسوعة الشيوخ: ' + sec.desc + '. '
      + num(st.sheikhs.length) + ' شيخًا و' + num(st.series) + ' سلسلة و' + num(st.eps) + ' حلقة من القنوات الرسمية، مجانًا وبلا إعلانات.';
  let body = '<div class="crumbbar"><a class="crumb" href="/sections/">→ كل الأقسام</a><a class="crumb" href="/sheikh/">كل الشيوخ</a></div>\n';
  body += '<h3 class="sec">' + esc(sec.name) + '</h3>\n';
  body += '<p class="secsum">' + esc(sec.desc) + '</p>\n';
  body += '<div class="shstats">'
    + '<div class="cs"><b>' + num(st.sheikhs.length) + '</b><span>' + (onlyAlim ? 'عالم' : 'شيخ') + '</span></div>'
    + (onlyAlim ? '' : '<div class="cs"><b>' + num(st.series) + '</b><span>سلسلة</span></div>'
      + '<div class="cs"><b>' + num(st.eps) + '</b><span>حلقة</span></div>')
    + '</div>\n';
  body += '<h3 class="sec">' + (onlyAlim ? 'علماء القسم' : 'شيوخ القسم') + '</h3>\n<div class="grid">\n';
  for (const sh of st.sheikhs) body += sheikhCard(sh) + '\n';
  body += '</div>\n';
  if (!onlyAlim) {
    body += '<h3 class="sec">سلاسل القسم (' + num(st.series) + ')</h3>\n';
    for (const sh of st.sheikhs) {
      body += '<div class="group"><h4><a href="/sheikh/' + sh.id + '/">' + esc(sh.name) + '</a> <span class="n">(' + num(sh._series.length) + ')</span></h4>\n<div class="rows">\n';
      for (const s of sh._series) body += seriesRow(s) + '\n';
      body += '</div></div>\n';
    }
  }
  const bks = booksFor(sec.id);
  if (bks.length) {
    body += '<h3 class="sec">كتب مرجعية في القسم</h3>\n<div class="rows">\n';
    for (const b of bks) {
      body += '<a class="row" href="' + esc(b.url) + '" target="_blank" rel="noopener"><div class="play">📖</div>'
        + '<div class="t"><b>' + esc(b.title) + '</b><small>' + esc(b.author) + ' — ' + esc(b.publisher) + '</small></div></a>\n';
    }
    body += '</div>\n';
  }
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  const ld = [{
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: sec.name, description: desc, url: url, inLanguage: 'ar',
    mainEntity: {
      '@type': 'ItemList', numberOfItems: st.sheikhs.length,
      itemListElement: st.sheikhs.slice(0, 50).map((sh, i) => ({
        '@type': 'ListItem', position: i + 1, name: sh.name, url: SITE + '/sheikh/' + sh.id + '/'
      }))
    }
  }, breadcrumbs([['الرئيسية', '/'], ['الأقسام', '/sections/'], [sec.name, '/section/' + sec.id + '/']])];
  return shell({ title, desc, canonical: url, body, ld, active: 'sections' });
}

/* ---------------- آخر الإضافات ---------------- */
const LATEST = SERIES.slice().sort((a, b) => (b.added || '').localeCompare(a.added || '') || (b.order - a.order));
function latestPage() {
  const url = SITE + '/latest/';
  const items = LATEST.slice(0, 100);
  const title = 'موسوعة الشيوخ — آخر الإضافات';
  const desc = 'أحدث السلاسل المضافة لموسوعة الشيوخ (' + num(SERIES.length) + ' سلسلة إجمالًا)، من القنوات الرسمية لأصحابها، مجانًا وبلا إعلانات.';
  let body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a><a class="crumb" href="/sheikh/">كل الشيوخ</a></div>\n';
  body += '<h3 class="sec">آخر الإضافات</h3>\n';
  body += '<div class="rows">\n';
  for (const s of items) {
    body += '<a class="row" href="/series/' + s.slugEnc + '/">'
      + '<div class="play">' + PLAY_SVG + '</div>'
      + '<div class="t"><b>' + esc(s.title) + '</b><small>' + esc(s.sname) + ' • ' + (s.epCount ? pl(s.epCount) : '') + ' • ' + esc(s.added || '') + '</small></div>'
      + '</a>\n';
  }
  body += '</div>\n';
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description: desc, url: url, inLanguage: 'ar',
    mainEntity: { '@type': 'ItemList', numberOfItems: items.length,
      itemListElement: items.slice(0, 30).map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.title, url: SITE + '/series/' + s.slugEnc + '/' })) } },
  breadcrumbs([['الرئيسية', '/'], ['آخر الإضافات', '/latest/']])];
  return shell({ title, desc, canonical: url, body, ld, active: '' });
}

/* ---------------- فورمات ---------------- */
function formPage(cfg) {
  const url = SITE + cfg.path;
  const fields = cfg.fields.map(f => {
    const tag = f.type === 'textarea' ? 'textarea' : 'input';
    return '  <div class="row2"><label for="' + f.name + '">' + esc(f.label) + '</label>\n'
      + (tag === 'textarea'
        ? '<textarea id="' + f.name + '" name="' + f.name + '"' + (f.required ? ' required' : '') + ' placeholder="' + esc(f.ph || '') + '"></textarea>'
        : '<input id="' + f.name + '" name="' + f.name + '" type="' + (f.type || 'text') + '"' + (f.required ? ' required' : '') + ' placeholder="' + esc(f.ph || '') + '">')
      + (f.hint ? '<span class="hint">' + esc(f.hint) + '</span>' : '') + '</div>\n';
  }).join('');
  const js = '(function(){'
    + 'var W=' + JSON.stringify(WORKER + '/api/submit') + ';'
    + 'var f=document.getElementById("theform"),m=document.getElementById("formmsg"),b=document.getElementById("sendbtn");'
    + 'if(!f)return;'
    + 'f.addEventListener("submit",function(ev){ev.preventDefault();'
    + 'var g=function(n){var el=f.elements[n];return el?el.value:"";};'
    + 'var d={type:' + JSON.stringify(cfg.type) + ',name:g("sname"),url:g("surl"),message:g("smsg"),contact:g("scontact"),hp:g("shp")};'
    + 'b.disabled=true;m.className="formmsg";m.textContent="";'
    + 'fetch(W,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(d)})'
    + '.then(function(r){return r.json().then(function(j){return{s:r.status,j:j||{}};});})'
    + '.then(function(x){'
    + 'if(x.j.ok){f.reset();m.className="formmsg ok";m.textContent=' + JSON.stringify(cfg.thanks) + ';}'
    + 'else{m.className="formmsg err";m.textContent=(x.j.error==="message")?"الرسالة قصيرة جدًا — اكتب سطرين للتوضيح.":"ماحصلش إرسال، جرّب تاني بعد شوية.";}'
    + '}).catch(function(){m.className="formmsg err";m.textContent="ماحصلش إرسال — اتأكد من الاتصال وجرّب تاني.";})'
    + '.then(function(){b.disabled=false;});});})();';
  let body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a></div>\n';
  body += '<h3 class="sec">' + esc(cfg.title) + '</h3>\n';
  body += '<p class="secsum">' + esc(cfg.intro) + '</p>\n';
  body += '<form class="fform" id="theform" novalidate>\n' + fields
    + '  <div class="hp"><label for="shp">اتركه فاضي</label><input id="shp" name="shp" type="text" tabindex="-1" autocomplete="off"></div>\n'
    + '  <button id="sendbtn" type="submit">' + esc(cfg.button) + '</button>\n'
    + '  <div class="formmsg" id="formmsg" role="status" aria-live="polite"></div>\n'
    + '  <noscript><p class="hint" style="margin-top:10px">الفورم محتاج جافاسكريبت. تقدر كمان تبعت على samisaleh875@gmail.com</p></noscript>\n'
    + '</form>\n';
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  body += '<script>' + js + '</script>\n';
  return shell({ title: 'موسوعة الشيوخ — ' + cfg.title, desc: cfg.intro, canonical: url, body, ld: [], active: '', robots: 'index,follow', noShare: true });
}

/* ---------------- صفحة قراءة الرسايل (اختيارية) ---------------- */
function inboxPage() {
  const url = SITE + '/inbox/';
  const js = '(function(){'
    + 'var W=' + JSON.stringify(WORKER + '/api/list') + ';'
    + 'var box=document.getElementById("inbox"),form=document.getElementById("kf"),inp=document.getElementById("k"),err=document.getElementById("kerr");'
    + 'function esc(x){return String(x==null?"":x).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"}[c];});}'
    + 'function d(t){try{return new Date(t).toLocaleString("ar-EG",{dateStyle:"medium",timeStyle:"short"});}catch(e){return String(t);}}'
    + 'function load(k){'
    + 'fetch(W,{headers:{"x-inbox-key":k},cache:"no-store"}).then(function(r){return r.json().then(function(j){return{s:r.status,j:j||{}};});})'
    + '.then(function(x){'
    + 'if(x.s===404||!x.j.ok){if(err)err.textContent="المفتاح غلط.";try{localStorage.removeItem("sh_inbox_key");}catch(e){}if(form)form.style.display="";return;}'
    + 'try{localStorage.setItem("sh_inbox_key",k);}catch(e){}'
    + 'if(form)form.style.display="none";'
    + 'var c=document.getElementById("cnt");if(c)c.textContent=x.j.total;'
    + 'if(!x.j.items.length){box.innerHTML="<p>مفيش رسايل لحد الآن.</p>";return;}'
    + 'var h="";x.j.items.forEach(function(it){'
    + 'var t=it.type==="report"?"بلاغ لينك مكسور":"اقتراح شيخ";'
    + 'h+="<div class=inboxitem><div class=h><span>"+t+"</span><span>•</span><span>"+d(it.ts)+"</span>"+(it.name?"<span>• "+esc(it.name)+"</span>":"")+(it.contact?"<span>• "+esc(it.contact)+"</span>":"")+"</div>";'
    + 'h+="<div class=b>"+esc(it.message)+"</div>";'
    + 'if(it.url)h+="<div class=u>"+esc(it.url)+"</div>";'
    + 'h+="</div>";});'
    + 'box.innerHTML=h;'
    + '}).catch(function(){if(err)err.textContent="مش قادر أوصل للخدمة دلوقتي.";});'
    + '}'
    + 'if(form)form.addEventListener("submit",function(ev){ev.preventDefault();if(err)err.textContent="";load(inp.value.trim());});'
    + 'var saved="";try{saved=localStorage.getItem("sh_inbox_key")||"";}catch(e){}'
    + 'if(saved){if(form)form.style.display="none";load(saved);}'
    + '})();';
  const body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a></div>\n'
    + '<h3 class="sec">صندوق الرسايل <span class="n">(<b id="cnt">—</b>)</span></h3>\n'
    + '<form class="fform" id="kf"><div class="row2"><label for="k">مفتاح القراءة</label>'
    + '<input id="k" type="password" autocomplete="off" placeholder="الصق المفتاح"></div>'
    + '<button type="submit">افتح</button><div class="hint" id="kerr" style="margin-top:8px"></div></form>\n'
    + '<div id="inbox"><p>محتاج المفتاح الأول.</p></div>\n'
    + '<script>' + js + '</script>\n';
  return shell({ title: 'موسوعة الشيوخ — صندوق الرسايل', desc: 'صفحة داخلية لقراءة رسايل الموسوعة.', canonical: url, body, ld: [], active: '', robots: 'noindex,nofollow', noShare: true });
}

/* ---------------- صفحة 404 ---------------- */
function notFoundPage() {
  const body = '<div class="empty" style="margin-top:28px">'
    + '<b>مفيش صفحة بالعنوان ده</b>'
    + 'يمكن الرابط قديم أو فيه غلطة إملائية. جرّب من هنا:'
    + '<div class="links" style="justify-content:center;margin-top:16px">'
    + '<a class="btn primary" href="/">الرئيسية</a>'
    + '<a class="btn" href="/sections/">الأقسام</a>'
    + '<a class="btn" href="/sheikh/">كل الشيوخ</a>'
    + '</div></div>';
  return shell({
    title: 'موسوعة الشيوخ — الصفحة غير موجودة',
    desc: 'الصفحة المطلوبة غير موجودة. تصفّح الأقسام والشيوخ والسلاسل في موسوعة الشيوخ.',
    canonical: SITE + '/404.html', body, ld: [], active: '', robots: 'noindex,follow'
  });
}

/* ---------------- الكتابة ---------------- */
function writePage(rel, html) {
  const dir = path.join(ROOT, rel);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
}

function simplePage(title, bodyHtml, desc) {
  return shell({
    title: title + ' — موسوعة الشيوخ',
    desc: desc || title,
    body: '<section style="max-width:820px;margin:0 auto;padding:22px 18px 40px;line-height:2;color:#17303a">'
      + '<h1 style="font-size:1.7rem;margin:0 0 16px;color:#0f766e">' + esc(title) + '</h1>'
      + '<div style="font-size:1.05rem">' + bodyHtml + '</div>'
      + '<div class="links" style="margin-top:22px"><a class="btn" href="/">→ الرئيسية</a><a class="btn" href="/sheikh/">→ كل الشيوخ</a></div></section>'
  });
}

function privacyPage() {
  const b = [
    '<p>موسوعة الشيوخ موقع مجاني بلا إعلانات، ومفيش فيه تسجيل حساب ولا شراء.</p>',
    '<h3>إيه اللي بنحتفظ بيه</h3>',
    '<ul>',
    '<li><b>على جهازك بس:</b> المفضلة والوضع الليلي واللغة بيتخزنوا في متصفحك (localStorage) ومش بيتبعتوا لأي سيرفر.</li>',
    '<li><b>عدّادان فقط:</b> عدّاد زيارات وعدّاد تحميلات للتطبيق، على سيرفر خاص بينا. بيعدّوا الرقم الكلي بس، من غير أسماء ولا إيميلات ولا تتبّع لتنقّل الزائر.</li>',
    '<li><b>نموذج الاقتراح والبلاغ:</b> لو بعت اقتراح شيخ أو بلاغ لينك مكسور، بنحتفظ بالنص ووسيلة التواصل اللي تكتبها (اختيارية) عشان نراجعها ونرد لو احتجنا.</li>',
    '</ul>',
    '<h3>يوتيوب</h3>',
    '<p>كل التلاوات والدروس بتتعرض من يوتيوب نفسه (تضمين رسمي أو لينك)، ويوتيوب ممكن يحط كوكيز على جهازك حسب سياسة جوجل. إحنا مش بنحط كوكيز تتبّع ولا بنبيع بيانات لأي حد.</p>',
    '<h3>حقوق المحتوى</h3>',
    '<p>الموقع مش بيستضيف ولا بيعيد رفع أي صوت أو فيديو، والحقوق لأصحاب القنوات. لو أنت صاحب محتوى وعايز حاجة تتشال، راسلنا على <a href="mailto:samisaleh875@gmail.com">samisaleh875@gmail.com</a>.</p>',
    '<h3>تغييرات</h3>',
    '<p>لو السياسة اتغيرت، التغيير هيظهر في الصفحة دي.</p>'
  ].join('\n');
  return simplePage('سياسة الخصوصية', b, 'سياسة خصوصية موسوعة الشيوخ: مفيش إعلانات ولا تتبّع، والمفضلة محفوظة على جهازك.');
}

function termsPage() {
  const b = [
    '<p>باستخدامك موسوعة الشيوخ، أنت موافق على الشروط دي.</p>',
    '<h3>المحتوى</h3>',
    '<ul>',
    '<li>كل الخطب والدروس والتلاوات بتتعرض من <b>القنوات الرسمية لأصحابها على يوتيوب</b>، والموقع مش بيستضيف ولا بيعيد رفع أي مادة.</li>',
    '<li>الحقوق الفكرية لأصحاب القنوات والمؤلفين. إحنا بنعرض روابط وتضمين رسمي بس.</li>',
    '<li>التراجم والبطاقات مكتوبة للتعريف بالشيخ، ومصدرها مكتوب في البطاقة نفسها.</li>',
    '</ul>',
    '<h3>الاستخدام</h3>',
    '<ul>',
    '<li>الموقع مجاني وبلا إعلانات، وممنوع استخدامه في أي غرض مخالف للقانون.</li>',
    '<li>مفيش ضمان إن كل لينك شغال دايمًا؛ القنوات ممكن تحذف فيديو أو تغيّر قائمة تشغيل، وساعتها اللينك بيبوظ من عند صاحبه مش من عندنا.</li>',
    '<li>لو لقيت لينك مكسور، بلّغ عنه من <a href="/report/">صفحة البلاغ</a>.</li>',
    '</ul>',
    '<h3>طلبات الإزالة</h3>',
    '<p>لو أنت صاحب حق وعايز مادة تتشال، راسلنا على <a href="mailto:samisaleh875@gmail.com">samisaleh875@gmail.com</a> وهنراجع الطلب ونشيل اللينك لو لازم.</p>',
    '<h3>تغييرات</h3>',
    '<p>ممكن نحدّث الشروط، والنسخة السارية هي اللي في الصفحة دي.</p>'
  ].join('\n');
  return simplePage('الشروط والأحكام', b, 'شروط استخدام موسوعة الشيوخ: المحتوى من القنوات الرسمية، والحقوق لأصحابها.');
}

function contactPage() {
  const b = [
    '<p>عندك سؤال أو ملاحظة أو طلب إزالة؟ اختار الطريقة الأنسب:</p>',
    '<ul>',
    '<li><b>إيميل:</b> <a href="mailto:samisaleh875@gmail.com">samisaleh875@gmail.com</a></li>',
    '<li><b>اقتراح شيخ:</b> من <a href="/suggest/">صفحة «اقترح شيخ»</a> — اكتب الاسم ولينك القناة الرسمية لو تعرفها.</li>',
    '<li><b>بلاغ لينك مكسور:</b> من <a href="/report/">صفحة البلاغ</a> — اكتب لينك الصفحة اللي فيها المشكلة.</li>',
    '</ul>',
    '<h3>قبل ما تبعت</h3>',
    '<ul>',
    '<li>لو اقتراح شيخ، الأفضل لينك <b>القناة الرسمية</b> على يوتيوب أو موقعه الرسمي، لأن الموقع بيعرض من المصادر الرسمية بس.</li>',
    '<li>لو بلاغ لينك مكسور، اكتب اسم الشيخ أو السلسلة مع اللينك عشان نلاقيه بسرعة.</li>',
    '</ul>',
    '<p>بنراجع الرسايل بانتظام، والرد بيرجع على نفس وسيلة التواصل اللي تكتبها لو احتجنا.</p>'
  ].join('\n');
  return simplePage('اتصل بنا', b, 'طرق التواصل مع موسوعة الشيوخ: إيميل، اقتراح شيخ، أو بلاغ لينك مكسور.');
}

let nSheikh = 0, nSeries = 0;
for (const sh of SHEIKHS) {
  writePage('sheikh/' + sh.id, sheikhPage(sh));
  nSheikh++;
  for (const s of sh._series) {
    writePage('series/' + s.slug, seriesPage(s, sh));
    nSeries++;
  }
}
writePage('sheikh', sheikhIndexPage());
writePage('sections', sectionsIndexPage());
for (const sec of SECS) writePage('section/' + sec.id, sectionPage(sec));
writePage('books', booksPage());
writePage('latest', latestPage());
writePage('suggest', formPage({
  type: 'suggest', path: '/suggest/', title: 'اقترح شيخ',
  intro: 'عارف شيخ أو داعية دروسه مفيدة ومحتواه على قناته الرسمية؟ اكتب اسمه ورابط قناته الرسمية، وهنراجعها ونضيفه للموسوعة.',
  button: 'ابعت الاقتراح',
  thanks: 'وصلنا اقتراحك، جزاك الله خيرًا. هنراجع القناة الرسمية ونضيف الشيخ لو مناسب.',
  fields: [
    { name: 'sname', label: 'اسم الشيخ أو الداعية', ph: 'مثال: الشيخ فلان الفلاني', required: true },
    { name: 'surl', label: 'رابط القناة الرسمية على يوتيوب', ph: 'https://www.youtube.com/@…', hint: 'لو مش عارفه سيبه فاضي، بس القناة الرسمية مهمة للمراجعة.' },
    { name: 'smsg', label: 'نبذة عنه أو سلاسله المفيدة', type: 'textarea', ph: 'اكتب سطرين عن تخصصه وأشهر سلاسله', required: true },
    { name: 'scontact', label: 'وسيلة تواصل (اختياري)', ph: 'إيميل أو تليجرام لو تحب نرد عليك' }
  ]
}));
writePage('report', formPage({
  type: 'report', path: '/report/', title: 'بلّغ عن لينك مكسور',
  intro: 'لو لقيت لينك مش شغال أو حلقة مش موجودة، اكتبلنا الرابط والمشكلة وهنصلّحها.',
  button: 'ابعت البلاغ',
  thanks: 'وصلنا البلاغ، شكرًا لك. هنراجع اللينك ونصلّحه.',
  fields: [
    { name: 'surl', label: 'الرابط اللي فيه مشكلة', ph: 'https://shuyukh.pages.dev/series/…', required: true },
    { name: 'sname', label: 'اسمك (اختياري)' },
    { name: 'smsg', label: 'إيه المشكلة؟', type: 'textarea', ph: 'مثال: اللينك بيرجع صفحة مش موجودة / الحلقة اتمسحت من القناة', required: true },
    { name: 'scontact', label: 'وسيلة تواصل (اختياري)' }
  ]
}));
fs.writeFileSync(path.join(ROOT, '404.html'), notFoundPage());
writePage('privacy', privacyPage());
writePage('terms', termsPage());
writePage('contact', contactPage());

/* خريطة الأقسام لموقع SPA */
const secNames = {};
SECS.forEach(s => { secNames[s.id] = s.name; });
fs.writeFileSync(path.join(ROOT, 'sections-data.js'),
  'window.__SEC_NAMES__=' + JSON.stringify(secNames) + ';\n'
  + 'window.__SEC_SHEIKH__=' + JSON.stringify(SHEIKH_SECS) + ';\n');

/* صفحة صندوق الرسايل — محمية بمفتاح، مش في الريبو */
writePage('inbox', inboxPage());


/* ---------------- حقن قسم الرئيسية (الأقسام + آخر الإضافات) ---------------- */
function homeBlock() {
  const secLinks = SECS.map(sec => {
    const st = sectionStats(sec.id);
    return '<a href="/section/' + sec.id + '/" style="display:inline-block;margin:0 0 8px 8px;padding:8px 14px;border:1.5px solid #d6e6ee;border-radius:999px;background:#fff;color:#0f766e;font-weight:800;font-size:15px;text-decoration:none">'
      + esc(sec.name) + ' <span style="color:#48606f;font-weight:700;font-size:13px">(' + num(st.sheikhs.length) + ')</span></a>';
  }).join('');
  const latest = LATEST.slice(0, 8).map(s =>
    '<li style="margin-bottom:6px"><a href="/series/' + s.slugEnc + '/" style="color:#0f766e;font-weight:700">' + esc(s.title) + '</a>'
    + ' <span style="color:#48606f;font-size:14px">— ' + esc(s.sname) + '</span></li>').join('');
  return '<h3 style="font-size:19px;margin:18px 0 8px;color:#0f766e">أقسام الموسوعة</h3>'
    + '<div style="margin-bottom:6px">' + secLinks + '</div>'
    + '<h3 style="font-size:19px;margin:18px 0 8px;color:#0f766e">آخر الإضافات</h3>'
    + '<ul style="font-size:16px;margin:0;padding-inline-start:22px">' + latest + '</ul>'
    + '<p style="font-size:16px;margin:10px 0 0"><a href="/latest/" style="color:#0f766e;font-weight:800">كل الإضافات ←</a> · <a href="/books/" style="color:#0f766e;font-weight:800">كتب مرجعية ←</a></p>'
    + '<h3 style="font-size:19px;margin:18px 0 8px;color:#0f766e">شارك معنا</h3>'
    + '<p style="font-size:16px;margin:0"><a href="/suggest/" style="color:#0f766e;font-weight:800">اقترح شيخًا</a> · <a href="/report/" style="color:#0f766e;font-weight:800">بلّغ عن لينك مكسور</a></p>';
}
{
  const re = /<!--AUTO:HOME:START-->[\s\S]*?<!--AUTO:HOME:END-->/;
  if (re.test(indexHtml)) {
    const updated = indexHtml.replace(re, '<!--AUTO:HOME:START-->' + homeBlock() + '<!--AUTO:HOME:END-->');
    fs.writeFileSync(path.join(ROOT, 'index.html'), updated);
  } else {
    console.log('تحذير: علامات AUTO:HOME مش موجودة في index.html');
  }
}

/* ---------------- sitemap + robots + تحويلات ---------------- */
let SITEMAP_PARTS = [];
const urls = [];
urls.push({ loc: SITE + '/', pri: '1.0', cf: 'weekly' });
urls.push({ loc: SITE + '/sections/', pri: '0.9', cf: 'weekly' });
SECS.forEach(sec => urls.push({ loc: SITE + '/section/' + sec.id + '/', pri: '0.8', cf: 'monthly' }));
urls.push({ loc: SITE + '/sheikh/', pri: '0.9', cf: 'weekly' });
SHEIKHS.forEach(sh => urls.push({ loc: SITE + '/sheikh/' + sh.id + '/', pri: '0.8', cf: 'monthly' }));
SERIES.forEach(s => urls.push({ loc: SITE + '/series/' + s.slugEnc + '/', pri: '0.6', cf: 'monthly' }));
urls.push({ loc: SITE + '/books/', pri: '0.5', cf: 'monthly' });
urls.push({ loc: SITE + '/latest/', pri: '0.5', cf: 'daily' });
urls.push({ loc: SITE + '/suggest/', pri: '0.3', cf: 'yearly' });
urls.push({ loc: SITE + '/report/', pri: '0.3', cf: 'yearly' });
urls.push({ loc: SITE + '/privacy/', pri: '0.2', cf: 'yearly' });
urls.push({ loc: SITE + '/terms/', pri: '0.2', cf: 'yearly' });
urls.push({ loc: SITE + '/contact/', pri: '0.2', cf: 'yearly' });
const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + urls.map(u => '  <url><loc>' + u.loc.replace(/&/g, '&amp;') + '</loc><lastmod>' + TODAY + '</lastmod><changefreq>' + u.cf + '</changefreq><priority>' + u.pri + '</priority></url>').join('\n')
  + '\n</urlset>\n';
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap);
// خريطة مقسمة: ٣ ملفات + فهرس، عشان جوجل تقرأها لو الملف الكبير مشكلة
const CHUNKS = 3;
const per = Math.ceil(urls.length / CHUNKS);
const parts = [];
for (let i = 0; i < CHUNKS; i++) {
  const slice = urls.slice(i * per, (i + 1) * per);
  if (!slice.length) continue;
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + slice.map(u => '  <url><loc>' + u.loc.replace(/&/g, '&amp;') + '</loc><lastmod>' + TODAY + '</lastmod><changefreq>' + u.cf + '</changefreq><priority>' + u.pri + '</priority></url>').join('\n')
    + '\n</urlset>\n';
  const name = 'sitemap-' + (i + 1) + '.xml';
  fs.writeFileSync(path.join(ROOT, name), body);
  parts.push({ name, n: slice.length });
}
const index = '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + parts.map(p2 => '  <sitemap><loc>' + SITE + '/' + p2.name + '</loc><lastmod>' + TODAY + '</lastmod></sitemap>').join('\n')
  + '\n</sitemapindex>\n';
fs.writeFileSync(path.join(ROOT, 'sitemap-index.xml'), index);
fs.writeFileSync(path.join(ROOT, 'robots.txt'), 'User-agent: *\nAllow: /\n\nSitemap: ' + SITE + '/sitemap-index.xml\n');
SITEMAP_PARTS = parts;
const redirects = SERIES.map(s => '/series/' + s.oldSlug + '/ /series/' + s.slugEnc + '/ 301').join('\n') + '\n';
try {
  const rf = path.join(ROOT, '_redirects');
  let r = fs.readFileSync(rf, 'utf8');
  if (!r.includes('/series/النفاق/')) {
    r += '\n/series/النفاق/ /sheikh/tarefe/ 301\n';
    fs.writeFileSync(rf, r);
  }
} catch (e) {}

fs.writeFileSync(path.join(ROOT, '_redirects'), redirects);

console.log('صفحات الشيوخ: ' + nSheikh);
console.log('صفحات السلاسل: ' + nSeries);
console.log('أقسام: ' + SECS.length);
console.log('روابط sitemap: ' + urls.length + ' (مقسمة: ' + SITEMAP_PARTS.map(p2 => p2.name + '=' + p2.n).join(' · ') + ')');
console.log('تحويلات قديمة: ' + SERIES.length);
console.log('إجمالي الحلقات المفهرسة: ' + SERIES.reduce((a, s) => a + s.epCount, 0));
