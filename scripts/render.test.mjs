// Draws the pictures for made-up future dates and checks that nothing breaks, overlaps or goes stale.
// Run: node --test scripts/render.test.mjs   (KEEP=<folder> keeps the drawn files)
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const RENDER = fileURLToPath(new URL('render.mjs', import.meta.url));
const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
// a frozen copy: data/profile.json changes every day, the made-up dates must stay in its future
const PRESENT = load('fixtures/profile-2026-12-26.json');
const DIR = process.env.KEEP || mkdtempSync(join(tmpdir(), 'render-test-'));
after(() => { if (!process.env.KEEP) rmSync(DIR, { recursive: true, force: true }); });

// ---------------------------------------------------------------- simulator

const DAY = 864e5;
const parse = (iso) => new Date(iso + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** small seeded generator: the same date always gives the same data */
function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Data of a later day. size: typical day, idle: share of empty days, streakTo: no empty day up to this date,
 * tweak(days): last changes to all days, patch(data): last changes to the result.
 */
function simulate(date, { size = 22, idle = 0.25, streakTo = '2027-01-26', prs = 14, tweak, patch, seed = 7 } = {}) {
  const rnd = random(seed), lastKnown = PRESENT.days.at(-1).date, all = new Map(PRESENT.days.map((d) => [d.date, d.count]));
  for (let t = +parse(lastKnown) + DAY; t <= +parse(date); t += DAY) {
    const key = iso(t), wave = 1 + 0.8 * Math.sin(t / DAY / 23), big = rnd() < 0.04 ? 5 : 1, empty = rnd() < idle;
    all.set(key, key > streakTo && empty ? 0 : Math.max(1, Math.round(size * wave * big * rnd() * 1.6)));
  }
  const yearAgo = parse(date);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const start = +yearAgo - yearAgo.getUTCDay() * DAY;
  tweak?.(all);
  const days = [];
  for (let t = start; t <= +parse(date); t += DAY) days.push({ date: iso(t), weekday: new Date(t).getUTCDay(), count: all.get(iso(t)) ?? 0 });

  const d = structuredClone(PRESENT), total = sum(days.map((q) => q.count));
  d.generated = date;
  d.days = days;
  d.contributionsByMonth = {};
  d.contributionsByWeekdaySunFirst = Array(7).fill(0);
  for (const q of days) {
    d.contributionsByMonth[q.date.slice(0, 7)] = (d.contributionsByMonth[q.date.slice(0, 7)] ?? 0) + q.count;
    d.contributionsByWeekdaySunFirst[q.weekday] += q.count;
  }
  let end = days.length - 1, run = 0, longest = 0;
  if (!days[end].count) end--;
  let from = end;
  while (from >= 0 && days[from].count) from--;
  for (const q of days) longest = Math.max(longest, (run = q.count ? run + 1 : 0));
  d.currentStreak = end - from;
  d.streakEnd = end > from ? days[end].date : null;

  for (let y = +lastKnown.slice(0, 4); y <= +date.slice(0, 4); y++) {
    const fresh = [...all].filter(([k]) => k.startsWith(`${y}-`) && k > lastKnown && k <= date), old = d.years.find((r) => r.year === y);
    const row = old ?? { year: y, total: 0, private: 0, activeDays: 0 };
    row.total += sum(fresh.map(([, c]) => c));
    row.private = Math.round(row.total * 0.88);
    row.activeDays += fresh.filter(([, c]) => c).length;
    if (!old) d.years.push(row);
  }
  let added = 0;
  for (let t = Date.UTC(2027, 0, 1); t <= +parse(date); t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1)) {
    const n = Math.round(prs * 2 * rnd());
    if (n) d.mergedByMonth[iso(t).slice(0, 7)] = n;
    added += n;
  }
  d.totals = { contributions: total, private: Math.round(total * 0.89), mergedPRs: d.totals.mergedPRs + added, projects: d.totals.projects + Math.round(added / 5), activeDays: days.filter((q) => q.count).length, bestDay: days.reduce((a, q) => (q.count > a.count ? q : a)), longestRun: longest };
  d.openSource.merged = d.totals.mergedPRs;
  d.openSource.opened += added * 2;
  d.openSource.additionsMerged += added * 77;
  d.openSource.deletionsMerged += added * 9;
  d.languages[0].mergedPRs += added;
  patch?.(d);
  return d;
}

// ---------------------------------------------------------------- reading a picture

const WIDTH = (c) => (/[0-9+−→×–]/.test(c) ? 0.6 : /[mwMW]/.test(c) ? 0.82 : /[A-Z…★]/.test(c) ? 0.63 : /[ .,:;'’iljI]/.test(c) ? 0.26 : /[tfr\-()]/.test(c) ? 0.35 : 0.53);
const widthOf = (s, size) => sum([...s].map(WIDTH)) * size;
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Texts, poles and cards that are visible at rest, in picture coordinates. A counter is one text. */
function read(svg) {
  const texts = [], lines = [], cards = [], clips = new Map([...svg.matchAll(/<clipPath id="(\w+)"><rect ([^>]*)>/g)].map((m) => [m[1], attrs(m[2])]));
  const [w, h] = svg.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
  const stack = [{ k: 1, x: 0, y: 0, size: 16, shown: true }];
  let text = null;
  const put = (g, s, x, y, size, anchor = 'start', group) => {
    if (!s.trim() || !g.shown) return;
    const tw = widthOf(s, size), x0 = anchor === 'middle' ? x - tw / 2 : anchor === 'end' ? x - tw : x;
    const box = [g.x + x0 * g.k, g.y + (y - size * 0.72) * g.k, g.x + (x0 + tw) * g.k, g.y + (y + size * 0.03) * g.k];
    if (group?.box) { group.box[0] = Math.min(group.box[0], box[0]); group.box[2] = Math.max(group.box[2], box[2]); group.s += s; return; }
    const t = { s, box, size, card: g.card };
    if (group) Object.assign(group, t); else texts.push(t);
  };
  for (const [tag, close, name] of svg.slice(svg.indexOf('</defs>')).matchAll(/<(\/?)(\w+)[^>]*>|[^<]+/g)) {
    const g = stack.at(-1);
    if (!name) { if (text) text.run.push(plain(tag)); continue; }
    if (close) {
      if (name === 'g') { const q = stack.pop(); if (q.owner && q.counter.box) texts.push(q.counter); }
      if (name === 'text') {
        const { a, spans, run } = text, size = +(a['font-size'] ?? g.size);
        if (a.opacity !== '0') {
          if (g.counter) {
            const top = +g.clip.y, bottom = top + +g.clip.height;
            if (spans.length) spans.forEach((q, i) => { if (+q.y > top + g.size * 0.5 && +q.y < bottom) put(g, run[i], +q.x, +q.y, g.size, 'middle', g.counter); });
            else put(g, run.join(''), +a.x, +a.y, g.size, 'start', g.counter);
          } else if (spans[0]?.['fill-opacity'] === '0') {
            // an invisible word that only keeps the offset
            put(g, run.slice(1).join(''), +a.x + widthOf(run[0], size), +a.y, size);
          } else put(g, run.join('') + ' '.repeat(Math.round(sum(spans.map((q) => +(q.dx ?? 0))) / size / 0.26)), +a.x, +a.y, size, a['text-anchor']);
        }
        text = null;
      }
      continue;
    }
    const a = attrs(tag);
    if (name === 'g') {
      const q = { ...g, owner: false }, move = a.transform?.match(/translate\(([\d.-]+) ([\d.-]+)\)/), scale = a.transform?.match(/scale\(([\d.]+)\)/);
      if (a.opacity === '0') q.shown = false;
      if (scale) q.k *= +scale[1];
      if (move) { q.x += +move[1] * q.k; q.y += +move[2] * q.k; q.card = null; }
      if (a['font-size']) q.size = +a['font-size'];
      if (a['clip-path'] && a['font-size']) { q.counter = {}; q.owner = true; q.clip = clips.get(a['clip-path'].slice(5, -1)); }
      stack.push(q);
    }
    if (name === 'rect' && g.card === null && a.rx === '12') { g.card = [g.x, g.y, g.x + (+a.width + 2) * g.k, g.y + (+a.height + 2) * g.k]; cards.push(g.card); }
    if (name === 'text') text = { a, spans: [], run: [] };
    if (name === 'tspan') text.spans.push(a);
    const line = name === 'path' && a['stroke-width'] === '2' && !g.card && a.d.match(/^M([\d.-]+) ([\d.-]+)(?:H([\d.-]+))?V([\d.-]+)(?:H([\d.-]+))?(?:V([\d.-]+))?$/)?.slice(1).map(Number);
    if (line) {
      const [x0, y, left, v, to, pole] = line, x = left || x0;
      lines.push([x - 1, Math.min(y, v), x + 1, Math.max(y, v)]);
      if (to) lines.push([Math.min(x, to), v - 1, Math.max(x, to), v + 1]);
      if (pole) lines.push([to - 1, pole, to + 1, v]);
    }
  }
  return { w, h, texts, lines, cards };
}

const hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
/** the newest year against the one before, as soon as it is ahead; otherwise the last two complete years */
function expectedPair(d) {
  const [a, b, c] = d.years.slice(-3), open = !d.days.at(-1).date.endsWith('-12-31') && d.days.at(-1).date.startsWith(String(c.year));
  const [from, to] = c.total > b.total || !open ? [b, c] : [a, b];
  return from.total && to.total / from.total >= 1.1 ? { from, to } : null;
}

const BAD = /NaN|undefined|Infinity|null|\[object/;
/** Broken values of a picture. Repository and language names are left out: a real one may contain "null" or "NaN". */
function broken(svg, d) {
  const names = [d.name, ...d.own.flatMap((r) => [r.repo, r.what, String(r.version)]), ...d.languages.map((l) => l.lang), ...d.merged.flatMap((r) => [r.repo, r.repo.split('/').at(-1)])].filter(Boolean).sort((a, b) => b.length - a.length);
  const style = svg.match(/<style>[^<]*<\/style>/)[0], marks = svg.match(/<[^>]*>/g).join('\n');
  const words = [...svg.replace(style, '').matchAll(/>([^<]+)</g)].map(([, s]) => {
    const text = plain(s);
    // a long name is cut at the end
    if (text.endsWith('…') && names.some((n) => n.startsWith(text.slice(0, -1)))) return '';
    return names.reduce((t, n) => t.replaceAll(n, ''), text);
  });
  return [style, marks, ...words].flatMap((s) => { const at = s.search(BAD); return at < 0 ? [] : [s.slice(Math.max(0, at - 30), at + 30)]; });
}

/** The columns of a hero in painting order, as [middle of the top, height], and the month labels with their bracket. */
function readCalendar(svg) {
  const heights = new Map([...svg.matchAll(/@keyframes (\w+)\{.*?translateY\(([\d.]+)px\)/g)].map((m) => [m[1], +m[2]]));
  const columns = [...svg.matchAll(/<g class="(\w+)"><path [^>]*><path [^>]*><path d="M([\d.-]+) ([\d.-]+)l([\d.]+) -([\d.]+)[^"]*" fill="([^"]+)"/g)].map(([, k, x, y, dx, dy, fill]) => ({ x: +x + +dx, y: +y, dx: +dx, dy: +dy, h: heights.get(k), fill }));
  const labels = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="(\d+)" fill="[^"]+" font-weight="600" text-anchor="middle" class="\w+">([A-Z][a-z]{2})<\/text>(?:<text [^>]*text-anchor="middle"[^>]*>([\d,]+)<)?/g)]
    .map(([, x, y, size, month, total]) => ({ x: +x, y: +y, size: +size, month, total }));
  const brackets = [...svg.matchAll(/ d="M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)" stroke="([^"]+)" stroke-width="[\d.]+" stroke-dasharray/g)].map((m) => ({ from: [+m[1], +m[2]], to: [+m[3], +m[4]], color: m[5] }));
  const links = [...svg.matchAll(/ d="M([\d.]+) ([\d.]+)(?:H([\d.]+))?V([\d.]+)(?:H([\d.]+))?(?:V([\d.]+))?" fill="none"/g)].map((m) => ({ from: [+m[1], +m[2]], to: [+(m[5] ?? m[3] ?? m[1]), +(m[6] ?? m[4])], pole: m[6] !== undefined }));
  const markers = [...svg.matchAll(/<circle class="P \w+" cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
  return { columns, labels, brackets, links, markers };
}
/** upper and lower edge of a column at x */
const spanAt = (c, x) => { const e = c.dy * (1 - Math.abs(x - c.x) / c.dx); return e < 0 ? null : [c.y - e, c.y + c.h + e]; };
const covers = (c, [x0, y0, x1, y1]) => [Math.max(x0, c.x - c.dx), Math.min(x1, c.x + c.dx), Math.min(x1, Math.max(x0, c.x))].some((x) => { const s = x >= x0 && x <= x1 && spanAt(c, x); return s && s[0] < y1 && s[1] > y0; });

/** Flags, month names and columns of a hero must keep apart. */
function checkCalendar(want, svg, { w, texts }, d, phone) {
  const { columns, labels, brackets, links, markers } = readCalendar(svg), active = d.days.filter((q) => q.count).length, tile = columns[0]?.dx / 0.82 || 20;
  want(columns.length === active, `${columns.length} columns for ${active} active days`);
  const top = Math.max(...d.days.map((q) => q.count)), best = columns.find((c) => c.fill === (svg.includes('fill="#0d1117"/>') ? '#ffffff' : '#1f2328'));
  want(!active || (best && texts.some((t) => t.s === top.toLocaleString('en-US') && t.size > 40 && t.box[1] < 1200)), 'the best day has no flag');
  for (const t of texts) {
    const c = columns.find((q) => covers(q, t.box));
    want(!c, `"${t.s}" stands on ${c === best ? 'the best day' : 'a column'} at ${c?.x},${c?.y}`);
    want(t.box[0] >= 11 && t.box[2] <= w - 11, `"${t.s}" is too close to the edge: ${t.box.map(Math.round)} of ${w}`);
  }
  // a small name and the total of its neighbour on one line
  const tight = (a, b) => a.box[1] < b.box[3] && a.box[3] > b.box[1] && a.box[0] < b.box[2] + 7 && a.box[2] > b.box[0] - 7;
  const months = texts.filter((t) => labels.some((l) => l.size === t.size && Math.abs((t.box[0] + t.box[2]) / 2 - l.x) < 1 && (t.s === l.month || t.s === l.total)));
  months.forEach((a, i) => months.slice(i + 1).forEach((b) => want(!tight(a, b), `"${a.s}" and "${b.s}" read as one`)));
  const newest = d.days.at(-1).date.slice(0, 7);
  if (!d.contributionsByMonth[newest]) want(labels.at(-1)?.month !== parse(newest + '-01').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), 'a label for a month with nothing in it');

  // every marker stands on top of its column, not low on the side of one in front, and away from the best day
  const low = (c) => phone && c.y + c.h + c.x * 0.577 > 1100; // which half of the phone picture
  for (const [x, y] of markers) {
    const k = columns.findLastIndex((c) => Math.hypot(c.x - x, c.y - y) < 1);
    want(k >= 0, `no column under the marker ${x},${y}`);
    if (columns[k] === best) continue;
    const front = columns.slice(k + 1).map((c) => [c, spanAt(c, x)]).filter(([, q]) => q && q[0] < y && q[1] > y);
    want(front.every(([, q]) => y - q[0] < tile * 0.62), `the marker ${x},${y} is hidden`);
    want(Math.abs(x - best.x) >= tile * 1.9 || low(columns[k]) !== low(best), `the pole at ${x} touches the best day`);
  }

  // merged pull requests of a month: number, bracket and month name belong together
  const small = texts.find((t) => t.s.startsWith('PRs merged in ') && t.size <= 30 && t.s.length > 16);
  want(brackets.length === (small ? 1 : 0), `${brackets.length} brackets for ${small ? 1 : 0} flags`);
  if (small && brackets.length === 1) {
    const [{ from: P, to: Q }] = brackets, far = (l) => Math.hypot(l.x - Math.max(P[0], Math.min(l.x, Q[0])), l.y - l.size * 1.3 - (P[1] + Q[1]) / 2);
    // the name of its own month sits right under the line
    for (const t of months) for (let k = 0; t.s !== small.s.slice(14, 17) && k <= 20; k++) {
      const x = P[0] + ((Q[0] - P[0]) * k) / 20, y = P[1] + ((Q[1] - P[1]) * k) / 20;
      want(x < t.box[0] || x > t.box[2] || y < t.box[1] || y > t.box[3], `the bracket crosses "${t.s}"`);
    }
    want(labels.some((l) => l.month === small.s.slice(14, 17) && far(l) < 45), `the bracket of "${small.s}" is not at its month`);
    const num = texts.filter((t) => t.size > small.size && t.box[3] < small.box[1] + 4 && small.box[1] - t.box[3] < 30 && (Math.abs(t.box[0] - small.box[0]) < 2 || Math.abs(t.box[2] - small.box[2]) < 2))[0];
    want(num, 'the flag of the month has no number');
    for (const t of num ? months : []) want(!(num.box[1] < t.box[3] && num.box[3] > t.box[1] && num.box[0] < t.box[2] + 24 && num.box[2] > t.box[0] - 24), `"${num.s}" and the month label "${t.s}" read as one`);
    if (num && !phone) {
      want(links.length <= 1, 'more than one line');
      want(links.length || Q[0] - P[0] > 35, 'a short bracket without a line');
      // without a line the number stands far from every month label
      for (const t of links.length ? [] : months) want(!(num.box[1] < t.box[3] + 22 && num.box[3] > t.box[1] - 22 && num.box[0] < t.box[2] + 46 && num.box[2] > t.box[0] - 46), `"${num.s}" has no line and stands close to "${t.s}"`);
    }
    if (num && !phone && links.length) {
      const [{ from: a, to: b, pole }] = links, slope = (Q[1] - P[1]) / (Q[0] - P[0]);
      want(a[0] >= P[0] - 1 && a[0] <= Q[0] + 1 && Math.abs(P[1] + (a[0] - P[0]) * slope - a[1]) < 6, 'the line does not start at the bracket');
      const [x0, y0, x1, y1] = num.box, beside = b[1] > y0 - (pole ? 3 : 0) && b[1] < y1 + 2 && Math.min(Math.abs(b[0] - x0), Math.abs(b[0] - x1)) < 16, over = b[0] > x0 && b[0] < x1 && y0 - b[1] > 0 && y0 - b[1] < 16;
      want(beside || over, `the line ends at ${b}, the number "${num.s}" is at ${num.box.map(Math.round)}`);
    }
    if (num && !phone) {
      const rest = texts.filter((t) => t.box[0] >= 699 && t.box[1] > 660 && t.size === 21).concat(texts.filter((t) => t.size === 50));
      for (const t of rest) want(!(small.box[1] < t.box[3] && small.box[3] > t.box[1] && small.box[2] > t.box[0] - 22 && small.box[0] < t.box[2]), `"${small.s}" runs into "${t.s}"`);
    }
  } else want(!links.length, 'a line without a flag');

  // the phone picture has no hole under its headline
  if (phone && active) want(Math.min(...columns.map((c) => c.y - c.dy), ...texts.filter((t) => t.box[1] > 225).map((t) => t.box[1])) < 340, 'a hole under the headline');
}

function check(name, svg, d) {
  const problems = [], want = (ok, msg) => { if (!ok) problems.push(msg); };
  const bad = broken(svg, d);
  want(!bad.length, `bad value: ${bad[0]}`);
  for (const [, body] of svg.matchAll(/@keyframes \w+\{(.*?\})\}/g)) {
    const p = [...body.matchAll(/([\d.]+)%\{/g)].map((m) => +m[1]);
    want(p[0] === 0 && p.at(-1) === 100 && p.every((v, i) => !i || v >= p[i - 1]), `keyframes out of order: ${p.join(' ')}`);
  }
  want(!/(width|height|r|rx|ry)="-/.test(svg), 'negative size');

  const seen = read(svg), { w, h, texts, lines, cards } = seen;
  want(texts.length > 15, `only ${texts.length} texts found`);
  const at = (t) => `"${t.s}" [${t.box.map(Math.round)}]`;
  for (const t of texts) {
    const [x0, y0, x1, y1] = t.card ?? [0, 0, w, h];
    want(t.box[0] >= x0 && t.box[1] >= y0 && t.box[2] <= x1 && t.box[3] <= y1, `${at(t)} leaves ${t.card ? 'its card' : 'the picture'}`);
  }
  texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => want(!hit(a.box, b.box), `${at(a)} covers ${at(b)}`)));
  for (const l of lines) want(l[3] - l[1] < 420, `the pole [${l.map(Math.round)}] is too long`);
  for (const l of lines) for (const t of texts) want(!hit(l, t.box), `the line [${l.map(Math.round)}] crosses ${at(t)}`);
  for (const c of cards) want(c[2] <= w + 1 && c[3] <= h + 1, 'a card leaves the picture');

  // years: only the compared pair, the best year, and years of the window
  const pair = expectedPair(d), best = d.years.reduce((a, r) => (r.total >= a.total ? r : a));
  const all = texts.map((t) => t.s).join('\n'), window = d.days.flatMap((q, i, l) => (i === 0 || i === l.length - 1 ? [+q.date.slice(0, 4)] : []));
  if (name.includes('hero')) {
    checkCalendar(want, svg, seen, d, name.includes('phone'));
    const allowed = new Set([...window, ...(pair ? [pair.from.year, pair.to.year] : [best.year])]);
    for (const [y] of all.matchAll(/\b20[1-9]\d\b/g)) want(allowed.has(+y), `stale year ${y}`);
    const fact = pair ? new RegExp(`${pair.to.year} (against|vs) ${pair.from.year}`) : new RegExp(`in ${best.year}, ?(best year)?`);
    want(fact.test(all), 'the year fact is wrong');
    for (const [, v] of all.matchAll(/×([\d.]+)/g)) want(+v >= 1.1, `small factor ${v}`);
    if (!pair) want(!/×/.test(all), 'a factor without growth');
    const desc = svg.match(/<desc id="d">(.*?)<\/desc>/s)[1];
    want(desc.includes(String((pair?.to ?? best).year)), 'the description names another year');

    // streaks
    const alive = d.currentStreak >= 3, record = alive && d.currentStreak >= d.totals.longestRun, today = d.days.at(-1);
    if (!alive) want(!/still running|current streak|up to/.test(all), 'a dead streak');
    if (record) want([...all.matchAll(/\d days$/gm)].length === 1, 'the record streak needs exactly one flag');
    if (!today.count) want(!/still running/.test(all), 'today has nothing yet');
    // merged pull requests of the best month
    const flag = all.match(/PRs merged in (\w+)/);
    if (flag) {
      const whole = Object.keys(d.contributionsByMonth).filter((k, i) => i || d.days[0].date.endsWith('-01')), top = Math.max(...whole.map((k) => d.mergedByMonth[k] ?? 0));
      want(top >= 5 && texts.some((t) => t.s === top.toLocaleString('en-US')), 'wrong month of merged pull requests');
    }
  }
  if (name.includes('stats') && !pair) {
    // the best year keeps its height, and its total is said once
    const card = svg.slice(svg.indexOf('Contributions by year</text>'), svg.indexOf('My own tool</text>'));
    const bar = Math.max(...[...card.matchAll(/<rect class="R [^>]*height="([\d.]+)"/g)].map((m) => +m[1]), 0);
    want(!best.total || bar > 180, `the best year is only ${bar} high`);
    want(!card.includes(`>${best.total.toLocaleString('en-US')}</text>`), 'the best year repeats the headline');
  }
  assert.deepEqual([...new Set(problems)], [], name);
}

async function draw(label, d, verify = check) {
  const dir = join(DIR, label), input = join(dir, 'profile.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(input, JSON.stringify(d));
  await promisify(execFile)(process.execPath, [RENDER], { env: { ...process.env, DATA: input, OUT: dir } });
  const files = {};
  for (const n of ['hero', 'stats', 'hero-phone', 'stats-phone']) for (const theme of ['dark', 'light']) files[`${n}-${theme}`] = readFileSync(join(dir, `${n}-${theme}.svg`), 'utf8');
  for (const [n, svg] of Object.entries(files)) verify(`${label} ${n}`, svg, d);
  return Object.fromEntries(Object.entries(files).map(([n, svg]) => [n, read(svg).texts.map((t) => t.s)]));
}

// ---------------------------------------------------------------- tests

const zero = (from, to) => (all) => { for (let t = +parse(from); t <= +parse(to); t += DAY) all.set(iso(t), 0); };

test('the approved day', () => draw('present', PRESENT));

// only broken values count here: a tight label must not stop the daily refresh
test('current data file', () => draw('current', load('../data/profile.json'), (name, svg, d) => assert.deepEqual(broken(svg, d), [], name)));

test('names that look like broken values', async () => {
  const named = (d) => {
    d.merged.push({ repo: 'nullclaw/nullclaw', merged: 3, stars: 900000, lang: 'NaNo' }, { repo: 'x/undefined-behaviour-and-Infinity-in-one-very-long-name', merged: 2, stars: 800000, lang: 'C' });
    d.languages[1].lang = 'NaNo'; d.languages[2].lang = 'nullscript';
  };
  await draw('names', simulate('2027-01-10', { patch: named }));
  const d = simulate('2027-01-10', { patch: named }), svg = readFileSync(join(DIR, 'names', 'stats-dark.svg'), 'utf8');
  assert.match(svg, />nullclaw</);
  assert.equal(broken(svg.replace('>nullclaw<', '>null merged<'), d).length, 1);
  assert.equal(broken(svg.replace(/ x="[\d.]+"/, ' x="NaN"'), d).length, 1);
});

test('a failed run keeps the old pictures', async () => {
  await draw('all-or-nothing', simulate('2027-01-10'));
  const dir = join(DIR, 'all-or-nothing'), list = () => Object.fromEntries(readdirSync(dir).filter((f) => f !== 'profile.json').map((f) => [f, readFileSync(join(dir, f), 'utf8')])), before = list();
  assert.equal(Object.keys(before).length, 8);
  await assert.rejects(draw('all-or-nothing', simulate('2027-01-12', { patch: (d) => { d.languages[0].color = null; } })));
  assert.deepEqual(list(), before);
});

const DATES = ['2027-01-01', '2027-01-02', '2027-01-18', '2027-01-26', '2027-02-15', '2027-03-29', '2027-06-15', '2027-08-20', '2027-09-06', '2027-12-31', '2028-02-29'];
test('future dates', { concurrency: 4 }, async (t) => {
  await Promise.all(DATES.map((date) => t.test(date, () => draw(date, simulate(date)))));
});

test('the current streak becomes the longest', async () => {
  const pics = await draw('record', simulate('2027-01-18'));
  assert.ok(pics['hero-phone-dark'].includes('longest streak') && !pics['hero-phone-dark'].includes('current streak'));
  assert.ok(pics['hero-dark'].includes('longest streak, still running'));
});

test('today has no contributions yet', async () => {
  const pics = await draw('empty-today', simulate('2027-01-10', { tweak: zero('2027-01-10', '2027-01-10') }));
  assert.ok(pics['hero-dark'].some((s) => s.includes('up to Jan 9')));
});

test('data without streakEnd', () => draw('no-streak-end', simulate('2027-01-10', { patch: (d) => delete d.streakEnd })));

test('quiet year with a broken streak', async () => {
  await draw('quiet', simulate('2027-11-20', { size: 2, idle: 0.85, prs: 0, streakTo: '2026-12-27' }));
  await draw('silent-month', simulate('2027-03-20', { tweak: zero('2027-02-01', '2027-03-20') }));
});

test('very busy year', { concurrency: 3 }, async (t) => {
  const busy = (d) => {
    d.own[0].downloadsLastYear = 100000 + d.totals.contributions;
    d.combinedStarsOfMergedProjects = 12345678;
    d.merged[0].merged = 48; d.merged[1].merged = 114; d.merged[1].stars = 1396852;
    d.merged.push({ repo: 'someone/a-very-long-repository-name-for-testing', merged: 12, stars: 250000, lang: 'Swift' });
    d.languages[1].lang = 'Jupyter Notebook';
  };
  await Promise.all([
    t.test('12,000', () => draw('busy-12k', simulate('2027-10-05', { size: 45, idle: 0.05, prs: 30, patch: busy }))),
    t.test('25,000', () => draw('busy-25k', simulate('2027-12-20', { size: 95, idle: 0.02, prs: 110, patch: busy }))),
    t.test('one endless streak', () => draw('busy-streak', simulate('2028-01-15', { size: 60, streakTo: '2028-02-01', prs: 60, patch: busy }))),
  ]);
});

test('edges of the window', { concurrency: 4 }, async (t) => {
  const peak = (...dates) => (all) => dates.forEach((k) => all.set(k, 400));
  await Promise.all([
    t.test('two equal best days', () => draw('tie', simulate('2027-04-14', { tweak: peak('2026-10-07', '2027-02-10') }))),
    t.test('best day today', () => draw('best-today', simulate('2027-04-18', { tweak: peak('2027-04-18') }))),
    t.test('best day in the first week', () => draw('best-first', simulate('2027-04-21', { tweak: peak('2026-04-21') }))),
    t.test('54 weeks', () => { const d = simulate('2028-12-31'); assert.equal(Math.ceil(d.days.length / 7), 54); return draw('weeks-54', d); }),
    t.test('52 weeks', () => draw('weeks-52', simulate('2027-05-15', { patch: (d) => d.days.splice(0, 7) }))),
    t.test('nothing at all', () => draw('zero', simulate('2028-06-10', { tweak: (all) => { for (const k of all.keys()) all.set(k, 0); }, prs: 0, patch: (d) => { d.totals.private = 0; } }))),
  ]);
});

test('50 to 1,600 merged pull requests', { concurrency: 3 }, async (t) => {
  await Promise.all([50, 340, 600, 1600].map((n) => t.test(String(n), () => draw(`merged-${n}`, simulate('2027-02-15', { patch: (d) => { d.languages[0].mergedPRs += n - d.totals.mergedPRs; d.totals.mergedPRs = d.openSource.merged = n; d.languages[0].mergedPRs = Math.max(1, d.languages[0].mergedPRs); } })))));
});

test('a walk through two years', { concurrency: 4 }, async (t) => {
  const list = [];
  for (let k = 0, d = +parse('2027-01-05'); d < +parse('2028-12-31'); d += 37 * DAY, k++) list.push([iso(d), k]);
  await Promise.all(list.map(([date, k]) => t.test(date, () => draw(`walk-${date}`, simulate(date, { seed: 100 + k, size: 14 + (k % 5) * 9 })))));
});

/** the flag of the month is the only purple mark of the wide calendar */
const hasMonthFlag = (pics) => pics['hero-dark'].some((s) => s.startsWith('PRs merged in '));

// the daily pictures of the coming year: every third day, and the first days of each month
test('all of 2027', { concurrency: 4 }, async (t) => {
  const list = new Set(['2026-12-27', '2026-12-29', '2026-12-31']), shown = new Map();
  for (let d = +parse('2027-01-01'); d <= +parse('2027-12-31'); d += 3 * DAY) list.add(iso(d));
  for (let m = 1; m <= 12; m++) for (const day of ['01', '04']) list.add(`2027-${String(m).padStart(2, '0')}-${day}`);
  await Promise.all([...list].map((date) => t.test(date, async () => shown.set(date, hasMonthFlag(await draw(`day-${date}`, simulate(date)))))));
  // the flag may miss a day, for example when its month has just begun, but never several days in a row
  const dates = [...shown.keys()].sort(), missing = dates.filter((k) => !shown.get(k));
  assert.deepEqual(missing.filter((k) => missing.includes(dates[dates.indexOf(k) + 1])), [], 'no flag of the month on two dates in a row');
  assert.ok(missing.length <= 5, `no flag of the month: ${missing}`);
});

test('the flag of the month in the weeks with the least room', { concurrency: 4 }, async (t) => {
  const list = [];
  for (const [from, to] of [['2027-03-01', '2027-04-02'], ['2027-07-19', '2027-07-31']]) for (let d = +parse(from), k = 0; d <= +parse(to); d += 4 * DAY, k++) list.push([iso(d), 15 + (k % 4)]);
  await Promise.all(list.map(([date, seed]) => t.test(date, async () => assert.ok(hasMonthFlag(await draw(`tight-${date}`, simulate(date, { seed }))), 'no flag of the month'))));
});
