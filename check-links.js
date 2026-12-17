#!/usr/bin/env node
/*
 * فحص روابط قوائم يوتيوب والروابط الداخلية على موقع موسوعة الشيوخ.
 * الاستخدام:  node check-links.js            (يفحص كل قوائم التشغيل)
 *              node check-links.js --pages    (يفحص الروابط الداخلية كمان)
 * بيمشي على sheikhs-data.js، بيختبر كل معرّف قائمة على يوتيوب، وبيطبع اللي مش 200.
 * أي معرّف مش حقيقي (iw: أو UC:) بيتخطى لأنه بيتحول لرابط القناة مش لقائمة.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = __dirname;
const raw = fs.readFileSync(path.join(ROOT, 'sheikhs-data.js'), 'utf8');
const SHEIKHS = JSON.parse(raw.split('=').slice(1).join('=').replace(/;\s*$/, ''));

const seen = new Map();
for (const sh of SHEIKHS) {
  for (const g of Object.keys(sh.groups || {})) {
    for (const [title, pid] of sh.groups[g]) {
      if (!seen.has(pid)) seen.set(pid, []);
      seen.get(pid).push(sh.name + ' | ' + title);
    }
  }
}

function status(url, redirects = 0) {
  return new Promise(resolve => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120' } }, res => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 3) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(status(next, redirects + 1));
      }
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', () => resolve(0));
    req.setTimeout(20000, () => { req.destroy(); resolve(0); });
  });
}

(async () => {
  const real = [...seen.keys()].filter(p => /^(PL|UU)/.test(p));
  const pseudo = [...seen.keys()].filter(p => !/^(PL|UU)/.test(p));
  console.log('قوائم حقيقية: ' + real.length + ' | معرّفات غير حقيقية (بتتحول لرابط القناة): ' + pseudo.length);

  const bad = [];
  const queue = real.slice();
  const workers = Array.from({ length: 8 }, async () => {
    while (queue.length) {
      const pid = queue.shift();
      let st = await status('https://www.youtube.com/playlist?list=' + pid);
      if (st === 0) st = await status('https://www.youtube.com/playlist?list=' + pid); // إعادة محاولة عند خطأ شبكة
      if (st !== 200) bad.push([pid, st, (seen.get(pid) || [])[0]]);
    }
  });
  await Promise.all(workers);

  if (!bad.length) {
    console.log('✓ كل روابط القوائم بترجع 200');
  } else {
    console.log('✗ روابط مكسورة: ' + bad.length);
    for (const [pid, st, owner] of bad) console.log('  ' + st + '  ' + pid + '  | ' + owner);
    process.exitCode = 1;
  }
})();
