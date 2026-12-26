// Tests of the pure parts of collect.mjs, without network
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  bestDay, buildProfile, cleanPullRequests, currentStreak, dropProblems, fetchJson, fetchTool, graphql, groupLanguages, groupRepos, hourCounts,
  longestRun, monthSums, readPrevious, searchRange, validate, warsaw, weekdaySums, withRetry, writeAtomic, yearRow,
} from './collect.mjs';

const NOW = new Date('2026-12-26T21:43:00Z');

/** Days in a row; the counts are given from the first day */
function calendar(first, counts) {
  return counts.map((count, i) => {
    const at = new Date(Date.parse(`${first}T00:00:00Z`) + i * 86_400_000);
    return { date: at.toISOString().slice(0, 10), weekday: at.getUTCDay(), count };
  });
}
const pr = (repo, lang, extra = {}) => ({
  repo, lang, color: lang && '#123456', stars: 10, additions: 5, deletions: 2, createdAt: '2026-08-01T10:00:00Z', mergedAt: '2026-08-02T10:00:00Z', ...extra,
});
const TOOL = { repo: 'claude-scope', what: 'x', lang: 'TypeScript', downloadsLastYear: 100, downloadsFrom: '2025-12-26', downloadsTo: '2026-12-25', version: '1.0.0' };
function profile(change = {}) {
  const days = calendar('2025-12-21', Array.from({ length: 371 }, (_, i) => i % 5));
  return buildProfile({
    login: 'someone', now: NOW, days, restricted: 100, own: [TOOL],
    years: Array.from({ length: 11 }, (_, i) => ({ year: 2016 + i, total: 9, private: 3, activeDays: 2 })),
    prs: [pr('a/a', 'Swift'), pr('b/b', null), pr('b/b', null, { mergedAt: null })], ...change,
  });
}

test('streak: today counts when it has contributions', () => {
  assert.deepEqual(currentStreak(calendar('2026-12-20', [0, 1, 2, 3])), { length: 3, end: '2026-12-23' });
});
test('streak: an empty today keeps the streak through yesterday', () => {
  assert.deepEqual(currentStreak(calendar('2026-12-20', [0, 1, 2, 0])), { length: 2, end: '2026-12-22' });
});
test('streak: two empty days break it', () => {
  assert.deepEqual(currentStreak(calendar('2026-12-20', [5, 5, 0, 0])), { length: 0, end: null });
});
test('streak: all days active, and no days at all', () => {
  assert.deepEqual(currentStreak(calendar('2026-12-20', [1, 1])), { length: 2, end: '2026-12-21' });
  assert.deepEqual(currentStreak([]), { length: 0, end: null });
});

test('longest run: in the middle, at the end, none', () => {
  assert.equal(longestRun(calendar('2026-01-01', [1, 0, 1, 1, 1, 0, 1, 1])), 3);
  assert.equal(longestRun(calendar('2026-01-01', [1, 0, 1, 1])), 2);
  assert.equal(longestRun(calendar('2026-01-01', [0, 0])), 0);
});
test('best day: the first one wins a tie', () => {
  assert.equal(bestDay(calendar('2026-01-01', [1, 7, 7])).date, '2026-01-02');
});

test('weekday sums start on Sunday', () => {
  assert.deepEqual(weekdaySums(calendar('2025-12-21', [1, 2, 3, 4, 5, 6, 7, 10])), [11, 2, 3, 4, 5, 6, 7]);
});
test('month sums keep empty months', () => {
  assert.deepEqual(monthSums([...calendar('2026-01-31', [1, 0]), ...calendar('2026-03-01', [4])]), { '2026-01': 1, '2026-02': 0, '2026-03': 4 });
});
test('year row ignores days of other years', () => {
  assert.deepEqual(yearRow(2026, calendar('2025-12-30', [9, 9, 1, 0, 2]), 1), { year: 2026, total: 3, private: 1, activeDays: 2 });
});

test('Warsaw hour: winter, summer and both clock changes', () => {
  assert.equal(warsaw('2026-01-15T12:00:00Z').hour, 13);
  assert.equal(warsaw('2026-07-15T12:00:00Z').hour, 14);
  assert.equal(warsaw('2026-03-29T00:59:59Z').hour, 1); // spring: 02:00 does not exist
  assert.equal(warsaw('2026-03-29T01:00:00Z').hour, 3);
  assert.equal(warsaw('2026-10-25T00:30:00Z').hour, 2); // autumn: 02:30 happens twice
  assert.equal(warsaw('2026-10-25T01:30:00Z').hour, 2);
  assert.deepEqual(warsaw('2026-12-31T23:10:00Z'), { date: '2027-01-01', hour: 0 });
});
test('hour counts', () => {
  const h = hourCounts(['2026-01-15T23:00:00Z', '2026-07-15T22:00:00Z', '2026-07-15T21:00:00Z']);
  assert.equal(h.length, 24);
  assert.equal(h[0], 2);
  assert.equal(h[23], 1);
});

test('repositories: most merged first, then by name', () => {
  assert.deepEqual(groupRepos([pr('b/b', 'Go'), pr('c/c', null), pr('a/a', 'Go'), pr('c/c', null)]).map((r) => [r.repo, r.merged, r.lang]), [['c/c', 2, null], ['a/a', 1, 'Go'], ['b/b', 1, 'Go']]);
});
test('languages: counts repositories once, no language goes to Other', () => {
  const rows = groupLanguages([pr('a/a', 'Swift'), pr('a/a', 'Swift'), pr('b/b', 'Swift'), pr('c/c', null)]);
  assert.deepEqual(rows, [
    { lang: 'Swift', color: '#123456', mergedPRs: 3, repos: 2, additions: 15, deletions: 6 },
    { lang: 'Other', color: '#8b949e', mergedPRs: 1, repos: 1, additions: 5, deletions: 2 },
  ]);
});
test('languages: the smallest ones go to Other, which stays last even when it is big', () => {
  const rows = groupLanguages([pr('a/a', 'A'), pr('a/a', 'A'), pr('b/b', 'B'), pr('b/b', 'B'), pr('c/c', 'C'), pr('d/d', 'D'), pr('e/e', null)], 2);
  assert.deepEqual(rows.map((r) => [r.lang, r.mergedPRs, r.repos]), [['A', 2, 1], ['B', 2, 1], ['Other', 3, 3]]);
});
test('languages: no Other row when it is not needed', () => {
  assert.deepEqual(groupLanguages([pr('a/a', 'A')]).map((r) => r.lang), ['A']);
});

test('pull requests: deleted, private, own and repeated ones are dropped', () => {
  const node = (id, repository) => ({ id, createdAt: 'x', mergedAt: null, additions: 1, deletions: 1, repository });
  const repo = (nameWithOwner, isPrivate = false) => ({ nameWithOwner, isPrivate, stargazerCount: 1, owner: { login: nameWithOwner.split('/')[0] }, primaryLanguage: null });
  const nodes = [null, {}, node('1', null), node('2', repo('x/secret', true)), node('3', repo('Someone/own')), node('4', repo('x/ok')), node('4', repo('x/ok'))];
  assert.deepEqual(cleanPullRequests(nodes, 'someone').map((p) => p.repo), ['x/ok']);
});
test('search: a range with too many results is cut in halves without gaps', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => Date.parse('2026-01-01T00:00:00Z') + i * 1000);
  const ask = async (range, after) => {
    const [from, to] = range.slice('created:'.length).split('..').map(Date.parse);
    const hits = all.filter((t) => t >= from && t <= to), at = Number(after ?? 0);
    return { issueCount: hits.length, nodes: hits.slice(at, at + 50), pageInfo: { hasNextPage: at + 50 < hits.length, endCursor: String(at + 50) } };
  };
  const got = await searchRange(ask, Date.parse('2025-01-01T00:00:00Z'), Date.parse('2026-06-01T00:00:00Z'));
  assert.deepEqual(got, all);
});

test('validation: good data has no problems', () => assert.deepEqual(validate(profile(), NOW), []));
test('validation: the last day may be yesterday, not older', () => {
  assert.deepEqual(validate(profile(), new Date('2026-12-27T12:00:00Z')), []);
  assert.match(validate(profile(), new Date('2026-12-28T12:00:00Z')).join(), /calendar ends on 2026-12-26/);
});
test('validation: finds every kind of damage', () => {
  const broken = (change, pattern) => {
    const p = structuredClone(profile());
    change(p);
    assert.match(validate(p, NOW).join('\n'), pattern);
  };
  broken((p) => { p.days.splice(100, 1); }, /gap/);
  broken((p) => { p.days.length = 200; }, /200 days/);
  broken((p) => { p.days[3].count++; }, /sum of days/);
  broken((p) => { p.totals.private = 1e6; }, /private 1000000 is more/);
  broken((p) => { p.years[2].private = 10; }, /2018: private/);
  broken((p) => { p.years.pop(); }, /list of years/);
  broken((p) => { p.openSource.opened = 1; }, /merged 2 is more than opened 1/);
  broken((p) => { p.prHoursWarsaw.pop(); }, /number of hours/);
  broken((p) => { p.merged[0].stars = NaN; }, /merged\.0\.stars is NaN/);
  broken((p) => { delete p.own[0].version; p.own[0].version = undefined; }, /own\.0\.version is missing/);
  broken((p) => { p.languages[0].mergedPRs++; }, /sum of languages/);
});

test('drop guard: limits are 30% for contributions and 10% for merged', () => {
  const at = (contributions, mergedPRs) => ({ totals: { contributions, mergedPRs } });
  assert.deepEqual(dropProblems(at(1000, 100), at(700, 90)), []);
  assert.match(dropProblems(at(1000, 100), at(699, 100)).join(), /contributions fell from 1000 to 699/);
  assert.match(dropProblems(at(1000, 100), at(1000, 89)).join(), /merged pull requests fell from 100 to 89/);
  assert.deepEqual(dropProblems(null, at(1, 1)), []);
});
test('drop guard: private contributions can fall alone', () => {
  const at = (privateCount) => ({ totals: { contributions: 1000, private: privateCount, mergedPRs: 100 } });
  assert.deepEqual(dropProblems(at(900), at(630)), []);
  assert.match(dropProblems(at(900), at(0)).join(), /private contributions fell from 900 to 0/);
});

test('graphql: partial data is used only when the missing items are gone for good', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const run = async (...answers) => {
    let calls = 0;
    const fetchImpl = async () => new Response(JSON.stringify(answers[Math.min(calls++, answers.length - 1)]));
    const result = await graphql('test', 'x', 'q', {}, (d) => Array.isArray(d.nodes), { fetchImpl, sleep: async () => {} }).catch((e) => e.message);
    return { calls, result };
  };
  const good = { data: { nodes: [1, 2] } }, partial = (type) => ({ data: { nodes: [1, null] }, errors: [{ type }] });
  assert.deepEqual(await run(partial('FORBIDDEN')), { calls: 1, result: { nodes: [1, null] } });
  assert.deepEqual(await run(partial(undefined), good), { calls: 2, result: { nodes: [1, 2] } });
  assert.deepEqual(await run(partial('SERVICE_UNAVAILABLE'), good), { calls: 2, result: { nodes: [1, 2] } });
  assert.deepEqual(await run({ data: { nodes: [1] }, errors: [{ type: 'FORBIDDEN' }, {}] }), { calls: 4, result: 'test: GitHub answered with an error (FORBIDDEN, UNKNOWN) (gave up after 3 retries)' });
  assert.deepEqual(await run({}), { calls: 4, result: 'test: the answer has no data (gave up after 3 retries)' });
});

test('retry: 3 more tries for server errors and rate limits, none for a bad token', async () => {
  const run = async (status, headers = {}, goodAt = Infinity) => {
    let calls = 0;
    const waits = [];
    const fake = async () => (++calls >= goodAt ? new Response('{"ok":1}') : new Response('no', { status, headers }));
    const result = await withRetry(() => fetchJson('test', 'https://example.invalid', {}, fake), async (ms) => { waits.push(ms); }).catch((e) => e.message);
    return { calls, waits, result };
  };
  assert.deepEqual(await run(502, {}, 3), { calls: 3, waits: [2000, 6000], result: { ok: 1 } });
  assert.deepEqual(await run(502), { calls: 4, waits: [2000, 6000, 18000], result: 'test: HTTP 502 (gave up after 3 retries)' });
  assert.deepEqual((await run(429, { 'retry-after': '7' }, 2)).waits, [7000]);
  assert.match((await run(403, { 'retry-after': '3000' })).result, /resets only in 50 min/);
  assert.deepEqual(await run(401), { calls: 1, waits: [], result: 'test: HTTP 401, the token is not valid' });
});

test('npm: a failed half keeps its previous values', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const get = async (label) => {
    if (label === 'npm downloads') throw new Error('npm downloads: HTTP 500');
    return { version: '2.0.0' };
  };
  const tool = await fetchTool({ own: [TOOL] }, get);
  assert.equal(tool.downloadsLastYear, 100);
  assert.equal(tool.downloadsTo, '2026-12-25');
  assert.equal(tool.version, '2.0.0');
  await assert.rejects(fetchTool(null, get), /no previous npm values/);
});

test('files: written whole, a missing file is fine, a broken one is not', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'collect-')), file = join(dir, 'p.json');
  t.after(() => rmSync(dir, { recursive: true }));
  assert.equal(readPrevious(file), null);
  writeAtomic(file, '{"a":1}');
  assert.equal(readFileSync(file, 'utf8'), '{"a":1}');
  assert.deepEqual(readdirSync(dir), ['p.json']);
  writeFileSync(file, '{');
  assert.throws(() => readPrevious(file), /not valid JSON/);
});
