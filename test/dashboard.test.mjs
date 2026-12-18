// #480 Overview 대시보드: 120x36 NO_COLOR 스냅숏(고정 데이터), 크기 기준(100x30 이상만, --once·픽스처는 표), 포커스·섹션 이동 키,
// 옛 키가 대시보드에서도 동작하는지, 리소스 이력 링버퍼 상한과 aitop 자신 CPU.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { width } from '../src/text.mjs';
import { render } from '../src/ui.mjs';
import { setNow } from '../src/ui/draw.mjs';
import { onKey, KEY } from '../src/keys.mjs';
import { routeOf, screenOf, atOverview } from '../src/ui/route.mjs';
import { overviewOn } from '../src/ui/stage.mjs';
import { dashboardGrid, panelBox, pickIds } from '../src/ui/overview/dashboard.mjs';
import { HISTORY_CAP, createSelfStat, createSysHistory } from '../src/reshistory.mjs';
import { createMonitorSampler } from '../src/monitor.mjs';
import { AT, SESSIONS, dashView } from './dashboard-fixture.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// eslint-disable-next-line no-control-regex
const plain = (l) => l.replace(/\x1b\[[0-9;]*m/g, '');

const EXPECT_120x36 = [
  " ⣠⣴⣾  Overview › 대시보드   ◆ 1 응답  ! 1 멈춤  ⠿ 2 작업 중  ○ 2 쉼           API 환산 · 오늘 $117 · 7일 $1,589 · 15:08",
  "┏━ 1 진행 상황 ━━━━━━━━━━━━━━━━━━━━━━━━━━ 세션 6 · 끝남 1 ━┓ ╭─ 2 비용 ─────────────────────────────── 24h · API 환산 ─╮",
  "┃ ◆ 1 응답  ⠿ 2 작업 중  ○ 2 쉼  ! 1 멈춤  · 1 끝남        ┃ │ 오늘 $117 ($17/h)  7일 $1,589  캐시 몫 $95.80           │",
  "┃ ── 사람 손이 필요한 세션 ─────────────────────────────── ┃ │ $30         ⢸⣿⣿⣀⣀                                       │",
  "┃ ▌◆ fix-login     claude 응답 대기 · Bash $ npm test   2m ┃ │           ⢠⣤⣼⣿⣿⣿⣿                                  ⣀⣀   │",
  "┃  ! auth-bot      claude 로그인 필요                  20m ┃ │         ⢰⣶⣾⣿⣿⣿⣿⣿⣿⣿⣿                              ⣤⣤⣿⣿⣤⣤ │",
  "┃  ○ hq            claude 캐시 0:40 · 곧 만료           4m ┃ │       ⢸⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣤⣤⡄                      ⢠⣤⣤⣿⣿⣿⣿⣿⣿ │",
  "┃ ── 작업 중 ───────────────────────────────────────────── ┃ │     ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣇⣀⡀                ⢰⣶⣾⣿⣿⣿⣿⣿⣿⣿⣿ │",
  "┃  ⠋ docs-cleanup  도구 실행 · apply_patch README.md   36m ┃ │   0 ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣶⣦⣤⣤          ⢸⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿ │",
  "┃  ⠋ release-notes 생각 중                              6m ┃ │         18           00           06           12  지금 │",
  "┃ ── 최근 사건 ─────────────────────────────── 모든 세션 ─ ┃ │ ── 도구별 (오늘) ────────────────────────────────────── │",
  "┃ 15:08 docs-cleanup  • apply_patch README.md              ┃ │ Claude·Cowork ████████████████████░░░░░░░░  73%  $85.60 │",
  "┃ 15:06 fix-login     ◆ 응답 대기                          ┃ │ Codex         ████████░░░░░░░░░░░░░░░░░░░░  27%  $31.60 │",
  "┃ 15:05 fix-login     ❯ 로그인 고쳐 줘                     ┃ │ Antigravity   ░░░░░░░░░░░░░░░░░░░░░░░░░░░░   0%   $0.00 │",
  "┃ 15:05 release-notes • $ git status                       ┃ │ Gemini CLI    장부 없음 (프로세스만 보임)               │",
  "┃ 15:02 release-notes ❯ PR 설명 초안 써 줘                 ┃ │ ── 모델별 (오늘) ────────────────────────────────────── │",
  "┃ 14:55 hq            ↳ 정리했습니다                       ┃ │ opus-5-5 $70.30  gpt-5.5 $31.60  sonnet-5 $15.30        │",
  "┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ ╰─────────────────────────────────────────────────────────╯",
  "╭─ 3 컴퓨터 리소스 ──────────────────────────── WSL · 1초 ─╮ ╭─ 4 한도 · 컨텍스트 · 토큰 ──────── 5시간 41% · 7일 83% ─╮",
  "│ CPU [###.......] 32% 8코어  RAM [###.......] 35% 10.8G   │ │ ── Claude 사용 한도 ──────────────────── 상태줄 2m 전 ─ │",
  "│ CPU                                           ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿ │ │ 5시간 █████░░░░░░░░  41%  17:08 초기화                  │",
  "│ 2분  ⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿ │ │ 7일   ███████████░░  83%  80% 이상 · 12/21 15:08 초기화 │",
  "│ RAM  ⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤ │ │ ── 컨텍스트 ──────────────────────── 세션별 · 높은 순 ─ │",
  "│ 망 ↓18KB/s ↑2KB/s  에이전트 4 (cla 3 · cdx 1)            │ │ hq             ███████████████████░  98%  980k/1.0M     │",
  "│ ── 세션별 상위 ──────────────────────────────── CPU 순 ─ │ │ fix-login      ████████████████░░░░  82%  164k/200k     │",
  "│ 세션                             PID   CPU 메모리        │ │ docs-cleanup   █████████░░░░░░░░░░░  46%  120k/258k     │",
  "│ docs-cleanup                    4120   18%   612M        │ │ release-notes  ███░░░░░░░░░░░░░░░░░  15%  30.0k/200k    │",
  "│ release-notes                   4388    9%   480M        │ │ 모름 2개 · claude                                       │",
  "│ fix-login                       4415    1%   455M        │ │ ── 토큰 (오늘) ──────────────────────────────────────── │",
  "│ hq                              3907    0%   301M        │ │ 230M · 캐시 적중 88% · 입력 11.0M · 출력 3.0M           │",
  "│ (aitop)                         4502    2%    88M        │ │                                                         │",
  "│                                                          │ │                                                         │",
  "│ 위 줄은 PC 전체, 세션별 칸은 에이전트 프로세스 기준      │ │                                                         │",
  "│                                                          │ │                                                         │",
  "╰──────────────────────────────────────────────────────────╯ ╰─────────────────────────────────────────────────────────╯",
  " [1-4] 섹션 열기   [Tab] 포커스   [↑↓] 행   [⏎] 들어가기   [n] 할 일   [/] 거르기   [?] 키   [q] 끝           ⊘ 읽기전용",
];

// NO_COLOR·시간대는 불러올 때 정해지므로 자식 프로세스에서 그린다.
function renderChild(W, H, extra = {}, env = {}) {
  const url = (p) => JSON.stringify(pathToFileURL(root + p).href);
  const script = `
    process.env.TZ = 'UTC';
    const { setLang } = await import(${url('src/i18n.mjs')});
    setLang('ko');
    const { render } = await import(${url('src/ui.mjs')});
    const { setNow } = await import(${url('src/ui/draw.mjs')});
    const { _setLinks } = await import(${url('src/ui/theme.mjs')});
    const { dashView, AT } = await import(${url('test/dashboard-fixture.mjs')});
    _setLinks(false);
    Date.now = () => AT;
    setNow(AT);
    process.stdout.write(JSON.stringify(render(dashView(${JSON.stringify(extra)}), ${W}, ${H}, AT)));`;
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(root + 'test/lang-ko.mjs').href, '--input-type=module', '-e', script], { env: { ...process.env, TZ: 'UTC', AITOP_AMBIGUOUS: 'narrow', ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('120x36 NO_COLOR 스냅숏: 경로 머리줄, 2x2 상자(60·59 x 17, 번호 칩·보조 정보, 포커스만 굵은 테두리), 키 바', () => {
  const lines = renderChild(120, 36, {}, { NO_COLOR: '1' });
  assert.equal(lines.length, 36);
  assert.ok(lines.every((l) => !l.includes('\x1b[')), '색 코드 없음');
  for (const l of lines) assert.equal(width(l), 120, l);
  assert.deepEqual(lines.map((l) => l.trimEnd()), EXPECT_120x36);
});

test('색이 있어도 같은 글자와 폭, 포커스를 옮기면 굵은 테두리도 옮겨 간다', () => {
  const lines = renderChild(120, 36, { panel: 3 }).map(plain);
  for (const l of lines) assert.equal(width(l), 120);
  assert.match(lines[1], /^╭─ +1 +진행 상황/);
  assert.match(lines[18], /╭─ +3 +컴퓨터 리소스 .*┏━ +4 +한도 · 컨텍스트 · 토큰/);
  assert.match(lines[34], /╰─+╯ ┗━+┛$/);
});

test('dashboardGrid: 남는 폭·높이는 왼쪽·위로, panelBox 는 폭·높이를 지킨다', () => {
  assert.deepEqual(dashboardGrid(120, 36), { cols: [60, 59], rows: [17, 17] });
  assert.deepEqual(dashboardGrid(100, 30), { cols: [50, 49], rows: [14, 14] });
  assert.deepEqual(dashboardGrid(101, 31), { cols: [50, 50], rows: [15, 14] });
  // 보조 정보가 들어가지 않으면 뺀다.
  const box = panelBox({ n: 2, title: '비용', aside: [{ t: 'x'.repeat(40) }], body: [], w: 30, h: 4, focused: false }).map(plain);
  assert.deepEqual(box.map((l) => width(l)), [30, 30, 30, 30]);
  assert.ok(!box[0].includes('xxx'));
});

test('크기 기준: 100x30 이상만 대시보드, 99x30·100x29 는 지금 표 그대로', () => {
  setNow(AT);
  const isDash = (W, H, extra) => render(dashView(extra), W, H, AT).map(plain)[0].includes('Overview › 대시보드');
  assert.equal(isDash(120, 36), true);
  assert.equal(isDash(100, 30), true);
  assert.equal(isDash(99, 30), false);
  assert.equal(isDash(100, 29), false);
  // 표 화면은 대시보드가 아닐 때와 같다 (view.overview 를 끈 --once 와 같은 그림).
  assert.deepEqual(render(dashView(), 99, 30, AT), render(dashView({ overview: undefined }), 99, 30, AT));
  // --once·파이프 출력·픽스처는 view.overview 가 없어 큰 화면에서도 표다.
  assert.equal(isDash(120, 36, { overview: undefined }), false);
  // 설정 layout 으로 기준을 올리면 120x36 도 표다.
  assert.equal(isDash(120, 36, { layout: { full: [130, 40] } }), false);
  assert.equal(overviewOn({ overview: true, cols: 99, rows: 40 }), false);
  assert.equal(overviewOn({ overview: true }), true, '그린 적이 없으면 큰 화면으로 본다');
});

test('실행 중 창 크기가 바뀌면 같은 view 가 기준에 맞춰 대시보드·표로 바뀐다', () => {
  const view = dashView();
  const first = (W, H) => plain(render(view, W, H, AT)[0]);
  assert.match(first(120, 36), /Overview › 대시보드/);
  assert.doesNotMatch(first(80, 24), /Overview ›/);
  assert.match(first(100, 30), /Overview › 대시보드/);
});

// 키 처리 시험용: 마지막으로 그린 크기는 120x36.
const act = () => {
  const calls = [];
  const a = {
    calls,
    quit: () => calls.push('quit'),
    refresh: () => calls.push('refresh'),
    move: (d) => calls.push(`move ${d}`),
    next: () => calls.push('next'),
    keepVisible: () => {},
    copy: (s) => calls.push(`copy ${s?.id}`),
    where: (s) => calls.push(`where ${s?.id}`),
    toggleNotify: () => calls.push('notify'),
    cycleTheme: () => calls.push('theme'),
    monitor: (open) => calls.push(`monitor ${open}`),
    notice: (k) => calls.push(`notice ${k}`),
  };
  return a;
};
const live = (extra = {}) => dashView({ cols: 120, rows: 36, ...extra });

test('Tab·Shift-Tab 은 패널 포커스를 돌린다 (0 → 1 → 2 → 3 → 0)', () => {
  const v = live();
  const a = act();
  const seen = [];
  for (let i = 0; i < 4; i++) {
    onKey(v, KEY.tab, a);
    seen.push(v.panel);
  }
  assert.deepEqual(seen, [1, 2, 3, 0]);
  onKey(v, KEY.backTab, a);
  assert.equal(v.panel, 3);
  onKey(v, KEY.backTab, a);
  assert.equal(v.panel, 2);
  assert.equal(screenOf(v), 'dashboard');
  assert.deepEqual(a.calls, []);
});

test('1-4 는 지금 화면으로 잇고 Esc 로 대시보드로 돌아온다', () => {
  // 1 진행 상황 → 세션 표
  let v = live();
  let a = act();
  onKey(v, '1', a);
  assert.equal(screenOf(v), 'table');
  assert.deepEqual(routeOf(v).map((r) => r.name), ['dashboard', 'table']);
  assert.match(plain(render(v, 140, 36, AT).at(-1)), /Esc +대시보드/);
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36));
  // 2 비용 → 기간 보기
  onKey(v, '2', a);
  assert.equal(screenOf(v), 'period');
  assert.equal(v.panel, 1);
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36));
  // 3 리소스 → 모니터
  onKey(v, '3', a);
  assert.equal(screenOf(v), 'monitor');
  assert.deepEqual(a.calls, ['monitor true']);
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36));
  assert.equal(v.panel, 2, '돌아오면 연 패널에 포커스가 남는다');
  // 4 한도 → 세션 표 (CONTEXT 칸)
  onKey(v, '4', a);
  assert.equal(screenOf(v), 'table');
  // 표에 검색어가 있으면 Esc 는 먼저 검색어를 지우고, 다음 Esc 가 대시보드로.
  v.filter = 'fix';
  onKey(v, KEY.esc, a);
  assert.equal(v.filter, '');
  assert.equal(screenOf(v), 'table');
  onKey(v, KEY.esc, a);
  assert.equal(screenOf(v), 'dashboard');
  // 대시보드에서 Esc 는 아무 화면도 닫지 않고 끝내지도 않는다.
  onKey(v, KEY.esc, a);
  assert.ok(!a.calls.includes('quit'));
  // 99x30 에서 그린 뒤에는 1 이 표를 열지 않는다 (지금 화면 그대로).
  v = live({ cols: 99, rows: 30 });
  a = act();
  onKey(v, '1', a);
  assert.equal(v.table, undefined);
});

test('⏎: 포커스 패널을 열고, 진행 상황에서 고른 세션이 있으면 그 세션 상세 (Esc 로 대시보드)', () => {
  const v = live({ selectedId: 'g' });
  const a = act();
  // 고른 세션(쉬는 세션 g)이 진행 상황 패널에 없으면 세션 표를 연다.
  onKey(v, KEY.enter, a);
  assert.equal(screenOf(v), 'table');
  onKey(v, KEY.esc, a);
  // ↓ 로 패널 안 세션을 고른다: 사람 손(fix-login, auth-bot, hq) → 작업 중(docs-cleanup, release-notes).
  assert.deepEqual(pickIds(SESSIONS, AT), ['a', 'e', 'd', 'b', 'c']);
  onKey(v, KEY.down, a);
  assert.equal(v.selectedId, 'a');
  onKey(v, 'j', a);
  onKey(v, KEY.down, a);
  assert.equal(v.selectedId, 'd');
  onKey(v, KEY.up, a);
  assert.equal(v.selectedId, 'e');
  onKey(v, KEY.end, a);
  assert.equal(v.selectedId, 'c');
  // 고른 세션이 패널에 강조된다 (▌).
  assert.ok(render(v, 120, 36, AT).map(plain).some((l) => /▌⠋ release-notes/.test(l)));
  onKey(v, KEY.enter, a);
  assert.equal(screenOf(v), 'detail');
  assert.equal(v.focus, 'detail');
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36), '상세에서 Esc 는 대시보드로');
  // 다른 패널에서 ↑↓ 는 고를 행이 없다고 알린다.
  onKey(v, KEY.tab, a);
  onKey(v, KEY.down, a);
  assert.equal(a.calls.at(-1), 'notice foot.ovNoRows');
  // 비용 패널의 ⏎ 는 기간 보기.
  onKey(v, KEY.enter, a);
  assert.equal(screenOf(v), 'period');
});

test('옛 키는 대시보드에서도 동작한다: 같은 뜻은 바로, 표를 전제로 한 키는 세션 표에서', () => {
  let v = live();
  let a = act();
  // 바로: c 비용 기준, e 끝난 세션, y 복사, o 위치, a 알림, t 테마, n 다음 볼 세션(진행 상황으로 포커스).
  onKey(v, 'c', a);
  assert.equal(v.costMode, 'net');
  assert.match(plain(render(v, 120, 36, AT)[1]), /24h · 캐시 제외/);
  onKey(v, 'e', a);
  assert.equal(v.showEnded, false);
  v.panel = 2;
  for (const k of ['y', 'o', 'a', 't', 'n']) onKey(v, k, a);
  assert.deepEqual(a.calls, ['refresh', 'copy a', 'where a', 'notify', 'theme', 'next']);
  assert.equal(v.panel, 0);
  assert.equal(screenOf(v), 'dashboard');
  // m 모니터, r 기간 보기는 바로 연다.
  onKey(v, 'm', a);
  assert.equal(screenOf(v), 'monitor');
  onKey(v, 'm', a);
  onKey(v, 'r', a);
  assert.equal(screenOf(v), 'period');
  onKey(v, 'r', a);
  assert.equal(screenOf(v), 'dashboard');
  // s g 는 세션 표를 열고 그 위에서.
  onKey(v, 's', a);
  assert.equal(screenOf(v), 'table');
  assert.equal(v.sort, 'cost');
  onKey(v, KEY.esc, a);
  onKey(v, 'g', a);
  assert.equal(screenOf(v), 'table');
  assert.notEqual(v.group, 'none');
  onKey(v, KEY.esc, a);
  // / 는 세션 표에서 검색을 시작한다.
  onKey(v, '/', a);
  assert.equal(screenOf(v), 'table');
  assert.equal(v.searching, true);
  // p 는 세션 표를 열고 고른 세션을 고정한다.
  v = live();
  a = act();
  onKey(v, 'p', a);
  assert.deepEqual(v.pins, ['a']);
  assert.equal(screenOf(v), 'table');
  // f 는 고친 파일이 없으면 알리고 대시보드에 남는다. : 는 아직 없는 명령 입력을 알린다. ? q 는 그대로.
  v = live();
  a = act();
  onKey(v, 'f', a);
  onKey(v, 'v', a);
  onKey(v, ':', a);
  assert.deepEqual(a.calls, ['notice foot.noFiles', 'notice foot.noArtifacts', 'notice foot.noCommand']);
  assert.equal(screenOf(v), 'dashboard');
  onKey(v, '?', a);
  assert.equal(screenOf(v), 'help');
  onKey(v, '?', a);
  onKey(v, 'q', a);
  assert.equal(a.calls.at(-1), 'quit');
});

test('f 는 고친 파일이 있으면 그 세션의 변경 파일 목록으로 바로 들어가고, Esc 를 거듭하면 대시보드로', () => {
  const sessions = SESSIONS.map((s) => (s.id === 'a' ? { ...s, files: [{ path: '/work/demo/a.js', edits: 1, add: 1, del: 0, at: AT, hunks: [], log: [{ at: AT, add: 1, del: 0 }] }] } : s));
  const v = live({ data: { ...dashView().data, sessions } });
  const a = act();
  onKey(v, 'f', a);
  assert.equal(v.focus, 'files');
  onKey(v, KEY.esc, a);
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36));
});

test('리소스 이력: 상한 있는 링버퍼, 같은 표본·cpu 모름은 넣지 않는다', () => {
  const h = createSysHistory(3);
  assert.equal(h.push({ t: 1, cpu: null, mem: { used: 1, total: 2 } }), false);
  for (let t = 1; t <= 5; t++) h.push({ t, cpu: t / 10, mem: { used: t, total: 10 } });
  assert.equal(h.push({ t: 5, cpu: 0.9 }), false, '같은 표본');
  assert.deepEqual(h.list(), [
    { t: 3, cpu: 0.3, mem: 0.3 },
    { t: 4, cpu: 0.4, mem: 0.4 },
    { t: 5, cpu: 0.5, mem: 0.5 },
  ]);
  const big = createSysHistory();
  for (let t = 1; t <= 1000; t++) big.push({ t, cpu: 0.5, mem: null });
  assert.equal(HISTORY_CAP, 240);
  assert.equal(big.size, 240);
  assert.equal(big.list()[0].t, 761);
  assert.equal(big.list().at(-1).t, 1000);
});

test('aitop 자신: process.cpuUsage 차이로 CPU(한 코어 100), 첫 표본은 null', () => {
  let t = 0;
  let us = 0;
  const proc = { pid: 42, cpuUsage: () => ({ user: us, system: 0 }), memoryUsage: Object.assign(() => ({ rss: 5 }), { rss: () => 7 }) };
  const me = createSelfStat({ proc, now: () => t });
  assert.deepEqual(me.sample(), { pid: 42, cpu: null, rss: 7 });
  t = 1000;
  us = 250_000;
  assert.deepEqual(me.sample(), { pid: 42, cpu: 25, rss: 7 });
});

test('PC 표본은 모니터가 열려 있거나 대시보드가 보일 때만 잰다', () => {
  let n = 0;
  let now = 0;
  const s = createMonitorSampler({ stat: { sample: () => n++, latest: () => ({}) }, now: () => now });
  assert.equal(s.tick({}), false);
  assert.equal(s.tick({ wantResources: true }), true);
  now = 1000;
  assert.equal(s.tick({ monitor: true }), true);
  assert.equal(n, 2);
});

test('대시보드에서 연 상세에서 / 는 세션 표의 검색으로 간다 (Overview 위에서 검색하지 않는다)', () => {
  const v = live();
  const a = act();
  onKey(v, KEY.enter, a);
  assert.equal(screenOf(v), 'detail');
  onKey(v, '/', a);
  assert.equal(v.searching, true);
  assert.equal(screenOf(v), 'table');
  for (const k of 'zzz') onKey(v, k, a);
  onKey(v, KEY.enter, a);
  assert.equal(v.filter, 'zzz');
  assert.equal(screenOf(v), 'table', '검색을 마쳐도 걸러진 표에 남는다');
  onKey(v, KEY.esc, a);
  assert.equal(v.filter, '');
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36));
});

test('작은 화면에서 연 세션 표의 Esc 는 표 상태를 바꾸지 않는다 (대시보드가 없다)', () => {
  const v = live();
  const a = act();
  onKey(v, '1', a);
  assert.equal(screenOf(v), 'table');
  // 창을 90x25 로 줄였다.
  v.cols = 90;
  v.rows = 25;
  onKey(v, KEY.esc, a);
  assert.equal(v.table, true);
  // 다시 키우면 그대로 표이고, 그때 Esc 가 대시보드로.
  v.cols = 120;
  v.rows = 36;
  assert.equal(screenOf(v), 'table');
  onKey(v, KEY.esc, a);
  assert.ok(atOverview(v, 120, 36));
});
