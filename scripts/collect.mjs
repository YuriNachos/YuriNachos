// Collects public GitHub and npm numbers for the profile pictures and writes data/profile.json.
// Env: GITHUB_TOKEN (required), GITHUB_REPOSITORY_OWNER (login), OUT (other output file),
// ALLOW_DROP=1 (accept a big fall of the totals once).
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TIME_ZONE = 'Europe/Warsaw';
const FIRST_YEAR = 2016;
const PERSON = { name: 'Yuri Chukhlib', role: 'iOS Engineering Manager', city: 'Warsaw' };
const TOOL = { repo: 'claude-scope', what: 'status line for Claude Code', lang: 'TypeScript' };
const OTHER = { lang: 'Other', color: '#8b949e' };
const NAMED_LANGUAGES = 7; // the card has room for these plus Other
const SEARCH_LIMIT = 1000; // GitHub search never returns more than this for one query
const PAGE = 50;
const DAY_MS = 86_400_000;

const sum = (list) => list.reduce((a, b) => a + b, 0);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- pure functions ----------

const warsawFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
});

/** Date and hour on a Warsaw clock */
export function warsaw(time) {
  const p = Object.fromEntries(warsawFormat.formatToParts(new Date(time)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

const previousDate = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

/** Running streak. An empty last day does not break it: the day is not over yet. */
export function currentStreak(days) {
  let end = days.length - 1;
  if (end >= 0 && days[end].count === 0) end--;
  let from = end;
  while (from >= 0 && days[from].count > 0) from--;
  return { length: end - from, end: end > from ? days[end].date : null };
}

export function longestRun(days) {
  let best = 0, run = 0;
  for (const d of days) {
    run = d.count > 0 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** The first of the best days */
export const bestDay = (days) => days.reduce((a, d) => (d.count > a.count ? d : a));

export function weekdaySums(days) {
  const out = Array(7).fill(0);
  for (const d of days) out[d.weekday] += d.count;
  return out;
}

export function monthSums(days) {
  const out = {};
  for (const d of days) out[d.date.slice(0, 7)] = (out[d.date.slice(0, 7)] ?? 0) + d.count;
  return out;
}

export function hourCounts(times) {
  const out = Array(24).fill(0);
  for (const t of times) out[warsaw(t).hour]++;
  return out;
}

/** Merged PRs per repository, most PRs first */
export function groupRepos(prs) {
  const repos = new Map();
  for (const pr of prs) {
    const row = repos.get(pr.repo) ?? { repo: pr.repo, merged: 0, stars: pr.stars, lang: pr.lang };
    row.merged++;
    repos.set(pr.repo, row);
  }
  return [...repos.values()].sort((a, b) => b.merged - a.merged || byText(a.repo, b.repo));
}

/** Merged PRs per main language. Repositories without a language and the smallest languages go to Other, always last. */
export function groupLanguages(prs, named = NAMED_LANGUAGES) {
  const add = (map, key, color, pr) => {
    const row = map.get(key) ?? { lang: key, color, mergedPRs: 0, repos: new Set(), additions: 0, deletions: 0 };
    row.mergedPRs++;
    row.repos.add(pr.repo);
    row.additions += pr.additions;
    row.deletions += pr.deletions;
    map.set(key, row);
  };
  const all = new Map();
  for (const pr of prs) if (pr.lang) add(all, pr.lang, pr.color ?? OTHER.color, pr);
  const top = [...all.values()].sort((a, b) => b.mergedPRs - a.mergedPRs || byText(a.lang, b.lang)).slice(0, named);
  const kept = new Set(top.map((r) => r.lang));
  const other = new Map();
  for (const pr of prs) if (!kept.has(pr.lang)) add(other, OTHER.lang, OTHER.color, pr);
  return [...top, ...other.values()].map((r) => ({ ...r, repos: r.repos.size }));
}

/** Keeps only public pull requests in repositories of other people; null nodes are deleted or hidden ones */
export function cleanPullRequests(nodes, login) {
  const seen = new Map();
  for (const n of nodes) {
    const r = n?.repository;
    if (!r || r.isPrivate !== false || r.owner.login.toLowerCase() === login.toLowerCase()) continue;
    seen.set(n.id, {
      repo: r.nameWithOwner, stars: r.stargazerCount, lang: r.primaryLanguage?.name ?? null, color: r.primaryLanguage?.color ?? null,
      createdAt: n.createdAt, mergedAt: n.mergedAt, additions: n.additions, deletions: n.deletions,
    });
  }
  return [...seen.values()];
}

/** Calendar of one year, without the days of other years that GitHub may add at the edges */
export function yearRow(year, days, restricted) {
  const own = days.filter((d) => d.date.startsWith(`${year}-`));
  return { year, total: sum(own.map((d) => d.count)), private: restricted, activeDays: own.filter((d) => d.count > 0).length };
}

export function buildProfile({ login, now, days, restricted, years, prs, own }) {
  const merged = prs.filter((p) => p.mergedAt), repos = groupRepos(merged), streak = currentStreak(days), best = bestDay(days);
  const mergedByMonth = {};
  for (const m of merged.map((p) => p.mergedAt.slice(0, 7)).sort()) mergedByMonth[m] = (mergedByMonth[m] ?? 0) + 1;
  return {
    generated: warsaw(now).date,
    name: PERSON.name,
    login,
    role: PERSON.role,
    city: PERSON.city,
    totals: {
      contributions: sum(days.map((d) => d.count)),
      private: restricted,
      mergedPRs: merged.length,
      projects: repos.length,
      activeDays: days.filter((d) => d.count > 0).length,
      bestDay: { date: best.date, weekday: best.weekday, count: best.count },
      longestRun: longestRun(days),
    },
    days,
    merged: repos,
    own,
    years,
    languages: groupLanguages(merged),
    prHoursWarsaw: hourCounts(prs.map((p) => p.createdAt)),
    mergedByMonth,
    contributionsByWeekdaySunFirst: weekdaySums(days),
    contributionsByMonth: monthSums(days),
    currentStreak: streak.length,
    streakEnd: streak.end,
    combinedStarsOfMergedProjects: sum(repos.map((r) => r.stars)),
    openSource: {
      opened: prs.length,
      merged: merged.length,
      additionsMerged: sum(merged.map((p) => p.additions)),
      deletionsMerged: sum(merged.map((p) => p.deletions)),
    },
  };
}

/** Returns a list of problems, empty when the data is good */
export function validate(p, now) {
  const bad = [];
  const check = (ok, text) => { if (!ok) bad.push(text); };
  const same = (a, b, text) => check(a === b, `${text}: ${a} is not ${b}`);
  const walk = (v, path) => {
    if (typeof v === 'number') check(Number.isFinite(v) && v >= 0, `${path} is ${v}`);
    else if (v === undefined) check(false, `${path} is missing`);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
  };
  walk(p, '');

  const { days, totals, openSource } = p, today = warsaw(now).date;
  check(days.length >= 364 && days.length <= 372, `the calendar has ${days.length} days, expected about 371`);
  check(days[0]?.weekday === 0, 'the calendar does not start on Sunday');
  // Warsaw midnight comes before UTC midnight, so "today" is the Warsaw day the calendar was asked for
  check([today, previousDate(today)].includes(days.at(-1)?.date), `the calendar ends on ${days.at(-1)?.date}, today is ${today}`);
  check(days.every((d, i) => i === 0 || previousDate(d.date) === days[i - 1].date), 'the calendar has a gap');
  check(days.every((d) => new Date(`${d.date}T00:00:00Z`).getUTCDay() === d.weekday), 'a weekday does not match its date');

  same(sum(days.map((d) => d.count)), totals.contributions, 'sum of days');
  same(sum(p.contributionsByWeekdaySunFirst), totals.contributions, 'sum of weekdays');
  same(sum(Object.values(p.contributionsByMonth)), totals.contributions, 'sum of months');
  check(totals.contributions > 0, 'there are no contributions at all');
  check(totals.private <= totals.contributions, `private ${totals.private} is more than the total ${totals.contributions}`);
  for (const y of p.years) check(y.private <= y.total, `${y.year}: private ${y.private} is more than the total ${y.total}`);
  same(p.years.map((y) => y.year).join(), Array.from({ length: +today.slice(0, 4) - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i).join(), 'list of years');

  same(p.prHoursWarsaw.length, 24, 'number of hours');
  same(sum(p.prHoursWarsaw), openSource.opened, 'sum of hours');
  check(totals.mergedPRs <= openSource.opened, `merged ${totals.mergedPRs} is more than opened ${openSource.opened}`);
  check(totals.mergedPRs > 0, 'there are no merged pull requests at all');
  same(openSource.merged, totals.mergedPRs, 'merged pull requests');
  same(sum(p.merged.map((r) => r.merged)), totals.mergedPRs, 'sum of repositories');
  same(sum(Object.values(p.mergedByMonth)), totals.mergedPRs, 'sum of merged by month');
  same(sum(p.languages.map((l) => l.mergedPRs)), totals.mergedPRs, 'sum of languages');
  same(sum(p.languages.map((l) => l.repos)), totals.projects, 'repositories of languages');
  same(sum(p.languages.map((l) => l.additions)), openSource.additionsMerged, 'additions of languages');
  same(sum(p.languages.map((l) => l.deletions)), openSource.deletionsMerged, 'deletions of languages');
  return bad;
}

/** Returns problems when the totals fall too much against the existing file */
export function dropProblems(previous, next) {
  const bad = [];
  const guard = (label, before, after, share) => {
    if (before > 0 && after < before * (1 - share)) bad.push(`${label} fell from ${before} to ${after}, more than ${share * 100}%`);
  };
  guard('contributions', previous?.totals?.contributions, next.totals.contributions, 0.3);
  // GitHub shows this number depending on who asks, so it can fall alone
  guard('private contributions', previous?.totals?.private, next.totals.private, 0.3);
  guard('merged pull requests', previous?.totals?.mergedPRs, next.totals.mergedPRs, 0.1);
  return bad;
}

// ---------- network ----------

class Retry extends Error {
  constructor(message, waitMs) { super(message); this.waitMs = waitMs; }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs the task, then up to 3 more times when it throws Retry */
export async function withRetry(task, sleep = pause) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task();
    } catch (e) {
      if (!(e instanceof Retry)) throw e;
      if (attempt === 3) throw new Error(`${e.message} (gave up after 3 retries)`);
      const wait = Math.max(e.waitMs ?? 0, 2000 * 3 ** attempt);
      if (wait > 90_000) throw new Error(`${e.message}, the limit resets only in ${Math.ceil(wait / 60_000)} min`);
      console.warn(`${e.message}, retry in ${Math.round(wait / 1000)} s`);
      await sleep(wait);
    }
  }
}

/** One request; response bodies stay out of messages because the Action log is public */
export async function fetchJson(label, url, init = {}, fetchImpl = fetch) {
  let res, body;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) });
    body = await res.text();
  } catch (e) {
    throw new Retry(`${label}: network error (${e.cause?.code ?? e.name})`);
  }
  if (!res.ok) {
    const after = Number(res.headers.get('retry-after')), reset = Number(res.headers.get('x-ratelimit-reset'));
    const spent = res.headers.get('x-ratelimit-remaining') === '0';
    if (res.status === 429 || (res.status === 403 && (after || spent || /rate limit/i.test(body)))) {
      throw new Retry(`${label}: rate limit`, after ? after * 1000 : spent && reset ? reset * 1000 - Date.now() : 60_000);
    }
    if (res.status >= 500 || res.status === 408) throw new Retry(`${label}: HTTP ${res.status}`);
    throw new Error(`${label}: HTTP ${res.status}${res.status === 401 ? ', the token is not valid' : ''}`);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Retry(`${label}: the answer is not JSON`);
  }
}

/** GraphQL call. `usable` says if data can still be used when some of its items are forbidden or deleted */
export function graphql(label, token, query, variables, usable = () => false, { fetchImpl = fetch, sleep = pause } = {}) {
  return withRetry(async () => {
    const answer = await fetchJson(label, 'https://api.github.com/graphql', {
      method: 'POST',
      // the calendar follows this time zone, not the one of the machine
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-collect', 'time-zone': TIME_ZONE },
      body: JSON.stringify({ query, variables }),
    }, fetchImpl);
    const { data, errors } = answer ?? {};
    if (!errors?.length) {
      if (data) return data;
      throw new Retry(`${label}: the answer has no data`);
    }
    const types = [...new Set(errors.map((e) => e.type ?? 'UNKNOWN'))].join(', ');
    if (types.includes('RATE_LIMIT')) throw new Retry(`${label}: rate limit`, 60_000);
    // any other error may be temporary, then the missing items would make the numbers wrong
    const permanent = errors.every((e) => e.type === 'FORBIDDEN' || e.type === 'NOT_FOUND');
    if (permanent && data && usable(data)) {
      console.warn(`${label}: some items are not available (${types}), they are skipped`);
      return data;
    }
    if (errors.every((e) => e.type === 'NOT_FOUND')) throw new Error(`${label}: not found on GitHub`);
    throw new Retry(`${label}: GitHub answered with an error (${types})`);
  }, sleep);
}

async function fetchContributions(token, login, now) {
  const years = [];
  for (let y = FIRST_YEAR; y <= +warsaw(now).date.slice(0, 4); y++) years.push(y);
  // one request for everything, so the year and the last 12 months are the same moment
  const query = `query($login: String!) { user(login: $login) { createdAt
    last: contributionsCollection { ...C }
    ${years.map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { ...C }`).join('\n')}
  } }
  fragment C on ContributionsCollection { restrictedContributionsCount
    contributionCalendar { weeks { contributionDays { date weekday contributionCount } } } }`;
  const { user } = await graphql('contributions', token, query, { login });
  const daysOf = (c) => c.contributionCalendar.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, weekday: d.weekday, count: d.contributionCount }));
  const days = daysOf(user.last);
  if (!days.length) throw new Error('contributions: the calendar is empty');
  return {
    createdAt: user.createdAt,
    days,
    restricted: user.last.restrictedContributionsCount,
    years: years.map((y) => yearRow(y, daysOf(user[`y${y}`]), user[`y${y}`].restrictedContributionsCount)),
  };
}

const PULLS = `query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: ${PAGE}, after: $after) {
  issueCount pageInfo { hasNextPage endCursor }
  nodes { ... on PullRequest { id createdAt mergedAt additions deletions
    repository { nameWithOwner isPrivate stargazerCount owner { login } primaryLanguage { name color } } } } } }`;

/** All pull requests created in [from, to], cut in halves while GitHub has more than it can return */
export async function searchRange(ask, from, to) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
  const nodes = [];
  let after = null;
  do {
    const page = await ask(`created:${iso(from)}..${iso(to)}`, after);
    if (page.issueCount > SEARCH_LIMIT) {
      const middle = Math.floor((from + to) / 2000) * 1000;
      if (middle <= from) throw new Error('pull requests: too many in one second');
      return [...await searchRange(ask, from, middle), ...await searchRange(ask, middle + 1000, to)];
    }
    nodes.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    if (!after && nodes.length < page.issueCount * 0.9) throw new Error(`pull requests: GitHub returned ${nodes.length} of ${page.issueCount}`);
  } while (after);
  return nodes;
}

async function fetchPullRequests(token, login, createdAt, now) {
  const ask = async (range, after) => {
    const q = `author:${login} is:pr is:public -user:${login} sort:created-asc ${range}`;
    return (await graphql('pull requests', token, PULLS, { q, after }, (d) => Array.isArray(d.search?.nodes))).search;
  };
  const start = Math.floor(Date.parse(createdAt) / 1000) * 1000;
  return cleanPullRequests(await searchRange(ask, start, now.getTime()), login);
}

/** npm numbers of the tool; each half falls back to the previous file on its own */
export async function fetchTool(previous, get = (label, url) => withRetry(() => fetchJson(label, url))) {
  const old = previous?.own?.find((o) => o.repo === TOOL.repo);
  const part = async (label, url, read, keys) => {
    try {
      return read(await get(label, url));
    } catch (e) {
      if (!old) throw new Error(`${e.message}, and there are no previous npm values to keep`);
      console.warn(`${e.message}. Keeping the previous npm values`);
      return Object.fromEntries(keys.map((k) => [k, old[k]]));
    }
  };
  const downloads = await part('npm downloads', `https://api.npmjs.org/downloads/point/last-year/${TOOL.repo}`, (r) => {
    if (!Number.isInteger(r.downloads) || r.downloads <= 0) throw new Error('npm downloads: no number in the answer');
    return { downloadsLastYear: r.downloads, downloadsFrom: r.start, downloadsTo: r.end };
  }, ['downloadsLastYear', 'downloadsFrom', 'downloadsTo']);
  const version = await part('npm version', `https://registry.npmjs.org/${TOOL.repo}/latest`, (r) => {
    if (!/^\d+\.\d+\.\d+/.test(r.version ?? '')) throw new Error('npm version: no version in the answer');
    return { version: r.version };
  }, ['version']);
  return { ...TOOL, ...downloads, ...version };
}

// ---------- files and main ----------

export function readPrevious(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON, restore it from git first`);
  }
}

export function writeAtomic(file, text) {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, text);
    renameSync(temp, file);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}

async function main() {
  const file = process.env.OUT || fileURLToPath(new URL('../data/profile.json', import.meta.url));
  const token = process.env.GITHUB_TOKEN, login = process.env.GITHUB_REPOSITORY_OWNER || 'YuriNachos';
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  if (!/^[a-z\d-]+$/i.test(login)) throw new Error('GITHUB_REPOSITORY_OWNER is not a valid login');

  const previous = readPrevious(file);
  const { createdAt, ...contributions } = await fetchContributions(token, login, new Date());
  const now = new Date(); // after the calendar: midnight may pass while GitHub answers
  const prs = await fetchPullRequests(token, login, createdAt, now);
  const own = [await fetchTool(previous)];
  const profile = buildProfile({ login, now, ...contributions, prs, own });

  const problems = validate(profile, now);
  if (problems.length) throw new Error(`the new data is not consistent, the old file is kept:\n  ${problems.join('\n  ')}`);
  const drops = dropProblems(previous, profile);
  if (drops.length && process.env.ALLOW_DROP !== '1') {
    throw new Error(`the numbers fell too much, the old file is kept:\n  ${drops.join('\n  ')}\n  If this is real, run once with ALLOW_DROP=1`);
  }
  writeAtomic(file, JSON.stringify(profile, null, 1) + '\n');
  const t = profile.totals;
  console.log(`Saved: ${t.contributions} contributions (${t.private} private), ${t.mergedPRs} merged of ${prs.length} opened pull requests in ${t.projects} projects, streak ${profile.currentStreak}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`collect: ${e.message}`);
    process.exitCode = 1;
  });
}
