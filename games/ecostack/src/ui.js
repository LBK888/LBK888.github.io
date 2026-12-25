import { save, seenCount, UNLOCKS, isOpen } from './save.js';
import { SPECIES, SPECIES_BY_ID } from './creatures.js';
import { ZONES, RULES } from './config.js';
import { FRAMES } from './tower.js';
import { SOUNDS } from './audio.js';

const $ = (id) => document.getElementById(id);
const IC = {
  anchor: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2.2"/><path d="M12 7.200V21M7.500 11h9M4 14c.6 4.300 3.800 7 8 7s7.400-2.700 8-7"/></svg>',
  slow: '<svg viewBox="0 0 24 24"><path d="M7 3h10M7 21h10M8 3c0 5 8 5.500 8 9s-8 4-8 9M16 3c0 5-8 5.500-8 9s8 4 8 9"/></svg>',
  bonus: '<svg viewBox="0 0 24 24"><path d="M12 3l8.500 4.500v9L12 21l-8.500-4.500v-9zM3.500 7.500L12 12l8.500-4.500M12 12v9"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><path d="M4 8.500h3.500L9.200 6h5.600l1.700 2.500H20a1.500 1.500 0 0 1 1.500 1.500v8A1.500 1.500 0 0 1 20 19.500H4A1.500 1.500 0 0 1 2.500 18v-8A1.500 1.500 0 0 1 4 8.500z"/><circle cx="12" cy="13.700" r="3.600"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>', lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2.500"/><path d="M8.500 11V8a3.500 3.500 0 0 1 7 0v3"/></svg>',
  note: '<svg viewBox="0 0 24 24"><circle cx="7.500" cy="17.500" r="2.700"/><circle cx="17" cy="15.500" r="2.700"/><path d="M10.200 17.500V6l9.500-2v11.500"/></svg>',
};
const BGS = { natural: { name: '自然晨昏', c: 'linear-gradient(#5b95de,#ffe0c0)' }, dusk: { name: '粉彩黃昏', c: 'linear-gradient(#8a5a9c,#ffc4a4)' }, night: { name: '星夜', c: 'linear-gradient(#0b1c42,#1c5478)' } };
const RAR = ['', '常見', '少見', '稀有', '傳說'];
const PERK = { anchor: '獲得定錨：下次失誤不縮小', slow: `慢流 ${RULES.slowDrops} 層`, bonus: '全尺寸方塊來了', pearl: '收下珍珠，共振 +2' };

export class UI {
  constructor(cb) {
    this.cb = cb; this.current = ''; this.overShown = 0; this.shots = {};
    $('hReso').innerHTML = Array.from({ length: RULES.bonusAt }, (_, i) => { const k = i + 1, m = k === RULES.anchorAt ? 'anchor' : k === RULES.slowAt ? 'slow' : k === RULES.bonusAt ? 'bonus' : ''; return m ? `<i class="m">${IC[m]}</i>` : '<i></i>'; }).join('');
    this.pips = [...$('hReso').children];
    $('bStart').onclick = () => { cb.tapSound(); cb.start(save.mode === 'sprint' ? 'sprint' : 'endless'); };
    for (const b of document.querySelectorAll('.modes button')) b.onclick = () => { save.mode = b.dataset.mode; cb.tapSound(); this.syncStart(); };
    $('bBook').onclick = () => { cb.tapSound(); this.openBook(); }; $('bLook').onclick = () => { cb.tapSound(); this.openLook(); }; $('bSet').onclick = () => { cb.tapSound(); this.openPause(true); }; $('bAuthor').onclick = () => cb.tapSound(); $('bPause').onclick = () => { cb.tapSound(); this.openPause(); };
    $('gzBack').onclick = () => { cb.tapSound(); cb.result(); }; $('gzShot').innerHTML = IC.cam; $('gzShot').onclick = () => { cb.tapSound(); this.openShot(); };
    const rail = $('gzRail'), to = (e) => { const b = rail.getBoundingClientRect(); cb.scrub((e.clientY - b.top - 14) / (b.height - 28)); }; rail.onpointerdown = (e) => { rail.setPointerCapture(e.pointerId); to(e); }; rail.onpointermove = (e) => { if (rail.hasPointerCapture(e.pointerId)) to(e); };
  }
  syncStart() {
    for (const b of document.querySelectorAll('.modes button')) b.setAttribute('aria-checked', String(b.dataset.mode === (save.mode === 'sprint' ? 'sprint' : 'endless')));
    $('mBest').textContent = save.best ? `最高 ${save.best} 層` : '疊得越高越好'; $('mSprint').textContent = save.sprint ? `最高 ${save.sprint} 分` : '限時搶分'; $('bookN').textContent = `${seenCount()}/${SPECIES.length}`;
  }
  show(id) {
    this.current = id; for (const l of ['start', 'hud', 'gaze']) $(l).classList.toggle('show', l === id); for (const p of document.querySelectorAll('[data-panel]')) p.classList.remove('show');
    if (id === 'start') this.syncStart(); for (const k of ['call', 'zone', 'toast', 'found']) $(k).innerHTML = ''; this.danger(0); this.recordLabel(null);
  }
  hideHud() { $('hud').classList.remove('show'); $('found').innerHTML = ''; $('toast').innerHTML = ''; }
  dropShots() { for (const k in this.shots) URL.revokeObjectURL(this.shots[k].url); this.shots = {}; }
  escape() { if (this.shotOpen()) return this.closeShot(); if (this.current === 'gaze') return this.cb.result(); if ($('book').classList.contains('show')) return this.close('book'); if ($('look').classList.contains('show')) return this.close('look'); if ($('pause').classList.contains('show')) return this.closePause(); if (this.current === 'hud') this.openPause(); }

  /* HUD */
  hudReset(mode) { this.mode = mode; $('hUnit').textContent = mode === 'sprint' ? '分' : '層'; $('hTimer').hidden = mode !== 'sprint'; this.hud({ layer: 0, score: 0, res: 0, anchor: 0, slow: 0 }); }
  hud(r) {
    const m = $('hMain'), v = String(this.mode === 'sprint' ? r.score : r.layer); if (m.textContent !== v) { m.textContent = v; m.classList.remove('pop'); void m.offsetWidth; m.classList.add('pop'); }
    this.pips.forEach((p, i) => p.classList.toggle('on', i < r.res));
    if (this.an !== r.anchor) { this.an = r.anchor; $('hAnchor').innerHTML = Array.from({ length: RULES.maxAnchor }, (_, i) => `<span class="${i < r.anchor ? '' : 'off'}">${IC.anchor}</span>`).join(''); }
    if (this.sl !== r.slow) { this.sl = r.slow; $('hSlow').innerHTML = r.slow > 0 ? `<span>${IC.slow}${r.slow}</span>` : ''; }
  }
  time(t, max) { const e = $('hTimer'), s = Math.ceil(t); e.style.setProperty('--p', t / max); if (this.ts !== s) { this.ts = s; e.lastElementChild.textContent = s; e.classList.toggle('low', s <= 10); } }
  danger(v) { $('vig').style.opacity = v; }
  beat() { const v = $('vig'); v.classList.remove('beat'); void v.offsetWidth; v.classList.add('beat'); }
  callout(kind, n, perks, loss) {
    const T = { perfect: n > 1 ? `完美 ×${n}` : '完美', anchor: '定錨穩住', repair: '潮水修復', rescue: '潮水修復', penalty: '落空 −3 秒', bonus: '全尺寸方塊', record: `新紀錄 ${n} 層` }[kind];
    const S = [...perks.map((p) => PERK[p])]; if (kind === 'repair' || kind === 'rescue') S.push('這局只有一次'); if (!T && !S.length) return;
    const box = $('call'), d = document.createElement('div'); d.className = kind; d.innerHTML = `${T ? `<strong>${T}</strong>` : ''}${S.map((s) => `<small>${s}</small>`).join('')}`;
    for (const o of [...box.children]) if (!(o.classList.contains('record') && kind !== 'record')) o.remove(); box.append(d); const long = S.length > 0 || kind === 'record' || kind === 'bonus';
    d.animate([{ opacity: 0, transform: 'translateY(16px) scale(.82)' }, { opacity: 1, transform: 'translateY(0) scale(1.05)', offset: long ? 0.10 : 0.22 }, { opacity: 1, transform: 'translateY(-3px) scale(1)', offset: long ? 0.78 : 0.55 }, { opacity: 0, transform: 'translateY(-26px)' }], { duration: long ? 1700 : 720, easing: 'ease-out' }).onfinish = () => d.remove();
  }
  zone(z) { const box = $('zone'); box.innerHTML = `<div><b>${z.name}</b><span>${z.note}</span></div>`; box.firstChild.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none', offset: 0.12 }, { opacity: 1, transform: 'none', offset: 0.82 }, { opacity: 0, transform: 'translateY(-12px)' }], { duration: 2500, easing: 'ease-out' }).onfinish = () => { box.innerHTML = ''; }; }
  toast(t, ms = 2600) { const box = $('toast'); box.innerHTML = `<div>${t}</div>`; const d = box.firstChild; d.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none', offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: ms }).onfinish = () => d.remove(); }
  found(s, img, first = true) { const box = $('found'), d = document.createElement('div'); d.className = `r${s.r}`; d.innerHTML = `<img alt="" src="${img}"><p style="margin:0"><span>${s.r < 3 ? '新發現' : `${RAR[s.r]}${first ? '新發現' : '現身'}`}</span><b>${s.name}</b></p>`; if (box.children.length > 1) box.firstChild.remove(); box.append(d); d.animate([{ opacity: 0, transform: 'translateX(-24px)' }, { opacity: 1, transform: 'none', offset: 0.10 }, { opacity: 1, transform: 'none', offset: 0.86 }, { opacity: 0, transform: 'translateX(-12px)' }], { duration: 2600, easing: 'ease-out' }).onfinish = () => d.remove(); }
  recordLabel(p) { const e = $('recLabel'); e.hidden = !p; if (p) { e.style.left = `${Math.min(p.x * 100, 78)}%`; e.style.top = `${p.y * 100}%`; const t = `最高 ${p.n} 層`; if (e.textContent !== t) e.textContent = t; } }

  /* 結算 */
  // 縮圖還沒算好的先留空，分幀補上，避免圖鑑一打開就卡住
  im(id) { const u = this.cb.peek(id); return `<img alt="" ${u ? `src="${u}"` : `data-t="${id}"`}>`; }
  fill(e) { const L = [...e.querySelectorAll('img[data-t]')], f = () => { for (let i = 0; i < 4 && L.length; i++) { const m = L.shift(); m.src = this.cb.thumb(m.dataset.t); m.removeAttribute('data-t'); } if (L.length && e.classList.contains('show')) requestAnimationFrame(f); }; requestAnimationFrame(f); }
  sp(id, o = {}) { const s = SPECIES_BY_ID[id]; return `<${o.btn ? 'button' : 'div'} class="sp z-${s.zone} ${o.fresh ? 'fresh' : ''} ${o.lock ? 'lock' : ''}" ${o.btn ? `data-id="${id}"` : ''}>${o.fresh ? '<em>新</em>' : ''}<span class="im">${this.im(id)}${s.r > 2 ? `<u class="r${s.r}">${RAR[s.r]}</u>` : ''}</span><b>${o.lock ? '尚未發現' : s.name}</b></${o.btn ? 'button' : 'div'}>`; }
  result(r) {
    const e = $('over'), sprint = r.mode === 'sprint', fresh = new Set(r.fresh), order = [...r.met].sort((a, b) => fresh.has(b) - fresh.has(a)); this.current = 'over'; this.overShown = performance.now();
    const label = { frame: (i) => `底座「${FRAMES[i].name}」`, sound: (i) => `音色「${SOUNDS[i].name}」`, bg: (i) => `背景「${BGS[i].name}」` };
    e.innerHTML = `<div class="top"><div class="big"><small class="${r.isBest ? 'new' : ''}">${r.isBest ? '新紀錄' : sprint ? `最高 ${r.prevBest} 分` : `最高 ${r.prevBest} 層`}</small><b>${sprint ? r.score : r.layer}</b><span>${sprint ? '分' : '層'}</span></div>
      <dl class="stats"><dt>${sprint ? '高度' : '分數'}</dt><dd>${sprint ? r.layer : r.score}</dd><dt>完美</dt><dd>${r.perfects}</dd><dt>最長連擊</dt><dd>${r.maxCombo}</dd></dl></div>
      ${r.unlocked.length ? `<p class="unl">解鎖${r.unlocked.map((k) => { const [g, i] = k.split(':'); return label[g](i); }).join('、')}，到「造型」換上</p>` : ''}
      <div class="met"><h3>這座魚缸的居民 ${r.met.length} 種<span>圖鑑 ${seenCount()}/${SPECIES.length}</span></h3><div class="strip" data-ui>${order.map((id) => this.sp(id, { fresh: fresh.has(id), btn: true })).join('')}</div></div>
      <div class="acts" data-ui><button class="go" id="oAgain">再疊一次</button><button class="sub" id="oGaze">觀賞</button><button class="sub" id="oBook">圖鑑</button><button class="sub" id="oHome">首頁</button></div>`;
    e.classList.add('show'); this.fill(e); $('oGaze').onclick = () => { this.cb.tapSound(); this.cb.gaze(); }; $('oAgain').onclick = () => { this.cb.tapSound(); this.cb.again(); }; $('oBook').onclick = () => { this.cb.tapSound(); this.openBook(); }; $('oHome').onclick = () => { this.cb.tapSound(); this.cb.home(); };
    for (const b of e.querySelectorAll('.sp')) b.onclick = () => this.detail(b.dataset.id, document.body);
  }
  /* 圖鑑 */
  openBook() {
    const e = $('book'), n = seenCount();
    e.innerHTML = `<div class="bar"><h2>生物圖鑑</h2><p>${n}/${SPECIES.length}</p><button class="x" aria-label="關閉">${IC.x}</button></div><div class="scroll">${ZONES.map((z) => { const l = SPECIES.filter((s) => s.zone === z.id); return `<h3>${z.name}<span>${l.filter((s) => save.seen[s.id]).length}/${l.length}</span></h3><div class="grid">${l.map((s) => this.sp(s.id, { btn: true, lock: !save.seen[s.id] })).join('')}</div>`; }).join('')}</div>`;
    e.querySelector('.x').onclick = () => this.close('book'); for (const b of e.querySelectorAll('.sp')) b.onclick = () => this.detail(b.dataset.id, e); e.classList.add('show'); this.fill(e);
  }
  detail(id, host) {
    const s = SPECIES_BY_ID[id], ok = save.seen[id], z = ZONES.find((q) => q.id === s.zone), d = document.createElement('div'); d.className = 'detail'; d.dataset.ui = ''; const lo = Math.max(1, s.a[0]);
    d.innerHTML = `<div class="card"><span class="im sp z-${s.zone} ${ok ? '' : 'lock'}" style="width:100%"><span class="im" style="width:100%;height:220px;border-radius:0"><img alt="" src="${this.cb.thumb(id)}"></span></span><div><h4>${ok ? s.name : '尚未發現'}</h4>${ok ? `<i>${s.sci}</i><p>${s.fact}</p>` : `<p>在${z.name}繼續往上疊，就有機會遇見。</p>`}<small>出沒 ${lo}${s.a[1] > 900 ? ' 層以上' : `–${s.a[1]} 層`}・${RAR[s.r]}${ok ? `・遇過 ${save.seen[id]} 局` : ''}</small></div></div>`;
    d.onclick = () => d.remove(); host.append(d);
  }
  /* 觀賞 */
  gaze(on, stops) {
    this.current = on ? 'gaze' : 'over'; $('gaze').classList.toggle('show', on); $('over').classList.toggle('show', !on); this.gzk = ''; if (on) $('gzRail').firstElementChild.style.background = `linear-gradient(${stops.join(',')})`; else { this.overShown = performance.now(); $('toast').innerHTML = ''; }
  }
  gazeAt(layer, total, zone, f, rail) {
    const k = `${layer}|${zone}`; if (k !== this.gzk) { this.gzk = k; $('gzN').textContent = layer; $('gzZ').textContent = layer ? zone : '海床'; $('gzRail').setAttribute('aria-valuenow', layer); $('gzRail').setAttribute('aria-valuemax', total); }
    $('gzRail').hidden = !rail; $('gzRail').lastElementChild.style.top = `calc(14px + ${f} * (100% - 28px))`;
  }
  /* 截圖 */
  shotOpen() { return $('shot').classList.contains('show'); }
  closeShot() { this.cb.tapSound(); $('shot').classList.remove('show'); }
  openShot(mode = 'poster') {
    const e = $('shot'); e.innerHTML = `<div class="bar"><h2>水族箱截圖</h2><button class="x" aria-label="關閉">${IC.x}</button></div><div class="scroll"><p class="wait" role="status">準備拍攝</p></div><div class="acts" hidden></div>`; e.querySelector('.x').onclick = () => this.closeShot(); e.classList.add('show'); this.takeShot(mode);
  }
  async takeShot(mode) {
    const e = $('shot'), sc = e.querySelector('.scroll'), ac = e.querySelector('.acts'); let s = this.shots[mode];
    if (!s) {
      sc.innerHTML = '<p class="wait" role="status">準備拍攝</p>'; ac.hidden = true;
      try { await new Promise((r) => setTimeout(r, 380)); s = await this.cb.shoot(mode, (i, n) => { const w = sc.querySelector('.wait'); if (w) w.textContent = n > 1 ? `拍攝中 ${i}/${n}` : '拍攝中'; }); if (!s) return; s.url = URL.createObjectURL(s.blob); s.file = new File([s.blob], s.name, { type: 'image/jpeg' }); this.shots[mode] = s; }
      catch (err) { console.error(err); sc.innerHTML = '<p class="wait" role="status">這次沒拍成，請關閉後再試一次</p>'; return; }
    }
    const share = !!(navigator.canShare && navigator.canShare({ files: [s.file] })); ac.hidden = false;
    sc.innerHTML = `${s.multi ? `<div class="seg" role="radiogroup" aria-label="版面"><button role="radio" data-m="poster" aria-checked="${mode === 'poster'}">拼版</button><button role="radio" data-m="long" aria-checked="${mode === 'long'}">長圖</button></div>` : ''}<img class="${mode}" alt="整座水族箱截圖" src="${s.url}" width="${s.size[0]}" height="${s.size[1]}">`;
    ac.innerHTML = `${share ? '<button class="go" id="sShare">分享或存到相簿</button>' : ''}<a class="${share ? 'sub' : 'go'}" id="sSave" href="${s.url}" download="${s.name}">下載圖片</a>`;
    for (const b of sc.querySelectorAll('[data-m]')) b.onclick = () => { if (b.dataset.m !== mode) { this.cb.tapSound(); this.takeShot(b.dataset.m); } };
    if (share) $('sShare').onclick = () => navigator.share({ files: [s.file], title: '疊海 EcoStack' }).catch(() => {});
  }
  /* 造型 */
  openLook() {
    const e = $('look'), sw = { frame: (i) => `<i class="sw" style="background:linear-gradient(${FRAMES[i].trim} 26%,${FRAMES[i].main} 26% 74%,${FRAMES[i].trim} 74%)"></i>`, sound: () => `<i class="sw">${IC.note}</i>`, bg: (i) => `<i class="sw" style="background:${BGS[i].c}"></i>` }, src = { frame: FRAMES, sound: SOUNDS, bg: BGS }, ttl = { frame: '底座', sound: '落放音色', bg: '背景' };
    const body = () => Object.keys(src).map((g) => `<h3>${ttl[g]}</h3><div class="opts">${Object.keys(src[g]).map((i) => { const ok = isOpen(g, i), u = UNLOCKS[g][i], p = !ok && u.p(); return `<button class="opt ${save[g] === i ? 'on' : ''}" data-g="${g}" data-i="${i}" ${ok ? '' : 'disabled'}>${sw[g](i)}<div><b>${src[g][i].name}</b><span>${ok ? (save[g] === i ? '使用中' : '點一下換上') : `${u.t}（${Math.min(p[0], p[1])}/${p[1]}）`}</span></div></button>`; }).join('')}</div>`).join('');
    e.innerHTML = `<div class="bar"><h2>造型</h2><button class="x" aria-label="關閉">${IC.x}</button></div><div class="scroll"></div>`; const sc = e.querySelector('.scroll');
    const draw = () => { sc.innerHTML = body(); for (const b of sc.querySelectorAll('.opt:not([disabled])')) b.onclick = () => { this.cb.look(b.dataset.g, b.dataset.i); draw(); }; }; draw(); e.querySelector('.x').onclick = () => this.close('look'); e.classList.add('show');
  }
  close(id) { this.cb.tapSound(); $(id).classList.remove('show'); if (this.current === 'start') this.syncStart(); if (this.current === 'over') this.overShown = performance.now(); }
  /* 暫停／設定 */
  openPause(fromStart) {
    const e = $('pause'); if (e.classList.contains('show')) return; this.cb.pause(true); const row = (k, t) => `<button class="row" role="switch" aria-checked="${!!save[k]}" data-k="${k}">${t}<i class="tg"></i></button>`, q = { auto: '自動', high: '高', low: '省電' };
    e.innerHTML = `<h2>${fromStart ? '設定' : '暫停'}</h2>${row('music', '音樂')}${row('sfx', '音效')}${row('haptic', '震動')}<div class="row">畫質<span class="seg" role="radiogroup">${Object.keys(q).map((k) => `<button role="radio" aria-checked="${save.quality === k}" data-q="${k}">${q[k]}</button>`).join('')}</span></div><button class="go">${fromStart ? '完成' : '繼續'}</button>${fromStart ? '' : '<button class="sub">回首頁</button>'}`;
    for (const b of e.querySelectorAll('[data-k]')) b.onclick = () => { const v = !save[b.dataset.k]; b.setAttribute('aria-checked', v); this.cb.setting(b.dataset.k, v); this.cb.tapSound(); };
    for (const b of e.querySelectorAll('[data-q]')) b.onclick = () => { this.cb.setting('quality', b.dataset.q); for (const c of e.querySelectorAll('[data-q]')) c.setAttribute('aria-checked', c === b); this.cb.tapSound(); };
    e.querySelector('.go').onclick = () => this.closePause(); const h = e.querySelector('.sub'); if (h) h.onclick = () => { this.cb.tapSound(); this.cb.home(); }; e.classList.add('show');
  }
  closePause() { this.cb.tapSound(); $('pause').classList.remove('show'); this.cb.pause(false); }
}
