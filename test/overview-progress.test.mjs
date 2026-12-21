// Overview 진행 상황 패널 (#476): 상태 수, 사람 손이 필요한 세션, 작업 중, 최근 사건, 줄 모자람 순서, 폭, 빈 데이터, NO_COLOR.
// 화면에는 메뉴 탭 2 진행 상황으로 붙는다 (#489).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { countsLine, needList, progressAside, progressCounts, progressPanel, recentEvents, workingList } from '../src/ui/overview/progress.mjs';
import { setLang } from '../src/i18n.mjs';
import { width } from '../src/text.mjs';

afterEach(() => setLang('ko'));

const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const txt = (segs) => segs.map((x) => x.t).join('');
const AT = new Date(2026, 11, 18, 15, 8, 30).getTime();
const m = (n) => AT - n * 60_000;
const SESSIONS = [
  {
    id: 'a', name: 'fix-login', tool: 'claude', live: true, status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash $ npm test' } }, waitSince: m(2), updatedAt: m(2),
    events: [{ at: m(3), kind: 'prompt', text: '로그인 고쳐 줘' }], series: [{ at: m(3), kind: 'prompt' }, { at: m(2), kind: 'wait' }],
  },
  { id: 'b', name: 'docs-cleanup', tool: 'codex', live: true, status: 'busy', phase: { kind: 'tool', args: { what: 'apply_patch README.md' } }, toolStartedAt: m(36), updatedAt: m(0.2), events: [{ at: m(0.4), kind: 'tool', text: 'apply_patch README.md' }] },
  {
    id: 'c', name: 'release-notes', tool: 'claude', live: true, status: 'busy', phase: { kind: 'think' }, updatedAt: m(1),
    events: [{ at: m(6), kind: 'prompt', text: 'PR 설명 초안 써 줘' }, { at: m(3), kind: 'tool', text: '$ git status' }], series: [{ at: m(6), kind: 'prompt' }],
  },
  { id: 'd', name: 'hq', tool: 'claude', live: true, status: 'idle', phase: { kind: 'idle' }, updatedAt: m(4.5), cacheExpiresAt: AT + 40_000, cacheTtl: 300, events: [{ at: m(13), kind: 'reply', text: '정리했습니다' }], series: [{ at: m(13), kind: 'end' }] },
  { id: 'e', name: 'auth-bot', tool: 'claude', live: true, status: 'idle', phase: { kind: 'stopped', msg: 'stopAuth' }, updatedAt: m(20) },
  // 캐시가 넉넉히 남은 쉬는 세션은 사람 손 목록에 없다.
  { id: 'g', name: 'idle-long', tool: 'claude', live: true, status: 'idle', phase: { kind: 'idle' }, updatedAt: m(1), cacheExpiresAt: AT + 30 * 60_000, cacheTtl: 3600 },
  // 부모를 못 찾은 claude -p 실행(auto)의 응답 대기는 사람을 부르지 않는다.
  { id: 'h', name: 'cron-job', tool: 'claude', live: true, status: 'waiting', auto: true, phase: { kind: 'waiting' }, waitSince: m(1) },
  { id: 'f', name: 'old', tool: 'codex', live: false, status: 'ended', events: [{ at: m(30), kind: 'reply', text: '끝' }] },
];
const DATA = { sessions: SESSIONS, at: AT };

test('progressCounts·progressAside: 살아 있는 세션 수와 끝남, 좁으면 세션 수만', () => {
  assert.deepEqual(progressCounts(SESSIONS), { waiting: 1, stopped: 1, working: 2, idle: 2, ended: 1 });
  // 살아 있는 세션은 7개다 (auto 대기는 상태 수에서는 빠지지만 세션이다). 세션 수는 상태 수의 합.
  assert.equal(txt(progressAside(DATA)), '세션 6 · 끝남 1');
  assert.equal(txt(progressAside(DATA, 8)), '세션 6');
  assert.deepEqual(progressAside(DATA, 3), []);
  assert.equal(txt(progressAside({ sessions: [] })), '세션 0 · 끝남 0');
  assert.equal(txt(progressAside(undefined)), '세션 0 · 끝남 0');
  setLang('en');
  assert.equal(txt(progressAside(DATA)), '6 sessions · ended 1');
  assert.equal(txt(progressAside({ sessions: [SESSIONS[0]] })), '1 session · ended 0');
});

test('countsLine: 다섯 상태를 0 이어도 늘 보이고, 좁으면 숫자만', () => {
  const c = progressCounts(SESSIONS);
  assert.equal(txt(countsLine(c, 80)), '◆ 1 응답  ⠿ 2 작업 중  ○ 2 쉼  ! 1 멈춤  · 1 끝남');
  assert.equal(txt(countsLine(c, 30)), '◆1 ⠿2 ○2 !1 ·1');
  assert.equal(txt(countsLine({ waiting: 0, stopped: 0, working: 0, idle: 0, ended: 0 }, 80)), '◆ 0 응답  ⠿ 0 작업 중  ○ 0 쉼  ! 0 멈춤  · 0 끝남');
  setLang('en');
  assert.equal(txt(countsLine(c, 80)), '◆ 1 wait  ⠿ 2 working  ○ 2 idle  ! 1 stopped  · 1 ended');
});

test('needList: 응답 대기(오래된 것 먼저) → 멈춤 → 캐시 곧 만료, auto 대기와 넉넉한 캐시는 빼고', () => {
  const two = [{ ...SESSIONS[0], id: 'a2', name: 'newer', waitSince: m(1) }, SESSIONS[0], ...SESSIONS.slice(1)];
  const list = needList(two, AT);
  assert.deepEqual(list.map((x) => [x.s.id, x.kind]), [['a', 'waiting'], ['a2', 'waiting'], ['e', 'stopped'], ['d', 'cache']]);
  assert.equal(list[0].reason.t, '응답 대기 · Bash $ npm test');
  assert.equal(list[2].reason.t, '로그인 필요');
  assert.equal(list[3].reason.t, '캐시 0:40 · 곧 만료');
  // 끝난 세션은 응답 대기였어도 넣지 않는다.
  assert.deepEqual(needList([{ ...SESSIONS[0], live: false, status: 'ended' }], AT), []);
});

test('workingList·recentEvents: 도구 시작·지시 시작 시각, 사건은 최신 먼저 events + series 의 대기·오류·끝', () => {
  assert.deepEqual(workingList(SESSIONS).map((x) => [x.s.id, x.since]), [['b', m(36)], ['c', m(6)]]);
  const ev = recentEvents(SESSIONS, 4);
  assert.deepEqual(ev.map((e) => [e.s.id, e.kind, e.text]), [['b', 'tool', 'apply_patch README.md'], ['a', 'wait', '응답 대기'], ['a', 'prompt', '로그인 고쳐 줘'], ['c', 'tool', '$ git status']]);
  // series 의 지시·도구·응답은 events 와 겹치므로 가져오지 않는다.
  assert.equal(recentEvents(SESSIONS).filter((e) => e.s.id === 'a' && e.kind === 'prompt').length, 1);
  assert.ok(recentEvents(SESSIONS).some((e) => e.kind === 'end' && e.text === '작업 끝'));
});

const P56 = [
  '◆ 1 응답  ⠿ 2 작업 중  ○ 2 쉼  ! 1 멈춤  · 1 끝남       ',
  '── 사람 손이 필요한 세션 ───────────────────────────────',
  '▌◆ fix-login     claude 응답 대기 · Bash $ npm test   2m',
  ' ! auth-bot      claude 로그인 필요                  20m',
  ' ○ hq            claude 캐시 0:40 · 곧 만료           4m',
  '── 작업 중 ─────────────────────────────────────────────',
  ' ⠋ docs-cleanup  도구 실행 · apply_patch README.md   36m',
  ' ⠋ release-notes 생각 중                              6m',
  '── 최근 사건 ─────────────────────────────── 모든 세션 ─',
  '15:08 docs-cleanup  • apply_patch README.md             ',
  '15:06 fix-login     ◆ 응답 대기                         ',
  '15:05 fix-login     ❯ 로그인 고쳐 줘                    ',
  '15:05 release-notes • $ git status                      ',
  '15:02 release-notes ❯ PR 설명 초안 써 줘                ',
  '14:55 hq            ↳ 정리했습니다                      ',
];

test('progressPanel 56x15 스냅숏 (ko)', () => {
  const out = progressPanel(DATA, 56, 15, { selected: 'a' }).map(plain);
  assert.deepEqual(out, P56);
});

test('progressPanel: en 과 좁은 폭(36)에서도 기호와 말이 함께, 이름이 잘려도 다음 칸과 붙지 않는다', () => {
  setLang('en');
  const en = progressPanel(DATA, 56, 15).map(plain);
  assert.equal(en[1].startsWith('── Needs you '), true);
  assert.match(en[2], /^ ◆ fix-login {5}claude Waiting for you · Bash \$ npm… 2m$/);
  setLang('ko');
  const narrow = progressPanel(DATA, 36, 8).map(plain);
  assert.equal(narrow[0].trimEnd(), '◆1 ⠿2 ○2 !1 ·1');
  assert.match(narrow[6], /^ ⠋ docs-cle… 도구 실행/);
});

test('줄이 모자라면 최근 사건 → 작업 중 → 상태 수 → 구획 제목 순으로 줄이고 사람 손이 필요한 세션은 끝까지 남는다', () => {
  const kinds = (lines) =>
    lines.map(plain).map((l) => (/^\d\d:\d\d /.test(l) ? 'recent' : /^ ⠋/.test(l) ? 'work' : /^ [◆!○] … \+/.test(l) ? 'more' : /^[▌ ][◆!○] /.test(l) ? 'need' : /^── /.test(l) ? 'head' : /^◆/.test(l) ? 'counts' : 'other'));
  for (let h = 15; h >= 1; h--) {
    const out = progressPanel(DATA, 56, h);
    assert.ok(out.length <= h, `h=${h}`);
    const k = kinds(out);
    const n = (x) => k.filter((y) => y === x).length;
    // 사람 손 행은 다 들어가면 모두(3개), 아니면 제목 +N 아래 남은 줄만큼 (한 줄이면 … +N 줄).
    assert.equal(n('need'), h >= 3 ? 3 : h - 1, `h=${h} ${k}`);
    if (h === 1) assert.deepEqual(k, ['more']);
    // 최근 사건이 하나라도 남아 있으면 작업 중 행은 모두 있다.
    if (n('recent')) assert.equal(n('work'), 2, `h=${h}`);
    // 작업 중 행이 남아 있으면 상태 수 줄도 있다.
    if (n('work')) assert.equal(n('counts'), 1, `h=${h}`);
  }
  // 최근 사건 제목만 남는 일은 없다 (행이 없으면 제목도 뺀다): h=9 는 최근 사건 제목 + 1줄이 아니라 그 앞까지 8줄.
  assert.deepEqual(kinds(progressPanel(DATA, 56, 10)), ['counts', 'head', 'need', 'need', 'need', 'head', 'work', 'work', 'head', 'recent']);
  assert.deepEqual(kinds(progressPanel(DATA, 56, 9)), ['counts', 'head', 'need', 'need', 'need', 'head', 'work', 'work']);
  assert.deepEqual(kinds(progressPanel(DATA, 56, 8)), ['counts', 'head', 'need', 'need', 'need', 'head', 'work', 'work']);
  assert.deepEqual(kinds(progressPanel(DATA, 56, 4)), ['head', 'need', 'need', 'need']);
  assert.deepEqual(kinds(progressPanel(DATA, 56, 3)), ['need', 'need', 'need']);
  assert.deepEqual(kinds(progressPanel(DATA, 56, 2)), ['head', 'need']);
  assert.match(plain(progressPanel(DATA, 56, 2)[0]), / \+2 ─$/);
  // 사람 손 세션이 줄보다 많으면 제목까지 빼고 행으로 채운다. 작업 중 행이 잘리면 구획 제목에 남은 수를 적는다.
  const many = { sessions: Array.from({ length: 6 }, (_, i) => ({ ...SESSIONS[0], id: `w${i}`, name: `w${i}`, waitSince: m(10 - i) })), at: AT };
  // 줄이 모자라 숨는 사람 손 세션이 있으면 그 수가 늘 보인다: 제목 오른쪽 +N, 제목까지 빠지면 마지막 행이 … +N.
  const five = progressPanel(many, 56, 5).map(plain);
  assert.match(five[0], /^── 사람 손이 필요한 세션 ─+ \+2 ─$/);
  assert.equal(five.filter((l) => /^ ◆ w/.test(l)).length, 4);
  const two = progressPanel(many, 56, 2).map(plain);
  assert.match(two[0], /^── 사람 손이 필요한 세션 ─+ \+5 ─$/);
  assert.match(two[1], /^ ◆ w0 /);
  const one = progressPanel(many, 56, 1).map(plain);
  assert.equal(one.length, 1);
  assert.match(one[0], /^ ◆ … \+6 +$/);
  // 숨는 행이 없으면 제목을 빼서라도 행을 모두 보인다 (6개, 6줄).
  assert.equal(progressPanel(many, 56, 6).map(plain).filter((l) => /^ ◆ w/.test(l)).length, 6);
  // 몇 줄이든 보인 사람 손 행 + 적힌 숨은 수 = 전체.
  for (let h = 1; h <= 9; h++) {
    const out = progressPanel(many, 56, h).map(plain);
    const shown = out.filter((l) => /^ ◆ w/.test(l)).length;
    const hidden = Number(out.join('\n').match(/\+(\d+)/)?.[1] ?? 0);
    assert.equal(shown + hidden, 6, `h=${h}`);
  }
  const busy = { sessions: Array.from({ length: 5 }, (_, i) => ({ ...SESSIONS[1], id: `b${i}`, name: `b${i}` })), at: AT };
  const cut = progressPanel(busy, 56, 6).map(plain);
  assert.match(cut[3], /^── 작업 중 ─+ \+3 ─$/);
  assert.equal(cut.filter((l) => /^ ⠋ b/.test(l)).length, 2);
});

test('폭: 어느 크기에서도 줄마다 정확히 w 칸, 줄 수는 h 이하', () => {
  for (const lang of ['ko', 'en'])
    for (const w of [120, 56, 40, 30, 20, 12, 5, 1])
      for (const h of [36, 15, 6, 1]) {
        setLang(lang);
        const out = progressPanel(DATA, w, h, { selected: 'b' });
        assert.ok(out.length <= h);
        for (const l of out) assert.equal(width(plain(l)), w, `${lang} ${w}x${h}: ${plain(l)}`);
      }
  assert.deepEqual(progressPanel(DATA, 0, 10), []);
  assert.deepEqual(progressPanel(DATA, 56, 0), []);
});

test('빈 데이터: 세션 0, data 없음, 사건 없는 세션에서도 깨지지 않는다', () => {
  assert.deepEqual(progressPanel({ sessions: [] }, 56, 15).map((l) => plain(l).trimEnd()), ['◆ 0 응답  ⠿ 0 작업 중  ○ 0 쉼  ! 0 멈춤  · 0 끝남', ' 세션 없음']);
  assert.equal(progressPanel(undefined, 56, 15).length, 2);
  assert.equal(progressPanel(null, 56, 1).length, 1);
  const bare = progressPanel({ sessions: [{ id: 'x', live: true, status: 'idle' }] }, 56, 15).map((l) => plain(l).trimEnd());
  assert.deepEqual(bare, ['◆ 0 응답  ⠿ 0 작업 중  ○ 1 쉼  ! 0 멈춤  · 0 끝남', '── 사람 손이 필요한 세션 ───────────────────────────────', ' 없음']);
  // 시각을 모르는 작업 중 세션은 지난 시간을 비운다.
  const busy = progressPanel({ sessions: [{ id: 'y', name: 'y', live: true, status: 'busy' }], at: AT }, 40, 6).map(plain);
  assert.match(busy[4], /^ ⠋ y {13}작업 중 +$/);
});

test('NO_COLOR: 이스케이프 없이 폭을 지키고, 선택 행은 ▌ 로 갈린다 (ko·en, 56·36)', () => {
  const mod = pathToFileURL(fileURLToPath(new URL('../src/ui/overview/progress.mjs', import.meta.url))).href;
  const i18n = pathToFileURL(fileURLToPath(new URL('../src/i18n.mjs', import.meta.url))).href;
  const code = `
    const p = await import(process.argv[1]);
    const { setLang } = await import(process.argv[2]);
    const data = ${JSON.stringify(DATA)};
    const out = [];
    for (const lang of ['ko', 'en']) { setLang(lang); for (const W of [56, 36]) out.push(p.progressPanel(data, W, 15, { selected: 'a' })); }
    console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, mod, i18n], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const sets = JSON.parse(r.stdout);
  [56, 36, 56, 36].forEach((W, i) => {
    for (const l of sets[i]) {
      assert.doesNotMatch(l, /\x1b/, l);
      assert.equal(width(l), W, l);
    }
  });
  assert.deepEqual(sets[0], P56);
  assert.match(sets[2][2], /^▌◆ fix-login/);
});
