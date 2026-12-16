// #441 모니터 화면 m: 배치(120x40·80x24·59x11), 표 칸·정렬, 박동, Windows 네트워크, NO_COLOR, 키, 수집 방식 바꾸기, 빠른 타이머.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NOW, fakeSys, monitorView, sessions } from './monitor.fixture.mjs';
import { makeClaudeHome, assistant, usage, user } from './fixture.mjs';

makeClaudeHome();
const { render } = await import('../src/ui.mjs');
const { monitorScreen, monitorRows, sessionUsage, beatsPerMin, allBeats, beatSize, fmtBytes, fmtRate, monitorColumns } = await import('../src/ui/monitor.mjs');
const { onKey, KEY } = await import('../src/keys.mjs');
const { createMonitorSampler, fastRedraw, monitorTimer } = await import('../src/monitor.mjs');
const { filterSessions } = await import('../src/ui/table.mjs');
const { helpContext, keysText, BAR_BY_ID } = await import('../src/help.mjs');
const { tableChips } = await import('../src/ui/chrome.mjs');
const { setLang, STRINGS } = await import('../src/i18n.mjs');
const { width } = await import('../src/text.mjs');
const { pushBeat, MAX_BEATS } = await import('../src/sources/common.mjs');
const { ClaudeTracker } = await import('../src/sources/claude-tracker.mjs');
const { _test: codex } = await import('../src/sources/codex.mjs');

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const screen = (view, W, H) => render(view, W, H, NOW).map(strip);
const root = fileURLToPath(new URL('..', import.meta.url));

test('120x40: 머리 줄(WSL·♥·작업 중), 그래프 네 개, 표는 CPU 순이고 원격·종료 세션은 없다', () => {
  const v = monitorView();
  const s = screen(v, 120, 40);
  assert.equal(s.length, 40);
  for (const l of s) assert.equal(width(l), 120, '줄마다 화면 폭');
  assert.match(s[0], /aitop · 모니터 · WSL/);
  assert.match(s[0], /♥ 9\/분 · AI 2개 작업 중/, '최근 1분 박동 9개 (70초 전 박동은 빠진다), busy 2개');
  const rules = s.filter((l) => l.startsWith('── '));
  assert.deepEqual(rules.map((l) => l.split(' ─')[0].replace(/^── /, '').trim()), ['AI 박동 ♥ 9/분', 'CPU 37%', 'RAM 11.2 / 31.3 GB · 36%', '네트워크 ↓ 1.2 MB/s  ↑ 84 KB/s', '실행 중인 AI 5']);
  // 그래프 줄 수: 박동 제목과 CPU 제목 사이 4줄.
  assert.equal(s.indexOf(rules[1]) - s.indexOf(rules[0]) - 1, 4);
  const head = s.find((l) => l.includes('하위 프로세스'));
  assert.ok(head && /상태 +세션 +도구 +CPU +RAM +하위 프로세스 +박동/.test(head), head);
  const rows = s.slice(s.indexOf(head) + 1).filter((l) => /(fix-login|api-refactor|docs-cleanup|desktop-task|gemini-cli)/.test(l));
  assert.deepEqual(rows.map((l) => l.match(/(fix-login|api-refactor|docs-cleanup|desktop-task|gemini-cli)/)?.[1]), ['fix-login', 'api-refactor', 'docs-cleanup', 'gemini-cli', 'desktop-task'], 'CPU 순, 모르는 것은 아래');
  assert.match(rows[0], /fix-login +claude +12% +420 MB +npm test 8% · node 3%/, 'CPU 는 PC 전체 대비 (0.96코어 / 8코어)');
  assert.match(rows[3], /gemini-cli +gemini +… +90 MB/, '첫 표본이라 CPU 는 …');
  assert.match(rows[4], /desktop-task +cowork +- +- +-/, 'pid 모르는 세션은 -');
  assert.ok(!s.some((l) => l.includes('remote-one') || l.includes(' old ')));
  assert.deepEqual(v.monitorIds, ['a', 'b', 'c', 'f', 'd'], '키 처리가 쓸 순서');
  assert.match(s.at(-1), /↑↓\]? +선택 +\[?⏎\]? +상세 +\[?m\]? +닫기/);
});

test('80x24: 그래프 2줄, 표는 상태·세션·CPU·RAM 만', () => {
  const s = screen(monitorView(), 80, 24);
  assert.equal(s.length, 24);
  const rules = s.map((l, i) => [l, i]).filter(([l]) => l.startsWith('── '));
  assert.equal(rules.length, 5);
  for (let k = 0; k < 4; k++) assert.equal(rules[k + 1][1] - rules[k][1] - 1, 2, '그래프 2줄');
  const head = s.find((l) => /상태 +세션/.test(l));
  assert.ok(head && !head.includes('도구') && !head.includes('하위 프로세스') && !head.includes('박동'));
  assert.ok(/CPU +RAM/.test(head));
  assert.ok(s.some((l) => /fix-login +12% +420 MB/.test(l)));
});

test('59x11: 그래프 없이 숫자 한 줄', () => {
  const s = screen(monitorView(), 59, 11);
  assert.equal(s.length, 11);
  assert.match(s[0], /CPU 37% · RAM 36% · ↓1\.2 MB\/s ↑84 KB\/s · ♥ 9\/분/);
  assert.ok(!s.some((l) => l.startsWith('── ')));
  assert.match(s.at(-1), /m\]? +닫기/);
});

test('넓혀도 칸이 빠지지 않는다: 80 → 100 (도구·하위 프로세스) → 120 (박동)', () => {
  const c80 = monitorColumns(80, 'narrow');
  const c100 = monitorColumns(100, 'normal');
  const c120 = monitorColumns(120, 'normal');
  const on = (c) => ['tool', 'sub', 'beat'].filter((k) => c[k] > 0);
  assert.deepEqual(on(c80), []);
  assert.deepEqual(on(c100), ['tool', 'sub']);
  assert.deepEqual(on(c120), ['tool', 'sub', 'beat']);
  for (const W of [60, 80, 99, 100, 119, 120, 200]) {
    for (const l of screen(monitorView(), W, 30)) assert.equal(width(l), W, `${W}칸`);
  }
});

test('Windows 처럼 네트워크를 못 읽으면 -', () => {
  const s = screen(monitorView({ sys: fakeSys({ net: false }) }), 120, 40);
  assert.ok(s.some((l) => l.startsWith('── 네트워크 - ')));
  assert.ok(s.some((l) => l.includes('이 OS 에서는 네트워크를 읽지 않는다')));
  const m = screen(monitorView({ sys: fakeSys({ net: false }) }), 59, 11);
  assert.match(m[0], /네트워크 -/);
});

test('수집기 값이 없어도(view.sys 없음) 그린다', () => {
  const s = screen(monitorView({ sys: undefined }), 120, 40);
  assert.match(s.find((l) => l.startsWith('── CPU')), /CPU -/);
  assert.ok(s.some((l) => /fix-login +claude +- +-/.test(l)));
});

test('85% 이상은 caution 색 (CPU 제목·세션 CPU), 쓰는 자리 ▌ 는 첫 지우개 칸', async () => {
  const { PALETTE, style } = await import('../src/ui/theme.mjs');
  const sys = fakeSys();
  sys.latest.cpu = 0.9;
  sys.procs.get(101).cpu = 7.2;
  const raw = render(monitorView({ sys }), 120, 40, NOW);
  const caution = style({ fg: PALETTE.caution, bold: true });
  if (caution) {
    assert.ok(raw.find((l) => strip(l).startsWith('── CPU')).includes(caution + ' 90%'));
    assert.ok(raw.find((l) => strip(l).includes('fix-login')).includes(caution));
  }
  // 쓰는 자리: NOW 는 1분 바퀴의 42초 → 점 열 floor(42/60*238)=166 → 칸 83, ▌ 는 84 칸(왼쪽 한 칸 여백을 더해 85).
  const g = screen(monitorView({ sys }), 120, 40);
  const cpuRow = g[g.findIndex((l) => l.startsWith('── CPU')) + 1];
  assert.equal([...cpuRow].indexOf('▌'), 85);
});

test('NO_COLOR: 색 코드 없이 같은 모양', () => {
  const script = `
    const { render } = await import(${JSON.stringify(pathToFileURL(join(root, 'src/ui.mjs')).href)});
    const fx = await import(${JSON.stringify(pathToFileURL(join(root, 'test/monitor.fixture.mjs')).href)});
    process.stdout.write(JSON.stringify(render(fx.monitorView(), 120, 40, fx.NOW)));`;
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'test/lang-ko.mjs')).href, '--input-type=module', '-e', script], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = JSON.parse(r.stdout);
  assert.ok(lines.every((l) => !l.includes('\x1b[')), '색 코드 없음');
  assert.match(lines[0], /aitop · 모니터 · WSL/);
  assert.ok(lines.some((l) => l.includes('[m] 닫기')));
});

test('English: 같은 배치, 영어 문구', () => {
  setLang('en');
  try {
    const s = screen(monitorView(), 120, 40);
    assert.match(s[0], /aitop · monitor · WSL/);
    assert.match(s[0], /♥ 9\/min · 2 AI working/);
    assert.ok(s.some((l) => l.startsWith('── Running AI 5')));
    assert.ok(s.some((l) => /St +Session +Tool +CPU +RAM +Subprocesses +Beat/.test(l)));
  } finally {
    setLang('ko');
  }
});

test('i18n: 모니터 문구는 두 언어에 다 있다', () => {
  const keys = (lang) => Object.keys(STRINGS[lang]).filter((k) => /^(mon\.|hk\.monitor|view\.monitor|key\.monitor|foot\.monitor|hk\.table\.monitor)/.test(k)).sort();
  assert.ok(keys('ko').length >= 20);
  assert.deepEqual(keys('en'), keys('ko'));
  for (const lang of ['ko', 'en']) for (const k of keys(lang)) assert.ok(!String(STRINGS[lang][k]).includes('\u2014'), `${k}: em dash 없음`);
});

test('박동: 크기는 출력 토큰 로그 비율, ♥ 는 최근 1분 수', () => {
  assert.equal(beatSize(0), 0);
  assert.ok(Math.abs(beatSize(99) - 0.5) < 1e-9);
  assert.equal(beatSize(1e6), 1);
  const b = allBeats(sessions().filter((s) => s.live && !s.host));
  assert.equal(b.length, 10);
  assert.equal(beatsPerMin(b, NOW), 9);
  assert.equal(beatsPerMin(b, NOW + 61_000), 0);
});

test('세션 숫자: 코어 단위 CPU 를 PC 전체 비율로, pid 없거나 못 찾으면 known=false', () => {
  const sys = fakeSys();
  assert.deepEqual(sessionUsage({ pid: 101 }, sys).cpu, 0.12);
  assert.equal(sessionUsage({ pid: 999 }, sys).known, false);
  assert.equal(sessionUsage({ pid: null }, sys).known, false);
  assert.equal(sessionUsage({ pid: 404 }, sys).cpu, null);
  // 줄을 모두 더해도 시스템 CPU(0..1)를 넘지 않는 기준.
  const sum = monitorRows(sessions(), sys).reduce((a, r) => a + (r.u.cpu ?? 0), 0);
  assert.ok(sum <= 1);
  assert.equal(fmtBytes(420 * 1024 ** 2), '420 MB');
  assert.equal(fmtBytes(1.25 * 1024 ** 3), '1.3 GB');
  assert.equal(fmtRate(84 * 1024), '84 KB/s');
  assert.equal(fmtRate(null), '-');
});

// ---- 키 ----

const keyView = () => ({ ...monitorView({ monitor: false }), selectedId: 'c', focus: null, cols: 120, rows: 40, help: false, period: false, searching: false });
const recorder = () => {
  const calls = [];
  return { calls, act: { monitor: (open) => calls.push(['monitor', open]), select: (id) => calls.push(['select', id]), move: () => {}, refresh: () => {}, quit: () => calls.push(['quit']), notice: (k) => calls.push(['notice', k]) } };
};

test('키: m 으로 열고 m·Esc 로 닫는다. 깊이는 그대로', () => {
  const v = keyView();
  const { calls, act } = recorder();
  onKey(v, 'm', act);
  assert.equal(v.monitor, true);
  assert.equal(v.monitorSel, 'c', '표에서 고른 세션에서 시작');
  onKey(v, 'm', act);
  assert.equal(v.monitor, false);
  v.focus = 'detail';
  onKey(v, 'm', act);
  assert.equal(v.monitor, true, '상세에서도 연다');
  onKey(v, KEY.esc, act);
  assert.equal(v.monitor, false);
  assert.equal(v.focus, 'detail', '닫으면 있던 자리');
  assert.deepEqual(calls, [['monitor', true], ['monitor', false], ['monitor', true], ['monitor', false]]);
});

test('키: ↑↓ j k 는 모니터 순서로 고르고, Enter 는 닫고 그 세션 상세로', () => {
  const v = keyView();
  const { calls, act } = recorder();
  onKey(v, 'm', act);
  render(v, 120, 40, NOW);
  assert.deepEqual(v.monitorIds, ['a', 'b', 'c', 'f', 'd']);
  onKey(v, KEY.down, act);
  assert.equal(v.monitorSel, 'f');
  onKey(v, 'k', act);
  onKey(v, 'k', act);
  assert.equal(v.monitorSel, 'b');
  onKey(v, KEY.up, act);
  onKey(v, KEY.up, act);
  assert.equal(v.monitorSel, 'a', '처음에서 멈춘다');
  onKey(v, 's', act);
  assert.equal(v.sort, 'default', '표 키는 받지 않는다');
  // 선택 행 표시가 고른 세션에 있다.
  assert.ok(screen(v, 120, 40).find((l) => l.includes('fix-login')).startsWith('▌'));
  onKey(v, KEY.enter, act);
  assert.equal(v.monitor, false);
  assert.deepEqual(calls.at(-1), ['select', 'a']);
  assert.equal(v.focus, 'detail', '기존 상세로 들어간다');
});

test('키: ? 는 모니터 위에 도움말을 열고, 닫으면 모니터로. 기간 보기에서는 m 을 받지 않는다', () => {
  const v = keyView();
  const { act } = recorder();
  onKey(v, 'm', act);
  onKey(v, '?', act);
  assert.equal(v.help, true);
  assert.equal(helpContext(v), 'monitor');
  assert.ok(screen(v, 120, 40).some((l) => l.includes('모니터 닫기')));
  onKey(v, '?', act);
  assert.equal(v.help, false);
  assert.equal(v.monitor, true);
  onKey(v, KEY.esc, act);
  onKey(v, 'r', act);
  assert.equal(v.period, true);
  onKey(v, 'm', act);
  assert.equal(v.monitor, false, '기간 보기 위에는 열지 않는다');
});

test('키 줄 m 칩: 실시간 화면(monitorKey)에서만, 가장 먼저 빠진다. ? 목록과 --help 에는 늘 있다', () => {
  assert.equal(BAR_BY_ID.monitor.prio, Math.max(...Object.values(BAR_BY_ID).map((c) => c.prio)));
  const base = { data: { sessions: sessions() }, detailToggle: true };
  assert.ok(!tableChips(base, null).some((c) => c.id === 'monitor'));
  assert.ok(tableChips({ ...base, monitorKey: true }, null).some((c) => c.id === 'monitor'));
  assert.match(keysText('ko'), /m 모니터/);
  assert.match(keysText('ko'), /모니터: m\/Esc 닫기/);
});

// ---- 수집 방식·타이머 ----

function fakeStat() {
  const calls = [];
  return { calls, sample: (o) => calls.push(o), latest: () => ({}), series: () => ({}), procs: () => new Map() };
}

test('수집: 닫혀 있으면 시스템 CPU·RAM 만, 열려 있을 때만 detail 과 이 기기 실행 중 세션 pid', () => {
  let t = 0;
  const stat = fakeStat();
  const s = createMonitorSampler({ stat, now: () => t });
  const view = { data: { sessions: sessions() }, monitor: false };
  assert.equal(s.tick(view), true);
  assert.deepEqual(stat.calls.at(-1), { detail: false });
  t = 500;
  assert.equal(s.tick(view), false, '간격(900ms) 안에서는 다시 재지 않는다');
  view.monitor = true;
  assert.equal(s.tick(view), true, '연 순간은 바로 잰다');
  assert.deepEqual(stat.calls.at(-1), { detail: true, pids: [303, 101, 202, 404] }, 'pid 없는 세션·원격·종료 세션은 뺀다');
  t = 1000;
  assert.equal(s.tick(view), false);
  t = 1500;
  assert.equal(s.tick(view), true);
  assert.deepEqual(stat.calls.at(-1), { detail: false }, '열려 있어도 프로세스·네트워크는 2초에 한 번');
  t = 2500;
  s.tick(view);
  assert.equal(stat.calls.at(-1).detail, true);
  view.monitor = false;
  t = 3500;
  s.tick(view);
  assert.deepEqual(stat.calls.at(-1), { detail: false }, '닫으면 다시 싼 수집');
  assert.equal(s.tick(view, { force: true }), true);
});

test('빠른 다시 그리기 타이머: 열려 있을 때만 하나, 닫으면 멈춘다', () => {
  const live = new Set();
  let n = 0;
  const timer = monitorTimer({ ms: 250, onFrame: () => {}, setTimer: (fn, ms) => (assert.equal(ms, 250), live.add(++n), n), clearTimer: (id) => live.delete(id) });
  timer.sync(false);
  assert.equal(live.size, 0);
  timer.sync(true);
  timer.sync(true);
  assert.equal(live.size, 1, '두 번 켜도 하나');
  assert.equal(timer.running(), true);
  timer.sync(false);
  assert.equal(live.size, 0);
  assert.equal(timer.running(), false);
});

test('실제 타이머: 250ms 마다 그린다 (unref 하지 않는다)', async () => {
  let frames = 0;
  const timer = monitorTimer({ onFrame: () => frames++ });
  timer.sync(true);
  await new Promise((r) => setTimeout(r, 600));
  timer.sync(false);
  const seen = frames;
  assert.ok(seen >= 1 && seen <= 3, `${seen}번`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(frames, seen, '닫은 뒤에는 그리지 않는다');
});

// ---- 박동 수집 (이미 읽는 기록 줄에서) ----

test('pushBeat: 최근 MAX_BEATS 개만, 출력 토큰이 없으면 0', () => {
  const st = {};
  for (let i = 0; i < MAX_BEATS + 5; i++) pushBeat(st, new Date(NOW + i).toISOString(), i % 2 ? 10 : undefined);
  assert.equal(st.beats.length, MAX_BEATS);
  assert.equal(st.beats[0].at, NOW + 5);
  assert.ok(st.beats.every((b) => b.out === 0 || b.out === 10));
});

test('Claude: 답변·도구 호출·도구 결과 줄마다 박동, 크기는 그 답변의 출력 토큰. 캐시 스냅숏에는 넣지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aitop-beat-'));
  const path = join(dir, 's.jsonl');
  const lines = [
    user('do it'),
    assistant('m1', [{ type: 'text', text: 'ok' }], usage(10, 120)),
    assistant('m1', [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], usage(10, 150)),
    user([{ type: 'tool_result', tool_use_id: 'tu1', content: 'a' }]),
  ];
  writeFileSync(path, lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const t = new ClaudeTracker(path);
  t.update({ left: Infinity, read: 0 });
  assert.deepEqual(t.beats.map((b) => b.out), [120, 150, 0], '지시(사용자 글)는 박동이 아니다');
  assert.ok(!('beats' in t.snapshot()));
});

test('Codex: 답변·도구 호출·도구 결과마다 박동, token_count 의 출력 증가는 마지막 박동 크기에 더한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aitop-beat-'));
  const path = join(dir, 'rollout-x.jsonl');
  writeFileSync(path, '');
  const st = codex.newState(path);
  const ts = (s) => new Date(NOW + s * 1000).toISOString();
  codex.applyLine(st, { type: 'event_msg', timestamp: ts(0), payload: { type: 'user_message', message: 'go' } });
  codex.applyLine(st, { type: 'response_item', timestamp: ts(1), payload: { type: 'function_call', name: 'shell', call_id: 'c1', arguments: '{"command":["ls"]}' } });
  codex.applyLine(st, { type: 'event_msg', timestamp: ts(1), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, output_tokens: 40, total_tokens: 140 } } } });
  codex.applyLine(st, { type: 'response_item', timestamp: ts(2), payload: { type: 'function_call_output', call_id: 'c1', output: 'ok' } });
  codex.applyLine(st, { type: 'event_msg', timestamp: ts(3), payload: { type: 'agent_message', message: 'done' } });
  assert.deepEqual(st.beats.map((b) => [b.at - NOW, b.out]), [[1000, 40], [2000, 0], [3000, 0]]);
  assert.ok(!('beats' in codex.snapshot(st)));
});

// ---- 리뷰 1차 (#441) ----

// bin 의 갱신 길(refreshNow → keepSelectionVisible)을 그대로 따른다: 검색어가 있으면 고른 세션이 검색 결과에 없을 때 첫 세션으로 바꾼다.
function refreshPath(v) {
  if (!v.filter) return;
  const list = filterSessions(v.data.sessions, v.filter);
  if (list.length && !list.some((s) => s.id === v.selectedId)) v.selectedId = list[0].id;
}

test('검색어가 걸려 있어도 모니터 Enter 는 고른 세션 상세에 남는다 (가려지면 검색어를 지운다)', () => {
  const v = { ...keyView(), filter: 'api' };
  const { act } = recorder();
  act.select = (id) => (v.selectedId = id);
  onKey(v, 'm', act);
  render(v, 120, 40, NOW);
  assert.ok(v.monitorIds.includes('c'), '모니터는 검색어와 상관없이 모든 세션');
  v.monitorSel = 'c';
  onKey(v, KEY.enter, act);
  refreshPath(v);
  assert.equal(v.selectedId, 'c', '다음 갱신 뒤에도 고른 세션');
  assert.equal(v.focus, 'detail');
  assert.equal(v.filter, '', '가린 검색어는 지운다');
  // 검색어에 드는 세션이면 검색어는 남긴다.
  const w = { ...keyView(), filter: 'api' };
  const r2 = recorder();
  r2.act.select = (id) => (w.selectedId = id);
  onKey(w, 'm', r2.act);
  render(w, 120, 40, NOW);
  w.monitorSel = 'b';
  onKey(w, KEY.enter, r2.act);
  refreshPath(w);
  assert.equal(w.selectedId, 'b');
  assert.equal(w.filter, 'api');
});

test('표가 보이지 않는 크기(60x12, 59x11)에서는 Enter·↑↓ 가 아무 일도 하지 않고 한 쪽 줄 수도 지운다', () => {
  for (const [W, H] of [[60, 12], [59, 11]]) {
    const v = keyView();
    const { calls, act } = recorder();
    onKey(v, 'm', act);
    render(v, 120, 40, NOW);
    assert.ok(v.monitorPage > 1);
    v.cols = W;
    v.rows = H;
    render(v, W, H, NOW);
    assert.ok(!screen(v, W, H).some((l) => /상태 +세션/.test(l)), `${W}x${H} 표 없음`);
    assert.deepEqual(v.monitorIds, []);
    assert.equal(v.monitorPage, undefined);
    onKey(v, KEY.down, act);
    onKey(v, KEY.enter, act);
    assert.equal(v.monitor, true, `${W}x${H}: Enter 로 닫히지 않는다`);
    assert.ok(!calls.some((c) => c[0] === 'select'));
  }
});

test('도움말이 모니터 위에 열리면 빠른 다시 그리기를 멈추고, 닫으면 다시 켠다', () => {
  const v = keyView();
  const { act } = recorder();
  const live = new Set();
  let n = 0;
  const timer = monitorTimer({ onFrame: () => {}, setTimer: () => (live.add(++n), n), clearTimer: (id) => live.delete(id) });
  const draw = () => timer.sync(fastRedraw(v));
  onKey(v, 'm', act);
  draw();
  assert.equal(live.size, 1);
  onKey(v, '?', act);
  draw();
  assert.equal(live.size, 0, '도움말 위에서는 멈춘다');
  onKey(v, '?', act);
  draw();
  assert.equal(live.size, 1, '도움말을 닫으면 다시');
  onKey(v, 'm', act);
  draw();
  assert.equal(live.size, 0);
});

test('닫았다가 2초 안에 다시 열어도 연 순간은 detail 로 잰다', () => {
  let t = 0;
  const stat = fakeStat();
  const s = createMonitorSampler({ stat, now: () => t });
  const view = { data: { sessions: sessions() }, monitor: true };
  s.tick(view, { force: true });
  assert.equal(stat.calls.at(-1).detail, true);
  // 닫는다: bin 은 다음 갱신(간격 안)에서 tick 을 부르지만 재지는 않는다.
  view.monitor = false;
  t = 300;
  assert.equal(s.tick(view), false);
  // 다시 연다: bin 의 act.monitor(true) 가 force 로 부른다.
  view.monitor = true;
  t = 600;
  assert.equal(s.tick(view, { force: true }), true);
  assert.equal(stat.calls.at(-1).detail, true, '다시 연 순간도 detail');
  // 갱신 사이에 tick 없이 닫고 바로 다시 열어도 (force) detail.
  view.monitor = false;
  view.monitor = true;
  t = 900;
  s.tick(view, { force: true });
  assert.equal(stat.calls.at(-1).detail, true);
});
