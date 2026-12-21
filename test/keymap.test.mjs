// 키 규칙 통일 (#374): 깊이(표 → 상세 → 목록 → 본문)와 도움말에서 같은 키가 같은 뜻인지 표로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onKey, fixFocus, depthOf, KEY } from '../src/keys.mjs';
import { viewDetailOpen } from '../src/ui/layout.mjs';
import { helpContext, keysLine } from '../src/help.mjs';
import { render } from '../src/ui.mjs';
import { width } from '../src/text.mjs';

const AT = 1_700_000_000_000;
const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const hunk = (n) => ({ at: AT, agent: '메인', oldStart: n, oldLines: 1, newStart: n, newLines: 1, lines: ['-a', '+b'], cut: 0 });
const file = (path) => ({ path, edits: 1, add: 1, del: 1, at: AT, hidden: false, dropped: 0, hunks: Array.from({ length: 30 }, (_, i) => hunk(i * 10 + 1)) });
const art = (id) => ({ id, title: `글 ${id}`, url: `https://claude.ai/artifact/${id}`, updatedAt: AT, from: 1, to: 1 });
const DOC = () => ({ kind: 'local', path: '/tmp/a.md', text: Array.from({ length: 80 }, (_, i) => `줄 ${i + 1}`).join('\n\n'), cut: false, changed: false });
const sessions = () => [
  { tool: 'claude', id: 's1', name: 'demo', cwd: '/w', status: 'busy', live: true, phase: { kind: 'think' }, updatedAt: AT, tokens: { total: 1 }, context: {}, members: [], events: [], files: [file('/w/a'), file('/w/b'), file('/w/c')], artifacts: [art('x1'), art('x2'), art('x3')] },
  { tool: 'claude', id: 's2', name: 'empty', cwd: '/w', status: 'idle', live: true, phase: { kind: 'idle' }, updatedAt: AT, tokens: { total: 1 }, context: {}, members: [], events: [], files: [], artifacts: [] },
];

function setup(extra = {}) {
  const calls = [];
  const view = { data: { sessions: sessions(), usage: null, errors: [], at: AT }, selectedId: 's1', showDetail: 'auto', detailBy: { narrow: null, normal: null }, filter: 'q', searching: false, help: false, focus: null, filePath: null, diffScroll: 0, frame: 0, pins: [], cols: 140, rows: 40, tablePage: 5, listPage: 2, diffPage: 7, artPage: 7, helpPage: 9, helpMax: 30, ...extra };
  const act = {
    quit: () => calls.push('quit'),
    refresh: () => calls.push('refresh'),
    move: (d) => calls.push(`move ${d}`),
    next: () => calls.push('next'),
    keepVisible: () => calls.push('keep'),
    copy: () => calls.push('copy'),
    toggleNotify: () => calls.push('notify'),
    notice: (k) => calls.push(`notice ${k}`),
    loadArtifact: () => DOC(),
  };
  const press = (...keys) => keys.forEach((k) => onKey(view, k, act));
  return { view, calls, press, act };
}

// 시작 상태 (깊이 0~3 과 도움말).
const START = {
  table: {},
  detail: { focus: 'detail', section: 'files' },
  files: { focus: 'files', filePath: '/w/b' },
  artifacts: { focus: 'artifacts', artifactId: 'x1' },
  diff: { focus: 'diff', filePath: '/w/b', diffScroll: 3 },
  artifact: { focus: 'artifact', artifactId: 'x1', artDoc: DOC(), artScroll: 3 },
  help: { help: true, helpScroll: 3 },
};

const K = { Enter: KEY.enter, l: 'l', Esc: KEY.esc, h: 'h', '←': KEY.left, '→': KEY.right, Tab: KEY.tab, '[': '[', ']': ']', Home: KEY.home, End: KEY.end, PgUp: KEY.pageUp, PgDn: KEY.pageDown, space: ' ', '↑': KEY.up, '↓': KEY.down };

// [시작, 키, 기대하는 view 값, 기대하는 act 호출]. 값을 적지 않은 필드는 보지 않는다.
const MAP = [
  // 표 (깊이 0)
  ['table', 'Enter', { focus: 'detail', section: 'files' }, []],
  ['table', 'l', { focus: 'detail', section: 'files' }, []],
  ['table', 'Esc', { focus: null, filter: '' }, []],
  ['table', 'h', { focus: null, filter: '' }, []],
  ['table', '←', { focus: null, filter: 'q' }, []],
  ['table', '→', { focus: null, filter: 'q' }, []],
  // Tab 은 메뉴 탭 이동이다 (#489). 메뉴 탭이 없는 화면(view.tabs 없음)에서는 아무 일 없다. [ ] 도 표에서는 아무 일 없다.
  ['table', 'Tab', { focus: null }, []],
  ['table', '[', { focus: null }, []],
  ['table', ']', { focus: null }, []],
  ['table', 'Home', { focus: null }, ['move -Infinity']],
  ['table', 'End', { focus: null }, ['move Infinity']],
  ['table', 'PgUp', { focus: null }, ['move -5']],
  ['table', 'PgDn', { focus: null }, ['move 5']],
  ['table', 'space', { focus: null }, ['move 5']],
  ['table', '↑', { focus: null }, ['move -1']],
  ['table', '↓', { focus: null }, ['move 1']],
  // 상세 (깊이 1): 이동 키는 세션을 바꾸고 깊이를 지킨다.
  ['detail', 'Enter', { focus: 'files', filePath: '/w/a' }, []],
  ['detail', 'l', { focus: 'files', filePath: '/w/a' }, []],
  ['detail', 'Esc', { focus: null }, []],
  ['detail', 'h', { focus: null }, []],
  ['detail', '←', { focus: 'detail' }, []],
  ['detail', '→', { focus: 'detail' }, []],
  ['detail', 'Tab', { focus: 'detail', section: 'files' }, []],
  ['detail', '[', { focus: 'detail', section: 'artifacts' }, []],
  ['detail', ']', { focus: 'detail', section: 'artifacts' }, []],
  ['detail', 'Home', { focus: 'detail' }, ['move -Infinity']],
  ['detail', 'End', { focus: 'detail' }, ['move Infinity']],
  ['detail', 'PgUp', { focus: 'detail' }, ['move -5']],
  ['detail', 'PgDn', { focus: 'detail' }, ['move 5']],
  ['detail', 'space', { focus: 'detail' }, ['move 5']],
  ['detail', '↑', { focus: 'detail' }, ['move -1']],
  ['detail', '↓', { focus: 'detail' }, ['move 1']],
  // 변경 파일 목록 (깊이 2). 한 쪽은 listPage(2).
  ['files', 'Enter', { focus: 'diff', filePath: '/w/b' }, []],
  ['files', 'l', { focus: 'diff', filePath: '/w/b' }, []],
  ['files', 'Esc', { focus: 'detail', section: 'files' }, []],
  ['files', 'h', { focus: 'detail', section: 'files' }, []],
  ['files', '←', { focus: 'files' }, []],
  ['files', '→', { focus: 'files', tab: 'all' }, []],
  ['files', 'Tab', { focus: 'files', filePath: '/w/b' }, []],
  ['files', '[', { focus: 'artifacts', artifactId: 'x1' }, []],
  ['files', ']', { focus: 'artifacts', artifactId: 'x1' }, []],
  ['files', 'Home', { focus: 'files', filePath: '/w/a' }, []],
  ['files', 'End', { focus: 'files', filePath: '/w/c' }, []],
  ['files', 'PgUp', { focus: 'files', filePath: '/w/a' }, []],
  ['files', 'PgDn', { focus: 'files', filePath: '/w/c' }, []],
  ['files', 'space', { focus: 'files', filePath: '/w/c' }, []],
  ['files', '↑', { focus: 'files', filePath: '/w/a' }, []],
  ['files', '↓', { focus: 'files', filePath: '/w/c' }, []],
  // 아티팩트 목록 (깊이 2)
  ['artifacts', 'Enter', { focus: 'artifact', artifactId: 'x1' }, []],
  ['artifacts', 'l', { focus: 'artifact', artifactId: 'x1' }, []],
  ['artifacts', 'Esc', { focus: 'detail', section: 'artifacts' }, []],
  ['artifacts', 'h', { focus: 'detail', section: 'artifacts' }, []],
  ['artifacts', '←', { focus: 'artifacts' }, []],
  ['artifacts', '→', { focus: 'artifacts' }, []],
  ['artifacts', 'Tab', { focus: 'artifacts', artifactId: 'x1' }, []],
  ['artifacts', '[', { focus: 'files', filePath: '/w/a' }, []],
  ['artifacts', ']', { focus: 'files', filePath: '/w/a' }, []],
  ['artifacts', 'Home', { focus: 'artifacts', artifactId: 'x1' }, []],
  ['artifacts', 'End', { focus: 'artifacts', artifactId: 'x3' }, []],
  ['artifacts', 'PgUp', { focus: 'artifacts', artifactId: 'x1' }, []],
  ['artifacts', 'PgDn', { focus: 'artifacts', artifactId: 'x3' }, []],
  ['artifacts', 'space', { focus: 'artifacts', artifactId: 'x3' }, []],
  ['artifacts', '↑', { focus: 'artifacts', artifactId: 'x1' }, []],
  ['artifacts', '↓', { focus: 'artifacts', artifactId: 'x2' }, []],
  // diff (깊이 3). 한 쪽은 diffPage(7). ← · Tab 은 아무 일 없다 (#378).
  ['diff', 'Enter', { focus: 'diff', diffScroll: 3 }, []],
  ['diff', 'l', { focus: 'diff', diffScroll: 3 }, []],
  ['diff', 'Esc', { focus: 'files', filePath: '/w/b' }, []],
  ['diff', 'h', { focus: 'files', filePath: '/w/b' }, []],
  ['diff', '←', { focus: 'diff', diffScroll: 3 }, []],
  ['diff', '→', { focus: 'diff', diffScroll: 3 }, []],
  ['diff', 'Tab', { focus: 'diff', diffScroll: 3 }, []],
  ['diff', '[', { focus: 'diff', filePath: '/w/a', diffScroll: 0 }, []],
  ['diff', ']', { focus: 'diff', filePath: '/w/c', diffScroll: 0 }, []],
  ['diff', 'Home', { focus: 'diff', diffScroll: 0 }, []],
  ['diff', 'End', { focus: 'diff', diffScroll: Infinity }, []],
  ['diff', 'PgUp', { focus: 'diff', diffScroll: 0 }, []],
  ['diff', 'PgDn', { focus: 'diff', diffScroll: 10 }, []],
  ['diff', 'space', { focus: 'diff', diffScroll: 10 }, []],
  ['diff', '↑', { focus: 'diff', diffScroll: 2 }, []],
  ['diff', '↓', { focus: 'diff', diffScroll: 4 }, []],
  // 아티팩트 원본 (깊이 3)
  ['artifact', 'Enter', { focus: 'artifact', artScroll: 3 }, []],
  ['artifact', 'l', { focus: 'artifact', artScroll: 3 }, []],
  ['artifact', 'Esc', { focus: 'artifacts', artDoc: null }, []],
  ['artifact', 'h', { focus: 'artifacts', artDoc: null }, []],
  ['artifact', '←', { focus: 'artifact', artScroll: 3 }, []],
  ['artifact', '→', { focus: 'artifact', artScroll: 3 }, []],
  ['artifact', 'Tab', { focus: 'artifact', artScroll: 3 }, []],
  ['artifact', '[', { focus: 'artifact', artifactId: 'x1', artScroll: 3 }, []],
  ['artifact', ']', { focus: 'artifact', artifactId: 'x2', artScroll: 0 }, []],
  ['artifact', 'Home', { focus: 'artifact', artScroll: 0 }, []],
  ['artifact', 'End', { focus: 'artifact', artScroll: Infinity }, []],
  ['artifact', 'PgUp', { focus: 'artifact', artScroll: 0 }, []],
  ['artifact', 'PgDn', { focus: 'artifact', artScroll: 10 }, []],
  ['artifact', 'space', { focus: 'artifact', artScroll: 10 }, []],
  ['artifact', '↑', { focus: 'artifact', artScroll: 2 }, []],
  ['artifact', '↓', { focus: 'artifact', artScroll: 4 }, []],
  // 도움말 (모달). 한 쪽은 helpPage(9), 끝은 helpMax(30). h 는 버린다.
  ['help', 'Enter', { help: true, helpScroll: 3 }, []],
  ['help', 'l', { help: true, helpScroll: 3 }, []],
  ['help', 'Esc', { help: false }, []],
  ['help', 'h', { help: true, helpScroll: 3 }, []],
  ['help', '←', { help: true, helpScroll: 3 }, []],
  ['help', '→', { help: true, helpScroll: 3 }, []],
  ['help', 'Tab', { help: true, helpScroll: 3 }, []],
  ['help', '[', { help: true, helpScroll: 3 }, []],
  ['help', ']', { help: true, helpScroll: 3 }, []],
  ['help', 'Home', { help: true, helpScroll: 0 }, []],
  ['help', 'End', { help: true, helpScroll: 30 }, []],
  ['help', 'PgUp', { help: true, helpScroll: 0 }, []],
  ['help', 'PgDn', { help: true, helpScroll: 12 }, []],
  ['help', 'space', { help: true, helpScroll: 12 }, []],
  ['help', '↑', { help: true, helpScroll: 2 }, []],
  ['help', '↓', { help: true, helpScroll: 4 }, []],
];

test('깊이별 키 표: 표·상세·목록·본문·도움말에서 Enter l Esc h ←→ Tab [ ] Home End PgUp PgDn space ↑↓', () => {
  // 시작 상태 × 키 16종이 빠짐없이 적혀 있다.
  assert.equal(MAP.length, Object.keys(START).length * Object.keys(K).length);
  for (const [start, key, want, wantCalls] of MAP) {
    const { view, calls, press } = setup(START[start]);
    press(K[key]);
    const got = Object.fromEntries(Object.keys(want).map((f) => [f, view[f] ?? null]));
    assert.deepEqual(got, want, `${start} ${key}`);
    assert.deepEqual(calls, wantCalls, `${start} ${key} act`);
  }
});

test('Esc·h 는 어떤 깊이에서도 프로그램을 끝내지 않는다. 표의 Esc 도 검색어만 지운다', () => {
  for (const [name, extra] of Object.entries(START)) {
    const { calls, press } = setup(extra);
    press(KEY.esc, KEY.esc, 'h', KEY.esc, 'h', KEY.esc, KEY.esc);
    assert.ok(!calls.includes('quit'), name);
  }
  const { view, calls, press } = setup();
  press(KEY.esc);
  assert.deepEqual([view.focus, view.filter, calls], [null, '', []]);
  press('q');
  assert.deepEqual(calls, ['quit'], '끝내기는 q');
});

test('Enter 로 표 → 상세 → 목록 → 본문, Esc 로 한 단계씩 표까지 돌아온다', () => {
  const { view, press } = setup();
  const depths = [];
  for (const k of [KEY.enter, KEY.enter, KEY.enter, KEY.enter, KEY.esc, KEY.esc, KEY.esc, KEY.esc]) {
    press(k);
    depths.push(depthOf(view));
  }
  assert.deepEqual(depths, [1, 2, 3, 3, 2, 1, 0, 0]);
});

test('본문(깊이 3)은 표 설정 키를 받지 않는다: c e y d s g p n / 는 view 도 act 도 건드리지 않는다', () => {
  for (const start of ['diff', 'artifact']) {
    for (const key of ['c', 'e', 'y', 'd', 's', 'g', 'p', 'n', '/', 'f', 'v', 'a']) {
      const { view, calls, press } = setup(START[start]);
      const before = JSON.stringify(view);
      press(key);
      assert.equal(JSON.stringify(view), before, `${start} ${key}`);
      assert.deepEqual(calls, [], `${start} ${key} act`);
    }
  }
});

test('좁은 배치: Enter 는 접힌 상세를 잠깐 열고 들어가며, Esc 로 표에 오면 다시 접힌다. d 로 고른 값은 그대로', () => {
  const { view, press } = setup({ cols: 80, rows: 24 });
  assert.equal(viewDetailOpen(view), false, '좁음은 접힌 채 시작');
  press(KEY.enter);
  assert.deepEqual([view.focus, view.detailPeek, viewDetailOpen(view)], ['detail', true, true]);
  press(KEY.enter, KEY.down);
  assert.equal(view.focus, 'files');
  press(KEY.esc, KEY.esc);
  assert.deepEqual([view.focus, view.detailPeek, viewDetailOpen(view)], [null, false, false]);
  assert.deepEqual(view.detailBy, { narrow: null, normal: null });
  // f·v 로 들어가도 같다. 한 번 더 누르면 바로 표로, 패널도 접힌다.
  press('f');
  assert.deepEqual([view.focus, viewDetailOpen(view)], ['files', true]);
  press('f');
  assert.deepEqual([view.focus, viewDetailOpen(view)], [null, false]);
  // 상세에서 d 는 패널을 닫고 표로 (좁음의 기억만 바뀐다).
  press(KEY.enter, 'd');
  assert.deepEqual([view.focus, view.detailPeek, view.detailBy], [null, false, { narrow: false, normal: null }]);
});

test('최소 배치에서 Enter 는 상세로 들어가지 않고 tooSmall 알림을 띄운다', () => {
  const { view, calls, press } = setup({ cols: 50, rows: 24 });
  press(KEY.enter, 'l');
  assert.equal(view.focus, null);
  assert.deepEqual(calls, ['notice foot.tooSmall', 'notice foot.tooSmall']);
});

test('상세: 고친 파일이 없으면 아티팩트 구획으로 들어가고, 둘 다 없으면 상세에 머문다. [ ] 는 있는 구획으로만', () => {
  const { view, press } = setup();
  view.data.sessions[0].files = [];
  press(KEY.enter);
  assert.deepEqual([view.focus, view.section], ['detail', 'artifacts']);
  press(']');
  assert.equal(view.section, 'artifacts', '파일이 없으면 구획을 바꾸지 않는다');
  press(KEY.enter);
  assert.equal(view.focus, 'artifacts');
  const empty = setup({ selectedId: 's2' });
  empty.press(KEY.enter, KEY.enter, '[');
  assert.deepEqual([empty.view.focus, empty.view.section], ['detail', 'files']);
});

test('p 는 표와 상세에서 고정하고, 목록에서는 받지 않는다', () => {
  const { view, press } = setup(START.detail);
  press('p');
  assert.deepEqual(view.pins, ['s1']);
  const list = setup(START.files);
  list.press('p');
  assert.deepEqual(list.view.pins, []);
});

test('갱신 뒤: 목록이 비면 상세로, 본문은 보던 것이 있는 동안 최소 배치에서도 그대로', () => {
  const { view } = setup({ ...START.diff, cols: 50, rows: 20 });
  fixFocus(view);
  assert.equal(view.focus, 'diff', '전체 보기라 최소 배치에서도 연다');
  view.data.sessions[0].files = [];
  fixFocus(view);
  assert.equal(view.focus, null, '최소 배치는 패널이 없어 표로');
  const wide = setup(START.files);
  wide.view.data.sessions[0].files = [];
  fixFocus(wide.view);
  assert.equal(wide.view.focus, 'detail');
});

test('원본을 보는 사이 그 아티팩트가 목록에서 빠지면 돌아올 때 첫 것을 고른다', () => {
  const { view, press } = setup({ ...START.artifact, artifactId: 'x2' });
  view.data.sessions[0].artifacts = [art('x1'), art('x3')];
  press(KEY.esc);
  assert.deepEqual([view.focus, view.artifactId], ['artifacts', 'x1']);
  press(KEY.enter);
  assert.equal(view.focus, 'artifact', '고친 id 로 Enter 가 된다');
});

test('옛 키 (#378): diff·원본의 ←, diff 의 f·Tab 은 아무 일도 하지 않고 알림도 없다 (메뉴 탭이 없는 화면)', () => {
  for (const [start, key] of [
    ['diff', KEY.left],
    ['diff', 'f'],
    ['diff', KEY.tab],
    ['artifact', KEY.left],
    ['artifact', 'f'],
    ['artifact', KEY.tab],
  ]) {
    const { view, calls, press } = setup(START[start]);
    const before = JSON.stringify(view);
    press(key);
    assert.equal(JSON.stringify(view), before, `${start} ${JSON.stringify(key)}`);
    assert.deepEqual(calls, [], `${start} ${JSON.stringify(key)} act`);
  }
});

test('표 Tab 은 #489 부터 상세로 들어가지 않는다 (⏎ 가 같은 일). 메뉴 탭이 없는 화면에서는 아무 일 없다', () => {
  for (const extra of [{}, { cols: 80, rows: 24, detailBy: { narrow: true, normal: null } }, { cols: 80, rows: 24 }, { cols: 50, rows: 24 }, { selectedId: null }]) {
    const v = setup(extra);
    v.press(KEY.tab, KEY.backTab);
    assert.deepEqual([v.view.focus, v.view.detailPeek ?? false, v.calls], [null, false, []], JSON.stringify(extra));
  }
  // 상세에서 [ ] 는 구획 바꾸기, Esc 로 표로.
  const normal = setup();
  normal.press(KEY.enter, ']');
  assert.deepEqual([normal.view.focus, normal.view.section], ['detail', 'artifacts']);
  normal.press('[');
  assert.deepEqual([normal.view.focus, normal.view.section], ['detail', 'files']);
  normal.press(KEY.esc);
  assert.equal(normal.view.focus, null);
});

test('도움말: 새 규칙만 적는다 (← 없음), 상세 깊이는 상세 패널 화면', () => {
  for (const name of ['diff', 'artifact', 'files', 'artifacts']) assert.doesNotMatch(keysLine(name), /←(?!→)/, name);
  assert.match(keysLine('table'), /Enter 상세로 · PgUp\/PgDn/);
  assert.doesNotMatch(keysLine('table'), /Tab/);
  assert.match(keysLine('table'), /Esc 검색어 지우기/);
  assert.match(keysLine('detail'), /Enter 목록으로 · \[ \] 구획/);
  assert.match(keysLine('tabs'), /^Tab\/Shift-Tab 탭 · 1-5 탭 바로/);
  assert.equal(helpContext({ focus: 'detail' }), 'detail');
});

test('본문 틀: diff 와 원본이 같은 전체 화면 상자와 키 줄을 쓰고, End 뒤에는 본문 끝에 머문다', () => {
  const W = 140;
  const H = 30;
  const draw = (extra) => {
    const { view } = setup(extra);
    return { view, lines: render(view, W, H).map(strip) };
  };
  const diff = draw(START.diff);
  const source = draw(START.artifact);
  for (const [name, { lines }] of [['diff', diff], ['artifact', source]]) {
    assert.equal(lines.length, H, name);
    for (const l of lines) assert.equal(width(l), W, `${name}: ${l}`);
    assert.match(lines[1], /^╭─ /, `${name} 상자 위`);
    assert.match(lines[H - 2], /^╰─/, `${name} 상자 아래`);
    assert.match(lines.at(-1), /↑↓ +스크롤 +space +페이지 +\[ \] +이전·다음 \S+ +Home End +처음·끝 +Esc/, `${name} 키 줄`);
  }
  assert.match(diff.lines[1], /^╭─ diff · demo /);
  assert.match(source.lines[1], /^╭─ 아티팩트 원본 /);
  // 표·상세는 그리지 않는다.
  assert.ok(!diff.lines.some((l) => l.includes('최근 활동')));
  for (const [extra, at] of [[START.diff, 'diffScroll'], [START.artifact, 'artScroll']]) {
    const { view, press } = setup(extra);
    render(view, W, H);
    press(KEY.end);
    render(view, W, H);
    const bottom = view[at];
    assert.ok(Number.isFinite(bottom) && bottom > 0, at);
    press(KEY.down);
    render(view, W, H);
    assert.equal(view[at], bottom, `${at}: 끝에서 더 내려가지 않는다`);
    assert.match(render(view, W, H).map(strip).join('\n'), /100%/);
  }
});
