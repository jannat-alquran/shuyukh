/* © سامي صالح. Shared accessibility control, v1. No network requests. */
(() => {
  'use strict';
  const script = document.currentScript;
  const boot = () => {
    if (document.querySelector('sami-a11y') || document.querySelector('[data-existing-a11y]')) return;
    const key = 'sami.a11y.v1';
    const sizes = [0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
    const english = !/^ar(?:-|$)/i.test(document.documentElement.lang || 'ar');
    const msg = english ? ['Text and contrast','Smaller text','Larger text','High contrast','Reset','Close'] : ['حجم الخط والتباين','تصغير الخط','تكبير الخط','تباين عالي','رجوع للوضع الأصلي','إغلاق'];
    let index = 1, contrast = false;
    function read() {
      try {
        const v = JSON.parse(localStorage.getItem(key) || '{}');
        index = Number.isInteger(v.index) && v.index >= 0 && v.index < sizes.length ? v.index : 1;
        contrast = v.contrast === true;
      } catch (_) { index = 1; contrast = false; }
    }
    read();
    const host = document.createElement('sami-a11y');
    host.dir = english ? 'ltr' : 'rtl';
    if (script && script.dataset.side === 'start') host.setAttribute('data-side','start');
    const shadow = host.attachShadow({ mode:'open' });
    shadow.innerHTML = `<style>
      :host{all:initial;display:block;position:fixed;inset-block-start:var(--sami-a11y-top,max(12px,env(safe-area-inset-top)));inset-inline-end:var(--sami-a11y-edge,12px);z-index:2147483000;color-scheme:light;font:16px/1.4 system-ui,sans-serif;direction:${english?'ltr':'rtl'}}
      :host([data-side="start"]){inset-inline-start:var(--sami-a11y-edge,12px);inset-inline-end:auto}:host([data-side="start"]) section{inset-inline-start:0;inset-inline-end:auto}
      button{font:inherit;box-sizing:border-box;min-inline-size:44px;min-block-size:44px;padding:7px 11px;color:#fff;background:#123a34;border:2px solid #fff;border-radius:9px;cursor:pointer}button:focus-visible{outline:3px solid #0759c4;outline-offset:2px}button:disabled{opacity:.65;cursor:default}
      #toggle{font-weight:800;font-size:23px;box-shadow:0 1px 5px #0005}section{box-sizing:border-box;position:absolute;inset-inline-end:0;inset-block-start:calc(100% + 6px);inline-size:min(260px,calc(100vw - 28px));max-block-size:calc(100dvh - 82px);overflow:auto;padding:12px;background:#fff;color:#121212;border:2px solid #123a34;border-radius:10px;box-shadow:0 3px 14px #0005}section[hidden]{display:none}section button{margin-block:3px}output{display:inline-block;min-inline-size:64px;text-align:center;font-weight:bold}
      #high,#reset,#close{display:block;inline-size:100%}#high[aria-pressed="true"]{background:#000;color:#ffed59;border-color:#ffed59}
    </style><button type="button" id="toggle" aria-label="${msg[0]}" aria-expanded="false" aria-controls="tools">أ</button><section id="tools" hidden aria-label="${msg[0]}"><strong>${msg[0]}</strong><div><button type="button" id="minus" aria-label="${msg[1]}">−</button><output aria-live="polite"></output><button type="button" id="plus" aria-label="${msg[2]}">+</button></div><button type="button" id="high" aria-pressed="false">${msg[3]}</button><button type="button" id="reset">${msg[4]}</button><button type="button" id="close">${msg[5]}</button></section>`;
    const q = s => shadow.querySelector(s);
    const theme = document.createElement('style');
    theme.textContent = `html[data-sami-contrast],html[data-sami-contrast] body{background:#000!important;color:#fff!important}
    html[data-sami-contrast] body :where(:not(sami-a11y,svg,svg *,img,picture,video,canvas,iframe)){color:#fff!important;background-color:#000!important;background-image:none!important;border-color:#fff!important;text-shadow:none!important;box-shadow:none!important}
    html[data-sami-contrast] body :is(a,a *){color:#ffed59!important;text-decoration:underline!important}
    html[data-sami-contrast] body :where(button,input,select,textarea,[role="button"]){outline:1px solid #fff;outline-offset:-1px}
    html[data-sami-contrast] body :focus-visible{outline:3px solid #ffed59!important;outline-offset:2px!important}
    html[data-sami-contrast] body :where([aria-pressed="true"],[aria-current="page"],:checked){outline:2px solid #ffed59!important}`;
    document.head.append(theme);
    const mount = script && script.dataset.mount && document.getElementById(script.dataset.mount);
    if (mount) { host.style.position='relative'; host.style.inset='auto'; mount.append(host); }
    else document.body.append(host);
    const previous = new Map();
    const excludes = 'sami-a11y,[data-sami-a11y-ignore],svg,math,script,style,template,noscript,iframe';
    const selector = 'body *';
    let pending = 0;
    function applyScale() {
      // Restore the site's inline styles and measure unscaled sizes in one pass.
      for (const [el, old] of previous) {
        if (old.value) el.style.setProperty('font-size',old.value,old.priority);
        else el.style.removeProperty('font-size');
      }
      previous.clear();
      if (sizes[index] === 1) return;
      const edits = [];
      for (const el of document.querySelectorAll(selector)) {
        if (!(el instanceof HTMLElement) || el.closest(excludes)) continue;
        if (!el.matches('input,textarea,select,button') && !Array.from(el.childNodes).some(n=>n.nodeType===3 && n.textContent.trim())) continue;
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (px > 0) edits.push([el,px]);
      }
      for (const [el, px] of edits) {
        previous.set(el,{value:el.style.getPropertyValue('font-size'),priority:el.style.getPropertyPriority('font-size')});
        el.style.setProperty('font-size',`${Math.round(px * sizes[index] * 100)/100}px`,'important');
      }
    }
    function queue(){ if(!pending) pending=requestAnimationFrame(()=>{pending=0;applyScale();}); }
    function render() {
      document.documentElement.toggleAttribute('data-sami-contrast',contrast);
      q('output').textContent = new Intl.NumberFormat(english ? 'en' : 'ar-EG',{style:'percent'}).format(sizes[index]);
      q('#minus').disabled = index === 0; q('#plus').disabled = index === sizes.length-1;
      q('#high').setAttribute('aria-pressed',String(contrast));
      queue();
    }
    function save(){ try {localStorage.setItem(key,JSON.stringify({index,contrast}));}catch(_){} render(); }
    function show(open,focus=true) {
      q('section').hidden=!open; q('#toggle').setAttribute('aria-expanded',String(open));
      if (focus) (open ? (q('#minus').disabled?q('#plus'):q('#minus')) : q('#toggle')).focus();
    }
    q('#toggle').onclick=()=>show(q('section').hidden); q('#close').onclick=()=>show(false);
    q('#plus').onclick=()=>{index=Math.min(index+1,sizes.length-1);save();if(q('#plus').disabled)q('#minus').focus();};
    q('#minus').onclick=()=>{index=Math.max(index-1,0);save();if(q('#minus').disabled)q('#plus').focus();};
    q('#high').onclick=()=>{contrast=!contrast;save();}; q('#reset').onclick=()=>{index=1;contrast=false;save();};
    shadow.addEventListener('keydown',e=>{if(e.key==='Escape'&&!q('section').hidden){e.stopPropagation();show(false);}});
    document.addEventListener('pointerdown',e=>{if(!q('section').hidden&&!e.composedPath().includes(host))show(false,false);});
    window.addEventListener('storage',e=>{if(e.key===key||e.key===null){read();render();}});
    window.addEventListener('resize',()=>{if(index!==1)queue();},{passive:true});
    new MutationObserver(()=>{if(index!==1)queue();}).observe(document.body,{subtree:true,childList:true,characterData:true});
    render();
  };
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',boot,{once:true}); else boot();
})();
