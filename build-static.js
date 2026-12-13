#!/usr/bin/env node
/*
 * مولد الصفحات الثابتة لموسوعة «الخطب والدروس» (shuyukh.pages.dev)
 * ---------------------------------------------------------------
 * يقرأ: sheikhs-data.js  +  MANIFEST من index.html  +  ملفات e*.json
 * ينتج:
 *   /site.css                        نسخة من ستايل الموقع نفسه للصفحات الثابتة
 *   /sheikh/index.html               فهرس كل الشيوخ
 *   /sheikh/<id>/index.html          صفحة ثابتة لكل شيخ
 *   /series/<عنوان-عربي>/index.html  صفحة ثابتة لكل سلسلة بقائمة الحلقات
 *   /sitemap.xml                     كل الروابط
 *   /_redirects                      تحويل روابط السلاسل القديمة (المبنية على معرّف القائمة)
 *
 * التشغيل:  node build-static.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SITE = 'https://shuyukh.pages.dev';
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
/* جمع عربي سليم: 1 مفرد، 2 مثنى، 3-10 جمع قلة، 11+ تمييز مفرد */
function plural(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return num(n) + ' ' + few;
  return num(n) + ' ' + many;
}
const pl = n => plural(n, 'حلقة واحدة', 'حلقتان', 'حلقات', 'حلقة');
const sl = n => plural(n, 'سلسلة واحدة', 'سلسلتان', 'سلاسل', 'سلسلة');

/* ---------- تنظيف عناوين الحلقات من بقايا يوتيوب ---------- */
const HONORIFIC_WORDS = ['الشيخ','الشيخان','الدكتور','الدكتورة','د','أ','أ.','د.','أ.د','أ.د.','فضيلة','العلامة','الإمام','المهندس','الحاج','الأستاذ','استاذ'];
let HONORIFIC = null;   // يُبنى بعد تعريف normWords
function normWords(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g, '')   // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function honorificSet() {
  if (!HONORIFIC) HONORIFIC = new Set(HONORIFIC_WORDS.map(w => normWords(w)).filter(Boolean));
  return HONORIFIC;
}
function isHonorific(w) { return honorificSet().has(w); }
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
    if (!noHash) continue;                                   // مقطع هاشتاجات فقط
    const words = normWords(noHash).split(' ').filter(Boolean).filter(w => !isHonorific(w));
    if (!words.length) continue;                                              // ألقاب/علامات فقط
    if (nset.size && words.every(w => nset.has(w))) continue;                 // اسم الشيخ فقط
    kept.push(noHash);
  }
  let out = kept.join(' | ').replace(/\s*#+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  out = out.replace(/^[\s|]+|[\s|]+$/g, '').trim();
  if (!out) {   // العنوان كله كان اسم الشيخ + هاشتاجات: نشيل الهاشتاجات بس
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

/* ---------- تنظيف ملفات e*.json نفسها (تظهر كمان في الموقع التفاعلي) ---------- */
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
      const item = {
        sid: sh.id, sname: sh.name, g: g, title: title, pid: pid,
        slug: slug, slugEnc: encodeURIComponent(slug), oldSlug: oldSlugOfPid(pid),
        epCount: episodes.length, episodes: episodes
      };
      sh._series.push(item);
      sh._eps += item.epCount;
      SERIES.push(item);
    }
  }
}

/* ---------------- ستايل الموقع نفسه ---------------- */
const styles = [...indexHtml.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const extraCss = `
/* ---- صفحات ثابتة (مولّدة) ---- */
a.row{text-decoration:none}
.staticwrap{max-width:1000px}
.sheikhhead .lat{font-size:.8rem}
a.ep{text-decoration:none}
a.ep:hover{background:var(--card2)}
.plist .row .t small{display:block}
.crumbbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px}
`;
fs.writeFileSync(path.join(ROOT, 'site.css'),
  styles.replace(/url\("cairo-ar\.woff2"\)/g, 'url("/cairo-ar.woff2")') + extraCss);

/* ---------------- أجزاء الصفحة ---------------- */
const LOGO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 15.2A9 9 0 1 1 8.8 3.5a7.2 7.2 0 0 0 11.7 11.7z" fill="#fff" stroke="none"/><circle cx="17.6" cy="7.4" r="1.3" fill="#ffd166" stroke="none"/></svg>';
const PLAY_SVG = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
const AUDIO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const YT_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M23 12s0-3.9-.5-5.7a3 3 0 0 0-2.1-2.1C18.6 3.7 12 3.7 12 3.7s-6.6 0-8.4.5A3 3 0 0 0 1.5 6.3C1 8.1 1 12 1 12s0 3.9.5 5.7a3 3 0 0 0 2.1 2.1c1.8.5 8.4.5 8.4.5s6.6 0 8.4-.5a3 3 0 0 0 2.1-2.1C23 15.9 23 12 23 12zM9.8 15.6V8.4l6.2 3.6-6.2 3.6z"/></svg>';

function headerHtml(active) {
  const nav = [['/', '/', 'الرئيسية'], ['/#/sheikhs', 'sheikhs', 'الشيوخ'], ['/#/lessons', 'lessons', 'الدروس'],
    ['/#/texts', 'texts', 'المتون'], ['/#/tools', 'tools', 'أدوات']]
    .map(([href, k, label]) => '<a href="' + href + '"' + (active === k ? ' class="on"' : '') + '>' + label + '</a>').join('');
  return '<header class="top">\n  <div class="wrap">\n    <div class="top-in">\n'
    + '      <a href="/" class="logo" aria-label="الرئيسية">' + LOGO_SVG + '</a>\n'
    + '      <a class="brand" href="/" aria-label="الرئيسية"><h1>الخطب والدروس</h1><p>خطب ودروس وسلاسل من القنوات الرسمية</p></a>\n'
    + '    </div>\n    <nav class="navrow">' + nav + '</nav>\n  </div>\n</header>\n';
}

function footerHtml() {
  return '<footer>\n'
    + '  <div class="footlinks"><a href="/sheikh/">فهرس الشيوخ</a><a href="https://rawabti.pages.dev/" target="_blank" rel="noopener">كل روابطي</a><a href="https://jannat-alquran.github.io/privacy.html">سياسة الخصوصية</a><a href="https://jannat-alquran.github.io/terms.html">الشروط والأحكام</a><a href="https://jannat-alquran.github.io/contact.html">اتصل بنا</a><a href="mailto:samisaleh875@gmail.com">samisaleh875@gmail.com</a></div>\n'
    + '  <div>© 2026 سامي صالح — جميع الحقوق محفوظة</div>\n'
    + '  <div class="footnote">الخطب والدروس — صدقة جارية • جميع المواد تُعرض من قنوات أصحابها الرسمية</div>\n'
    + '</footer>\n';
}

function shell(opts) {
  const ld = (opts.ld || []).filter(Boolean)
    .map(o => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>').join('\n');
  return '<!DOCTYPE html>\n<html lang="ar" dir="rtl" data-theme="light">\n<head>\n'
    + '<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
    + '<title>' + esc(opts.title) + '</title>\n'
    + '<meta name="description" content="' + esc(opts.desc) + '">\n'
    + '<link rel="canonical" href="' + esc(opts.canonical) + '">\n'
    + '<meta name="theme-color" content="#0f766e">\n'
    + '<meta name="robots" content="index,follow">\n'
    + '<meta property="og:type" content="' + (opts.ogType || 'website') + '">\n'
    + '<meta property="og:site_name" content="جنة القرءان">\n'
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
    + '<main class="wrap staticwrap">\n' + opts.body + '\n</main>\n'
    + footerHtml()
    + '<script defer src="/sami-a11y.js?v=2.3"></script>\n'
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
function breadcrumbs(items) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem', position: i + 1, name: it[0], item: SITE + it[1]
    }))
  };
}
const RIGHTS = 'الموسوعة لا تستضيف ولا تعيد رفع أي مادة مرئية أو مسموعة. كل المشغلات تعرض المحتوى مباشرة من القنوات الرسمية لأصحابه على يوتيوب، والحقوق تعود لهم. الموسوعة مجانية وبلا إعلانات.';

/* ---------------- صفحة شيخ ---------------- */
function sheikhPage(sh) {
  const url = SITE + '/sheikh/' + sh.id + '/';
  const title = sh.name + ' — الخطب والدروس والسلاسل | جنة القرءان';
  const desc = (sh.bio || '').slice(0, 140) + (sh.bio && sh.bio.length > 140 ? '…' : '')
    + ' سلاسل وخطب ' + sh.name + ' من قناته الرسمية على يوتيوب: ' + sl(sh._series.length) + ' و' + pl(sh._eps) + '.';

  let body = '<div class="crumbbar"><a class="crumb" href="/sheikh/">→ كل الشيوخ</a></div>\n';
  body += '<section class="sheikhhead">\n';
  body += '  <div class="top">' + avatarHtml(sh) + '<div><h2>' + esc(sh.name) + '</h2>'
    + (sh.tag ? '<div class="tag">' + esc(sh.tag) + '</div>' : '') + '</div></div>\n';
  body += '  <div class="shstats">'
    + '<div class="cs"><b>' + num(sh._series.length) + '</b><span>سلسلة</span></div>'
    + '<div class="cs"><b>' + num(sh._eps) + '</b><span>حلقة</span></div>'
    + '<div class="cs"><b>' + num(Object.keys(sh.groups || {}).length) + '</b><span>قسم</span></div>'
    + '</div>\n';
  if (sh.bio) body += '  <div class="bio">' + esc(sh.bio) + '</div>\n';
  body += '  <div class="links">'
    + (sh.ch ? '<a class="btn primary" href="' + esc(sh.ch) + '" target="_blank" rel="noopener">' + YT_SVG + ' القناة الرسمية</a>' : '')
    + '<a class="btn" href="/#/sheikh/' + encodeURIComponent(sh.id) + '">صفحة الشيخ التفاعلية</a>'
    + '<a class="btn" href="/sheikh/">كل الشيوخ</a>'
    + '</div>\n';
  body += '</section>\n';

  body += '<h3 class="sec">السلاسل والدروس (' + num(sh._series.length) + ')</h3>\n';
  for (const g of Object.keys(sh.groups || {})) {
    const list = sh._series.filter(s => s.g === g);
    if (!list.length) continue;
    body += '<div class="group"><h4>' + esc(g) + ' <span class="n">(' + num(list.length) + ')</span></h4>\n<div class="rows">\n';
    for (const s of list) body += seriesRow(s) + '\n';
    body += '</div></div>\n';
  }

  body += '<div class="note">الشيخ: <b>' + esc(sh.name) + '</b>' + (sh.tag ? ' • القسم: ' + esc(sh.tag) : '')
    + '<br>' + esc(RIGHTS) + '</div>\n';
  body += '<div class="links"><a class="btn" href="/">→ الرئيسية</a><a class="btn" href="/sheikh/">→ كل الشيوخ</a></div>\n';

  const ld = [{
    '@context': 'https://schema.org', '@type': 'Person',
    name: sh.name, alternateName: sh.name.replace(/^(الشيخ|د\.|الدكتور|فضيلة)\s*/, ''),
    description: sh.bio || '', url: url, jobTitle: sh.tag || 'داعية',
    sameAs: sh.ch ? [sh.ch] : undefined,
    mainEntityOfPage: url
  }, breadcrumbs([['الرئيسية', '/'], ['كل الشيوخ', '/sheikh/'], [sh.name, '/sheikh/' + sh.id + '/']])];

  return shell({ title, desc, canonical: url, body, ld, active: 'sheikhs', ogType: 'profile' });
}

/* ---------------- صفحة سلسلة ---------------- */
function seriesPage(s, sh) {
  const url = SITE + '/series/' + s.slugEnc + '/';
  const title = s.title + ' — ' + sh.name + ' | الخطب والدروس';
  const isIw = String(s.pid).indexOf('iw:') === 0;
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
    + (s.g ? ' • القسم: ' + esc(s.g) : '') + ' • ' + pl(s.epCount) + '<br>'
    + (isIw ? esc('تسجيلات صوتية منشورة على إسلام ويب، والحقوق لأصحابها. الموسوعة لا تستضيف أي مادة، وهي مجانية وبلا إعلانات.')
      : esc(RIGHTS)) + '</div>\n';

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
    isPartOf: { '@type': 'WebSite', name: 'الخطب والدروس', url: SITE + '/' },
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
  const title = 'كل الشيوخ — ' + num(SHEIKHS.length) + ' شيخًا وداعية | الخطب والدروس';
  const desc = 'فهرس كل شيوخ ودعاة الموسوعة (' + num(SHEIKHS.length) + ' شيخًا): ' + num(SERIES.length)
    + ' سلسلة و' + num(SHEIKHS.reduce((a, s) => a + s._eps, 0)) + ' حلقة، تُعرض من قنواتهم الرسمية على يوتيوب، مجانية وبلا إعلانات.';
  let body = '<div class="crumbbar"><a class="crumb" href="/">→ الرئيسية</a></div>\n';
  body += '<h3 class="sec">كل الشيوخ (' + num(SHEIKHS.length) + ')</h3>\n';
  body += '<div class="grid">\n';
  for (const sh of SHEIKHS) {
    body += '<a class="sheikh" href="/sheikh/' + sh.id + '/">' + avatarHtml(sh)
      + '<div class="info"><h4>' + esc(sh.name) + '</h4>'
      + (sh.tag ? '<div class="tag">' + esc(sh.tag) + '</div>' : '')
      + '<div class="cnt">' + sl(sh._series.length) + ' • ' + pl(sh._eps) + '</div>'
      + (sh.bio ? '<div class="bio">' + esc(sh.bio) + '</div>' : '')
      + '</div></a>\n';
  }
  body += '</div>\n';
  body += '<div class="note">' + esc(RIGHTS) + '</div>\n';
  const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description: desc, url: url, inLanguage: 'ar' },
    breadcrumbs([['الرئيسية', '/'], ['كل الشيوخ', '/sheikh/']])];
  return shell({ title, desc, canonical: url, body, ld, active: 'sheikhs' });
}

/* ---------------- الكتابة ---------------- */
function writePage(rel, html) {
  const dir = path.join(ROOT, rel);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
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

/* ---------------- صفحة 404 ---------------- */
function notFoundPage() {
  const body = '<div class="empty" style="margin-top:28px">'
    + '<b>مفيش صفحة بالعنوان ده</b>'
    + 'يمكن الرابط قديم أو فيه غلطة إملائية. جرّب من هنا:'
    + '<div class="links" style="justify-content:center;margin-top:16px">'
    + '<a class="btn primary" href="/">الرئيسية</a>'
    + '<a class="btn" href="/sheikh/">كل الشيوخ</a>'
    + '</div></div>';
  return shell({
    title: 'الصفحة غير موجودة | الخطب والدروس',
    desc: 'الصفحة المطلوبة غير موجودة. تصفّح كل الشيوخ والسلاسل في موسوعة الخطب والدروس.',
    canonical: SITE + '/404.html',
    body, ld: [], active: ''
  }).replace('<meta name="robots" content="index,follow">', '<meta name="robots" content="noindex,follow">');
}
fs.writeFileSync(path.join(ROOT, '404.html'), notFoundPage());

/* ---------------- sitemap + robots + تحويلات ---------------- */
const urls = [];
urls.push({ loc: SITE + '/', pri: '1.0', cf: 'weekly' });
urls.push({ loc: SITE + '/sheikh/', pri: '0.9', cf: 'weekly' });
SHEIKHS.forEach(sh => urls.push({ loc: SITE + '/sheikh/' + sh.id + '/', pri: '0.8', cf: 'monthly' }));
SERIES.forEach(s => urls.push({ loc: SITE + '/series/' + s.slugEnc + '/', pri: '0.6', cf: 'monthly' }));
const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + urls.map(u => '  <url><loc>' + u.loc.replace(/&/g, '&amp;') + '</loc><lastmod>' + TODAY + '</lastmod><changefreq>' + u.cf + '</changefreq><priority>' + u.pri + '</priority></url>').join('\n')
  + '\n</urlset>\n';
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap);
fs.writeFileSync(path.join(ROOT, 'robots.txt'), 'User-agent: *\nAllow: /\n\nSitemap: ' + SITE + '/sitemap.xml\n');
const redirects = SERIES.map(s => '/series/' + s.oldSlug + '/ /series/' + s.slugEnc + '/ 301').join('\n') + '\n';
fs.writeFileSync(path.join(ROOT, '_redirects'), redirects);

console.log('صفحات الشيوخ: ' + nSheikh);
console.log('صفحات السلاسل: ' + nSeries);
console.log('روابط sitemap: ' + urls.length);
console.log('تحويلات قديمة: ' + SERIES.length);
console.log('إجمالي الحلقات المفهرسة: ' + SERIES.reduce((a, s) => a + s.epCount, 0));
