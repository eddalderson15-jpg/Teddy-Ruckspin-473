// Planner engine: dates, phases, session generation and prescriptions. No DOM, so it runs under Node tests.
const pad = n => String(n).padStart(2, '0');
export const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = k => { const [a, b, c] = k.split('-').map(Number); return new Date(a, b - 1, c); };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const dow = d => (d.getDay() + 6) % 7; // Monday = 0
export const monday = d => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -dow(d));
export const fmt = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const r25 = x => Math.round(x / 2.5) * 2.5;
export const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30));
export const trainingMax = s => r25(e1rm(+s.testW || 0, +s.testR || 1) * 0.9);

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MINS = [0, 30, 45, 60, 75, 90, 120, 150, 180];
export const SAMPLE = { '0-am': 45, '1-am': 45, '1-pm': 60, '2-am': 60, '3-am': 45, '3-pm': 60, '4-am': 45, '5-am': 120, '6-am': 75 };

// A programme set up at the weekend starts on the coming Monday.
export const defaultStart = now => addDays(monday(now), dow(now) >= 5 ? 7 : 0);
export const defaults = now => ({
  start: key(defaultStart(now)), amT: '06:00', pmT: '18:00', bw: 80, testW: 80, testR: 5, target: 120, gain: 2.5,
  gate: [false, false, false, false], defSlots: { ...SAMPLE }, ready: false,
});

// Rounded, not floored: a clock change makes the gap an hour short of whole weeks.
export const weekNo = (k, start) => Math.round((parse(k) - monday(parse(start))) / 6048e5) + 1;

export function phaseOf(wk) {
  if (wk <= 2) return { id: 0, n: 'Return', wib: Math.max(1, wk), deload: false };
  const w = wk - 3, blk = Math.floor(w / 4), wib = w % 4 + 1, id = [1, 1, 2, 2, 3, 3][blk % 6];
  return { id, n: ['Return', 'Build', 'Strength', 'Intensify'][id], wib, deload: wib === 4 };
}

export const T = {
  upperA: { n: 'Heavy bench + upper', d: 'str', hard: 1, min: 45, ideal: 75 },
  lower: { n: 'Legs + engine', d: 'str', hard: 1, min: 45, ideal: 60 },
  upperB: { n: 'Bench volume + back', d: 'str', min: 45, ideal: 60 },
  fullC: { n: 'Rig circuit', d: 'str', min: 30, ideal: 45 },
  long: { n: 'Long aerobic', d: 'bike', min: 60, ideal: 120 },
  swimA: { n: 'Swim: aerobic + drills', d: 'swim', min: 30, ideal: 45 },
  swimB: { n: 'Swim: threshold', d: 'swim', hard: 1, min: 30, ideal: 45 },
  runQ: { n: 'Run: intervals', d: 'run', hard: 1, min: 30, ideal: 45 },
  bikeQ: { n: 'Wattbike: intervals', d: 'bike', hard: 1, min: 30, ideal: 45 },
  easyRun: { n: 'Easy run', d: 'run', min: 30, ideal: 40 },
  z2: { n: 'Zone 2 flush + mobility', d: 'rec', min: 30, ideal: 45 },
  rest: { n: 'Rest', d: 'rest', min: 0, ideal: 0 },
};
export const isType = t => Object.hasOwn(T, t);
const NEEDS = ['upperA', 'lower', 'upperB', 'long', 'swimA', 'runQ', 'bikeQ', 'swimB', 'easyRun', 'fullC'];
export const discOf = (t, wk) => (t === 'long' ? (wk % 2 ? 'bike' : 'run') : T[t].d);

// w = {slots, over, done}. Swapped and completed sessions stay fixed; the rest are placed around them.
export function generate(w, ph) {
  // Placement depends on order, so pinning a completed session could reshuffle the others.
  // Keep the plan as it was unless a completed session no longer matches it.
  const plain = place(w, ph, false);
  const kept = plain.slots.every(s => !isType(w.done[s.id]?.t) || w.done[s.id].t === plain.plan[s.id]);
  return kept ? plain : place(w, ph, true);
}
function place(w, ph, pinDone) {
  const slots = [], plan = {}, missed = [];
  for (let d = 0; d < 7; d++) for (const p of ['am', 'pm']) {
    const id = d + '-' + p, m = +(w.slots[id] || 0);
    if (m > 0) slots.push({ id, d, p, m });
  }
  for (const s of slots) {
    const o = (pinDone && w.done[s.id]?.t) || w.over[s.id];
    if (o && isType(o)) plan[s.id] = o;
  }
  let free = slots.filter(s => !plan[s.id]);
  if (ph.id === 0) {
    const keep = [];
    for (let d = 0; d < 7; d++) {
      if (slots.some(s => s.d === d && plan[s.id] && plan[s.id] !== 'rest')) continue;
      const c = free.filter(s => s.d === d).sort((a, b) => b.m - a.m)[0];
      if (c) keep.push(c);
    }
    free.filter(s => !keep.includes(s)).forEach(s => { plan[s.id] = 'rest'; });
    free = keep;
  }
  const typesOn = d => slots.filter(s => s.d === d && plan[s.id]).map(s => plan[s.id]);
  const daysOf = t => slots.filter(s => plan[s.id] === t).map(s => s.d);
  const used = new Set(Object.values(plan));
  for (const n of NEEDS) {
    if (used.has(n)) continue;
    const t = T[n]; let best = null, bs = -1e9;
    for (const s of free) {
      if (plan[s.id] || s.m < t.min) continue;
      const on = typesOn(s.d);
      if (t.d === 'str' && on.some(x => T[x].d === 'str')) continue;
      if (t.hard && on.some(x => T[x].hard)) continue;
      if (n === 'upperA' || n === 'upperB') {
        if (daysOf(n === 'upperA' ? 'upperB' : 'upperA').some(d => Math.abs(d - s.d) < 2)) continue;
      }
      let sc = -Math.abs(s.m - t.ideal);
      if (n === 'long' && s.d >= 5) sc += 60;
      if (t.d === 'str' && s.p === 'pm') sc += 5;
      if (!on.length) sc += 12;
      if (sc > bs) { bs = sc; best = s; }
    }
    if (best) plan[best.id] = n; else missed.push(n);
  }
  for (const s of free) if (!plan[s.id]) plan[s.id] = 'z2';
  return { slots, plan, missed };
}

const L = m => `${m} m (${m / 20} lengths)`;

// The written session: [[heading, [line, ...]], ...]
export function build(type, mins, ph, wk, TM) {
  const b = p => r25(TM * p) + ' kg', P0 = ph.id === 0, dl = ph.deload, w = ph.wib - 1;
  const n = mins >= 75 ? 4 : mins >= 60 ? 3 : 2;
  const B = [], add = (h, l) => B.push([h, l]);
  if (type === 'upperA') {
    add('Cardio primer', [`Rower ${mins >= 60 ? 10 : 8} min: easy, ${P0 ? 'stay conversational' : 'last 2 min at a strong, steady pace'}`]);
    const main = P0 ? (ph.wib === 1 ? `3 × 8 @ ${b(.55)}, smooth, no grinding` : `4 × 6 @ ${b(.62)}`)
      : dl ? `3 × 5 @ ${b(.6)}, deload, move the bar fast`
      : ph.id === 1 ? `4 × 8 @ ${b(.675 + .025 * w)} (RPE 7–8); last set as many reps as possible, cap at 12`
      : ph.id === 2 ? `5 × 5 @ ${b(.75 + .025 * w)} (RPE 8)`
      : `Top single @ ${b(.9 + .025 * w)}, then 4 × 3 @ ${b(.8 + .025 * w)}`;
    add('Bench press', [`Ramp: bar × 10, ${b(.4)} × 5, ${b(.6)} × 3`, main]);
    const sets = P0 ? 2 : 0;
    add('Upper assistance', [`Seated cable row ${sets || 4} × 10`, `Incline dumbbell press ${sets || 3} × 10`, `Lat pulldown ${sets || 3} × 10–12`, `Cable triceps pushdown ${sets || 3} × 12–15`].slice(0, n));
    add('Cardio finish', [mins >= 75 ? 'Wattbike 10 min Zone 2 flush (RPE 3)' : 'Cross trainer 5 min easy']);
  } else if (type === 'upperB') {
    add('Cardio primer', ['Cross trainer 8 min, building to moderate']);
    add('Bench variation', [P0 ? `3 × 10 @ ${b(.5)}` : dl ? `3 × 6 @ ${b(.55)}`
      : ph.id === 1 ? `4 × 10 @ ${b(.6 + .025 * w)}, 1-second pause on the chest`
      : ph.id === 2 ? `4 × 6 paused @ ${b(.7 + .025 * w)}`
      : `6 × 3 @ ${b(.7)}, as fast as possible (speed work)`]);
    add('Back and arms', ['Pull-ups on the rig 4 × (1 short of failure); band or lat pulldown if needed', ph.id >= 2 ? `Close-grip bench 3 × 6 @ ${b(.65)}` : 'Single-arm dumbbell row 3 × 10 each', 'Cable face pulls 3 × 15', 'Cable curls 3 × 12'].slice(0, n));
    add('Cardio finish', [P0 ? 'Rower 8 min easy' : mins >= 60 ? 'Rower 10 min: 5 × (1 min hard / 1 min easy)' : 'Rower 6 min steady']);
  } else if (type === 'lower') {
    add('Cardio primer', [`Wattbike 10 min easy${P0 ? '' : ', with 3 × 10-second fast spins'}`]);
    const sq = P0 ? '3 × 8 at RPE 5, technique' : dl ? '3 × 5 at RPE 6' : ph.id === 1 ? '4 × 8 at RPE 7' : ph.id === 2 ? '5 × 5 at RPE 8' : '4 × 3 at RPE 8';
    add('Legs (squat rack, machines)', [`Back squat ${sq}`, 'Romanian deadlift 3 × 8 at RPE 7', 'Leg press 3 × 12', 'Dumbbell split squat 2 × 10 each leg'].slice(0, n));
    add('Core', ['Hanging knee raises on the rig 3 × 10', 'Sit-ups 2 × 20 (mat area)']);
    add('Cardio finish', ['Treadmill incline walk 10 min (10–12%, 5–6 km/h): easy on the legs']);
  } else if (type === 'fullC') {
    const r = Math.max(2, Math.floor((mins - 12) / 8)) - (P0 ? 1 : 0);
    add('Cardio primer', ['Rower 5 min easy']);
    add(`Circuit: ${r} round${r > 1 ? 's, 90 s rest between rounds' : ''}`, ['Rower 250 m', 'Dumbbell thrusters × 10', 'Pull-ups × 6 (rig)', 'Dips × 8 (rig)', 'Goblet squat × 12', 'Sit-ups × 15']);
    add('Cool-down', ['5 min stretching: chest, hip flexors, lats']);
  } else if (type === 'swimA' || type === 'swimB') {
    const tot = Math.round(mins * (P0 ? 30 : 40) / 100) * 100, rep = type === 'swimA' ? 200 : ph.id === 2 ? 200 : 100;
    const main = Math.max(rep * 2, Math.floor((tot - 540) / rep) * rep);
    add('Warm-up', [`${L(200)} easy, mixed strokes`]);
    add('Drills', ['6 × 40 m (2 lengths): catch-up, fingertip drag, 6-kick switch; 15 s rest']);
    if (P0 || (type === 'swimA' && dl)) add('Main set', [`${L(main)} continuous, easy, long strokes`]);
    else if (type === 'swimA') add('Main set', [`${main / rep} × ${L(rep)} steady (RPE 5), 20 s rest`]);
    else {
      const k = dl ? Math.max(2, Math.floor(main / rep / 2)) : main / rep;
      add('Main set', [`${k} × ${L(rep)} at threshold pace (RPE 7, the pace you could hold for 30 min), ${rep === 100 ? 15 : 20} s rest`]);
    }
    add('Cool-down', [`${L(100)} easy`]);
  } else if (type === 'runQ' || type === 'bikeQ') {
    const run = type === 'runQ', m = mins - 15;
    if (P0) add(run ? 'Run' : 'Wattbike', [`${mins - 5} min Zone 2 ${run ? '(RPE 3–4, full sentences), treadmill at 1%' : '(RPE 3–4), cadence 85–95'}`]);
    else {
      add('Warm-up', [run ? '10 min easy, then 4 × 20 s strides' : '10 min building, 3 × 30 s high cadence']);
      const [len, s] = (run
        ? [[4.5, '× 3 min at RPE 7, 90 s jog'], [7, '× 5 min at RPE 7–8, 2 min jog'], [12, '× 10 min tempo at RPE 7, 2 min jog']]
        : [[6, '× 4 min sweet spot (RPE 6–7, 88–93% FTP), 2 min easy'], [6, '× 3 min hard (RPE 8–9, 106–115% FTP), 3 min easy'], [13, '× 10 min threshold (RPE 7–8, 95–100% FTP), 3 min easy']])[ph.id - 1];
      // Never prescribe more work than the slot holds.
      const fit = Math.max(1, Math.floor(m / len));
      add('Main set', [`${dl ? Math.ceil(fit / 2) : fit} ${s}`]);
      add('Cool-down', [run ? '5 min walk or jog' : '5 min easy spin']);
    }
  } else if (type === 'long') {
    const d = discOf('long', wk), m = Math.min(mins - 5, P0 ? 60 : d === 'run' ? 100 : mins - 5);
    add(d === 'bike' ? 'Long ride (Wattbike or road)' : 'Long run', [`${m} min Zone 2 (RPE 3–4)`, m >= 75 ? 'Eat and drink as you would race: practise the habit' : 'Water only needed']);
    add('After', ['5 min stretching: calves, hips, thoracic spine']);
  } else if (type === 'easyRun') {
    add('Run', [`${mins - 8} min Zone 2 (RPE 3–4)${P0 ? '' : ', finish with 4 × 15 s strides'}`]);
    add('After', ['8 min mobility in the stretching area']);
  } else if (type === 'z2') {
    add('Cardio', [`Cross trainer or Wattbike ${mins - 15} min Zone 2 (RPE 3)`]);
    add('Mobility', ['15 min: pecs, lats, hips, thoracic spine']);
  } else if (type === 'rest') {
    add('Rest', ['No training in this slot. Walk if you like.']);
  }
  return B;
}

// Compares today's check-in with the day's plan. Returns advice, or null when nothing is recorded.
export function readiness(day) {
  if (!day || !(day.sleep || day.energy || day.sore)) return null;
  const why = [];
  if (day.sleep && day.sleep < 6) why.push('short sleep');
  if (day.energy && day.energy <= 2) why.push('low energy');
  if (day.sore && day.sore >= 4) why.push('high soreness');
  return { easy: why.length > 0, why };
}

/* ---------- stored data ---------- */
const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const num = (x, lo, hi) => { const n = Number(x); return x !== '' && x != null && Number.isFinite(n) && n >= lo && n <= hi ? n : undefined; };
const text = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
export const isDate = k => typeof k === 'string' && /^\d{4}-\d\d-\d\d$/.test(k) && key(parse(k)) === k;
const SLOT = /^[0-6]-(am|pm)$/;
const slotMap = (o, f) => Object.fromEntries(Object.entries(obj(o)).filter(([k]) => SLOT.test(k)).map(([k, v]) => [k, f(v)]).filter(([, v]) => v !== undefined));
const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));

export const cleanDay = v => {
  v = obj(v);
  return clean({ sleep: num(v.sleep, 0, 24), energy: num(v.energy, 1, 5), sore: num(v.sore, 1, 5), mood: num(v.mood, 1, 5), bw: num(v.bw, 20, 400), w: num(v.w, 1, 500), r: num(v.r, 1, 30), note: text(v.note, 4000) });
};
export const cleanWeek = v => {
  v = obj(v);
  return {
    slots: slotMap(v.slots, x => num(x, 0, 600)),
    over: slotMap(v.over, x => (isType(x) ? x : undefined)),
    // The original artifact stored done as true; the app stores what was done.
    done: slotMap(v.done, x => (x === true ? {} : x && typeof x === 'object' ? clean({ t: isType(x.t) ? x.t : undefined, m: num(x.m, 0, 600), b: text(x.b, 4000) }) : undefined)),
    fb: slotMap(v.fb, x => clean({ rpe: num(obj(x).rpe, 1, 10), note: text(obj(x).note, 2000) })),
  };
};
export const cleanSettings = (v, base) => {
  v = obj(v);
  const time = x => (/^\d\d:\d\d$/.test(x) ? x : undefined);
  const slots = slotMap(v.defSlots, x => num(x, 0, 600));
  return { ...base, ...clean({
    start: isDate(v.start) ? key(monday(parse(v.start))) : undefined, amT: time(v.amT), pmT: time(v.pmT),
    bw: num(v.bw, 20, 400), testW: num(v.testW, 1, 500), testR: num(v.testR, 1, 10), target: num(v.target, 1, 500), gain: num(v.gain, .5, 5),
    gate: Array.isArray(v.gate) ? [0, 1, 2, 3].map(i => v.gate[i] === true) : undefined,
    defSlots: v.defSlots ? slots : undefined, ready: typeof v.ready === 'boolean' ? v.ready : undefined, backup: isDate(v.backup) ? v.backup : undefined,
  }) };
};

// Accepts this app's backups and the original artifact's {settings, weeks, log} shape.
export function cleanState(o, base) {
  o = obj(o);
  const S = { settings: cleanSettings(o.settings, base), weeks: {}, days: {} };
  for (const [k, v] of Object.entries(obj(o.weeks))) if (isDate(k)) S.weeks[k] = cleanWeek(v);
  for (const [k, v] of Object.entries(obj(o.days))) if (isDate(k)) S.days[k] = cleanDay(v);
  for (const e of Array.isArray(o.log) ? o.log : []) {
    if (!e || !isDate(e.date)) continue;
    const old = S.days[e.date] || {}, add = cleanDay(e);
    if (old.note && add.note && old.note !== add.note) add.note = old.note + '\n' + add.note;
    S.days[e.date] = { ...old, ...add };
  }
  return S;
}
