// The year in 3D: builds the animated profile SVGs from data/profile.json.
// Run: node scripts/render.mjs   (no dependencies, same input gives the same output)
// Optional env: DATA = other input file, OUT = other output folder.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = process.env.DATA || fileURLToPath(new URL('../data/profile.json', import.meta.url));
const OUT = process.env.OUT || fileURLToPath(new URL('../assets', import.meta.url));
const data = JSON.parse(readFileSync(DATA, 'utf8'));

// ---------------------------------------------------------------- palettes

const THEMES = {
  dark: {
    bg: '#0d1117', card: '#0d1117', plate: '#010409', plateEdge: '#21262d', line: '#30363d', soft: '#21262d',
    text: '#f0f6fc', body: '#c9d1d9', muted: '#9198a1', empty: '#161b22',
    // index 0 is an empty day, 5 is the extra step for the very best days
    levels: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353', '#a2ffb3'],
    sides: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353', '#52ea70'],
    accent: '#39d353', merged: '#ab7df8', del: '#f85149', head: '#ffffff',
    left: 0.74, right: 0.46, fade: 0.62, topEdge: 'rgba(255,255,255,.22)', dimTile: '#21262d', star: '#e3b341', term: '#010409', tool: ['#79c0ff', '#d2a8ff'],
    // the single best day has its own colour, so its flag clearly belongs to it
    bestTop: '#ffffff', bestLeft: '#c4ffd2', bestRight: '#7fd796', bestText: '#ffffff', light: '#ffffff', publicPart: '#79c0ff', cost: '#e3b341',
  },
  light: {
    bg: '#ffffff', card: '#ffffff', plate: '#f6f8fa', plateEdge: '#d1d9e0', line: '#d1d9e0', soft: '#eaeef2',
    text: '#1f2328', body: '#24292f', muted: '#59636e', empty: '#ebedf0',
    levels: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39', '#0e5526'],
    sides: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39', '#0e5526'],
    accent: '#1a7f37', merged: '#8250df', del: '#cf222e', head: '#0969da',
    left: 0.92, right: 0.74, fade: 0.76, topEdge: 'rgba(255,255,255,.45)', dimTile: '#dfe3e8', star: '#bf8700', term: '#f6f8fa', tool: ['#0969da', '#8250df'],
    bestTop: '#1f2328', bestLeft: '#3d444d', bestRight: '#25292e', bestText: '#1f2328', light: '#ffffff', publicPart: '#54aeff', cost: '#7d5a00',
  },
};

// ---------------------------------------------------------------- helpers

const COS = Math.cos(Math.PI / 6);
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const n1 = (v) => String(Math.round(v * 10) / 10);
const n3 = (v) => String(Math.round(v * 1000) / 1000);
const fmt = new Intl.NumberFormat('en-US').format;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const compact = (v) => (v >= 999500 ? (v / 1e6).toFixed(2) + 'M' : v >= 1000 ? Math.round(v / 1000) + 'k' : String(v));

const sum = (list) => list.reduce((a, b) => a + b, 0);
const plural = (n, word) => `${fmt(n)} ${word}${n === 1 ? '' : 's'}`;

/** Approximate text width: the viewer picks the font, so this is an estimate for a typical system font. */
function textWidth(s, size, bold = false) {
  let em = 0;
  for (const c of String(s)) em += /[0-9+−→×–]/.test(c) ? 0.6 : /[mwMW@]/.test(c) ? 0.82 : /[A-Z…]/.test(c) ? 0.63 : /[ .,:;'’!|iljI]/.test(c) ? 0.26 : /[tfr\-()/]/.test(c) ? 0.35 : 0.53;
  return em * size * (bold ? 1.03 : 1);
}
/** Shorten a name to the given width. */
function fit(s, width, size, bold) {
  if (textWidth(s, size, bold) <= width) return s;
  let cut = s;
  while (cut.length > 1 && textWidth(cut + '…', size, bold) > width) cut = cut.slice(0, -1);
  return cut.replace(/[-_. ]+$/, '') + '…';
}

/** Multiply a hex colour by f (f < 1 darkens). */
function shade(hex, f) {
  const c = [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f)));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** cubic-bezier presets, used as per-keyframe timing functions */
const EASE = {
  spring: 'cubic-bezier(.22,1.65,.42,1)',
  springSoft: 'cubic-bezier(.22,1.3,.42,1)',
  out: 'cubic-bezier(.16,1,.3,1)',
  in: 'cubic-bezier(.6,0,.9,.45)',
  inOut: 'cubic-bezier(.65,0,.35,1)',
  linear: 'linear',
  hold: 'step-end',
};

/** Collects CSS for one document. All tracks share the loop length T. */
class Sheet {
  constructor(T) { this.T = T; this.css = []; this.names = new Map(); this.defs = []; this.uid = 0; }
  id(p) { return p + (this.uid++).toString(36); }
  /** stops: [seconds, declarations, easing towards the next stop]. Returns a class name, shared if identical. */
  track(stops, fallback = 'linear') {
    let prev = -1;
    const body = stops.map(([t, css, ease]) => {
      let p = Math.round((t / this.T) * 1e5) / 1e3;
      if (p <= prev) p = Math.round((prev + 0.001) * 1e3) / 1e3;
      p = Math.min(p, 100); prev = p;
      return `${p}%{${css}${ease && ease !== fallback ? `;animation-timing-function:${EASE[ease]}` : ''}}`;
    }).join('');
    const key = fallback + body;
    if (!this.names.has(key)) {
      const name = this.id('k');
      this.names.set(key, name);
      this.css.push(`@keyframes ${name}{${body}}.${name}{animation:${name} ${this.T}s ${EASE[fallback] ?? 'linear'} infinite}`);
    }
    return this.names.get(key);
  }
  /** visible at rest, leaves at tOut, comes back at tIn */
  fade(tOut, tIn, { from = 'none', dim = 0, dur = 0.55 } = {}) {
    const on = 'opacity:1;transform:none', off = `opacity:${dim};transform:${from}`;
    return this.track([[0, on], [tOut, on, 'in'], [tOut + 0.3, off], [tIn, off, 'out'], [tIn + dur, on], [this.T, on]]);
  }
}

const text = (x, y, s, { size = 22, fill, weight = 400, anchor = 'start', cls = '', extra = '' } = {}) =>
  `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" fill="${fill}"${weight !== 400 ? ` font-weight="${weight}"` : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}${extra}>${esc(s)}</text>`;

/** Width of a counter whose highest value is top. */
const reelWidth = (size, top, decimals = 0) => { const digits = String(top).length; return digits * size * 0.625 + (decimals ? 1 : Math.floor((digits - 1) / 3)) * size * 0.31; };
/**
 * A counter built from digit reels. series: [[seconds, value]...] sorted, starting at 0 s and ending at the
 * loop end with the same value. Every reel is a strip of digits moved by translateY inside one clip.
 * Digits and commas that are not needed yet stay invisible, and the number keeps its left edge.
 * decimals: 1 puts a point before the last digit, so 128 reads 12.8.
 */
function reel(sheet, { x, y, size, series, fill, weight = 700, suffix = '', decimals = 0 }) {
  const top = Math.max(...series.map((s) => s[1]));
  const digits = String(top).length;
  const w = size * 0.625, comma = size * 0.31, lh = Math.round(size * 1.12);
  const breakAfter = (place) => (decimals ? place === decimals : place > 0 && place % 3 === 0);
  const visible = (v) => Math.max(String(v).length, decimals + 1);
  /** width of the leading places that value v does not use */
  const pad = (v) => {
    let sum = 0;
    for (let place = digits - 1; place >= visible(v); place--) sum += w + (breakAfter(place) ? comma : 0);
    return sum;
  };
  const width = reelWidth(size, top, decimals);

  /** one hold track following f(value); slow changes roll, fast ones step like a real odometer at speed */
  const follow = (f, css, roll = true) => {
    const changes = [];
    for (const [t, v] of series) if (!changes.length || changes.at(-1)[1] !== f(v)) changes.push([t, f(v)]);
    if (changes.length < 2) return '';
    const stops = [[0, css(changes[0][1])]];
    for (let k = 1; k < changes.length; k++) {
      const [t, to] = changes[k];
      const gap = Math.min(t - changes[k - 1][0], (changes[k + 1]?.[0] ?? sheet.T) - t);
      if (roll && gap > 0.16) stops.push([t - 0.02, css(changes[k - 1][1]), 'out'], [t + 0.12, css(to)]);
      else stops.push([t, css(to)]);
    }
    stops.push([sheet.T, css(changes.at(-1)[1])]);
    return sheet.track(stops, 'hold');
  };

  const clip = sheet.id('c');
  sheet.defs.push(`<clipPath id="${clip}"><rect x="${n1(x - 4)}" y="${n1(y - size * 0.86)}" width="${n1(width + 8)}" height="${n1(size * 1.06)}"/></clipPath>`);
  let out = '', cx = x;
  for (let place = digits - 1; place >= 0; place--) {
    const slotOf = (v) => (place >= visible(v) ? -1 : Math.floor(v / 10 ** place) % 10);
    const rest = slotOf(series[0][1]);
    const cls = follow(slotOf, (slot) => `transform:translateY(${(rest - slot) * lh}px)`);
    const strip = (cls ? [...'0123456789'].map((d, k) => [d, k]) : [[rest, rest]]).map(([d, k]) => `<tspan x="${n1(cx + w / 2)}" y="${n1(y + (k - rest) * lh)}">${d}</tspan>`).join('');
    out += `<text${cls ? ` class="${cls}"` : ''} text-anchor="middle">${strip}</text>`;
    cx += w;
    if (breakAfter(place)) {
      const mark = follow((v) => (place < visible(v) ? 1 : 0), (o) => `opacity:${o}`, false);
      out += `<text${mark ? ` class="${mark}"` : ''} x="${n1(cx + comma * 0.06)}" y="${n1(y)}">${decimals ? '.' : ','}</text>`;
      cx += comma;
    }
  }
  const shift = follow(pad, (p) => `transform:translateX(${n1(-p)}px)`);
  const tail = suffix ? text(x + width + size * 0.12, y, suffix, { size, fill, weight }) : '';
  return { svg: `<g clip-path="url(#${clip})" font-size="${size}" font-weight="${weight}" fill="${fill}"><g${shift ? ` class="${shift}"` : ''}>${out}</g></g>${tail}`, width };
}

/** Same number of samples per second whatever the source; keeps keyframes small. */
function thin(series, minGap) {
  const out = [];
  for (const s of series) {
    if (out.length && s[0] - out.at(-1)[0] < minGap && s !== series.at(-1)) continue;
    out.push(s);
  }
  return out;
}

/** Isometric box whose ground rhombus has its left corner at (x, y). w runs up-right, d runs down-right. */
function box({ x, y, w, d, h, color, pal, kL = '', kR = '', kT = '' }) {
  const dx = d * COS, wx = w * COS, dy = d / 2, wy = w / 2;
  const right = `<rect class="R ${kR}" x="${n1(x + dx)}" y="${n1(y + dy - h)}" width="${n1(wx)}" height="${n1(h)}" fill="${shade(color, pal.right)}"/>`;
  const left = `<rect class="L ${kL}" x="${n1(x)}" y="${n1(y - h)}" width="${n1(dx)}" height="${n1(h)}" fill="${shade(color, pal.left)}"/>`;
  const top = `<path${kT ? ` class="${kT}" style="--h:${n1(h)}px"` : ''} d="M${n1(x)} ${n1(y - h)}l${n1(wx)} ${n1(-wy)} ${n1(dx)} ${n1(dy)} ${n1(-wx)} ${n1(wy)}z" fill="${color}" stroke="${pal.topEdge}" stroke-width=".8"/>`;
  return right + left + top;
}

const BASE_CSS = `text{font-family:${FONT};font-variant-numeric:tabular-nums}
.L,.R{transform-box:fill-box;transform-origin:0 100%}.L{transform:skewY(30deg)}.R{transform:skewY(-30deg)}
.P{transform-box:fill-box;transform-origin:50% 50%}.B{transform-box:fill-box;transform-origin:50% 100%}.X{transform-box:fill-box;transform-origin:0 50%}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

function wrap(sheet, { w, h, pal, title, desc, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title>
<desc id="d">${esc(desc)}</desc>
<style>${BASE_CSS}
${sheet.css.join('\n')}</style>
<defs>${sheet.defs.join('')}</defs>
<rect width="${w}" height="${h}" fill="${pal.bg}"/>
${body}
</svg>
`;
}

// ---------------------------------------------------------------- facts

const { totals, openSource: oss } = data;
/** columns are weeks that start on Sunday; the first and the last week may be incomplete */
const OFFSET = new Date(data.days[0].date + 'T00:00:00Z').getUTCDay();
const days = data.days.map((d, i) => ({ ...d, week: Math.floor((i + OFFSET) / 7), day: (i + OFFSET) % 7 }));
const LAST = days.length - 1, WEEKS = days[LAST].week + 1;
const weekSum = Array.from({ length: WEEKS }, (_, w) => sum(days.filter((d) => d.week === w).map((d) => d.count)));
const publicCount = totals.contributions - totals.private;
/** the first of the best days */
const best = days.reduce((a, d) => (d.count > a.count ? d : a)), bestIdx = days.indexOf(best);

const years = [...data.years].sort((a, b) => a.year - b.year);
/** the year that is still going on */
const openYear = days[LAST].date.endsWith('-12-31') ? 0 : +days[LAST].date.slice(0, 4);
/**
 * The one comparison used everywhere: the newest year against the one before once it is ahead, otherwise the last two
 * complete years. Without real growth (under 1.1) the same places show the best year instead.
 */
const growth = (() => {
  const [c, b, a] = [years.at(-1), years.at(-2), years.at(-3)];
  const [from, to] = c && b && (c.total > b.total || c.year !== openYear) ? [b, c] : [a, b];
  const factor = from?.total ? to.total / from.total : 0;
  if (factor >= 1.1) {
    return {
      factor, from, to, big: `×${factor < 100 ? factor.toFixed(1) : fmt(Math.round(factor))}`,
      wide: [`${to.year} against ${from.year}:`, `${fmt(from.total)} → ${fmt(to.total)}`], phone: ['growth,', `${to.year} vs ${from.year}`],
      card: [to === c ? 'growth in one year' : `growth, ${to.year} against ${from.year}`, `active days: ${from.activeDays} → ${to.activeDays}`],
      desc: `${fmt(to.total)} in ${to.year} against ${fmt(from.total)} in ${from.year}.`,
    };
  }
  const top = years.reduce((m, r) => (r.total >= m.total ? r : m));
  return {
    factor: 0, to: top, big: fmt(top.total), wide: [`contributions in ${top.year},`, 'the best year so far'], phone: ['contributions', `in ${top.year}, best year`],
    card: [`in ${top.year}, the best year`, `active days: ${top.activeDays}`], desc: `Best year: ${top.year} with ${fmt(top.total)}.`,
  };
})();

/** longest unbroken run of active days */
const run = (() => {
  let top = { len: 0 }, start = 0, len = 0;
  days.forEach((d, i) => {
    if (d.count) { if (!len) start = i; len++; if (len > top.len) top = { len, from: start, to: i }; } else len = 0;
  });
  return top;
})();
/** the run that is still alive, or null when it is shorter than 3 days. An empty last day does not end it: that day is not over */
const streak = (() => {
  const end = data.streakEnd ? days.findIndex((d) => d.date === data.streakEnd) : days[LAST].count ? LAST : LAST - 1;
  if (end < LAST - 1 || !days[end]?.count) return null;
  let from = end;
  while (from > 0 && days[from - 1].count) from--;
  // a run that fills the whole window may have started before it
  const len = from ? end - from + 1 : Math.max(end + 1, data.currentStreak ?? 0);
  return len >= 3 ? { len, from, to: end } : null;
})();
/** the current streak is also the longest one: one flag is enough */
const isRecord = !!streak && streak.len >= run.len;
const shortDate = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8)}`;

/** colour step of a day, relative to the best day */
const level = (c) => { const p = c / best.count; return c === 0 ? 0 : p < 0.018 ? 1 : p < 0.057 ? 2 : p < 0.174 ? 3 : p < 0.545 ? 4 : 5; };

/** months along the edge: key, label, first and last week, total */
const months = [...new Set(days.map((d) => d.date.slice(0, 7)))].map((key) => {
  const own = days.filter((d) => d.date.startsWith(key));
  return {
    key, name: MONTHS[+key.slice(5) - 1], total: sum(own.map((d) => d.count)), first: own[0].week, last: own.at(-1).week, firstIdx: days.indexOf(own[0]), lastIdx: days.indexOf(own.at(-1)),
    active: own.filter((d) => d.count).length, best: Math.max(...own.map((d) => d.count)), prs: data.mergedByMonth[key] ?? 0,
  };
});
const busiest = months.reduce((a, m) => (m.total > a.total ? m : a));
/** the window usually opens in the middle of a month */
const firstIsWhole = days[0].date.endsWith('-01');
/** the same month name can stand at both ends of the window, then the year is needed */
const yearIfTwice = (m) => (months.filter((q) => q.name === m.name).length > 1 ? m.key.slice(0, 4) : '');
/** the month with the most merged pull requests, or null when no month has 5 */
const prMonth = months.filter((m) => m.prs >= 5 && (m !== months[0] || firstIsWhole)).reduce((a, m) => (a && a.prs > m.prs ? a : m), null);

// ---------------------------------------------------------------- hero timeline

/** seconds. tour: the finished year is explained, sink: back to a flat calendar, sweep: the year is built, ripple: finale */
const HERO = { T: 17.5, tour: { run: 0.4, month: 1.35, now: 2.35 }, sink: 3.3, sinkStep: 0.025, sinkDur: 0.42, sweep: 5.2, sweepEnd: 13.8, ripple: 14.35, rippleStep: 0.05 };

/** busy weeks get more time, so the playhead slows down where the story is */
const weekStart = (() => {
  const weight = weekSum.map((s) => 1 + Math.sqrt(s) * 0.085);
  const all = weight.reduce((a, b) => a + b, 0), span = HERO.sweepEnd - HERO.sweep;
  let t = HERO.sweep;
  return [...weight, 0].map((v) => { const at = t; t += (v / all) * span; return at; });
})();
const dayTime = (i) => weekStart[days[i].week] + (days[i].day / 7) * (weekStart[days[i].week + 1] - weekStart[days[i].week]);
const sinkTime = (w, d = 0) => HERO.sink + (WEEKS - 1 - w) * HERO.sinkStep + d * 0.018;
/** the finale starts under the best day and reaches every other day after its real distance on the calendar */
const fromBest = (i) => Math.hypot(days[i].week - best.week, days[i].day - best.day);
const rippleTime = (i) => HERO.ripple + fromBest(i) * HERO.rippleStep;
// a best day near either end: wait until its columns stand, and still reach the far end before the loop closes
for (let pass = 0; pass < 3; pass++) {
  const active = days.flatMap((d, i) => (d.count ? [i] : [])), far = Math.max(1, ...active.map(fromBest));
  HERO.ripple = Math.max(HERO.ripple, ...active.map((i) => dayTime(i) + 0.8 - fromBest(i) * HERO.rippleStep));
  HERO.rippleStep = Math.min(HERO.rippleStep, (HERO.T - 1.12 - HERO.ripple) / far);
}
/** one pass of the wave, as [seconds after arrival, share of the full lift, easing] */
const WAVE = [[0, 0, 'inOut'], [0.3, 1, 'inOut'], [0.66, 0, 'out'], [0.86, 0.2, 'inOut'], [1.1, 0]];

/** counter that rewinds with the sinking wave and then really counts day by day */
function liveSeries(valueAfterDay) {
  const end = valueAfterDay(days.length - 1);
  const s = [[0, end]];
  for (let k = 1; k <= 30; k++) {
    const p = k / 30, w = Math.round((1 - p) * WEEKS) * 7 - 1 - OFFSET;
    s.push([HERO.sink + p * (WEEKS * HERO.sinkStep + 0.15), k === 30 ? 0 : w < 0 ? 0 : valueAfterDay(Math.min(w, days.length - 1))]);
  }
  days.forEach((_, i) => s.push([dayTime(i) + 0.1, valueAfterDay(i)]));
  s.push([HERO.T, end]);
  return thin(s, 0.03);
}
const running = (() => {
  let total = 0, active = 0;
  return days.map((d) => { total += d.count; if (d.count) active++; return { sum: total, active }; });
})();

/** visible with the finished year, away (or dimmed) while the year is being counted */
const restTrack = (sheet, dim = 0) => sheet.track([[0, 'opacity:1'], [HERO.sink, 'opacity:1'], [HERO.sink + 0.2, `opacity:${dim}`], [HERO.sweepEnd + 0.3, `opacity:${dim}`], [HERO.sweepEnd + 0.6, 'opacity:1'], [HERO.T, 'opacity:1']]);
/** the opposite: only while counting. Never overlaps restTrack */
const liveTrack = (sheet) => sheet.track([[0, 'opacity:0'], [HERO.sink + 0.25, 'opacity:0'], [HERO.sink + 0.45, 'opacity:1'], [HERO.sweepEnd + 0.05, 'opacity:1'], [HERO.sweepEnd + 0.25, 'opacity:0'], [HERO.T, 'opacity:0']]);

// ---------------------------------------------------------------- hero field

/** boxes are [left, top, right, bottom] */
const hit = (a, b, padX = 0, padY = padX) => a[0] < b[2] + padX && a[2] > b[0] - padX && a[1] < b[3] + padY && a[3] > b[1] - padY;

/** The longest quiet stretch of a strip as [from, to) without its edge weeks, or null when it is short. */
function quietWeeks(r) {
  const calm = Math.max(...weekSum) * 0.03;
  let top = [0, 0], start = r.from;
  for (let w = r.from; w <= r.to + 1; w++) if (w > r.to || weekSum[w] > calm) { if (w - start > top[1] - top[0]) top = [start, w]; start = w + 1; }
  return top[1] - top[0] >= 7 ? [top[0] + 1, top[1] - 1] : null;
}

/** share of a tile that stays empty on each side */
const GAP = 0.09;

/**
 * Where everything of a calendar stands, without drawing it, so several heights can be compared.
 * strips: [{from, to, x, y}] week ranges with the screen position of their left corner. lower: share of the usual column height.
 */
function calendar({ width, s, strips, maxH: tallest, lower = 1, ceiling = () => 0, avoid = [], labelSize, labelGap, firstNudge = 0, wave = 1.8 }) {
  const size = 1 - 2 * GAP, dx = size * COS * s, dy = size * 0.5 * s;
  const stripOf = (w) => strips.find((r) => w >= r.from && w <= r.to);
  const on = (r, w, d, z = 0) => [r.x + (w - r.from + d) * COS * s, r.y - (w - r.from) * 0.5 * s + d * 0.5 * s - z];
  // lower all columns when one would leave the picture or stand in a text
  const roof = (d) => { const [x, y] = on(stripOf(d.week), d.week + 0.5, d.day + 0.5); return y - ceiling(x, d === best, stripOf(d.week)) - 4; };
  const maxH = Math.max(60, lower * Math.min(tallest, ...days.filter((d) => d.count).map((d) => 4 + roof(d) / (d.count / best.count) ** 0.72)));
  const heightOf = (c) => (c ? 4 + (maxH - 4) * (c / best.count) ** 0.72 : 0);

  // columns in painting order: a later one stands in front of an earlier one. x, y: middle of the top
  const columns = days.map((d, i) => {
    const strip = stripOf(d.week), h = heightOf(d.count), [x, y] = on(strip, d.week + 0.5, d.day + 0.5, h);
    return { i, week: d.week, day: d.day, strip, h, x, y, light: level(d.count) === 5, box: [x - dx, y - dy, x + dx, y + h + dy] };
  }).sort((a, b) => a.strip.from - b.strip.from || b.week - a.week || a.day - b.day);
  /** height of the column above a point of the picture, or a negative number when the point is not on it */
  const above = (c, x, y) => { const e = dy * (1 - Math.abs(x - c.x) / dx); return e < 0 || y > c.y + c.h + e ? -1 : y - (c.y - e); };
  columns.forEach((c, k) => {
    if (!c.h) return;
    const near = columns.filter((q) => q !== c && q.h && q.strip === c.strip && Math.abs(q.x - c.x) < 2 * dx);
    const front = near.filter((q) => q.week < c.week || (q.week === c.week && q.day > c.day)), behind = near.filter((q) => !front.includes(q));
    // how deep the middle of the top is hidden behind a column in front, and how far the tallest one behind rises over it
    c.hidden = Math.max(0, ...front.map((q) => above(q, c.x, c.y)));
    c.backdrop = Math.max(0, ...behind.map((q) => above(q, c.x, c.y)));
  });

  // month names with their totals along the front edge
  const tags = months.map((m, k) => {
    const strip = stripOf(Math.round((m.first + m.last) / 2));
    const mid = (Math.max(m.first, strip.from) + Math.min(m.last, strip.to) + 1) / 2;
    const [mx, y] = on(strip, mid, 7.35 + labelGap), x = k ? mx : mx - labelSize * firstNudge;
    // the window opens mid-month: a small total there reads as a date ("Dec 25"), so it stays hidden.
    // a month that has just begun gets its label after a few days, before that there is nothing to tell
    return { m, x, y, sum: k > 0 || firstIsWhole, gone: k > 0 && k === months.length - 1 && (!m.total || m.lastIdx - m.firstIdx < 3) };
  });
  /** what a tag covers when it is moved by k weeks along the edge */
  const tagBoxes = (t, k) => {
    const half = Math.max(textWidth(t.m.name, labelSize, true), t.sum ? textWidth(fmt(t.m.total), labelSize, true) : 0) / 2;
    const x = Math.min(t.x + k * COS * s, width - 14 - half), y = t.y - k * 0.5 * s;
    const line = (str, base) => { const w = textWidth(str, labelSize, true) / 2; return [x - w, base - labelSize * 0.74, x + w, base + labelSize * 0.08]; };
    return { x, y, name: line(t.m.name, y), total: line(fmt(t.m.total), y + labelSize * 1.12) };
  };
  // months cut by the window or by the fold can come too close to a neighbour: slide a little, then drop the total, then the name.
  // the newest month goes first, the others make room for it; without room for its total it waits
  const taken = [], free = (b) => !avoid.some((q) => hit(b, q, 3)) && !taken.some((q) => hit(b, q, 9, 3));
  for (const t of tags.toReversed()) {
    if (t.gone) continue;
    const tries = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2].map((k) => tagBoxes(t, k));
    const found = tries.find((b) => free(b.name) && (!t.sum || free(b.total)));
    const only = found ?? tries.find((b) => free(b.name));
    if (!found) t.sum = false;
    if (!only || (!found && t === tags.at(-1))) { t.gone = true; continue; }
    Object.assign(t, { x: only.x, y: only.y });
    taken.push(only.name, ...(t.sum ? [only.total] : []));
  }

  // line along the front edge under the month with the most merged pull requests, in the strip that carries its name
  let bracket = null;
  if (prMonth) {
    const strip = tags.find((t) => t.m === prMonth), r = stripOf(Math.round((prMonth.first + prMonth.last) / 2));
    const own = days.flatMap((d, i) => (i >= prMonth.firstIdx && i <= prMonth.lastIdx && d.week >= r.from && d.week <= r.to ? [i] : []));
    const edge = (q, d) => on(r, days[q].week + (days[q].day + d) / 7, 7.35 + 0.72);
    if (!strip.gone) bracket = { from: edge(own[0], 0), to: edge(own.at(-1), 1) };
    // a label that slid along the edge can reach into the line: it ends before that
    const others = tags.filter((t) => t !== strip && !t.gone).map((t) => tagBoxes(t, 0).name);
    const [bw, bh] = bracket ? [bracket.to[0] - bracket.from[0], bracket.to[1] - bracket.from[1]] : [0, 0];
    for (const [end, dir] of [['to', -1], ['from', 1]]) for (let k = 0; bracket && k < 12; k++) {
      const [x, y] = bracket[end];
      if (!others.some((b) => hit([x, y, x, y], b, 7))) break;
      bracket[end] = [x + dir * bw / 20, y + dir * bh / 20];
    }
  }
  return { s, strips, maxH, lift: s * wave, stripOf, on, heightOf, columns, tags, taken, bracket, labelSize, best: columns.find((c) => c.i === bestIdx) };
}

/**
 * Draws the calendar.
 *
 * A column is one solid block that slides up through the floor, so it needs a single animated group. The part below the
 * floor is hidden without any clip: tiles are painted back to front, and every floor cell is opaque and painted after
 * the columns behind it. What sticks out in front of the plate is covered by the background.
 */
function field(sheet, pal, { s, strips, maxH, lift, stripOf, on, heightOf, tags, bracket: line, labelSize }) {
  const g = GAP, size = 1 - 2 * g, dx = size * COS * s, dy = size * 0.5 * s;
  const buried = (h) => Math.ceil(lift + 3 + h * 0.12);
  const poly = (pts) => 'M' + pts.map((p) => p.map(n1).join(' ')).join('L') + 'z';

  // tall faces get darker towards the floor. Low ones are solid: gradients are the most expensive thing to paint here
  const face = {};
  const paint = (key, c) => {
    const id = sheet.id('f');
    face[key] = `url(#${id})`;
    sheet.defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, pal.fade)}"/></linearGradient>`);
  };
  pal.sides.forEach((c, lv) => {
    for (const side of ['left', 'right']) {
      if (lv >= 4) paint(side + lv, shade(c, pal[side])); else face[side + lv] = shade(c, pal[side] * (1 + pal.fade) / 2 * 1.06);
    }
  });
  paint('leftbest', pal.bestLeft);
  paint('rightbest', pal.bestRight);
  const down = ([x, y], by) => [x, y + by];
  /** the plate first, then after its tiles: the front margin, the background under it and the thickness of the plate */
  const plateOf = (r) => {
    const a = r.from - 0.35, b = r.to + 1.35, lo = -0.35, hi = 7.35, t = s * 0.32, below = maxH + buried(maxH);
    const [A, B, C, D] = [on(r, a, lo), on(r, b, lo), on(r, b, hi), on(r, a, hi)];
    const inner = [on(r, b, 7), on(r, r.from, 7), on(r, r.from, lo)];
    return {
      back: `<path d="${poly([A, B, C, D])}" fill="${pal.plate}" stroke="${pal.plateEdge}" stroke-width="1"/>`,
      front: `<path d="${poly([A, D, C, down(C, below), down(D, below), down(A, below)])}" fill="${pal.bg}"/><path d="${poly([A, D, C, ...inner])}" fill="${pal.plate}"/>` +
        `<path d="${poly([A, D, down(D, t), down(A, t)])}" fill="${pal.soft}"/><path d="${poly([D, C, down(C, t), down(D, t)])}" fill="${pal.line}"/><path d="M${[A, D, C].map((p) => p.map(n1).join(' ')).join('L')}" fill="none" stroke="${pal.plateEdge}"/>`,
    };
  };
  const rhombus = (x, y, rx, ry) => `M${n1(x)} ${n1(y)}l${n1(rx)} ${n1(-ry)} ${n1(rx)} ${n1(ry)} ${n1(-rx)} ${n1(ry)}z`;

  // finale: a ring of light runs with the wave over the quiet months, where there are few columns to carry it
  const br = strips[0], bx = br.x + (best.week - br.from + best.day + 1) * COS * s, by = br.y - (best.week - best.day - br.from) * 0.5 * s;
  const reach = 34, floor = sheet.id('c'), ringAt = HERO.ripple + 0.3, ringEnd = ringAt + reach * HERO.rippleStep, quiet = quietWeeks(br);
  sheet.defs.push(`<clipPath id="${floor}"><path d="${poly([on(br, quiet?.[0] ?? 0, 0), on(br, quiet?.[1] ?? 0, 0), on(br, quiet?.[1] ?? 0, 7), on(br, quiet?.[0] ?? 0, 7)])}"/></clipPath>`);
  const ringOn = ringAt + 10 * HERO.rippleStep, sizeAt = (t) => n3((t - ringAt) / (ringEnd - ringAt));
  const ringTrack = sheet.track([[0, `opacity:0;transform:scale(${sizeAt(ringOn)})`], [ringOn, `opacity:0;transform:scale(${sizeAt(ringOn)})`], [ringOn + 0.1, `opacity:.55;transform:scale(${sizeAt(ringOn + 0.1)})`], [ringEnd - 0.4, `opacity:.55;transform:scale(${sizeAt(ringEnd - 0.4)})`], [ringEnd, 'opacity:0;transform:scale(1)'], [HERO.T, 'opacity:0;transform:scale(1)']]);
  const ring = !quiet ? '' : `<g clip-path="url(#${floor})"><ellipse class="${ringTrack}" opacity="0" style="transform-origin:${n1(bx)}px ${n1(by)}px" cx="${n1(bx)}" cy="${n1(by)}" rx="${n1(reach * s * Math.sqrt(1.5))}" ry="${n1(reach * s * Math.SQRT1_2)}" fill="none" stroke="${pal.accent}" stroke-width="${n1(s * 1.8)}"/></g>`;

  // light over a group of days: once in the opening tour, once when the sweep completes the group
  const light = (tour, done) => sheet.track([[0, 'opacity:0'], [tour, 'opacity:0', 'out'], [tour + 0.12, 'opacity:.9', 'out'], [tour + 0.7, 'opacity:0'], [done, 'opacity:0', 'out'], [done + 0.12, 'opacity:.9', 'out'], [done + 0.8, 'opacity:0'], [HERO.T, 'opacity:0']]);
  const group = (g, step, cls) => ({ ...g, step: Math.min(step, 0.8 / (g.to - g.from + 1)), cls });
  const groups = [
    ...(run.len >= 3 && !isRecord ? [group(run, 0.02, light(HERO.tour.run, dayTime(run.to) + 0.1))] : []),
    ...(prMonth ? [group({ from: prMonth.firstIdx, to: prMonth.lastIdx }, 0.02, light(HERO.tour.month, dayTime(prMonth.lastIdx) + 0.15))] : []),
    ...(streak ? [group(streak, 0.03, light(HERO.tour.now, HERO.sweepEnd + 0.05))] : []),
  ];

  let tiles = '';
  // days outside the window complete the first and the last week as bare floor, which hides the sunk columns behind them
  const bare = (week, from, to) => Array.from({ length: to - from }, (_, k) => ({ week, day: from + k, bare: true }));
  const all = [...bare(0, 0, OFFSET), ...days.map((d, i) => ({ ...d, i })), ...bare(WEEKS - 1, days[LAST].day + 1, 7)].sort((a, b) => b.week - a.week || a.day - b.day);
  for (const r of strips) {
    const { back, front } = plateOf(r);
    tiles += back;
    let cells = '', empties = '';
    const flush = () => { if (cells) tiles += `<path d="${cells}" fill="${pal.plate}"/>` + (empties ? `<path d="${empties}" fill="${pal.empty}"/>` : ''); cells = empties = ''; };
    for (const day of all.filter((d) => d.week >= r.from && d.week <= r.to)) {
      const { i } = day, [cx, cy] = on(r, day.week, day.day), [x, y] = on(r, day.week + g, day.day + g);
      cells += rhombus(cx - 0.8, cy, COS * s + 0.8, 0.5 * s + 0.46);
      if (day.bare) continue;
      if (!day.count) { empties += rhombus(x, y, dx, dy); continue; }
      flush();
      const lv = level(day.count), h = heightOf(day.count), key = i === bestIdx ? 'best' : lv, deep = n1(h + buried(h));
      const sk = sinkTime(day.week, day.day), up = dayTime(i) + 0.05, wave = rippleTime(i), tf = (z) => (z ? `transform:translateY(${n1(z)}px)` : 'transform:none');
      const k = sheet.track([[0, tf(0)], [sk, tf(0), 'in'], [sk + HERO.sinkDur, tf(h)], [up, tf(h), lv === 5 ? 'springSoft' : 'spring'], [up + 0.72, tf(0)],
        ...WAVE.map(([t, z, e]) => [wave + t, tf(-lift * z), e]), [HERO.T, tf(0)]]);
      const top = rhombus(x, y - h, dx, dy), lit = groups.find((q) => i >= q.from && i <= q.to);
      tiles += `<g class="${k}"><path d="M${n1(x + dx)} ${n1(y + dy - h)}l${n1(dx)} ${n1(-dy)}v${deep}l${n1(-dx)} ${n1(dy)}z" fill="${face['right' + key]}"/><path d="M${n1(x)} ${n1(y - h)}l${n1(dx)} ${n1(dy)}v${deep}l${n1(-dx)} ${n1(-dy)}z" fill="${face['left' + key]}"/>` +
        `<path d="${top}" fill="${key === 'best' ? pal.bestTop : pal.levels[lv]}" stroke="${pal.topEdge}" stroke-width=".7"/>` +
        (lit ? `<path class="${lit.cls}" opacity="0" style="animation-delay:${((i - lit.from) * lit.step).toFixed(2)}s" d="${top}" fill="${pal.light}"/>` : '') + '</g>\n';
    }
    flush();
    tiles += front;
  }
  tiles += ring;

  // playhead: a sheet of light standing on the floor, one per strip
  let head = '';
  const grad = sheet.id('g');
  const sheetH = s * 3.4;
  sheet.defs.push(`<linearGradient id="${grad}" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${pal.head}" stop-opacity=".42"/><stop offset="1" stop-color="${pal.head}" stop-opacity="0"/></linearGradient>`);
  for (const r of strips) {
    const [hx, hy] = on(r, r.from, -0.35), [ex, ey] = on(r, r.from, 7.35);
    const move = (w) => { const [x, y] = on(r, w, -0.35); return `transform:translate(${n1(x - hx)}px,${n1(y - hy)}px)`; };
    const a = weekStart[r.from], b = weekStart[r.to + 1];
    const path = [[0, move(r.from)], [a, move(r.from)]];
    for (let w = r.from + 1; w <= r.to + 1; w++) path.push([weekStart[w], move(w)]);
    path.push([HERO.T, move(r.to + 1)]);
    const vis = sheet.track([[0, 'opacity:0'], [a - 0.35, 'opacity:0'], [a, 'opacity:1'], [b - 0.02, 'opacity:1'], [b + 0.3, 'opacity:0'], [HERO.T, 'opacity:0']]);
    head += `<g opacity="0" class="${vis}"><g class="${sheet.track(path)}"><rect class="L" x="${n1(hx)}" y="${n1(hy - sheetH)}" width="${n1(ex - hx)}" height="${n1(sheetH)}" fill="url(#${grad})"/><path d="M${n1(hx)} ${n1(hy)}L${n1(ex)} ${n1(ey)}" stroke="${pal.head}" stroke-width="${n1(s * 0.13)}" stroke-linecap="round"/></g></g>`;
  }

  // month names with their totals; each lights up when its last day is reached
  let labels = '';
  for (const { m, x, y, sum: withSum, gone } of tags) {
    if (gone) continue;
    const tIn = dayTime(m.lastIdx) + 0.05, tOut = sinkTime(m.last), start = dayTime(m.firstIdx);
    const name = sheet.track([[0, 'opacity:1'], [tOut, 'opacity:1'], [tOut + 0.3, 'opacity:.45'], [start, 'opacity:.45'], [start + 0.2, 'opacity:1'], [HERO.T, 'opacity:1']]);
    const total = sheet.fade(tOut, tIn, { from: `translateY(${n1(-labelSize * 0.5)}px)`, dur: 0.4 });
    const hot = m === busiest;
    labels += text(x, y, m.name, { size: labelSize, fill: hot ? pal.text : pal.body, weight: 600, anchor: 'middle', cls: name });
    if (withSum) labels += text(x, y + labelSize * 1.12, fmt(m.total), { size: labelSize, fill: hot ? pal.accent : pal.muted, weight: hot ? 700 : 400, anchor: 'middle', cls: total });
  }

  // the line of the best month of pull requests grows while the playhead crosses it
  let bracket = '';
  if (line) {
    const a0 = dayTime(prMonth.firstIdx), a1 = dayTime(prMonth.lastIdx), aOut = sinkTime(prMonth.last), { from: P, to: Q } = line, len = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    const grow = sheet.track([[0, 'stroke-dashoffset:0'], [aOut, 'stroke-dashoffset:0', 'in'], [aOut + 0.3, `stroke-dashoffset:${n1(len)}`], [a0, `stroke-dashoffset:${n1(len)}`], [a1, 'stroke-dashoffset:0'], [HERO.T, 'stroke-dashoffset:0']]);
    bracket = `<path class="${grow}" d="M${n1(P[0])} ${n1(P[1])}L${n1(Q[0])} ${n1(Q[1])}" stroke="${pal.merged}" stroke-width="${n1(s * 0.2)}" stroke-dasharray="${n1(len)} ${n1(len + 9)}"/>`;
  }
  return { tiles, head, labels, bracket };
}

/** A flag on a hairline: the pole grows from the column, then the text slides out. It rides the final wave with its column. */
function flag(sheet, pal, { i, from, lift, labelY, side = 'right', big, small, tIn, tOut, tour, size = 46, sub = 22, color, gap = 14, covers = 0 }) {
  const [x, y] = from, top = labelY - size * 0.72, len = y - top, wave = rippleTime(i);
  const pole = sheet.track([[0, 'transform:none'], [tOut, 'transform:none', 'in'], [tOut + 0.25, 'transform:scaleY(0)'], [tIn, 'transform:scaleY(0)', 'out'], [tIn + 0.45, 'transform:none'],
    ...WAVE.map(([t, z, e]) => [wave + t, `transform:translateY(${n1(-lift * z)}px) scaleY(${(1 - (lift * z) / len).toFixed(3)})`, e]), [HERO.T, 'transform:none']]);
  const label = sheet.track([[0, 'opacity:1;transform:none'], [tour, 'opacity:1;transform:none', 'out'], [tour + 0.2, 'opacity:1;transform:translateY(-7px)', 'inOut'], [tour + 0.65, 'opacity:1;transform:none'],
    [tOut, 'opacity:1;transform:none', 'in'], [tOut + 0.3, `opacity:0;transform:translateX(${side === 'right' ? -18 : 18}px)`], [tIn + 0.18, `opacity:0;transform:translateX(${side === 'right' ? -18 : 18}px)`, 'out'], [tIn + 0.68, 'opacity:1;transform:none'], [HERO.T, 'opacity:1;transform:none']]);
  const dot = sheet.track([[0, 'transform:none'], [tour, 'transform:none', 'out'], [tour + 0.2, 'transform:scale(1.9)', 'inOut'], [tour + 0.65, 'transform:none'], [tOut, 'transform:none'], [tOut + 0.2, 'transform:scale(0)'], [tIn, 'transform:scale(0)', 'spring'], [tIn + 0.4, 'transform:none'],
    ...WAVE.map(([t, z, e]) => [wave + t, `transform:translateY(${n1(-lift * z)}px)`, e]), [HERO.T, 'transform:none']]);
  // over columns the text gets an outline in the background colour
  const extra = covers ? ` stroke="${pal.bg}" stroke-width="6" stroke-linejoin="round" paint-order="stroke"` : '';
  const tx = side === 'right' ? x + gap : x - gap, anchor = side === 'right' ? 'start' : 'end';
  return `<path class="B ${pole}" d="M${n1(x)} ${n1(y)}V${n1(top)}" stroke="${pal.muted}" stroke-width="2"/><circle class="P ${dot}" cx="${n1(x)}" cy="${n1(y)}" r="5.5" fill="${pal.text}" stroke="${pal.bg}" stroke-width="1.5"/>` +
    `<g class="${label}">${text(tx, labelY, big, { size, fill: color ?? pal.text, weight: 700, anchor, extra })}${text(tx, labelY + sub * 1.3, small, { size: sub, fill: pal.body, anchor, extra })}</g>`;
}

/** The pull requests of the whole month, hung on the bracket under it. elbow: where the line leaves the bracket, its level, its end and the top of its pole; end: the text ends at x */
function monthFlag(sheet, pal, { bracket, x, y, size, sub, small, elbow, end }) {
  const tOut = sinkTime(prMonth.last), tIn = flagTimes.month, tour = HERO.tour.month + 0.1;
  const label = sheet.track([[0, 'opacity:1;transform:none'], [tour, 'opacity:1;transform:none', 'out'], [tour + 0.2, 'opacity:1;transform:translateY(-7px)', 'inOut'], [tour + 0.65, 'opacity:1;transform:none'],
    [tOut, 'opacity:1;transform:none', 'in'], [tOut + 0.3, 'opacity:0;transform:translateX(-18px)'], [tIn, 'opacity:0;transform:translateX(-18px)', 'out'], [tIn + 0.5, 'opacity:1;transform:none'], [HERO.T, 'opacity:1;transform:none']]);
  const line = elbow ? `<path class="${sheet.fade(tOut, tIn - 0.1, { dur: 0.3 })}" d="M${n1(elbow.from)} ${n1(elbow.y0)}${elbow.from !== elbow.x ? `H${n1(elbow.x)}` : ''}V${n1(elbow.y)}${elbow.to === undefined ? '' : `H${n1(elbow.to)}`}${elbow.pole ? `V${n1(elbow.pole)}` : ''}" fill="none" stroke="${pal.merged}" stroke-width="2"/>` : '';
  const anchor = end ? 'end' : 'start';
  return bracket + line + `<g class="${label}">${text(x, y, fmt(prMonth.prs), { size, fill: pal.merged, weight: 700, anchor })}${text(x, y + sub * 1.35, small, { size: sub, fill: pal.body, anchor })}</g>`;
}

const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fullMonth = (m) => FULL[+m.key.slice(5) - 1];

/** track for a strip of months that shows the month under the playhead. The jump back to the start happens unseen or with the sink */
function monthStrip(sheet, lh) {
  const tf = (k) => `transform:translateY(${-k * lh}px)`, last = months.length - 1, stops = [[0, tf(last)]];
  for (let k = last; k > 0; k--) stops.push([sinkTime(months[k].first) + 0.05, tf(k - 1)]);
  months.forEach((m, k) => { if (k) { const t = dayTime(months[k - 1].lastIdx) + 0.1; stops.push([t, tf(k - 1), 'out'], [t + 0.22, tf(k)]); } });
  stops.push([HERO.T, tf(last)]);
  return sheet.track(stops, 'hold');
}

/**
 * The line under the counter. The word "contributions" never moves; only its tail changes: "in the last year" with the
 * finished year, "so far" or "by August 2026" while counting. The live texts repeat the word invisibly to keep the exact offset.
 */
function caption(sheet, pal, { x, y, size, byMonth = false }) {
  const rest = restTrack(sheet), live = liveTrack(sheet), ghost = '<tspan fill-opacity="0">contributions </tspan>';
  let tail = `<text class="${live}" opacity="0" x="${x}" y="${n1(y)}">${ghost}so far</text>`;
  if (byMonth) {
    const lh = Math.round(size * 1.6), clip = sheet.id('c');
    sheet.defs.push(`<clipPath id="${clip}"><rect x="${x - 4}" y="${n1(y - size)}" width="${size * 22}" height="${n1(size * 1.35)}"/></clipPath>`);
    tail = `<g class="${live}" opacity="0" clip-path="url(#${clip})"><g class="${monthStrip(sheet, lh)}">${months.map((m, k) => `<text x="${x}" y="${n1(y + k * lh)}">${ghost}by ${fullMonth(m)} ${m.key.slice(0, 4)}</text>`).join('')}</g></g>`;
  }
  return `<g font-size="${size}" font-weight="600" fill="${pal.body}"><text x="${x}" y="${n1(y)}">contributions</text><text class="${rest}" x="${x}" y="${n1(y)}">${ghost}in the last year</text>${tail}</g>`;
}

/** private and public share of the year as one bar. The split is known for the year only, so it empties while the days are counted */
function splitBar(sheet, pal, { x, y, w }) {
  const gap = 4, a = ((w - gap) * totals.private) / Math.max(1, totals.contributions), b = w - gap - a, h = 12, t = HERO.sweepEnd + 0.15;
  const fill = (from, dur) => sheet.track([[0, 'transform:none'], [HERO.sink, 'transform:none', 'in'], [HERO.sink + 0.5, 'transform:scaleX(0)'], [from, 'transform:scaleX(0)', 'out'], [from + dur, 'transform:none'], [HERO.T, 'transform:none']]);
  return `<rect x="${x}" y="${y}" width="${n1(a)}" height="${h}" rx="3" fill="${pal.empty}"/><rect x="${n1(x + a + gap)}" y="${y}" width="${n1(b)}" height="${h}" rx="3" fill="${pal.empty}"/>` +
    `<rect class="X ${fill(t, 0.8)}" x="${x}" y="${y}" width="${n1(a)}" height="${h}" rx="3" fill="${pal.levels[3]}"/><rect class="X ${fill(t + 0.55, 0.5)}" x="${n1(x + a + gap)}" y="${y}" width="${n1(b)}" height="${h}" rx="3" fill="${pal.publicPart}"/>` +
    `<g class="${restTrack(sheet, 0.25)}">${text(x, y + 42, `${fmt(totals.private)} private`, { size: 22, fill: pal.body })}${text(x + w, y + 42, `${fmt(publicCount)} public`, { size: 22, fill: pal.body, anchor: 'end' })}</g>`;
}

/** What the month under the playhead holds. At rest it names the busiest one. */
function monthReadout(sheet, pal, { x, y }) {
  const lh = 170, clip = sheet.id('c');
  sheet.defs.push(`<clipPath id="${clip}"><rect x="${x - 4}" y="${y - 22}" width="330" height="150"/></clipPath>`);
  const block = (m, top, label) => text(x, top, label, { size: 22, fill: pal.muted }) + text(x, top + 50, fullMonth(m), { size: 46, fill: pal.text, weight: 700 }) + text(x, top + 84, `${fmt(m.total)} contributions`, { size: 22, fill: pal.accent, weight: 600 }) +
    text(x, top + 114, `${plural(m.active, 'active day')}, best ${fmt(m.best)}`, { size: 22, fill: pal.muted });
  return `<g class="${restTrack(sheet)}">${block(busiest, y, ['Busiest month', yearIfTwice(busiest)].filter(Boolean).join(', '))}</g>` +
    `<g class="${liveTrack(sheet)}" opacity="0"><g clip-path="url(#${clip})"><g class="${monthStrip(sheet, lh)}">${months.map((m, k) => block(m, y + k * lh, `Month by month, ${m.key.slice(0, 4)}`)).join('')}</g></g></g>`;
}

const HERO_TITLE = `${data.name}: ${fmt(totals.contributions)} GitHub contributions in the last year, as a 3D calendar`;
const HERO_DESC = `Isometric contribution calendar, ${days[0].date} to ${days[LAST].date}. ${fmt(totals.contributions)} contributions, ${fmt(totals.private)} of them private. ` +
  `${plural(totals.activeDays, 'active day')}. Best day ${fmt(best.count)} on ${shortDate(best.date)}. Longest streak ${plural(Math.max(run.len, streak?.len ?? 0), 'day')}, current streak ${plural(data.currentStreak ?? 0, 'day')}. ` +
  `${growth.desc} ${fmt(totals.mergedPRs)} pull requests merged in ${totals.projects} open source projects.`;

/** merged PRs in this window, stepping up at the end of each month (the data has months, not days) */
const mergedBefore = totals.mergedPRs - months.reduce((a, m) => a + (data.mergedByMonth[m.key] ?? 0), 0);
function mergedAfterDay(i) {
  return mergedBefore + months.reduce((a, m) => a + (m.lastIdx <= i ? data.mergedByMonth[m.key] ?? 0 : 0), 0);
}

const flagTimes = {
  run: run.len ? dayTime(run.to) + 0.15 : 0, best: Math.min(dayTime(bestIdx) + 0.8, Math.max(dayTime(bestIdx) + 0.15, HERO.sweepEnd + 0.1)),
  month: prMonth ? dayTime(prMonth.lastIdx) + 0.2 : 0, now: HERO.sweepEnd - 0.05,
};
const flagOut = (i) => sinkTime(days[i].week) - 0.15;

// ---------------------------------------------------------------- places of the flags

/**
 * Every flag tries its usual place first and never stands on columns. When there is no clean place, all columns become a
 * bit lower, and after that the flag is left out. Only the flag of the best day is always there.
 *
 * Costs of a pole flag. side: the other side, beside: a wider gap to the pole, anchor: another day than the usual one,
 * floor: text over the empty floor, tower: a pole in front of a light column, behind: a taller column behind the marker,
 * shortLine: a shorter small line, covered: no clean place at all. Of the month: shortText: a short name, small: smaller
 * letters, pole: a long line that ends as a pole, loose: no line at all. Of the picture: lower: one step of lower columns, hole: empty space under the headline of the phone picture,
 * raise: its upper strip left the usual place.
 */
const COST = { side: 25, beside: 8, anchor: 12, floor: 30, tower: 120, behind: 0.6, shortText: 6, shortLine: 18, small: 20, pole: 50, loose: 150, lower: 45, hole: 150, raise: 15, covered: 2000 };
const LOWER = [1, 0.9, 0.8, 0.7, 0.62];
const EDGE = 14;
/** longest pole of a flag */
const LONGEST = 400;
/** a marker may stand on the top of the next column in front, but not lower on its side; in tiles */
const HIDDEN = 0.5;
/** free space around month totals and the facts, so that two numbers never read as one: [sideways, up and down] */
const APART = [28, 13];
/** the same around a flag of the month that has no line to its bracket */
const LOOSE = [56, 30];

/**
 * Places for a flag on a pole. days: where it may stand, the usual one first. rise: usual height of the text above the
 * column. small: the small line, or a list with a shorter one for narrow places. calm: free space to the other flags.
 */
function polePlaces(f, { days: at, perDay = 1.2, calm = 0, rise, side, size, sub, gap: near = 14, big, small, omit }, { width, minY, top = minY, fixed }) {
  const out = [], only = at.length === 1 && at[0] === bestIdx;
  const byDay = new Map(f.columns.map((c) => [c.i, c]));
  const search = (loose) => [small].flat().forEach((line, short) => at.forEach((i, n) => {
    const w = Math.max(textWidth(big, size, true), textWidth(line, sub));
    const own = byDay.get(i), { x, y } = own, usual = Math.max(minY, Math.round((y - rise) / 2) * 2);
    // a marker needs a visible top, and the best column keeps its own pole apart
    if (!only && (own.hidden > HIDDEN * f.s || (own.strip === f.best.strip && Math.abs(x - f.best.x) < 2 * COS * f.s - 1))) return;
    const pole = (top) => [x - 1, top, x + 1, y], lights = f.columns.filter((c) => c.light && c !== own && c.box[0] < x + 1 && c.box[2] > x - 1);
    // the last wave lifts the column: a text close to the pole stays above that, a lower one stands a bit further away
    const half = own.x - own.box[0], beside = Math.max(near, half + 8);
    for (const sd of ['left', 'right']) for (const gap of new Set([near, beside])) {
      const x0 = sd === 'right' ? x + gap : x - gap - w;
      if (x0 < EDGE || x0 + w > width - EDGE) continue;
      const under = f.columns.filter((c) => c.box[0] < x0 + w + 3 && c.box[2] > x0 - 3);
      for (let labelY = usual - 4 * Math.floor((usual - top) / 4); y - (labelY - size * 0.72) >= f.lift * 1.3; labelY += 4) {
        const label = [x0, labelY - size * 0.74, x0 + w, labelY + sub * 1.55], post = pole(label[1]);
        if (y - label[1] > LONGEST || (gap < half + 3 && label[3] > own.box[1] - f.lift)) continue;
        if (fixed.some((b) => hit(label, b.box ?? b, ...(b.pad ?? [8])) || hit(post, b.box ?? b, 6))) continue;
        const touched = under.filter((c) => hit(label, c.box, 3));
        // nothing but the empty floor of its own strip may be under a text
        if (!loose && touched.some((c) => c.h || c.strip !== own.strip)) continue;
        out.push({ i, from: [x, y], gap, small: line, labelY, covers: touched.length, side: sd, parts: [calm ? [label[0] - calm, label[1] - calm, label[2] + calm, label[3] + calm] : label, post, [x - 7, y - 7, x + 7, y + 7]],
          cost: Math.abs(labelY - usual) * 0.25 + (sd === side ? 0 : COST.side) + (gap === near ? 0 : COST.beside) + (n && COST.anchor + n * perDay) + (touched.length && COST.floor) + (loose && COST.covered + touched.length * 10) +
            (!only && lights.some((c) => hit(post, c.box)) ? COST.tower : 0) + own.backdrop * COST.behind + short * COST.shortLine });
      }
    }
  }));
  search(false);
  // the best day is always shown
  if (only && !out.length) search(true);
  if (!only || !out.length) out.push({ omitted: true, cost: omit, parts: [] });
  return out.sort((a, b) => a.cost - b.cost);
}

/**
 * Places for the flag of the month. A line ties it to its bracket: it comes down and turns to the number, from either
 * side, or ends right above the number. When none of these fits, the line runs below the month totals and goes up beside
 * the text like a pole; after that the flag stands without a line, far from every total. at: a fixed place without a line.
 */
function monthPlaces(f, { dx, dy, at, size: full, sub: fullSub, omit }, { width, height, fixed }) {
  const out = [{ omitted: true, cost: omit, parts: [] }], { from: P, to: Q } = f.bracket, year = yearIfTwice(prMonth), solid = f.columns.filter((c) => c.h);
  const clear = (part, padX, padY) => !fixed.some((b) => (b.box ? hit(part, b.box, padX, padY) : hit(part, b, Math.min(padX, 7), 7)));
  const home = at ?? [P[0] + dx, P[1] + dy], slope = (Q[1] - P[1]) / (Q[0] - P[0]);
  const search = (shape) => { for (const zoom of at ? [1] : [1, 0.8]) [fullMonth(prMonth), prMonth.name].forEach((month, short) => {
    const size = Math.round(full * zoom), sub = Math.max(20, Math.round(fullSub * zoom)), small = `PRs merged in ${month}${year && ' ' + year}`;
    const nw = textWidth(fmt(prMonth.prs), size, true), w = Math.max(nw, textWidth(small, sub));
    for (let x = home[0] - 10 * Math.floor((home[0] - EDGE) / 10); x + w <= width - EDGE; x += 10) {
      const reach = Math.abs(x - home[0]);
      if (reach > 420) continue;
      // always under the calendar, never above it
      const under = Math.max(40, ...solid.filter((c) => c.box[0] < x + w + 3 && c.box[2] > x - 3).map((c) => c.box[3] + 3 + size * 0.74));
      for (let y = home[1] - 3 * Math.floor((home[1] - under) / 3); y + sub * 1.6 <= height; y += 3) {
        const label = [x, y - size * 0.74, x + w, y + sub * 1.6], away = reach + Math.abs(y - home[1]);
        if (away > (shape === 'loose' ? 520 : 420) || !clear(label, ...APART)) continue;
        const base = { x, y, size, sub, small }, cost = away * 0.15 + short * COST.shortText + (zoom < 1 ? COST.small : 0);
        if (at) { out.push({ ...base, parts: [label], cost }); continue; }
        if (shape === 'loose') {
          if (!f.taken.some((b) => hit(label, b, ...LOOSE))) out.push({ ...base, parts: [label], cost: cost + COST.loose });
          continue;
        }
        /** a line leaves the bracket at ex and comes down to ey; to: where it turns to the number; pole: how high it goes up there */
        const add = (ex, ey, to, { pole, ...extra }) => {
          const from = Math.min(Math.max(ex, P[0]), Q[0]), y0 = P[1] + (from - P[0]) * slope, long = ey - y0 + Math.abs((to ?? ex) - ex);
          if (ey < y0 + 12 || ey - y0 > 130 || long > (pole ? 330 : 230)) return;
          const lines = [[ex - 1, y0 + 4, ex + 1, ey], ...(to === undefined ? [] : [[Math.min(ex, to), ey - 1, Math.max(ex, to), ey + 1]]), ...(pole ? [[to - 1, pole, to + 1, ey]] : [])];
          if (lines.every((l) => clear(l, 6, 5))) out.push({ ...base, ...extra, elbow: { x: ex, y0, y: ey, from, to, pole }, parts: [label, ...lines], cost: cost + extra.cost });
        };
        if (shape === 'pole') {
          for (const [k, off] of [8, 14, 20, 26, 32, 38].entries()) for (const [n, ey] of [y + sub * 1.45, y + sub * 0.95, y + size * 0.15].entries()) {
            if (Q[0] + off <= x - 28) add(Q[0] + off, ey, x - 12, { pole: y - size * 0.72, cost: COST.pole + k + n * 2 });
          }
          continue;
        }
        // from the far end of the bracket, when there is no room under the month total
        for (const [k, off] of [-3, 8, 14, 20].entries()) if (Q[0] + off <= x - 16) add(Q[0] + off, y - size * 0.35, x - 10, { cost: 8 + k });
        for (const [k, off] of [17.6, 8, 2, -8, -14].entries()) for (const level of [0.35, 0.1]) {
          const ex = P[0] + off, own = k * (off < 0 ? 4 : 1) + (level < 0.3 ? 2 : 0);
          if (ex <= x - 16) add(ex, y - size * level, x - 10, { cost: own });
          else if (ex >= x + w + 16) add(ex, y - size * level, x + w + 10, { cost: own + COST.side, end: true, x: x + w });
          else if (level > 0.3 && ex > x + 6 && ex < x + nw - 6) add(ex, label[1] - 8, undefined, { cost: own });
        }
      }
    }
  }); };
  // the bracket of the first days of a month is a dot at its name: without a line nobody would see what belongs to it
  const shapes = at ? ['line'] : Q[0] - P[0] < 36 ? ['line', 'pole'] : ['line', 'pole', 'loose'];
  for (const shape of shapes) if (out.length < 2) search(shape);
  return out.sort((a, b) => a.cost - b.cost);
}

/** all orders of a short list */
const orders = (list) => (list.length < 2 ? [list] : list.flatMap((v, i) => orders(list.toSpliced(i, 1)).map((rest) => [v, ...rest])));

/** Gives every flag a place so that nothing covers anything; the cheapest result over all orders wins. places: {name: candidates} */
function settle(places) {
  let top = null;
  /** the first flag of the order takes its place number `skip`, each next one the cheapest place that is still free */
  const attempt = (order, skip) => {
    const chosen = {}, parts = [];
    let cost = 0;
    for (const [n, name] of order.entries()) {
      const c = n ? places[name].find((p) => p.parts.every((a) => parts.every((b) => !hit(a, b, 8)))) : places[name][skip];
      if (!c) return;
      chosen[name] = c; parts.push(...c.parts); cost += c.cost;
      if (top && cost >= top.cost - 1e-6) return;
    }
    top = { cost, chosen };
  };
  const all = orders(Object.keys(places));
  for (const order of all) attempt(order, 0);
  // a flag was left out or stands badly: let the first one step aside too
  if (top.cost > 60) for (const order of all) if (order.length) for (let k = 1; k < Math.min(120, places[order[0]].length); k++) attempt(order, k);
  return top;
}

/** the days of a run from the last one back: another day can carry the flag when the last one has no room */
const daysOfRun = ({ from, to }, most = 40) => Array.from({ length: Math.min(most, to - from + 1) }, (_, k) => to - k);
const until = streak && streak.to < LAST ? `up to ${shortDate(days[streak.to].date)}` : 'still running';

/** the flags on poles. A running streak is about today, so its flag stays near the last day; a short one is the first to go */
const poleFacts = ({ look, size, sub, texts }) => ({
  ...(run.len >= 3 && !isRecord && { run: { size, sub, ...look.run, days: daysOfRun(run), big: `${run.len} days`, small: texts.run, tIn: flagTimes.run, out: flagOut, tour: HERO.tour.run, omit: 700 } }),
  ...(best.count && { best: { size, sub, ...look.best, days: [bestIdx], big: fmt(best.count), small: texts.best, tIn: flagTimes.best, out: flagOut, tour: HERO.tour.month, omit: 900 } }),
  ...(streak && { now: { size, sub, ...look.now, days: daysOfRun(streak, isRecord ? 40 : 8), perDay: 6, calm: streak.len < 7 && !isRecord ? 36 : 0, big: `${fmt(streak.len)} days`, small: isRecord ? texts.record : texts.now, tIn: flagTimes.now, out: () => HERO.sink - 0.1, tour: HERO.tour.now, omit: isRecord ? 900 : streak.len < 7 ? 160 : 600 } }),
});

/**
 * Finds the height of the columns and a place for every flag of a hero. look: {run, best, now} usual places, sizes; texts:
 * small lines per flag; raise(calendar): how far the upper strip can go up.
 */
function heroPlan(base, { month, frame, raise, legends = [{ boxes: [], cost: 0 }], ...style }) {
  const facts = poleFacts(style), { size, sub } = style;
  let top = null;
  for (const [step, lower] of LOWER.entries()) {
    if (top && top.cost <= step * COST.lower) break;
    const usual = calendar({ ...base, lower }), up = raise?.(usual) ?? 0, [first, ...others] = base.strips;
    // the upper strip stays, goes up a little, or closes the whole hole
    for (const by of up > 20 ? [0, 40, up].filter((v) => v <= up) : [0]) {
      const f = by ? calendar({ ...base, lower, strips: [{ ...first, y: first.y - by }, ...others] }) : usual, spent = step * COST.lower + (by && COST.raise);
      const area = { ...frame, fixed: [...frame.fixed, ...f.taken.map((box) => ({ box, pad: APART }))] };
      const poles = Object.fromEntries(Object.entries(facts).map(([name, t]) => [name, polePlaces(f, t, area)]));
      // the legend stands under the calendar, so only the flag of the month has to keep clear of it
      for (const legend of legends) {
        if (top && top.cost <= spent + legend.cost) continue;
        const places = f.bracket ? { ...poles, month: monthPlaces(f, { size, sub, omit: 500, ...month }, { ...area, fixed: [...area.fixed, ...legend.boxes] }) } : poles;
        const { chosen, cost: flags } = settle(places), above = raise ? Math.min(...f.columns.map((c) => c.box[1]), ...Object.keys(facts).map((name) => chosen[name].parts[0]?.[1] ?? Infinity)) : 0;
        const cost = spent + flags + legend.cost + Math.max(0, Math.min(1, (above - 300) / 100)) * COST.hole + (legend.boxes.some((b) => f.taken.some((t) => hit(b, t, 18, 4))) ? 1000 : 0);
        if (!top || cost < top.cost - 1e-6) top = { cost, lower, chosen, legend, calendar: f, facts };
      }
    }
  }
  return top;
}

function heroFlags(sheet, pal, { chosen, facts, calendar: f }, bracket) {
  return ['run', 'best', 'month', 'now'].map((name) => {
    const c = chosen[name], t = facts[name];
    if (!c || c.omitted) return '';
    if (name === 'month') return monthFlag(sheet, pal, { bracket, ...c });
    return flag(sheet, pal, { ...t, ...c, lift: f.lift, tOut: t.out(c.i), color: name === 'best' ? pal.bestText : undefined });
  }).join('');
}

const activeShare = `${Math.round((totals.activeDays / days.length) * 100)}% of the year`;

const WIDE = { W: 1280, H: 952, X1: 700, X2: 980, Y1: 716, Y2: 862 };
/** the dark and the light picture have the same shapes */
const widePlan = (() => {
  const { W, H, X1, Y1 } = WIDE, headline = 44 + reelWidth(148, totals.contributions);
  const legend = (x, y, cost, lines) => ({ x, y, cost, lines, boxes: [[x, y - 17, x + Math.max(...lines.map((l) => textWidth(l, 21))), y + 28 * (lines.length - 1) + 6]] });
  // a 54th week makes the tiles a little smaller
  return heroPlan({
    width: W, s: 22.8 * Math.min(1, 60.7 / (WEEKS + 7.7)), strips: [{ from: 0, to: WEEKS - 1, x: 46, y: 798 }], maxH: 226, labelSize: 21, labelGap: 1.9,
    // highest point of a column at x: the month readout ends at 472, above it is only the edge of the picture
    ceiling: (x, isBest) => (x < 320 ? (isBest ? 576 : 500) : isBest ? 106 : 42),
    avoid: [[X1 - 10, Y1 - 60, W, H]],
  }, {
    size: 46, sub: 22,
    look: { run: { rise: 206, side: 'left' }, best: { rise: 204, side: 'right' }, now: { rise: 204, side: 'left' } },
    texts: { run: run.len ? [`in a row, ${shortDate(days[run.from].date)} – ${shortDate(days[run.to].date)}`, 'in a row'] : '', best: [`in one day, ${shortDate(best.date)}`, `on ${shortDate(best.date)}`], now: `streak, ${until}`, record: `longest streak, ${until}` },
    month: { dx: 99.6, dy: 63.2 },
    // the counter, its caption with the bar, the month readout and the facts keep their places
    frame: { width: W, height: H - 6, minY: 68, top: 54, fixed: [...[[44, 38, headline, 176], [50, 184, 446, 284]].map((box) => ({ box, pad: [30, 8] })), [50, 328, 300, 494], { box: [X1, Y1 - 58, W, H], pad: APART }] },
    legends: [
      legend(344, 892, 0, ['1 column = 1 day, taller = more.', 'Under each month is its total.']),
      legend(372, 892, 5, ['1 column = 1 day, taller = more.', 'Under each month is its total.']),
      legend(344, 904, 10, ['1 column = 1 day, taller = more.', 'Under each month is its total.']),
      legend(512, 836, 30, ['1 column = 1 day,', 'taller = more.', 'Below a month', 'is its total.']),
    ],
  });
})();

function heroWide(theme) {
  const pal = THEMES[theme], sheet = new Sheet(HERO.T), { W, H, X1, X2, Y1, Y2 } = WIDE;
  const f = field(sheet, pal, widePlan.calendar);
  const total = reel(sheet, { x: 44, y: 150, size: 148, series: liveSeries((i) => running[i].sum), fill: pal.text, weight: 800 });
  const activeSeries = liveSeries((i) => running[i].active), mergedSeries = liveSeries(mergedAfterDay);
  mergedSeries.forEach((s) => { s[1] = Math.max(s[1], mergedBefore); });

  const dim = restTrack(sheet, 0.25);
  const cell = (x, y, num, l1, l2, live) => `<path d="M${x} ${y - 58}h252" stroke="${pal.line}"/>${num}${text(x, y + 34, l1, { size: 21, fill: pal.body })}${text(x, y + 62, l2, { size: 21, fill: pal.muted, cls: live ? dim : '' })}`;
  const big = (x, y, s, fill) => text(x, y, s, { size: 50, fill, weight: 700 });
  const facts =
    cell(X1, Y1, reel(sheet, { x: X1, y: Y1, size: 50, series: activeSeries, fill: pal.text }).svg, 'active days,', activeShare, true) +
    cell(X2, Y1, big(X2, Y1, growth.big, pal.accent), ...growth.wide) +
    cell(X1, Y2, reel(sheet, { x: X1, y: Y2, size: 50, series: mergedSeries, fill: pal.merged }).svg, 'pull requests merged', `in ${totals.projects} projects`, true) +
    cell(X2, Y2, big(X2, Y2, compact(data.combinedStarsOfMergedProjects), pal.text), 'combined stars of', 'those projects');

  const flags = heroFlags(sheet, pal, widePlan, f.bracket), { legend } = widePlan;
  const body = f.tiles + f.head + f.labels + total.svg + caption(sheet, pal, { x: 50, y: 210, size: 30 }) +
    splitBar(sheet, pal, { x: 50, y: 232, w: 392 }) + monthReadout(sheet, pal, { x: 50, y: 350 }) + flags + facts +
    legend.lines.map((l, k) => text(legend.x, legend.y + 28 * k, l, { size: 21, fill: pal.muted })).join('');
  return wrap(sheet, { w: W, h: H, pal, title: HERO_TITLE, desc: HERO_DESC, body });
}

/** Phone: the same year folded into two strips, so a tile stays a visible tile at 340 px. */
const PHONE = { W: 720, H: 1706, X1: 24, X2: 372, Y1: 1424, Y2: 1602 };
const phonePlan = heroPlan({
  width: PHONE.W, s: 21.4, strips: [{ from: 0, to: 26, x: 24, y: 700 }, { from: 27, to: WEEKS - 1, x: 24, y: 1176 }], maxH: 176, labelSize: 30, labelGap: 2.2, firstNudge: 0.75, wave: 1.3,
  // the upper strip leaves room for the counter and a flag
  ceiling: (x, isBest, r) => (r.from ? 0 : isBest ? 296 : 246),
}, {
  size: 54, sub: 30,
  look: { run: { rise: 155, side: 'left' }, best: { rise: 83, side: 'right', gap: 24 }, now: { rise: 102, side: 'left' } },
  texts: { run: 'longest streak', best: `on ${shortDate(best.date)}`, now: 'current streak', record: 'longest streak' },
  month: { at: [404, 1290] },
  frame: { width: PHONE.W, height: PHONE.Y1 - 74, minY: 290, fixed: [[24, 24, 24 + reelWidth(156, totals.contributions), 176], [28, 176, 500, 218]].map((box) => ({ box, pad: [30, 8] })) },
  // without a flag the upper strip closes the hole under the headline and leaves more room for the flags of the lower one
  raise: (f) => Math.min(110, Math.floor(Math.min(...f.columns.filter((c) => !c.strip.from).map((c) => c.box[1])) - 262)),
});

function heroPhone(theme) {
  const pal = THEMES[theme], sheet = new Sheet(HERO.T), { W, H, X1, X2, Y1, Y2 } = PHONE;
  const f = field(sheet, pal, phonePlan.calendar);
  const total = reel(sheet, { x: 24, y: 142, size: 156, series: liveSeries((i) => running[i].sum), fill: pal.text, weight: 800 });
  const dim = restTrack(sheet, 0.25);
  const cell = (x, y, num, l1, l2, live) => `<path d="M${x} ${y - 70}h324" stroke="${pal.line}" stroke-width="1.5"/>${num}${text(x, y + 44, l1, { size: 30, fill: pal.body })}${text(x, y + 82, l2, { size: 30, fill: pal.muted, cls: live ? dim : '' })}`;
  const big = (x, y, s, fill) => text(x, y, s, { size: 62, fill, weight: 700 });
  const facts =
    cell(X1, Y1, reel(sheet, { x: X1, y: Y1, size: 62, series: liveSeries((i) => running[i].active), fill: pal.text }).svg, 'active days,', activeShare, true) +
    cell(X2, Y1, big(X2, Y1, growth.big, pal.accent), ...growth.phone) +
    cell(X1, Y2, big(X1, Y2, fmt(totals.mergedPRs), pal.merged), 'PRs merged', `in ${totals.projects} projects`) +
    cell(X2, Y2, big(X2, Y2, compact(data.combinedStarsOfMergedProjects), pal.text), 'combined stars', 'of those projects');
  const flags = heroFlags(sheet, pal, phonePlan, f.bracket);
  const body = f.tiles + f.head + f.labels + total.svg + caption(sheet, pal, { x: 28, y: 206, size: 36, byMonth: true }) + flags + facts;
  return wrap(sheet, { w: W, h: H, pal, title: HERO_TITLE, desc: HERO_DESC, body });
}

// ---------------------------------------------------------------- stats timeline

const STATS_T = 16;
/** [card leaves, card is complete again]. Two cards that do not touch play at once; everything is still from 14 s to 1 s */
const TURN = {
  growth: [1.0, 4.6], merged: [1.8, 5.0], tool: [4.8, 7.8], languages: [5.4, 8.4], projects: [7.9, 10.6], weekday: [8.6, 10.7], clock: [10.7, 14.0], recent: [11.9, 15.0],
};

/** counter track for a card's turn: drops to zero, then counts up with ease-out */
function countUp(value, t0, t1, tOut, from = 0) {
  const s = [[0, value], [tOut, from]];
  for (let k = 1; k <= 44; k++) { const p = k / 44; s.push([t0 + (t1 - t0) * p, Math.round(from + (value - from) * (1 - (1 - p) ** 2.4))]); }
  s.push([STATS_T, value]);
  return s;
}

/** iso bar that sinks at tOut and springs up at tIn */
function bar(sheet, pal, { x, y, size, h, color, tOut, tIn, dur = 0.7, ease = 'spring' }) {
  if (!h) return `<path d="M${n1(x)} ${n1(y)}l${n1(size * COS)} ${n1(-size / 2)} ${n1(size * COS)} ${n1(size / 2)} ${n1(-size * COS)} ${n1(size / 2)}z" fill="${pal.empty}"/>`;
  const stops = (rest, flat) => [[0, rest], [tOut, rest, 'in'], [tOut + 0.3, flat], [tIn, flat, ease], [tIn + dur, rest], [STATS_T, rest]];
  return box({
    x, y, w: size, d: size, h, color, pal,
    kL: sheet.track(stops('transform:skewY(30deg) scaleY(1)', 'transform:skewY(30deg) scaleY(0)')),
    kR: sheet.track(stops('transform:skewY(-30deg) scaleY(1)', 'transform:skewY(-30deg) scaleY(0)')),
    kT: sheet.track(stops('transform:none', 'transform:translateY(var(--h))')),
  });
}

/** card frame: hairline border that lights up during the card's turn */
function card(sheet, pal, { x, y, w, h, title, turn }, inner) {
  let glow = '';
  if (turn) {
    const [a, b] = turn;
    const k = sheet.track([[0, 'opacity:0'], [a, 'opacity:0'], [a + 0.3, 'opacity:1'], [b - 0.1, 'opacity:1'], [b + 0.4, 'opacity:0'], [STATS_T, 'opacity:0']]);
    glow = `<rect class="${k}" opacity="0" x="1" y="1" width="${w - 2}" height="${h - 2}" rx="12" fill="none" stroke="${pal.accent}" stroke-width="2"/>`;
  }
  return `<g transform="translate(${n1(x)} ${n1(y)})"><rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="12" fill="${pal.card}" stroke="${pal.line}" stroke-width="1.5"/>${glow}${text(28, 44, title, { size: 23, fill: pal.text, weight: 600 })}${inner}</g>\n`;
}

function growthCard(sheet, pal, { x, y, w, h, count = 11 }) {
  const [t0] = TURN.growth, base = h - 66, max = base - 92;
  // the headline: a factor that counts from 1.0 while the bar of its year shoots up, or the total of the best year
  const hx = growth.factor ? 78 : 26, precise = growth.factor && growth.factor < 100, value = growth.factor ? Math.round(growth.factor * (precise ? 10 : 1)) : growth.to.total;

  /** all bars for the last n years, with the headline number in the given size */
  const chart = (n, big) => {
    const headline = Math.max(hx + reelWidth(big, value, precise ? 1 : 0), ...growth.card.map((l) => 28 + textWidth(l, 22)));
    const rows = years.slice(-n), top = Math.max(1, ...rows.map((r) => r.total)), headIdx = rows.indexOf(growth.to), pitch = (w - 56) / rows.length, size = Math.min(30, pitch * 0.46), bw = size * COS * 2;
    const bars = rows.map((r, i) => {
      const hot = i === headIdx, bx = 28 + pitch * i + (pitch - bw) / 2, cx = bx + bw / 2, fs = hot ? 30 : pitch < 52 ? 19 : 21, open = r.year === openYear && !hot;
      // the headline already says the total of the best year
      const total = !hot || growth.factor ? fmt(r.total) : '', half = Math.max(total ? textWidth(total, fs, hot) : bw, open ? textWidth('so far', 20) : 0) / 2;
      return { r, i, hot, open, total, bx, cx, fs, half, tx: hot ? Math.min(cx, w - 70) : cx, rise: total ? fs * 0.76 + (open ? 23 : 0) : 0 };
    });
    // all bars share one scale; a tall bar that stands under the headline makes it smaller
    let scale = Math.min(1, ...bars.filter((b) => b.r.total && b.tx - b.half < headline + 12).map((b) => (base - size / 2 - 10 - b.rise - 214) / ((b.r.total / top) * max)));
    /** sets the heights; false when the totals of two neighbours of about the same height do not fit even with the taller one moved up */
    const layout = () => {
      for (const b of bars) {
        b.bh = b.r.total ? Math.max(3, (b.r.total / top) * max * scale) : 0;
        b.ty = base - size / 2 - b.bh - 10;
      }
      return bars.slice(1).every((b, k) => {
        const a = bars[k], [hi, lo] = a.bh > b.bh ? [a, b] : [b, a];
        if (hi.total && lo.total && b.tx - b.half < a.tx + a.half + 6 && hi.ty > lo.ty - lo.rise - 6 && hi.ty - hi.rise < lo.ty + 6) hi.ty = lo.ty - lo.rise - 6;
        return hi.ty >= hi.rise + 14;
      });
    };
    while (!layout() && scale > 0.5) scale *= 0.97;
    return { rows, top, headIdx, size, bars, scale, big };
  };
  // the best year of the past moves to the left year by year: more years or a smaller number keep it clear of the headline
  const charts = (growth.factor ? [[count, 84]] : [84, 64].flatMap((big) => [count, count + 1, count + 2].map((n) => [n, big]))).map((c) => chart(...c));
  const { rows, top, headIdx, size, bars, big } = charts.find((c) => c.scale === 1) ?? charts.reduce((a, c) => (c.scale > a.scale ? c : a));
  const shoot = t0 + 0.55 + Math.max(0, headIdx) * (1.5 / rows.length) + 0.25;
  const number = reel(sheet, { x: hx, y: 132, size: big, series: countUp(value, shoot, shoot + 1.1, t0 + 0.1, growth.factor ? (precise ? 10 : 1) : 0), fill: pal.accent, weight: 800, decimals: precise ? 1 : 0 });

  let out = '';
  for (const { r, i, hot, open, total, bx, cx, tx, ty, fs, bh } of bars) {
    const tIn = t0 + 0.55 + i * (1.5 / rows.length) + (hot ? 0.25 : 0), part = r.total / top;
    const color = pal.levels[part > 0.4 ? 4 : part > 0.04 ? 3 : part > 0.0068 ? 2 : 1];
    out += bar(sheet, pal, { x: bx, y: base, size, h: bh, color, tOut: t0, tIn, dur: hot ? 1.1 : 0.6 });
    out += text(cx, h - 26, hot || rows.length < 8 ? r.year : `’${String(r.year).slice(2)}`, { size: 21, fill: hot ? pal.text : pal.muted, weight: hot ? 700 : 400, anchor: 'middle' });
    const cls = sheet.fade(t0, tIn + (hot ? 0.5 : 0.15), { from: 'translateY(10px)' });
    if (open) out += text(tx, ty - 23, 'so far', { size: 20, fill: pal.muted, anchor: 'middle', cls });
    if (total) out += text(tx, ty, total, { size: fs, fill: hot ? pal.accent : r.total ? pal.body : pal.muted, weight: hot ? 700 : 400, anchor: 'middle', cls });
  }
  out += (growth.factor ? text(26, 132, '×', { size: big, fill: pal.accent, weight: 800 }) : '') + number.svg + text(28, 170, growth.card[0], { size: 22, fill: pal.body }) +
    text(28, 200, growth.card[1], { size: 22, fill: pal.muted });
  return card(sheet, pal, { x, y, w, h, title: 'Contributions by year', turn: TURN.growth }, out);
}

/** The owner's own tool: a small terminal where its status line works, and two facts from npm. */
function toolCard(sheet, pal, { x, y, w, h }) {
  const [t0, t1] = TURN.tool, own = data.own[0], mono = `font-family="ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace"`;
  const s0 = t0 + 0.5, s1 = t1 - 0.4, tx = 28, ty = 146, tw = w - 56, th = 142, used = 6, cells = 15, label = 104;
  // terminal: every value below is a sample of what the tool prints, the bar is its context widget
  let term = `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="10" fill="${pal.term}" stroke="${pal.line}"/>`;
  const line = (px, py, s, fill, extra = '') => text(px, py, s, { size: 21, fill, extra: ` ${mono}${extra}` });
  const pair = (px, py, label, value, fill, anchor = 'start') => `<text x="${px}" y="${py}" font-size="21" text-anchor="${anchor}" ${mono}><tspan fill="${pal.muted}">${label}</tspan><tspan dx="10" fill="${fill}">${value}</tspan></text>`;
  const L1 = ty + 38, L2 = ty + 80, L3 = ty + 122, lx = tx + 18, rx = tx + tw - 18;
  term += pair(lx, L1, 'model', 'Opus 5.6', pal.tool[0]) + pair(rx, L1, 'branch', 'main', pal.tool[1], 'end');
  const pitch = (tw - 36 - 62 - label + 4) / cells, size = pitch - 4;
  term += line(lx, L2, 'context', pal.muted);
  for (let i = 0; i < cells; i++) {
    const bx = n1(lx + label + i * pitch), rect = (fill, cls = '') => `<rect${cls ? ` class="${cls}"` : ''} x="${bx}" y="${L2 - 16}" width="${n1(size)}" height="18" rx="3" fill="${fill}"/>`;
    term += rect(pal.dimTile);
    if (i < used) {
      const t = s0 + ((s1 - s0) * i) / used;
      term += rect(pal.accent, sheet.track([[0, 'opacity:1'], [t0, 'opacity:1'], [t0 + 0.25, 'opacity:0'], [t, 'opacity:0'], [t + 0.12, 'opacity:1'], [STATS_T, 'opacity:1']]));
    }
  }
  const pct = reel(sheet, { x: rx - 53, y: L2, size: 24, series: thin(countUp(42, s0, s1, t0 + 0.1), 0.17), fill: pal.text, suffix: '%' });
  term += pct.svg + pair(lx, L3, 'cost', '$4.20', pal.cost) +
    `<text x="${rx}" y="${L3}" font-size="21" text-anchor="end" ${mono}><tspan fill="${pal.muted}">lines</tspan><tspan dx="10" fill="${pal.accent}">+382</tspan><tspan dx="10" fill="${pal.del}">−112</tspan></text>`;
  const by = h - 58, downloads = reel(sheet, { x: 26, y: by, size: 48, series: countUp(own.downloadsLastYear ?? 0, s0, s1, t0 + 0.1), fill: pal.text, weight: 800 });
  return card(sheet, pal, { x, y, w, h, title: 'My own tool', turn: TURN.tool },
    text(27, 92, own.repo, { size: 42, fill: pal.accent, weight: 800 }) + text(28, 125, `${own.what}, for example:`, { size: 22, fill: pal.body }) + term + downloads.svg +
    text(28, by + 32, 'npm downloads in a year', { size: 22, fill: pal.body }) + text(w - 28, by, `v${own.version}`, { size: 34, fill: pal.text, weight: 700, anchor: 'end' }) + text(w - 28, by + 32, 'latest version', { size: 22, fill: pal.body, anchor: 'end' }));
}

function languagesCard(sheet, pal, { x, y, w, h }) {
  const [t0] = TURN.languages, langs = data.languages;
  const size = 84, sx = 28, top = 116, room = h - top - 74, per = room / Math.max(1, sum(langs.map((l) => l.mergedPRs)));
  let slabs = '', labels = '', yy = top;
  const rowH = (h - 104) / langs.length;
  // thin slabs keep 5 px; when there are many of them the thick ones give way
  const raw = langs.map((l) => Math.max(5, l.mergedPRs * per * 0.94)), thick = sum(raw.filter((v) => v > 5)), over = Math.max(0, sum(raw) + 1.5 * langs.length - room - 14);
  const placed = langs.map((l, i) => { const sh = raw[i] > 5 ? Math.max(5, raw[i] * (1 - over / thick)) : 5; const at = { ...l, i, y: yy, sh }; yy += sh + 1.5; return at; });
  for (const s of [...placed].reverse()) {
    const tIn = t0 + 0.4 + (langs.length - 1 - s.i) * 0.22;
    const k = sheet.track([[0, 'opacity:1;transform:none'], [t0, 'opacity:1;transform:none', 'in'], [t0 + 0.3, 'opacity:0;transform:translateY(-46px)'], [tIn, 'opacity:0;transform:translateY(-90px)', 'in'], [tIn + 0.26, 'opacity:1;transform:none', 'out'], [tIn + 0.34, 'opacity:1;transform:translateY(-7px)', 'in'], [tIn + 0.44, 'opacity:1;transform:none'], [STATS_T, 'opacity:1;transform:none']]);
    slabs += `<g class="${k}">${box({ x: sx, y: s.y + s.sh, w: size, d: size, h: s.sh, color: s.color, pal: { ...pal, left: 0.82, right: 0.58 } })}</g>`;
    const ly = 92 + rowH * s.i + rowH / 2, ex = sx + size * COS * 2, ey = s.y + s.sh / 2;
    const lab = sheet.fade(t0, tIn + 0.2, { dim: 0.25 });
    labels += `<g class="${lab}"><path d="M${n1(ex + 5)} ${n1(ey)}L${n1(ex + 28)} ${n1(ly - 7)}H${n1(ex + 38)}" fill="none" stroke="${s.color}" stroke-width="2"/>${text(ex + 46, ly, fit(s.lang, w - 28 - textWidth(fmt(s.mergedPRs), 24, true) - 14 - ex - 46, 22, !s.i), { size: 22, fill: pal.text, weight: s.i ? 400 : 700 })}${text(w - 28, ly, fmt(s.mergedPRs), { size: 24, fill: pal.text, weight: 700, anchor: 'end' })}</g>`;
  }
  return card(sheet, pal, { x, y, w, h, title: 'Languages of merged PRs', turn: TURN.languages }, slabs + labels);
}

function clockCard(sheet, pal, { x, y, w, h }) {
  const [t0, t1] = TURN.clock, hrs = data.prHoursWarsaw, max = Math.max(1, ...hrs), peak = Math.max(0, hrs.indexOf(max));
  const cx = w / 2, cy = h - 192, r0 = 66, len = 82, s0 = t0 + 0.6, s1 = t1 - 0.5;
  const timeOf = (hr) => s0 + ((s1 - s0) * hr) / 24;
  let out = `<circle cx="${cx}" cy="${n1(cy)}" r="${r0 + len}" fill="none" stroke="${pal.line}"/><circle cx="${cx}" cy="${n1(cy)}" r="${r0 + len / 2}" fill="none" stroke="${pal.line}"/>`;
  hrs.forEach((v, i) => {
    const l = Math.max(5, (v / max) * len), t = timeOf(i);
    const k = sheet.track([[0, 'transform:none'], [t0, 'transform:none', 'in'], [t0 + 0.35, 'transform:scaleY(0)'], [t, 'transform:scaleY(0)', 'spring'], [t + 0.55, 'transform:none'], [STATS_T, 'transform:none']]);
    const c = pal.levels[i === peak ? 4 : v / max >= 0.3 ? 3 : v / max >= 0.13 ? 2 : 1];
    out += `<g transform="rotate(${i * 15 + 7.5} ${cx} ${n1(cy)})"><rect class="B ${k}" x="${cx - 7}" y="${n1(cy - r0 - l)}" width="14" height="${n1(l)}" rx="3" fill="${c}"/></g>`;
  });
  for (const hr of [0, 6, 12, 18]) {
    const a = (hr * 15 * Math.PI) / 180, R = r0 + len + 18;
    out += text(cx + Math.sin(a) * R, cy - Math.cos(a) * R + 7, hr, { size: 21, fill: pal.muted, anchor: 'middle' });
  }
  const hand = sheet.track([[0, 'opacity:0;transform:rotate(0deg)'], [s0 - 0.2, 'opacity:0;transform:rotate(0deg)'], [s0, 'opacity:1;transform:rotate(0deg)'], [s1, 'opacity:1;transform:rotate(360deg)'], [s1 + 0.25, 'opacity:0;transform:rotate(360deg)'], [STATS_T, 'opacity:0;transform:rotate(360deg)']]);
  out += `<path class="${hand}" opacity="0" style="transform-origin:${cx}px ${n1(cy)}px" d="M${cx} ${n1(cy - r0 + 4)}V${n1(cy - r0 - len)}" stroke="${pal.head}" stroke-width="3" stroke-linecap="round"/>`;
  out += text(cx, cy + 4, `${peak}:00`, { size: 38, fill: pal.accent, weight: 700, anchor: 'middle' }) + text(cx, cy + 32, `${fmt(hrs[peak])} PRs`, { size: 21, fill: pal.body, anchor: 'middle' });
  return card(sheet, pal, { x, y, w, h, title: 'When PRs are opened', turn: TURN.clock }, out + text(28, 72, 'Warsaw time', { size: 21, fill: pal.muted }));
}

function weekdayCard(sheet, pal, { x, y, w, h }) {
  const [t0] = TURN.weekday, v = data.contributionsByWeekdaySunFirst, max = Math.max(1, ...v), busy = Math.max(0, v.indexOf(max));
  const names = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], pitch = (w - 48) / 7, size = pitch * 0.49, base = h - 70, tall = h - 285;
  let out = '';
  v.forEach((c, i) => {
    const bw = size * COS * 2, bx = 24 + pitch * i + (pitch - bw) / 2, top = i === busy;
    out += bar(sheet, pal, { x: bx, y: base, size, h: (c / max) * tall, color: pal.levels[top ? 4 : c / max > 0.7 ? 3 : 2], tOut: t0 + i * 0.03, tIn: t0 + 0.5 + i * 0.12 });
    out += text(bx + bw / 2, h - 28, names[i], { size: 21, fill: top ? pal.text : pal.muted, weight: top ? 700 : 400, anchor: 'middle' });
  });
  out += text(28, 104, ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][busy], { size: 46, fill: pal.accent, weight: 700 }) + text(28, 138, `is the busiest: ${fmt(v[busy])}`, { size: 22, fill: pal.body }) + text(28, 166, 'contributions', { size: 22, fill: pal.body });
  return card(sheet, pal, { x, y, w, h, title: 'By weekday', turn: TURN.weekday }, out);
}

function projectsCard(sheet, pal, { x, y, w, h, count = 8, narrow = false }) {
  const [t0] = TURN.projects, rows = [...data.merged].sort((a, b) => b.stars - a.stars).slice(0, count), max = Math.max(1, ...rows.map((r) => r.stars));
  const rowH = (h - 84) / count, bx = narrow ? 28 : 278, bmax = narrow ? w - 56 : Math.min(236, w - 208 - bx - 10 - textWidth(fmt(max), 22)), squares = 9;
  let out = text(w - 28, 44, narrow ? '★ stars' : 'my merged PRs', { size: 21, fill: pal.muted, anchor: 'end' }) + (narrow ? '' : text(w - 208, 44, '★ stars', { size: 21, fill: pal.muted, anchor: 'end' }));
  rows.forEach((p, i) => {
    const cy = 72 + rowH * i + rowH / 2, tIn = t0 + 0.45 + i * 0.17, full = p.repo.split('/').at(-1), badge = `${fmt(p.merged)} merged`;
    const name = fit(full, narrow ? w - 56 - 34 - textWidth(badge, 21) - textWidth(fmt(p.stars), 22) : bx - 28 - 14, 22, true);
    const grow = sheet.track([[0, 'transform:none'], [t0, 'transform:none', 'in'], [t0 + 0.3, 'transform:scaleX(0)'], [tIn, 'transform:scaleX(0)', 'out'], [tIn + 0.8, 'transform:none'], [STATS_T, 'transform:none']]);
    const val = sheet.fade(t0, tIn + 0.2, { from: 'translateX(-12px)' });
    const len = Math.max(5, (p.stars / max) * bmax);
    if (narrow) {
      out += `<text x="28" y="${n1(cy + 1)}" font-size="22" fill="${pal.text}" font-weight="600">${esc(name)}<tspan dx="12" font-size="21" font-weight="400" fill="${pal.merged}">${badge}</tspan></text>` + text(w - 28, cy + 1, fmt(p.stars), { size: 22, fill: pal.body, anchor: 'end', cls: val });
      out += `<rect class="X ${grow}" x="28" y="${n1(cy + 11)}" width="${n1(len)}" height="8" rx="3" fill="${pal.star}"/>`;
      return;
    }
    out += text(28, cy + 8, name, { size: 22, fill: pal.text, weight: 600 });
    out += `<rect class="X ${grow}" x="${bx}" y="${n1(cy - 12)}" width="${n1(len)}" height="24" rx="4" fill="${pal.star}"/>`;
    out += `<g class="${val}">${text(w - 208, cy + 8, fmt(p.stars), { size: 22, fill: pal.body, anchor: 'end' })}`;
    // more squares would run into the stars: one square and the number instead
    const shown = p.merged > squares ? 1 : p.merged;
    if (p.merged > squares) out += text(w - 28 - 15 - 9, cy + 8, fmt(p.merged), { size: 22, fill: pal.merged, weight: 700, anchor: 'end' });
    for (let k = 0; k < shown; k++) out += `<rect x="${w - 28 - 15 - (shown - 1 - k) * 18}" y="${n1(cy - 7.5)}" width="15" height="15" rx="3" fill="${pal.merged}"/>`;
    out += '</g>';
  });
  return card(sheet, pal, { x, y, w, h, title: 'Biggest projects with my code', turn: TURN.projects }, out);
}

/** Merged pull requests as one solid block of cubes, one cube each, stacked layer by layer. */
function mergedCard(sheet, pal, { x, y, w, h }) {
  const [t0, t1] = TURN.merged, n = oss.merged;
  // the block gets a wider floor before it grows into a tower
  let W = 7, D = 6;
  while (Math.ceil(n / (W * D)) > 8) { W++; D++; }
  const per = W * D, layers = Math.max(1, Math.ceil(n / per)), outStep = Math.min(0.06, 0.4 / layers), inStep = Math.min(0.36, (t1 - t0 - 1.2) / layers);
  const room = h - 183, s = Math.min(25, room / ((W + D) / 2 + layers), 282 / ((W + D) * COS)), top = 112 + (room - s * ((W + D) / 2 + layers)) / 2, dx = s * COS, dy = s / 2;
  const x0 = w - 28 - (W + D) * dx, y0 = top + W * dy + layers * s;
  // cube (a, b): a runs up-right, b runs down-right; only faces the viewer can see are drawn
  const px = (a, b) => x0 + (a + b) * dx, py = (a, b, l) => y0 + (b - a) * dy - l * s;
  let block = '';
  for (let l = 0; l < layers; l++) {
    const count = Math.min(per, n - l * per), face = { top: '', left: '', right: '' };
    for (let k = 0; k < count; k++) {
      const a = Math.floor(k / D), b = D - 1 - (k % D), X = n1(px(a, b)), Y = n1(py(a, b, l + 1));
      face.top += `M${X} ${Y}l${n1(dx)} ${n1(-dy)} ${n1(dx)} ${n1(dy)} ${n1(-dx)} ${n1(dy)}z`;
      if (a === 0) face.left += `M${X} ${Y}l${n1(dx)} ${n1(dy)}v${n1(s)}l${n1(-dx)} ${n1(-dy)}z`;
      if (b === D - 1) face.right += `M${n1(px(a, b) + dx)} ${n1(py(a, b, l + 1) + dy)}l${n1(dx)} ${n1(-dy)}v${n1(s)}l${n1(-dx)} ${n1(dy)}z`;
    }
    const tOut = t0 + (layers - 1 - l) * outStep, tIn = t0 + 0.7 + l * inStep, on = 'opacity:1;transform:none', up = 'opacity:0;transform:translateY(-70px)';
    const k = sheet.track([[0, on], [tOut, on, 'in'], [tOut + 0.25, up], [tIn, up, 'in'], [tIn + 0.26, on, 'out'], [tIn + 0.34, 'opacity:1;transform:translateY(-6px)', 'in'], [tIn + 0.43, on], [STATS_T, on]]);
    block += `<g class="${k}" stroke="${pal.card}" stroke-width="1.4" stroke-linejoin="round"><path d="${face.left}" fill="${shade(pal.merged, pal.left)}"/><path d="${face.right}" fill="${shade(pal.merged, pal.right)}"/><path d="${face.top}" fill="${pal.merged}"/></g>`;
  }
  const num = reel(sheet, { x: 26, y: 118, size: 70, series: countUp(n, t0 + 0.7, t1 - 0.5, t0 + 0.1), fill: pal.merged, weight: 800 });
  const plus = `+${fmt(oss.additionsMerged)}`, minus = `−${fmt(oss.deletionsMerged)}`, tail = 'lines of code';
  const k = Math.min(1, (w - 56 - 42) / (textWidth(plus + minus, 28, true) + textWidth(tail, 22))), lines = n1(28 * k), words = n1(22 * k);
  return card(sheet, pal, { x, y, w, h, title: 'Merged pull requests', turn: TURN.merged },
    text(w - 28, 44, '1 cube = 1 PR', { size: 21, fill: pal.muted, anchor: 'end' }) + block + num.svg +
    text(28, 154, `in ${totals.projects} projects`, { size: 22, fill: pal.body }) +
    `<text x="28" y="${h - 30}" font-size="${lines}" font-weight="700"><tspan fill="${pal.accent}">${plus}</tspan><tspan dx="14" fill="${pal.del}">${minus}</tspan><tspan dx="14" font-size="${words}" font-weight="400" fill="${pal.body}">${tail}</tspan></text>`);
}

/** The part of the profile that changes every day: the last 30 days, private work included. */
function recentCard(sheet, pal, { x, y, w, h, narrow = false }) {
  const [t0, t1] = TURN.recent, list = days.slice(-30), all = sum(list.map((d) => d.count)), high = list.reduce((a, d) => (d.count > a.count ? d : a)), mean = all / list.length;
  const left = narrow ? 24 : 392, pitch = (w - 24 - left) / list.length, size = (pitch * 0.82) / (2 * COS), base = h - 76, tall = narrow ? h - 330 : h - 160;
  let out = '';
  list.forEach((d, i) => {
    const bw = size * COS * 2, bx = left + pitch * i + (pitch - bw) / 2, cx = bx + bw / 2, bh = d.count ? Math.max(3, (d.count / high.count) * tall) : 0, last = i === list.length - 1, tIn = t0 + 0.5 + i * 0.05;
    const color = pal.levels[level(d.count)], on = 'transform:none', off = 'transform:scaleY(0)';
    const k = sheet.track([[0, on], [t0, on, 'in'], [t0 + 0.3, off], [tIn, off, 'springSoft'], [tIn + 0.6, on], [STATS_T, on]]);
    out += bh ? `<g class="B ${k}">${box({ x: bx, y: base, w: size, d: size, h: bh, color, pal })}</g>` : bar(sheet, pal, { x: bx, y: base, size, h: 0 });
    const day = +d.date.slice(8), shown = !narrow || last || (i % 5 === 0 && i < 27);
    if (shown) out += text(cx, base + 36, day, { size: 20, fill: last ? pal.text : pal.muted, weight: last ? 700 : 400, anchor: 'middle' });
    // the first month name gives way when the next month starts right after it
    const month = MONTHS[+d.date.slice(5, 7) - 1], next = list.findIndex((q, k) => k && q.date.endsWith('-01'));
    if (day === 1 || (i === 0 && !(next > 0 && next * pitch < textWidth(month, 20, true) + 8))) out += text(Math.min(cx - 11, w - 14 - textWidth(month, 20, true)), base + 61, month, { size: 20, fill: pal.body, weight: 600 });
    const half = textWidth(fmt(d.count), 26, true) / 2;
    if (d === high && d.count) out += text(Math.max(12 + half, Math.min(cx, w - 6 - half)), base - size / 2 - bh - 10, fmt(d.count), { size: 26, fill: pal.accent, weight: 700, anchor: 'middle', cls: sheet.fade(t0, tIn + 0.4, { from: 'translateY(8px)' }) });
  });
  const num = reel(sheet, { x: 26, y: 128, size: 80, series: countUp(all, t0 + 0.5, t1 - 0.4, t0 + 0.1), fill: pal.accent, weight: 800 });
  return card(sheet, pal, { x, y, w, h, title: 'Last 30 days', turn: TURN.recent }, num.svg + text(28, 168, 'contributions', { size: 22, fill: pal.body }) +
    text(28, 198, `${mean && mean < 9.5 ? n1(mean) : Math.round(mean)} a day on average`, { size: 22, fill: pal.muted }) + (narrow || !all ? '' : text(28, 228, `best day: ${shortDate(high.date)}`, { size: 22, fill: pal.muted })) + out);
}

const STATS_TITLE = `${data.name}: a year of work in numbers`;
const STATS_DESC = `Contributions by year: ${years.map((r) => `${r.year} ${fmt(r.total)}`).join(', ')}. ` +
  `Languages of merged pull requests: ${data.languages.map((l) => `${l.lang} ${l.mergedPRs}`).join(', ')}. ` +
  `${oss.merged} pull requests merged into ${totals.projects} projects, +${fmt(oss.additionsMerged)} −${fmt(oss.deletionsMerged)} lines. ` +
  `Own tool: ${data.own[0].repo}, ${data.own[0].what}, ${fmt(data.own[0].downloadsLastYear ?? 0)} npm downloads in a year.`;

function statsWide(theme) {
  const pal = THEMES[theme], sheet = new Sheet(STATS_T), G = 20;
  const A = 420, B = 450, C = 470, D = 314, y2 = A + G, y3 = y2 + B + G, y4 = y3 + C + G;
  const body =
    growthCard(sheet, pal, { x: 0, y: 0, w: 760, h: A }) + toolCard(sheet, pal, { x: 780, y: 0, w: 500, h: A }) +
    languagesCard(sheet, pal, { x: 0, y: y2, w: 470, h: B }) + clockCard(sheet, pal, { x: 490, y: y2, w: 410, h: B }) + weekdayCard(sheet, pal, { x: 920, y: y2, w: 360, h: B }) +
    projectsCard(sheet, pal, { x: 0, y: y3, w: 820, h: C }) + mergedCard(sheet, pal, { x: 840, y: y3, w: 440, h: C }) +
    recentCard(sheet, pal, { x: 0, y: y4, w: 1280, h: D });
  return wrap(sheet, { w: 1280, h: y4 + D, pal, title: STATS_TITLE, desc: STATS_DESC, body });
}

/** Phone: the same cards at 1.45x in one column, trimmed to the ones that say the most. */
function statsPhone(theme) {
  const pal = THEMES[theme], sheet = new Sheet(STATS_T), k = 1.45, w = Math.floor(720 / k), G = 14;
  let y = 0, body = '';
  for (const [fn, h, opt] of [[growthCard, 372, { count: 7 }], [toolCard, 420], [languagesCard, 416], [clockCard, 430], [projectsCard, 380, { count: 6, narrow: true }], [mergedCard, 446], [recentCard, 420, { narrow: true }]]) {
    body += fn(sheet, pal, { x: 0, y, w, h, ...opt });
    y += h + G;
  }
  return wrap(sheet, { w: 720, h: Math.ceil((y - G) * k), pal, title: STATS_TITLE, desc: STATS_DESC, body: `<g transform="scale(${k})">${body}</g>` });
}

// draw everything first: when one picture fails, the old set stays complete
const pictures = Object.entries({ hero: heroWide, stats: statsWide, 'hero-phone': heroPhone, 'stats-phone': statsPhone })
  .flatMap(([name, make]) => ['dark', 'light'].map((theme) => [join(OUT, `${name}-${theme}.svg`), make(theme)]));
mkdirSync(OUT, { recursive: true });
for (const [path, svg] of pictures) writeFileSync(`${path}.tmp`, svg);
for (const [path] of pictures) renameSync(`${path}.tmp`, path);
