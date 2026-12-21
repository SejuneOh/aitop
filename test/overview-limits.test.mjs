// Overview 한도·컨텍스트·토큰 패널 (#479): 56x15 고정 데이터, 한도 없음·오래됨, 80%·95% 경계, 컨텍스트 모름, 빈 데이터, 좁은 폭, NO_COLOR.
// 화면에는 메뉴 탭 5 한도로 붙는다 (#489).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { contextRows, limitsAside, limitsPanel, todayTokens } from '../src/ui/overview/limits.mjs';
import { setLang } from '../src/i18n.mjs';
import { width } from '../src/text.mjs';
import { BUDGET_COLOR, PALETTE } from '../src/ui/theme.mjs';
import { glyphs } from '../src/ui/glyphs.mjs';

afterEach(() => setLang('ko'));

const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const AT = new Date(2026, 11, 18, 15, 8, 30).getTime();
const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
const lim = (five, week, extra = {}) => ({ at: AT - 120_000, ...(five != null ? { fiveHour: { pct: five, resetsAt: at(18, 17, 20) } } : {}), ...(week != null ? { sevenDay: { pct: week, resetsAt: at(21, 9, 0) } } : {}), ...extra });
const SESSIONS = [
  { id: 'a', name: 'fix-login', tool: 'claude', live: true, context: { used: 164_000, window: 200_000 } },
  { id: 'b', name: 'docs-cleanup', tool: 'codex', live: true, context: { used: 120_000, window: 258_400 } },
  { id: 'c', name: 'release-notes', tool: 'claude', live: true, context: { used: 30_000, window: 200_000 } },
  { id: 'd', name: 'hq', tool: 'claude', live: true, context: { used: 980_000, window: 1_000_000 } },
  { id: 'e', name: 'gem', tool: 'gemini', live: true, context: { used: 0, window: 0 } },
  { id: 'f', name: 'old', tool: 'claude', live: false, context: { used: 199_000, window: 200_000 } },
];
const USAGE = {
  now: AT,
  loading: null,
  today: { tokens: 230e6, cost: 117 },
  books: [
    { tool: 'claude', days: { '2026-12-18': { models: { 'claude-opus-5-5': { u: [10e6, 3e6, 190e6, 14e6, 0], f: [1e6, 0.1e6, 10e6, 0, 0.9e6] } } }, '2026-12-17': { models: { x: { u: [9e9, 9e9, 0, 0, 0] } } } } },
    { tool: 'codex', days: { '2026-12-18': { models: { 'gpt-5.5': { u: [1e6, 0, 0, 0, 0] } } } } },
  ],
};
const DATA = { at: AT, limits: lim(41, 83), sessions: SESSIONS, usage: USAGE };

const shape = (lines, w, h) => {
  assert.ok(lines.length <= h, `${lines.length} > ${h}`);
  for (const l of lines) assert.equal(width(plain(l)), w, plain(l));
};

test('56x15 고정 데이터: 한도 두 줄, 컨텍스트 높은 순, 모름 한 줄, 오늘 토큰 (ko)', () => {
  const out = limitsPanel(DATA, 56, 15).map(plain);
  shape(out, 56, 15);
  const B = glyphs().bar;
  const bar = (f, e) => B.fill.repeat(f) + B.empty.repeat(e);
  assert.deepEqual(
    out.map((l) => l.trimEnd()),
    [
      '── Claude 사용 한도 ───────────────────── 상태줄 2m 전 ─',
      `5시간 ${bar(6, 8)}  41%  17:20 초기화`,
      `7일   ${bar(12, 2)}  83%  80% 이상 · 12/21 09:00 초기화`,
      '── 컨텍스트 ───────────────────────── 세션별 · 높은 순 ─',
      `hq             ${bar(19, 1)}  98%  980k/1.0M`,
      `fix-login      ${bar(16, 4)}  82%  164k/200k`,
      `docs-cleanup   ${bar(9, 11)}  46%  120k/258k`,
      `release-notes  ${bar(3, 17)}  15%  30.0k/200k`,
      '모름 1개 · gemini',
      '── 토큰 (오늘) ─────────────────────────────────────────',
      '230M · 캐시 적중 88% · 입력 12.0M · 출력 3.1M',
    ]
  );
});

test('영어: 같은 배치, 글만 바뀐다', () => {
  setLang('en');
  const out = limitsPanel(DATA, 56, 15).map(plain);
  shape(out, 56, 15);
  assert.match(out[0], /^── Claude usage limits ─+ status line 2m ago ─$/);
  assert.match(out[1], /^5h .* 41% {2}resets 17:20 *$/);
  assert.match(out[2], /^7d .* 83% {2}80%\+ · resets 12\/21 09:00 *$/);
  assert.match(out[8], /^unknown 1 · gemini/);
  assert.match(out[10], /^230M · cache hit 88% · in 12\.0M · out 3\.1M/);
  assert.deepEqual(limitsAside(DATA).map((x) => x.t).join(''), '5h 41% · 7d 83%');
});

test('한도 없음: 상태줄 연동 안내 한 줄, 오래된 값이면 마지막 갱신 안내', () => {
  const none = limitsPanel({ ...DATA, limits: null }, 56, 15).map(plain);
  shape(none, 56, 15);
  assert.match(none[0], /^── Claude 사용 한도 ─+$/);
  assert.match(none[1], /^한도 없음 · 상태줄 명령에 aitop --statusline/);
  assert.match(none[2], /^── 컨텍스트/);
  assert.deepEqual(limitsAside({ ...DATA, limits: null }), []);
  // 8일 전 저장값은 freshLimits 가 숨긴다. 초기화 시각이 지난 창만 있어도 같다.
  const old = limitsPanel({ ...DATA, limits: { ...lim(41, 83), at: AT - 8 * 86_400_000 } }, 56, 15).map(plain);
  assert.match(old[1], /^지금 한도 값 없음 · 마지막 갱신 8d 전/);
  const past = limitsPanel({ ...DATA, limits: { at: AT - 60_000, fiveHour: { pct: 50, resetsAt: AT - 1 } } }, 56, 15).map(plain);
  assert.match(past[1], /^지금 한도 값 없음 · 마지막 갱신 1m 전/);
  // 한 창만 있으면 다른 창은 '값 없음'.
  const one = limitsPanel({ ...DATA, limits: lim(41, null) }, 56, 15).map(plain);
  assert.match(one[1], /^5시간 .* 41%/);
  assert.match(one[2], /^7일 {3}값 없음 *$/);
});

test('80%·95% 경계: 79.9 는 표시 없음, 80 은 80% 이상(주의색), 94.9 는 주의, 95 는 95% 이상(경고색·굵게)', () => {
  const row = (p) => plain(limitsPanel({ ...DATA, limits: lim(p, 10) }, 56, 15)[1]);
  assert.doesNotMatch(row(79.4), /이상/);
  assert.match(row(80), / 80% {2}80% 이상 · 17:20 초기화/);
  assert.match(row(94.9), /80% 이상/);
  assert.match(row(95), / 95% {2}95% 이상 · 17:20 초기화/);
  assert.match(row(100), /100% {2}95% 이상/);
  // 색은 표 머리줄(limitSegs)과 같은 BUDGET_COLOR 단계를 쓴다.
  const pctSeg = (p) => limitsAside({ ...DATA, limits: lim(p, null) }).at(-1);
  assert.deepEqual([pctSeg(79.4).fg, pctSeg(79.4).bold], [PALETTE.muted, false]);
  assert.deepEqual([pctSeg(80).fg, pctSeg(80).bold], [BUDGET_COLOR.caution, true]);
  assert.deepEqual([pctSeg(94.9).fg, pctSeg(94.9).bold], [BUDGET_COLOR.caution, true]);
  assert.deepEqual([pctSeg(95).fg, pctSeg(95).bold], [BUDGET_COLOR.warn, true]);
  // 패널 줄에도 같은 색 코드가 들어간다 (이스케이프 문자열 안에 같은 색 값).
  const hex = (c) => c.replace('#', '').match(/../g).map((x) => parseInt(x, 16)).join(';');
  const raw = (p) => limitsPanel({ ...DATA, limits: lim(p, 10) }, 56, 15)[1];
  if (!process.env.NO_COLOR) {
    assert.ok(raw(80).includes(hex(BUDGET_COLOR.caution)));
    assert.ok(raw(95).includes(hex(BUDGET_COLOR.warn)));
    assert.ok(!raw(50).includes(hex(BUDGET_COLOR.caution)));
  }
});

test('컨텍스트 모름: 창 크기 0 인 살아 있는 세션은 한 줄로 모으고, 끝난 세션은 뺀다', () => {
  const { known, unknown } = contextRows(SESSIONS);
  assert.deepEqual(known.map((s) => s.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual(unknown.map((s) => s.id), ['e']);
  const only = [
    { id: 'g', name: 'g', tool: 'gemini', live: true, context: { used: 0, window: 0 } },
    { id: 'x', name: 'x', tool: 'codex', live: true },
  ];
  const out = limitsPanel({ ...DATA, sessions: only }, 56, 15).map(plain);
  shape(out, 56, 15);
  assert.match(out[3], /^── 컨텍스트/);
  assert.match(out[4], /^모름 2개 · gemini, codex *$/);
  assert.match(out[5], /^── 토큰 \(오늘\)/);
});

test('세션이 많으면 높은 순으로 자르고 마지막 줄에 외 N개 (모름 포함)', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `s${i}`, tool: 'claude', live: true, context: { used: i * 10_000, window: 200_000 } }));
  const out = limitsPanel({ ...DATA, sessions: [...many, SESSIONS[4]] }, 56, 12).map(plain);
  shape(out, 56, 12);
  assert.equal(out.length, 12);
  // 한도 3 + 토큰 2 = 5, 컨텍스트 7줄 = 머리 1 + 행 5 + '외' 1.
  assert.match(out[4], /^s11 /);
  assert.match(out[8], /^s7 /);
  assert.match(out[9], /^외 8개 *$/);
});

test('빈 데이터: 세션 0, 장부 없음, 집계 중, null 도 깨지지 않는다', () => {
  for (const d of [null, undefined, {}, { sessions: [] }]) {
    const out = limitsPanel(d, 56, 15, { now: AT }).map(plain);
    shape(out, 56, 15);
    assert.match(out[1], /^한도 없음/);
    assert.match(out[3], /^실행 중인 세션 없음/);
    assert.match(out[5], /^장부 없음/);
  }
  const loading = limitsPanel({ ...DATA, usage: { ...USAGE, loading: 0.4 } }, 56, 15).map(plain);
  assert.match(loading.at(-1), /^집계 중 *$/);
  // 장부에 오늘 벡터가 없으면 합계만.
  const bare = limitsPanel({ ...DATA, usage: { now: AT, loading: null, today: { tokens: 0 }, books: [] } }, 56, 15).map(plain);
  assert.match(bare.at(-1), /^0 *$/);
  assert.deepEqual(limitsPanel(DATA, 0, 15), []);
  assert.deepEqual(limitsPanel(DATA, 56, 0), []);
});

test('오늘 토큰: 오늘 날짜의 보통·fast·long 벡터를 모두 더하고 캐시 적중률은 읽기/(입력+읽기+쓰기)', () => {
  const x = todayTokens(USAGE);
  assert.deepEqual({ ...x, hit: Math.round(x.hit * 1000) / 1000 }, { total: 230e6, input: 12e6, output: 3.1e6, cacheRead: 200e6, cacheWrite: 14.9e6, hit: 0.881, split: true });
  assert.equal(todayTokens(null), null);
});

test('좁은 폭·낮은 높이: 줄 폭은 늘 w, 줄 수는 h 이하. 덧붙임과 토큰 항목은 뒤부터 빠진다', () => {
  for (const w of [56, 44, 36, 28, 20, 12, 6, 1])
    for (const h of [15, 9, 6, 5, 3, 1]) shape(limitsPanel(DATA, w, h), w, h);
  const w36 = limitsPanel(DATA, 36, 15).map(plain);
  // 7일 줄은 초기화 시각을 빼고 단계 글을 남긴다.
  assert.match(w36[2], /83% {2}80% 이상 *$/);
  assert.match(w36.at(-1), /^230M · 캐시 적중 88% · 입력 12\.0M *$/);
  // 높이 8 이면 컨텍스트 3줄(머리 + 1행 + 외 N개), 7 이면 가장 높은 세션 하나, 6 이면 컨텍스트를 뺀다.
  const h8 = limitsPanel(DATA, 56, 8).map(plain);
  assert.match(h8[4], /^hq /);
  assert.match(h8[5], /^외 4개/);
  const h7 = limitsPanel(DATA, 56, 7).map(plain);
  assert.match(h7[3], /^── 컨텍스트/);
  assert.match(h7[4], /^hq /);
  assert.match(h7[5], /^── 토큰/);
  const h6 = limitsPanel(DATA, 56, 6).map(plain);
  assert.match(h6[3], /^── 토큰/);
  // 한도+토큰보다 낮으면 위에서부터 자른다.
  assert.equal(limitsPanel(DATA, 56, 3).length, 3);
});

test('NO_COLOR: 이스케이프 없이 █·░ 막대와 글로 단계가 읽히고 ▲ 는 쓰지 않는다 (ko·en)', () => {
  const mod = pathToFileURL(fileURLToPath(new URL('../src/ui/overview/limits.mjs', import.meta.url))).href;
  const i18n = pathToFileURL(fileURLToPath(new URL('../src/i18n.mjs', import.meta.url))).href;
  const code = `
    const m = await import(process.argv[1]);
    const { setLang } = await import(process.argv[2]);
    const data = ${JSON.stringify({ ...DATA, limits: lim(41, 96) })};
    const out = [];
    for (const lang of ['ko', 'en']) { setLang(lang); out.push(...m.limitsPanel(data, 56, 15)); }
    console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, mod, i18n], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = JSON.parse(r.stdout);
  for (const l of lines) {
    assert.doesNotMatch(l, /\x1b/, l);
    assert.equal(width(l), 56, l);
  }
  assert.match(lines[1], /^5시간 █+░+ {2}41%/);
  assert.match(lines[2], /96% {2}95% 이상/);
  assert.match(lines[4], /^hq {13}█+░+ {2}98%/);
  assert.ok(lines.some((l) => /96% {2}95%\+/.test(l)));
  for (const l of lines) assert.doesNotMatch(l, /▲/, l);
});
