// #489 메뉴 탭: 118x16·80x24·120x36 에서 탭 5개 스냅숏(NO_COLOR, 고정 데이터), Tab·Shift-Tab 순환, 1~5 이동,
// 세션 탭 상태 유지, [ ] 로 옮긴 키, 검색 중 Tab·숫자, 옛 키, 진행 상황 탭의 ↑↓·⏎, 작은 화면, 리소스 이력 링버퍼.
// 스냅숏을 다시 만들려면 UPDATE_TABS_SNAPSHOT=1 (바뀐 까닭이 분명할 때만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { width } from '../src/text.mjs';
import { render } from '../src/ui.mjs';
import { setNow } from '../src/ui/draw.mjs';
import { onKey, KEY } from '../src/keys.mjs';
import { screenOf } from '../src/ui/route.mjs';
import { viewLayout } from '../src/ui/layout.mjs';
import { pickIds } from '../src/ui/overview/progress.mjs';
import { HISTORY_CAP, createSelfStat, createSysHistory } from '../src/reshistory.mjs';
import { createMonitorSampler } from '../src/monitor.mjs';
import { AT, SESSIONS, tabsView } from './tabs-fixture.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const SNAP = fileURLToPath(new URL('./menu-tabs.snapshot.json', import.meta.url));
// eslint-disable-next-line no-control-regex
const plain = (l) => l.replace(/\x1b\[[0-9;]*m/g, '');
const MENU = ['sessions', 'progress', 'cost', 'resources', 'limits'];
const SIZES = [
  [118, 16],
  [80, 24],
  [120, 36],
];

// NO_COLOR·시간대는 불러올 때 정해지므로 자식 프로세스에서 그린다. cases: [[W, H, extra], ...] → 화면 목록.
function renderChild(cases, env = {}) {
  const url = (p) => JSON.stringify(pathToFileURL(root + p).href);
  const script = `
    process.env.TZ = 'UTC';
    const { setLang } = await import(${url('src/i18n.mjs')});
    setLang('ko');
    const { render } = await import(${url('src/ui.mjs')});
    const { setNow } = await import(${url('src/ui/draw.mjs')});
    const { _setLinks } = await import(${url('src/ui/theme.mjs')});
    const { tabsView, AT } = await import(${url('test/tabs-fixture.mjs')});
    _setLinks(false);
    Date.now = () => AT;
    setNow(AT);
    const cases = ${JSON.stringify(cases)};
    process.stdout.write(JSON.stringify(cases.map(([W, H, extra]) => render(tabsView(extra), W, H, AT))));`;
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(root + 'test/lang-ko.mjs').href, '--input-type=module', '-e', script], { env: { ...process.env, TZ: 'UTC', AITOP_AMBIGUOUS: 'narrow', ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('스냅숏: 118x16·80x24·120x36 에서 탭 5개 (NO_COLOR, 고정 데이터). 머리줄 아래 탭 줄, 지금 탭만 [ ]', () => {
  const cases = SIZES.flatMap(([W, H]) => MENU.map((menu) => [W, H, { menu }]));
  const screens = renderChild(cases, { NO_COLOR: '1' });
  const got = {};
  screens.forEach((lines, i) => {
    const [W, H, { menu }] = cases[i];
    assert.equal(lines.length, H, `${W}x${H} ${menu}`);
    for (const l of lines) {
      assert.ok(!l.includes('\x1b['), '색 코드 없음');
      assert.equal(width(l), W, `${W}x${H} ${menu}: ${l}`);
    }
    // 둘째 줄이 탭 줄이고, 지금 탭 번호만 괄호.
    const n = MENU.indexOf(menu) + 1;
    assert.match(lines[1], new RegExp(`^ (?:.*  )?\\[${n} `), `${W}x${H} ${menu}: ${lines[1]}`);
    assert.equal((lines[1].match(/\[/g) ?? []).length, 1, lines[1]);
    got[`${W}x${H} ${menu}`] = lines.map((l) => l.trimEnd());
  });
  if (process.env.UPDATE_TABS_SNAPSHOT || !existsSync(SNAP)) writeFileSync(SNAP, JSON.stringify(got, null, 2) + '\n');
  assert.deepEqual(got, JSON.parse(readFileSync(SNAP, 'utf8')));
});

test('색이 있어도 같은 글자와 폭이고, 탭 줄이 없는 화면(--once·파이프·픽스처)은 그대로다', () => {
  const [color, once] = renderChild([
    [118, 16, { menu: 'cost' }],
    [118, 16, { tabs: false, menu: 'cost' }],
  ]);
  for (const l of color) assert.equal(width(plain(l)), 118);
  assert.match(plain(color[1]), /\[3 비용\]/);
  // view.tabs 가 없으면 menu 를 보지 않고 예전 표 그대로 (탭 줄 없음).
  assert.ok(!once.map(plain).some((l) => /\[1 세션\]|\[3 비용\]/.test(l)));
  setNow(AT);
  const off = tabsView({ tabs: undefined });
  const base = { ...off };
  delete base.menu;
  assert.deepEqual(render(off, 118, 16, AT), render(base, 118, 16, AT));
});

// 키 처리 시험용: 마지막으로 그린 크기는 118x16 (사용자의 평소 창).
const act = () => {
  const calls = [];
  return {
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
};
const live = (extra = {}) => tabsView({ cols: 118, rows: 16, ...extra });
const withFiles = () => SESSIONS.map((s) => (s.id === 'a' ? { ...s, files: [{ path: '/work/demo/a.js', edits: 1, add: 1, del: 0, at: AT, hunks: [], log: [{ at: AT, add: 1, del: 0 }] }], artifacts: [{ id: 'x1', title: '글', url: 'https://claude.ai/artifact/x1', updatedAt: AT, from: 1, to: 1 }] } : s));

test('Tab·Shift-Tab 은 다음·이전 탭 (끝에서 돈다), 시작은 세션 탭', () => {
  const v = live();
  const a = act();
  assert.equal(v.menu, 'sessions');
  const seen = [];
  for (let i = 0; i < 5; i++) {
    onKey(v, KEY.tab, a);
    seen.push(v.menu);
  }
  assert.deepEqual(seen, ['progress', 'cost', 'resources', 'limits', 'sessions']);
  onKey(v, KEY.backTab, a);
  assert.equal(v.menu, 'limits');
  onKey(v, KEY.backTab, a);
  onKey(v, KEY.backTab, a);
  assert.equal(v.menu, 'cost');
  assert.equal(screenOf(v), 'section');
  assert.deepEqual(a.calls, []);
});

test('1~5 는 그 탭으로 바로, 6~9 는 아무 일 없다. 그린 화면의 탭 줄이 따라 바뀐다', () => {
  const v = live();
  const a = act();
  for (const [k, id] of [['3', 'cost'], ['5', 'limits'], ['2', 'progress'], ['4', 'resources'], ['1', 'sessions']]) {
    onKey(v, k, a);
    assert.equal(v.menu, id, k);
    assert.match(plain(render(v, 118, 16, AT)[1]), new RegExp(`\\[${k} `), k);
  }
  onKey(v, '7', a);
  assert.equal(v.menu, 'sessions');
  assert.deepEqual(a.calls, []);
});

test('세션 탭 상태 유지: 상세·목록·diff 에 있다가 다른 탭에 갔다 돌아오면 그 자리', () => {
  const v = live({ cols: 120, rows: 36, data: { ...tabsView().data, sessions: withFiles() } });
  const a = act();
  onKey(v, KEY.enter, a);
  assert.equal(screenOf(v), 'detail');
  onKey(v, '3', a);
  assert.equal(screenOf(v), 'section');
  assert.equal(v.focus, 'detail', '세션 탭 상태는 그대로 남는다');
  onKey(v, KEY.tab, a);
  onKey(v, '1', a);
  assert.equal(screenOf(v), 'detail');
  // 목록·diff 깊이에서도 같다.
  onKey(v, KEY.enter, a);
  onKey(v, KEY.enter, a);
  assert.equal(screenOf(v), 'diff');
  onKey(v, KEY.backTab, a);
  assert.equal(v.menu, 'limits');
  assert.match(plain(render(v, 120, 36, AT)[1]), /\[5 한도\]/);
  onKey(v, KEY.tab, a);
  assert.equal(screenOf(v), 'diff');
  assert.equal(v.filePath, '/work/demo/a.js');
  onKey(v, KEY.esc, a);
  assert.equal(screenOf(v), 'files');
});

test('[ ] 로 옮긴 키: 상세의 구획 바꾸기, 목록 사이 이동. 표에서 Tab 은 상세로 들어가지 않는다', () => {
  const v = live({ cols: 120, rows: 36, data: { ...tabsView().data, sessions: withFiles() } });
  const a = act();
  onKey(v, KEY.enter, a);
  assert.deepEqual([v.focus, v.section], ['detail', 'files']);
  onKey(v, ']', a);
  assert.equal(v.section, 'artifacts');
  onKey(v, '[', a);
  assert.equal(v.section, 'files');
  onKey(v, KEY.enter, a);
  assert.equal(v.focus, 'files');
  onKey(v, ']', a);
  assert.equal(v.focus, 'artifacts');
  onKey(v, '[', a);
  assert.equal(v.focus, 'files');
  // 상세 키 바도 [ ] 로 안내한다.
  onKey(v, KEY.esc, a);
  assert.match(plain(render(v, 120, 36, AT).at(-1)), /\[ \]\s+구획/);
  // 표에서 Tab 은 메뉴 탭 이동이다 (상세로 들어가지 않는다).
  onKey(v, KEY.esc, a);
  assert.equal(v.focus, null);
  onKey(v, KEY.tab, a);
  assert.deepEqual([v.focus, v.menu], [null, 'progress']);
});

test('검색 입력 중에는 Tab·숫자가 탭 이동으로 새지 않고 검색어로 들어간다 (Tab 은 버린다)', () => {
  const v = live({ menu: 'cost' });
  const a = act();
  onKey(v, '/', a);
  assert.equal(v.menu, 'sessions', '/ 는 세션 탭에서 검색한다');
  assert.equal(v.searching, true);
  for (const k of ['f', '3', KEY.tab, '2', KEY.backTab]) onKey(v, k, a);
  assert.equal(v.menu, 'sessions');
  assert.equal(v.filter, 'f32');
  onKey(v, KEY.enter, a);
  assert.equal(v.searching, false);
  onKey(v, '3', a);
  assert.equal(v.menu, 'cost', '검색을 마치면 다시 탭 이동');
  assert.equal(v.filter, 'f32');
  // 탭 2~5 에서 Esc 는 검색어만 지우고 탭은 그대로.
  onKey(v, KEY.esc, a);
  assert.deepEqual([v.filter, v.menu], ['', 'cost']);
});

test('옛 키: 같은 뜻은 그 탭에서 바로, m·r 은 열고 Esc 로 원래 탭으로, 표를 전제로 한 키는 세션 탭으로', () => {
  let v = live({ menu: 'cost' });
  let a = act();
  onKey(v, 'c', a);
  assert.equal(v.costMode, 'net');
  assert.match(plain(render(v, 118, 16, AT)[1]), /24h · 캐시 제외/);
  onKey(v, 'e', a);
  assert.equal(v.showEnded, false);
  for (const k of ['y', 'o', 'a', 't', 'n']) onKey(v, k, a);
  assert.deepEqual(a.calls, ['refresh', 'copy a', 'where a', 'notify', 'theme', 'next']);
  assert.equal(screenOf(v), 'section');
  // m 모니터: 열고, Esc 로 비용 탭으로 (그 위의 탭 키는 '리뷰 3' 시험).
  onKey(v, 'm', a);
  assert.equal(screenOf(v), 'monitor');
  onKey(v, KEY.esc, a);
  assert.deepEqual([screenOf(v), v.menu], ['section', 'cost']);
  // r 기간 보기도 같다.
  onKey(v, 'r', a);
  assert.equal(screenOf(v), 'period');
  onKey(v, KEY.esc, a);
  assert.deepEqual([screenOf(v), v.menu], ['section', 'cost']);
  // ? 는 탭 키 목록을 지금 화면으로 보인다.
  onKey(v, '?', a);
  assert.equal(screenOf(v), 'help');
  assert.ok(render(v, 118, 40, AT).map(plain).some((l) => /메뉴 탭 {2}\(지금 화면\)/.test(l)));
  onKey(v, '?', a);
  // s·g·d·p 는 세션 탭으로 옮긴 뒤 표 키 그대로.
  onKey(v, 's', a);
  assert.deepEqual([v.menu, v.sort], ['sessions', 'cost']);
  onKey(v, '3', a);
  onKey(v, 'p', a);
  assert.deepEqual([v.menu, v.pins], ['sessions', ['a']]);
  // f·v 는 고친 파일·아티팩트가 없으면 알리고 지금 탭에 남는다.
  v = live({ menu: 'limits' });
  a = act();
  onKey(v, 'f', a);
  onKey(v, 'v', a);
  assert.deepEqual(a.calls, ['notice foot.noFiles', 'notice foot.noArtifacts']);
  assert.equal(v.menu, 'limits');
  // 있으면 세션 탭의 목록으로 바로.
  v = live({ menu: 'limits', cols: 120, rows: 36, data: { ...tabsView().data, sessions: withFiles() } });
  onKey(v, 'f', act());
  assert.deepEqual([v.menu, screenOf(v)], ['sessions', 'files']);
  // q 는 어느 탭에서나 끝낸다.
  v = live({ menu: 'resources' });
  a = act();
  onKey(v, 'q', a);
  assert.deepEqual(a.calls, ['quit']);
});

test('진행 상황 탭: ↑↓ 로 사람 손·작업 중 세션을 고르고 ⏎ 는 세션 탭의 그 세션 상세. 다른 탭은 고를 행이 없다고 알린다', () => {
  const v = live({ menu: 'progress', selectedId: 'g', cols: 120, rows: 36 });
  const a = act();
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
  assert.ok(render(v, 120, 36, AT).map(plain).some((l) => /▌⠋ release-notes/.test(l)), '고른 세션 강조');
  onKey(v, KEY.enter, a);
  assert.deepEqual([v.menu, screenOf(v), v.selectedId], ['sessions', 'detail', 'c']);
  onKey(v, '4', a);
  onKey(v, KEY.down, a);
  onKey(v, KEY.enter, a);
  assert.deepEqual(a.calls, ['notice foot.tabNoRows', 'notice foot.tabNoRows']);
  assert.equal(v.menu, 'resources');
});

test('모니터의 ⏎ 는 탭 2~5 위에서 열었어도 세션 탭의 그 세션 상세로 간다', () => {
  const v = live({ menu: 'cost', cols: 120, rows: 36 });
  const a = act();
  onKey(v, 'm', a);
  v.monitorIds = ['b'];
  onKey(v, KEY.enter, a);
  assert.deepEqual([v.monitor, v.menu, screenOf(v), v.selectedId], [false, 'sessions', 'detail', 'b']);
});

test('아주 작은 화면(최소 배치)에서도 탭 줄이 보이고 탭 이동이 된다. 배치는 탭 줄을 뺀 높이로 본다', () => {
  const v = live({ cols: 50, rows: 10 });
  const a = act();
  assert.equal(viewLayout(v), 'min');
  onKey(v, KEY.tab, a);
  assert.equal(v.menu, 'progress');
  onKey(v, '3', a);
  const lines = render(v, 50, 10, AT).map(plain);
  assert.equal(lines.length, 10);
  assert.match(lines[1], /\[3 비용\]/);
  for (const l of lines) assert.equal(width(l), 50);
  // 118x12 는 탭 줄을 빼면 11줄이라 최소 배치다 (그리는 쪽과 같다).
  assert.equal(viewLayout(live({ rows: 12 })), 'min');
  assert.equal(viewLayout(live({ rows: 13 })), 'narrow');
  assert.equal(viewLayout(live({ rows: 12, tabs: undefined })), 'narrow');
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

test('PC 표본은 모니터가 열려 있거나 리소스 탭이 보일 때만 잰다', () => {
  let n = 0;
  let now = 0;
  const s = createMonitorSampler({ stat: { sample: () => n++, latest: () => ({}) }, now: () => now });
  assert.equal(s.tick({}), false);
  assert.equal(s.tick({ wantResources: true }), true);
  now = 1000;
  assert.equal(s.tick({ monitor: true }), true);
  assert.equal(n, 2);
});

test('리뷰 1: 진행 상황 탭의 ⏎ 는 이 탭에 보이는 세션만 연다 (끝난·쉬는 세션이 골라져 있으면 알린다)', () => {
  for (const id of ['f', 'g']) {
    const v = live({ menu: 'progress', selectedId: id, cols: 120, rows: 36 });
    const a = act();
    onKey(v, KEY.enter, a);
    assert.deepEqual([v.menu, v.focus, a.calls], ['progress', null, ['notice foot.ovNoPick']], id);
  }
});

test('리뷰 2: 다른 탭의 p 는 세션 탭이 목록·본문 깊이여도 고른 세션을 고정한다. d 는 세션 탭의 d 와 같다', () => {
  const sessions = withFiles();
  const v = live({ cols: 120, rows: 36, data: { ...tabsView().data, sessions } });
  const a = act();
  onKey(v, 'f', a);
  assert.equal(v.focus, 'files');
  onKey(v, '3', a);
  onKey(v, 'p', a);
  assert.deepEqual([v.menu, v.pins, v.focus], ['sessions', ['a'], 'files']);
  onKey(v, '3', a);
  onKey(v, 'p', a);
  assert.deepEqual(v.pins, [], '다시 누르면 해제');
  // d: 세션 탭 목록에서 누른 d 와 같은 결과 (상세를 닫고 표로).
  const w = live({ cols: 120, rows: 36, data: { ...tabsView().data, sessions } });
  onKey(w, 'f', a);
  const u = structuredClone({ ...w, data: undefined });
  onKey(w, '3', a);
  onKey(w, 'd', a);
  const direct = { ...u, data: w.data };
  onKey(direct, 'd', a);
  assert.deepEqual([w.menu, w.focus, w.detailBy], [direct.menu, direct.focus, direct.detailBy]);
});

test('리뷰 3: 모니터·기간 보기 위의 Tab·Shift-Tab·1~5 는 그것을 닫고 그 탭으로 간다 (조용히 버리지 않는다)', () => {
  for (const [open, key, want] of [
    ['m', KEY.tab, 'resources'],
    ['m', '5', 'limits'],
    ['r', KEY.backTab, 'progress'],
    ['r', '1', 'sessions'],
  ]) {
    const v = live({ menu: 'cost' });
    const a = act();
    onKey(v, open, a);
    onKey(v, key, a);
    assert.deepEqual([v.monitor ?? false, v.period, v.menu], [false, false, want], `${open} ${JSON.stringify(key)}`);
    if (open === 'm') assert.deepEqual(a.calls, ['monitor true', 'monitor false']);
  }
  // 메뉴 탭이 없는 화면에서는 예전처럼 모니터에 남는다.
  const v = live({ tabs: false });
  onKey(v, 'm', act());
  onKey(v, KEY.tab, act());
  assert.equal(v.monitor, true);
});
