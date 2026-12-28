import * as M from './model.js';
const { T, DAYS, key, parse, addDays, monday, dow, fmt, e1rm } = M;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => key(new Date());
const long = k => parse(k).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const NAMES = { swim: 'Swim', bike: 'Bike', run: 'Run', str: 'Strength', rec: 'Recovery' };
const tint = d => (d === 'rest' ? '--c:var(--line);--on:var(--ink)' : `--c:var(--${d});--on:${d === 'str' ? 'var(--bg)' : d === 'bike' ? '#151617' : '#fff'}`);

let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 3200); }

/* ---------- storage: this device, plus the Claude account when opened as an artifact ---------- */
const LS = 'engine-iron.app.v1', DIRTY = LS + '.unsent';
const inClaude = !!window.claude?.use;
const readLS = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
let S = M.cleanState(readLS(LS), M.defaults(new Date()));
const hadSetup = S.settings.ready;
let db = null, base = '', downloads = null;
const dirty = new Set(readLS(DIRTY) || []), timers = {};

const docOf = id => (id === 'settings' ? S.settings : id[0] === 'w' ? S.weeks[id.slice(2)] : S.days[id.slice(2)]);
function save(id) {
  if (!writeLS(LS, S)) toast('This browser is blocking storage, so changes will not be kept.');
  if (!inClaude) return;
  dirty.add(id); writeLS(DIRTY, [...dirty]); push(id);
}
function push(id) {
  if (!db) return;
  clearTimeout(timers[id]);
  timers[id] = setTimeout(async () => {
    delete timers[id];
    try {
      await db.doc(base + '/' + id).set(JSON.parse(JSON.stringify(docOf(id))));
      if (!timers[id]) { dirty.delete(id); writeLS(DIRTY, [...dirty]); }
      $('#sync').textContent = 'Synced to your Claude account';
    } catch { $('#sync').textContent = 'Not synced; kept on this device'; }
  }, 700);
}
async function connect() {
  if (!inClaude) return;
  claude.use('downloads').then(d => { downloads = d; }).catch(() => {});
  try {
    const [d, u] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!d || !u) return;
    base = 'data/users/' + await u.id();
    const snap = await d.collection(base).get(), seen = new Set();
    for (const doc of snap.docs) {
      const id = doc.id, v = doc.data(), k = id.slice(2);
      seen.add(id);
      // Unsent local edits win, except a first-run form filled in before the saved settings arrived.
      if (dirty.has(id) && !(id === 'settings' && !hadSetup)) continue;
      dirty.delete(id);
      if (id === 'settings') S.settings = M.cleanSettings(v, S.settings);
      else if (id.startsWith('w-') && M.isDate(k)) S.weeks[k] = M.cleanWeek(v);
      else if (id.startsWith('d-') && M.isDate(k)) S.days[k] = M.cleanDay(v);
    }
    if (!snap.metadata?.fromCache) for (const id of allIds()) if (!seen.has(id)) dirty.add(id);
    writeLS(LS, S); db = d; dirty.forEach(push);
    $('#sync').textContent = 'Synced to your Claude account';
    render();
  } catch { $('#sync').textContent = 'Not synced; kept on this device'; }
}
const allIds = () => [...(S.settings.ready ? ['settings'] : []), ...Object.keys(S.weeks).map(k => 'w-' + k), ...Object.keys(S.days).map(k => 'd-' + k)];
const setting = o => { Object.assign(S.settings, o); save('settings'); };

/* ---------- reading the plan ---------- */
const peek = k => S.weeks[k] || { slots: { ...S.settings.defSlots }, over: {}, done: {}, fb: {} };
function editWeek(k, fn) { const w = S.weeks[k] ||= peek(k); fn(w); save('w-' + k); }
function plan(k) {
  const w = peek(k), wk = M.weekNo(k, S.settings.start), ph = M.phaseOf(Math.max(1, wk));
  return { k, w, wk, ph, ...M.generate(w, ph) };
}
function lines(P, s) {
  try { const b = JSON.parse(P.w.done[s.id]?.b || ''); if (Array.isArray(b) && b.every(x => Array.isArray(x) && Array.isArray(x[1]))) return b; } catch { /* not completed: build it */ }
  return M.build(P.plan[s.id], s.m, P.ph, P.wk, M.trainingMax(S.settings));
}
const disc = (P, s) => M.discOf(P.plan[s.id], P.wk);
const phaseTag = P => (P.wk < 1 ? `Starts ${fmt(parse(S.settings.start))}` : `Week ${P.wk} · ${P.ph.n}${P.ph.id ? ` · block week ${P.ph.wib}` : ''}${P.ph.deload ? ' · deload' : ''}`);
const arrows = (what, label) => `<div class="arrows"><button data-act="${what}" data-n="-1" aria-label="Previous ${label}">◀</button><button data-act="${what}" data-n="0">${label === 'day' ? 'Today' : 'Now'}</button><button data-act="${what}" data-n="1" aria-label="Next ${label}">▶</button></div>`;

let day = today(), week = key(monday(new Date())), lastDate = today(), pendingImport = null, query = '';
const open = new Set();

/* ---------- today ---------- */
const SCALE = { energy: ['Energy', '1 drained, 5 fresh'], sore: ['Soreness', '1 none, 5 severe'], mood: ['Mood', '1 low, 5 great'] };
function renderToday() {
  if (!S.settings.ready) return renderWelcome();
  const P = plan(key(monday(parse(day)))), d = dow(parse(day)), D = S.days[day] || {}, before = P.wk < 1;
  const ses = before ? [] : P.slots.filter(s => s.d === d);
  $('#v-today').innerHTML = `
  <div class="head"><h2>${day === today() ? 'Today' : esc(DAYS[d] + ' ' + fmt(parse(day)))}</h2>${arrows('day', 'day')}</div>
  <div class="small">${esc(long(day))}</div><span class="phase">${esc(phaseTag(P))}</span>
  <div id="advice">${advice(P, ses)}</div>
  ${ses.map(s => card(P, s)).join('') || `<p class="note">${before ? `Your programme starts on ${esc(long(S.settings.start))}. You can use the journal now.` : 'Rest day. Nothing is planned; recovery is the session.'}</p>`}
  <div class="block"><h3>Check-in</h3>
   ${Object.entries(SCALE).map(([k, [n, h]]) => `<fieldset class="seg"><legend><span>${n}</span><span>${h}</span></legend><div>${[1, 2, 3, 4, 5].map(v => `<button data-act="scale" data-k="${k}" data-v="${v}" aria-pressed="${D[k] === v}">${v}</button>`).join('')}</div></fieldset>`).join('')}
   <div class="two">${field('Sleep (hours)', 'sleep', D.sleep, .5)}${field('Body weight (kg)', 'bw', D.bw, .1)}</div></div>
  <div class="block"><h3>Journal</h3>
   <label class="fld"><span>How did today go?</span><textarea id="j-note" data-day="note" maxlength="4000" rows="4">${esc(D.note)}</textarea></label>
   <div class="two">${field('Bench top set (kg)', 'w', D.w, 2.5)}${field('Reps', 'r', D.r, 1)}</div>
   <div id="newtest">${testBtn(D)}</div></div>`;
}
const field = (n, k, v, step) => `<label class="fld"><span>${n}</span><input id="j-${k}" type="number" inputmode="decimal" step="${step}" data-day="${k}" value="${esc(v)}"></label>`;
const testBtn = D => (D.w && D.r ? `<button data-act="test">Use ${esc(D.w)} kg × ${esc(D.r)} as my new bench test</button>${D.r > 10 ? '<p class="small">Tests need 10 reps or fewer.</p>' : ''}` : '');
function advice(P, ses) {
  const r = M.readiness(S.days[day]); if (!r) return '';
  const hard = ses.filter(s => T[P.plan[s.id]].hard && !P.w.done[s.id]);
  if (!r.easy) return hard.length ? '<p class="note">Your check-in looks good for the hard session.</p>' : '';
  const why = r.why.join(' and ');
  return `<div class="note"><b>${esc(why[0].toUpperCase() + why.slice(1))} today.</b> ${hard.length && P.ph.id ? 'Consider swapping the hard session for Zone 2.<div class="row"><button class="pri" data-act="ease">Make today easy</button></div>' : 'Keep the effort easy.'}</div>`;
}
function card(P, s) {
  const t = P.plan[s.id], di = disc(P, s), done = P.w.done[s.id], fb = P.w.fb[s.id] || {}, id = P.k + s.id;
  return `<details class="ses" data-id="${id}" style="${tint(di)}"${open.has(id) ? ' open' : ''}><summary><b>${esc(T[t].n)}</b><small>${s.p === 'am' ? 'Morning ' + esc(S.settings.amT) : 'Evening ' + esc(S.settings.pmT)}, ${s.m} min</small><i>${done ? '✓' : ''}</i></summary>
  <div class="body">${lines(P, s).map(([h, l]) => `<h4>${esc(h)}</h4><ul>${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}
  ${t === 'rest' ? '' : `<label class="fld"><span>Effort (RPE)</span><select data-fb="rpe" data-slot="${s.id}"><option value="">Not recorded</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<option${fb.rpe === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
  <label class="fld"><span>Session notes (weights, splits, how it felt)</span><textarea data-fb="note" data-slot="${s.id}" maxlength="2000">${esc(fb.note)}</textarea></label>
  <button class="pri" data-act="done" data-slot="${s.id}">${done ? 'Mark not done' : 'Mark done'}</button>`}
  ${done ? '' : `<label class="fld"><span>Swap session</span><select data-over="${s.id}"><option value="">Automatic</option>${Object.keys(T).map(k => `<option value="${k}"${P.w.over[s.id] === k ? ' selected' : ''}>${esc(T[k].n)}</option>`).join('')}</select></label>`}</div></details>`;
}
function renderWelcome() {
  $('#v-today').innerHTML = `<h2>Set your numbers</h2><p>These set your bench weights and protein range. You can change them later.</p>
  <form id="welcome"><div class="two">
   <label class="fld"><span>Body weight (kg)</span><input id="f-bw" type="number" inputmode="decimal" step="any" min="20" max="400" required></label>
   <label class="fld"><span>Bench target (kg)</span><input id="f-target" type="number" inputmode="decimal" step="any" min="1" max="500" required></label>
   <label class="fld"><span>Recent bench set (kg)</span><input id="f-testW" type="number" inputmode="decimal" step="any" min="1" max="500" required></label>
   <label class="fld"><span>Reps in that set (1–10)</span><input id="f-testR" type="number" inputmode="numeric" min="1" max="10" required></label></div>
   <label class="fld"><span>Programme start (snaps to the Monday)</span><input id="f-start" type="date" value="${S.settings.start}" required></label>
   <button class="pri">Build my plan</button></form>
   <p class="small">Weeks 1–2 are an easy return phase. Moving from the artifact or another phone? Use Restore a backup in Setup instead.</p>`;
}

/* ---------- week ---------- */
function renderWeek() {
  const P = plan(week), { w } = P, m0 = parse(week), act = P.slots.filter(s => P.plan[s.id] !== 'rest');
  const hrs = act.reduce((a, s) => a + s.m, 0) / 60, hard = act.filter(s => T[P.plan[s.id]].hard).length;
  const max = Math.max(120, ...DAYS.map((_, d) => (+w.slots[d + '-am'] || 0) + (+w.slots[d + '-pm'] || 0)));
  const rest = DAYS.filter((_, d) => !act.some(s => s.d === d)).length, W = [];
  if (P.ph.id === 0) W.push('Return phase: keep everything easy, with one session a day at most.');
  if (P.missed.length && P.ph.id) W.push(`Did not fit: ${P.missed.map(x => T[x].n).join(', ')}. Free up a longer slot, or accept a lighter week.`);
  if (!rest && P.ph.id) W.push('No full rest day. One empty day a week protects your recovery.');
  if (hrs > 12) W.push(`${hrs.toFixed(1)} hours is a high volume and will slow strength gains. Trim Zone 2 first if the bench stalls.`);
  if (P.ph.id && !S.settings.gate.every(Boolean)) W.push('Your return-to-training check in Setup is not complete. Keep hard sessions easy until it is.');
  $('#v-week').innerHTML = `<div class="head"><h2>${esc(m0.getMonth() === addDays(m0, 6).getMonth() ? m0.getDate() : fmt(m0))}–${esc(fmt(addDays(m0, 6)))}</h2>${arrows('week', 'week')}</div><span class="phase">${esc(phaseTag(P))}</span>
  <div class="strip">${DAYS.map((n, d) => { const k = key(addDays(m0, d)); return `<button data-act="go" data-d="${k}" class="${k === today() ? 'now' : ''}" aria-label="Open ${esc(long(k))}"><span class="col">${P.slots.filter(s => s.d === d).map(s => `<span class="blk${w.done[s.id] ? ' done' : ''}" style="${tint(disc(P, s))};height:${s.m / max * 100}%">${s.m}′</span>`).join('')}</span><span>${n}<small>${addDays(m0, d).getDate()}</small></span></button>`; }).join('')}</div>
  <div class="key">${Object.entries(NAMES).map(([k, n]) => `<span><i style="--c:var(--${k})"></i>${n}</span>`).join('')}</div>
  <div class="stats"><div><b>${hrs.toFixed(1)} h</b>planned</div><div><b>${act.filter(s => w.done[s.id]).length}/${act.length}</b>sessions done</div><div><b>${hard}</b>hard session${hard === 1 ? '' : 's'}</div></div>
  ${W.map(x => `<p class="note">${esc(x)}</p>`).join('')}
  <div class="block"><h3>Your time, your sessions</h3><p class="small">Set the minutes you have free. The plan rebuilds around them; completed sessions stay put.</p></div>
  ${DAYS.map((n, d) => `<div class="dayrow"><h3>${n} ${addDays(m0, d).getDate()}</h3><div class="two">${['am', 'pm'].map(p => { const id = d + '-' + p, v = +w.slots[id] || 0, opts = [...new Set([...M.MINS, v])].sort((a, b) => a - b); return `<label class="fld"><span>${p === 'am' ? 'Morning' : 'Evening'}</span><select id="a-${id}" data-avail="${id}"${w.done[id] ? ' disabled' : ''}>${opts.map(m => `<option value="${m}"${m === v ? ' selected' : ''}>${m ? m + ' min' : 'Off'}</option>`).join('')}</select></label>`; }).join('')}</div>
   ${P.slots.filter(s => s.d === d).map(s => `<a href="#today" data-act="go" data-d="${key(addDays(m0, d))}" data-open="${s.id}" style="${tint(disc(P, s))}"><i></i>${esc(T[P.plan[s.id]].n)}<span class="small">${w.done[s.id] ? '✓ done' : s.m + ' min'}</span></a>`).join('')}</div>`).join('')}
  <div class="row"><button data-act="ics">Add week to calendar</button><button data-act="copy">Copy week as text</button><button data-act="default">Use these times every week</button><button data-act="unswap">Clear my swaps</button></div>`;
}

/* ---------- journal ---------- */
function entries() {
  const out = {}, at = k => (out[k] ||= { k, D: {}, ses: [] });
  for (const [k, D] of Object.entries(S.days)) if (Object.keys(D).length) at(k).D = D;
  for (const k of Object.keys(S.weeks)) {
    const P = plan(k);
    for (const s of P.slots) {
      const fb = P.w.fb[s.id] || {}, done = !!P.w.done[s.id];
      if (done || fb.note || fb.rpe) at(key(addDays(parse(k), s.d))).ses.push({ n: T[P.plan[s.id]].n, m: s.m, done, ...fb });
    }
  }
  return Object.values(out).sort((a, b) => (a.k < b.k ? 1 : -1));
}
const TREND = [['Body weight', 'kg', D => D.bw], ['Bench estimated 1RM', 'kg', D => D.w && D.r && e1rm(D.w, D.r)], ['Sleep', 'hours', D => D.sleep], ['Energy', 'out of 5', D => D.energy]];
let trend = 0;
function renderJournal() {
  const E = entries(), from = key(addDays(new Date(), -27)), recent = E.filter(e => e.k >= from && e.k <= today());
  const done = recent.flatMap(e => e.ses).filter(s => s.done), slept = recent.filter(e => e.D.sleep);
  $('#v-journal').innerHTML = `<div class="head"><h2>Journal</h2><button class="pri" data-act="go" data-d="${today()}">Write today</button></div>
  <p class="small">Last 28 days</p><div class="stats"><div><b>${done.length}</b>sessions done</div><div><b>${(done.reduce((a, s) => a + s.m, 0) / 60).toFixed(1)} h</b>trained</div><div><b>${slept.length ? (slept.reduce((a, e) => a + e.D.sleep, 0) / slept.length).toFixed(1) + ' h' : '–'}</b>average sleep</div></div>
  <label class="fld"><span>Trend</span><select id="trend">${TREND.map((t, i) => `<option value="${i}"${i === trend ? ' selected' : ''}>${t[0]}</option>`).join('')}</select></label>
  <svg class="chart" id="chart" role="img"></svg>
  <label class="fld"><span>Search your journal</span><input id="search" type="search" value="${esc(query)}"></label><div id="feed"></div>`;
  drawTrend(); renderFeed(E);
}
let feedMax = 60;
function renderFeed(E = entries()) {
  const q = query.trim().toLowerCase();
  const hit = E.filter(e => !q || [long(e.k), e.D.note, ...e.ses.flatMap(s => [s.n, s.note])].join(' ').toLowerCase().includes(q));
  $('#feed').innerHTML = hit.slice(0, feedMax).map(({ k, D, ses }) => {
    const facts = [D.sleep && `slept ${D.sleep} h`, D.energy && `energy ${D.energy}/5`, D.sore && `soreness ${D.sore}/5`, D.mood && `mood ${D.mood}/5`, D.bw && `${D.bw} kg`, D.w && `bench ${D.w} kg${D.r ? ' × ' + D.r : ''}`].filter(Boolean).join(', ');
    return `<button class="entry" data-act="go" data-d="${k}"><h3>${esc(long(k))}${k.slice(0, 4) === today().slice(0, 4) ? '' : ' ' + k.slice(0, 4)}</h3>${facts ? `<div class="small">${esc(facts[0].toUpperCase() + facts.slice(1))}</div>` : ''}${D.note ? `<p>${esc(D.note)}</p>` : ''}${ses.map(s => `<p><b>${s.done ? '✓ ' : ''}${esc(s.n)}</b>, ${s.m} min${s.rpe ? ', RPE ' + s.rpe : ''}${s.note ? '\n' + esc(s.note) : ''}</p>`).join('')}</button>`;
  }).join('') + (hit.length > feedMax ? '<button data-act="more">Show older entries</button>' : '') || `<p class="note">${q ? 'No entries match that search.' : 'Nothing here yet. Complete a session or write a check-in on Today.'}</p>`;
}
function drawTrend() {
  const svg = $('#chart'); if (!svg?.clientWidth) return;
  const [name, unit, get] = TREND[trend], pts = Object.keys(S.days).sort().map(k => [+parse(k), get(S.days[k])]).filter(p => p[1]);
  const WD = svg.clientWidth, H = 170, p = 38, txt = (x, y, s, a = 'start') => `<text x="${x}" y="${y}" text-anchor="${a}" font-size="13" fill="currentColor">${esc(s)}</text>`;
  svg.setAttribute('viewBox', `0 0 ${WD} ${H}`);
  if (pts.length < 2) { svg.innerHTML = txt(0, 80, 'Record this on two days to see a trend.'); svg.setAttribute('aria-label', name + ': not enough entries'); return; }
  const ys = pts.map(q => q[1]), lo = Math.min(...ys), hi = Math.max(...ys), x0 = pts[0][0], x1 = pts.at(-1)[0], sp = hi - lo || 1;
  const X = x => p + 6 + (x - x0) / (x1 - x0) * (WD - p - 14), Y = y => H - 40 - (hi === lo ? .5 : (y - lo) / sp) * (H - 60);
  svg.innerHTML = `<line x1="${p}" x2="${WD}" y1="${H - 26}" y2="${H - 26}" stroke="currentColor" opacity=".25"/>${txt(0, Y(hi) + 4, +hi.toFixed(1))}${hi === lo ? '' : txt(0, Y(lo) + 4, +lo.toFixed(1))}<polyline fill="none" stroke="#ff4a1c" stroke-width="3" stroke-linejoin="round" points="${pts.map(q => X(q[0]) + ',' + Y(q[1])).join(' ')}"/>${pts.length < 40 ? pts.map(q => `<circle cx="${X(q[0])}" cy="${Y(q[1])}" r="4" fill="#ff4a1c"/>`).join('') : ''}${txt(p, H - 6, fmt(new Date(x0)))}${txt(WD, H - 6, fmt(new Date(x1)) + ', ' + unit, 'end')}`;
  svg.setAttribute('aria-label', `${name}, ${unit}: from ${+ys[0].toFixed(1)} to ${+ys.at(-1).toFixed(1)}`);
}

/* ---------- bench ---------- */
let bar = null;
function renderBench() {
  const s = S.settings;
  $('#v-bench').innerHTML = `<h2>The road to ${esc(s.target)} kg</h2>
  <div class="two"><label class="fld"><span>Test weight (kg)</span><input id="s-testW" type="number" inputmode="decimal" step="2.5" data-set="testW" value="${esc(s.testW)}"></label><label class="fld"><span>Reps (1–10)</span><input id="s-testR" type="number" inputmode="numeric" data-set="testR" value="${esc(s.testR)}"></label></div>
  <div id="bnums"></div>
  <label class="fld"><span>Assumed gain: <b id="gainv">${esc(s.gain)}</b> kg a month</span><input id="s-gain" type="range" min="0.5" max="5" step="0.5" data-set="gain" value="${esc(s.gain)}"></label><p id="proj"></p>
  <p class="small">The app estimates your one-rep max from the test set, then trains you at 90% of it. Gains often run at 2–4 kg a month when you regain an old best, then slow to about 1 kg. Re-test after each 4-week block.</p>
  <div class="block"><h3>Bench this week</h3><table id="btab"></table></div>
  <div class="block"><h3>Plate loader</h3><label class="fld"><span>Weight on a 20 kg bar</span><input id="bar" type="number" inputmode="decimal" step="2.5" value="${esc(bar ?? M.trainingMax(s))}"></label><div class="plates" id="plates"></div><p id="ptxt"></p></div>`;
  benchNumbers(); plates();
}
function benchNumbers() {
  const s = S.settings, e = e1rm(s.testW, s.testR), tm = M.trainingMax(s), gap = Math.max(0, s.target - e), mo = Math.ceil(gap / s.gain), n = new Date();
  $('#bnums').innerHTML = `<div class="stats"><div><b>${e.toFixed(1)}</b>estimated 1RM</div><div><b>${tm}</b>training max</div><div><b>${gap ? gap.toFixed(1) : 'Done'}</b>${gap ? 'kg to go' : 'target reached'}</div></div><div class="track"><i style="width:${Math.min(100, e / s.target * 100)}%"></i></div>`;
  $('#proj').textContent = gap ? `At that rate you reach ${s.target} kg in about ${mo} month${mo > 1 ? 's' : ''}, around ${new Date(n.getFullYear(), n.getMonth() + mo, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}.` : 'You are at or past the target. Set a new one in Setup.';
  const P = plan(key(monday(new Date())));
  $('#btab').innerHTML = ['upperA', 'upperB'].map(t => `<tr><td><b>${esc(T[t].n)}</b></td><td>${esc(M.build(t, 60, P.ph, P.wk, tm).find(x => /Bench/.test(x[0]))[1].at(-1))}</td></tr>`).join('');
}
function plates() {
  const w = +$('#bar').value || 0, got = []; let side = (w - 20) / 2;
  for (const [p, c, h] of [[25, '#c62828', 86], [20, '#1f5fd1', 86], [15, '#8a6a00', 78], [10, '#23803e', 66], [5, '#666', 54], [2.5, '#555', 46], [1.25, '#777', 42]]) while (side >= p - 1e-9 && got.length < 20) { got.push([p, c, h]); side -= p; }
  $('#plates').innerHTML = got.map(([p, c, h]) => `<i style="background:${c};height:${h}px">${p}</i>`).join('');
  $('#ptxt').textContent = w < 20 ? 'Less than the bar.' : got.length ? `Each side: ${got.map(x => x[0]).join(' + ')} kg${side > .01 ? ` (${(side * 2).toFixed(2)} kg cannot be loaded)` : ''}` : side > .01 ? 'Too little to load with 1.25 kg plates.' : 'Empty bar.';
}

/* ---------- setup ---------- */
const GATE = ['No fever, and no feverish feeling, for at least 7 days', 'Resting heart rate within about 5 beats of normal', 'Normal daily life (stairs, walking, work) feels easy', 'Two easy sessions done with no unusual fatigue the next day'];
function renderSetup() {
  const s = S.settings, inp = (n, k, type, x = '') => `<label class="fld"><span>${n}</span><input id="s-${k}" type="${type}" data-set="${k}" value="${esc(s[k])}" ${x}></label>`;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone, dec = 'inputmode="decimal" step="any"';
  $('#v-setup').innerHTML = `<h2>Setup</h2>
  ${!inClaude && !standalone ? '<div class="note"><b>Add this app to your Home Screen</b><br>iPhone: in Safari, tap Share, then Add to Home Screen.<br>Android: in Chrome, open the ⋮ menu, then Add to Home screen.<br>Install it before you enter data: on iPhone the installed app keeps its own separate storage.</div>' : ''}
  ${inp('Programme start (snaps to the Monday)', 'start', 'date')}
  <div class="two">${inp('Morning start', 'amT', 'time')}${inp('Evening start', 'pmT', 'time')}${inp('Body weight (kg)', 'bw', 'number', dec)}${inp('Bench target (kg)', 'target', 'number', dec)}</div>
  <div class="block"><h3>Backup</h3><p>${inClaude ? 'Your journal syncs to your Claude account. A backup file moves it to the installed app.' : 'Your journal lives only on this phone. Save a backup file regularly: losing the phone or deleting the app loses the journal.'}</p><p class="small">Last backup: ${s.backup ? esc(long(s.backup)) : 'never'}</p>
   <div class="row"><button class="pri" data-act="backup">Save a backup</button><button data-act="pick">Restore a backup</button><input id="file" type="file" accept=".json,application/json" hidden></div><div id="restore"></div></div>
  <div class="block"><h3>Return-to-training check</h3><p class="small">After illness or a long break, tick these before any hard session. Chest pain, palpitations or breathlessness out of proportion to the effort mean stop and see your GP.</p>${GATE.map((g, i) => `<label class="gate"><input id="g-${i}" type="checkbox" data-gate="${i}"${s.gate[i] ? ' checked' : ''}><span>${g}</span></label>`).join('')}</div>
  <div class="block"><h3>How the programme runs</h3><table><tr><td><b>1–2</b></td><td><b>Return.</b> Easy cardio, light technique lifting, one session a day.</td></tr><tr><td><b>3–10</b></td><td><b>Build.</b> Sets of 8–10, aerobic base, sweet-spot bike and threshold runs.</td></tr><tr><td><b>11–18</b></td><td><b>Strength.</b> Heavier fives, paused work, short VO2 intervals.</td></tr><tr><td><b>19–26</b></td><td><b>Intensify.</b> Singles and triples, then re-test and repeat from Build.</td></tr></table><p class="small">Every fourth week of a block is a deload: lighter bars and fewer intervals.</p></div>
  <div class="block"><h3>Fuel</h3><p>Protein: <b id="protein"></b> a day, spread over 4–5 meals.</p><p>If you want to lose fat, keep the deficit to about 300–500 kcal a day, during Build. Eat at maintenance through Strength and Intensify if the bench is the priority.</p></div>`;
  protein();
}
const protein = () => { $('#protein').textContent = `${Math.round(S.settings.bw * 1.8)}–${Math.round(S.settings.bw * 2.2)} g`; };

/* ---------- files ---------- */
async function saveFile(name, data, type) {
  try {
    if (inClaude) { if (!downloads) { toast('Saving files is not available in this view.'); return false; } await downloads.save({ filename: name, data }); return true; }
    const file = new File([data], name, { type });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return true; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 6e4); return true;
  } catch (e) { toast(e?.name === 'AbortError' || e?.code === 'declined' ? 'Cancelled.' : 'The file could not be saved.'); return false; }
}
function ics(P) {
  const e = s => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n'), f = d => key(d).replace(/-/g, '') + 'T' + d.toTimeString().slice(0, 8).replace(/:/g, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Engine and iron//EN', ...P.slots.filter(s => P.plan[s.id] !== 'rest').flatMap(s => {
    const st = addDays(parse(P.k), s.d), [h, m] = (s.p === 'am' ? S.settings.amT : S.settings.pmT).split(':'); st.setHours(h, m);
    return ['BEGIN:VEVENT', `UID:${P.k}-${s.id}@engine-iron`, 'DTSTAMP:' + stamp, 'DTSTART:' + f(st), 'DTEND:' + f(new Date(+st + s.m * 6e4)), 'SUMMARY:' + e(T[P.plan[s.id]].n), 'DESCRIPTION:' + e(lines(P, s).map(([a, l]) => a + ': ' + l.join('; ')).join('\n')), 'END:VEVENT'];
  }), 'END:VCALENDAR', ''].join('\r\n');
}
const weekText = P => `Training week of ${fmt(parse(P.k))} (${phaseTag(P)})\n` + P.slots.map(s => `\n${DAYS[s.d]} ${s.p.toUpperCase()} ${s.m} min: ${T[P.plan[s.id]].n}\n` + lines(P, s).map(([h, l]) => `  ${h}: ${l.join('; ')}\n`).join('')).join('');

/* ---------- actions ---------- */
const dayWeek = () => key(monday(parse(day)));
const keepScroll = fn => { const y = scrollY; fn(); scrollTo(0, y); };
const go = v => { if (location.hash === '#' + v) route(); else location.hash = v; };
const ACT = {
  day: b => { day = +b.dataset.n ? key(addDays(parse(day), +b.dataset.n)) : today(); renderToday(); },
  week: b => { week = key(+b.dataset.n ? addDays(parse(week), 7 * b.dataset.n) : monday(new Date())); renderWeek(); },
  go: b => { day = b.dataset.d; if (b.dataset.open) open.add(dayWeek() + b.dataset.open); go('today'); },
  scale: b => {
    const v = +b.dataset.v, k = b.dataset.k; setDay(k, S.days[day]?.[k] === v ? '' : v);
    b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', S.days[day]?.[k] === +x.dataset.v));
  },
  done: b => {
    const P = plan(dayWeek()), s = P.slots.find(x => x.id === b.dataset.slot), was = P.w.done[s.id];
    editWeek(P.k, w => { if (was) delete w.done[s.id]; else w.done[s.id] = { t: P.plan[s.id], m: s.m, b: JSON.stringify(lines(P, s)) }; });
    keepScroll(renderToday); toast(was ? 'Marked not done.' : 'Session done and added to your journal.');
  },
  ease: () => {
    const P = plan(dayWeek()), d = dow(parse(day));
    editWeek(P.k, w => P.slots.filter(s => s.d === d && T[P.plan[s.id]].hard && !w.done[s.id]).forEach(s => { w.over[s.id] = 'z2'; }));
    renderToday(); toast('Hard session swapped for Zone 2.');
  },
  test: () => { const D = S.days[day]; if (D.r > 10) return; setting({ testW: D.w, testR: D.r }); keepScroll(renderToday); toast('Bench weights updated.'); },
  default: () => { setting({ defSlots: { ...peek(week).slots } }); toast('Saved. Untouched weeks now use these times.'); },
  unswap: () => { editWeek(week, w => { w.over = {}; }); keepScroll(renderWeek); toast('Swaps cleared.'); },
  copy: async () => { try { await navigator.clipboard.writeText(weekText(plan(week))); toast('Week copied.'); } catch { toast('The browser blocked copying.'); } },
  ics: () => saveFile(`training-week-${week}.ics`, ics(plan(week)), 'text/calendar'),
  more: () => { feedMax += 60; keepScroll(renderFeed); },
  backup: async () => { if (await saveFile(`engine-iron-${today()}.json`, JSON.stringify({ app: 'engine-iron', ...S }, null, 1), 'application/json')) { setting({ backup: today() }); renderSetup(); } },
  pick: () => $('#file').click(),
  restore: () => {
    const N = pendingImport; pendingImport = null;
    S = { settings: { ...N.settings, ready: true }, weeks: { ...S.weeks, ...N.weeks }, days: { ...S.days, ...N.days } };
    ['settings', ...Object.keys(N.weeks).map(k => 'w-' + k), ...Object.keys(N.days).map(k => 'd-' + k)].forEach(save);
    render(); toast('Backup restored.');
  },
};
function setDay(k, v) {
  const D = { ...S.days[day] }, ok = v === '' ? undefined : M.cleanDay({ [k]: v })[k];
  if (ok === undefined) delete D[k]; else D[k] = ok;
  S.days[day] = D; save('d-' + day);
  if (k === 'bw' && ok && !Object.keys(S.days).some(d => d > day && S.days[d].bw)) setting({ bw: ok });
  if (k === 'w' || k === 'r') $('#newtest').innerHTML = testBtn(D);
  if (['sleep', 'energy', 'sore'].includes(k)) { const P = plan(dayWeek()); $('#advice').innerHTML = advice(P, P.wk < 1 ? [] : P.slots.filter(s => s.d === dow(parse(day)))); }
  return v === '' || ok !== undefined;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) { e.preventDefault(); ACT[b.dataset.act](b); } });
document.addEventListener('toggle', e => { const id = e.target.dataset?.id; if (id && e.target.isConnected) open[e.target.open ? 'add' : 'delete'](id); }, true);
document.addEventListener('input', e => {
  const t = e.target, d = t.dataset;
  if (d.day) setDay(d.day, t.value);
  else if (d.fb) editWeek(dayWeek(), w => { const f = { ...w.fb[d.slot] }; if (t.value === '') delete f[d.fb]; else f[d.fb] = d.fb === 'rpe' ? +t.value : t.value; w.fb[d.slot] = f; });
  else if (d.set && t.type !== 'date') {
    const o = M.cleanSettings({ [d.set]: t.value }, {}); if (o[d.set] === undefined) return;
    setting(o); if (t.closest('#v-bench')) { $('#gainv').textContent = S.settings.gain; benchNumbers(); } else protein();
  } else if (t.id === 'bar') { bar = t.value; plates(); }
  else if (t.id === 'search') { query = t.value; renderFeed(); }
});
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.avail) { editWeek(week, w => { w.slots[d.avail] = +t.value; if (!+t.value) delete w.over[d.avail]; }); keepScroll(renderWeek); $('#a-' + d.avail).focus({ preventScroll: true }); }
  else if (d.over) { editWeek(dayWeek(), w => { if (t.value) w.over[d.over] = t.value; else delete w.over[d.over]; }); keepScroll(renderToday); }
  else if (d.gate) { const g = [...S.settings.gate]; g[+d.gate] = t.checked; setting({ gate: g }); }
  else if (d.set === 'start') { if (M.isDate(t.value)) { setting(M.cleanSettings({ start: t.value }, {})); t.value = S.settings.start; } }
  else if (d.set && t.type === 'number' && M.cleanSettings({ [d.set]: t.value }, {})[d.set] === undefined) { t.value = S.settings[d.set]; toast('That number is out of range, so the last one stays.'); }
  else if (d.day && t.type === 'number' && !setDay(d.day, t.value)) { t.value = ''; toast('That number is out of range, so it was not saved.'); }
  else if (t.id === 'trend') { trend = +t.value; drawTrend(); }
  else if (t.id === 'file' && t.files[0]) {
    try {
      const o = JSON.parse(await t.files[0].text());
      if (!o || !['settings', 'weeks', 'days', 'log'].some(k => o[k])) throw 0;
      pendingImport = M.cleanState(o, S.settings);
      $('#restore').innerHTML = `<div class="note">This backup holds ${Object.keys(pendingImport.days).length} journal days and ${Object.keys(pendingImport.weeks).length} planned weeks. It replaces your settings and any matching dates; other entries stay.<div class="row"><button class="pri" data-act="restore">Restore it</button></div></div>`;
    } catch { $('#restore').innerHTML = '<p class="note">That file is not an Engine &amp; iron backup.</p>'; }
    t.value = '';
  }
});
document.addEventListener('submit', e => {
  e.preventDefault(); if (e.target.id !== 'welcome') return;
  setting(M.cleanSettings({ ...Object.fromEntries(['bw', 'target', 'testW', 'testR', 'start'].map(k => [k, $('#f-' + k).value])), ready: true }, S.settings));
  navigator.storage?.persist?.().catch(() => {}); // asks the browser not to clear the journal
  render(); scrollTo(0, 0);
});

/* ---------- views ---------- */
const VIEWS = { today: renderToday, week: renderWeek, journal: renderJournal, bench: renderBench, setup: renderSetup };
const view = () => { const h = location.hash.slice(1); return Object.hasOwn(VIEWS, h) ? h : 'today'; };
function render() {
  const v = view();
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  document.querySelectorAll('nav a').forEach(a => (a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  VIEWS[v]();
}
function route() { render(); scrollTo(0, 0); }
addEventListener('hashchange', route);
addEventListener('resize', drawTrend);
// A phone app stays open for days: move on to the new date when it comes back into view.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || lastDate === today()) return;
  if (day === lastDate) day = today();
  week = key(monday(new Date())); lastDate = today(); render();
});
render(); connect();
if (!inClaude && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
