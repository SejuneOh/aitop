// 화면 배치 (#373): 최소·좁음·보통 판정, 배치별 상세 열림, 대기·멈춤 행을 창 밖으로 밀지 않는 표 창, 좁은 화면의 미리보기 두 줄.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/ui.mjs';
import { detailOpen, layoutOf, tableWindow, viewDetailOpen } from '../src/ui/layout.mjs';
import { onKey, fixFocus, KEY } from '../src/keys.mjs';
import { width } from '../src/text.mjs';

const at = Date.now();
const strip = (l) => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
const mk = (id, extra = {}) => ({ tool: 'claude', id, name: `세션-${id}`, cwd: `/w/${id}`, branch: 'main', status: 'idle', live: true, phase: { kind: 'idle' }, updatedAt: at, tokens: { total: 1000 }, cost: 1, context: { used: 10, window: 100 }, members: [], events: [], files: [], ...extra });
const waiting = (id, extra = {}) => mk(id, { status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, ...extra });
const stopped = (id) => mk(id, { phase: { kind: 'stopped' } });
const screen = (sessions, W, H, extra = {}) => render({ data: { sessions, usage: null, errors: [], at }, selectedId: sessions.at(-1).id, showDetail: 'auto', frame: 0, filter: '', pins: [], ...extra }, W, H).map(strip);

test('layoutOf: W<60 또는 H<12 는 최소, W<100 또는 H<30 은 좁음, W≥160 이면 넓음, 그 밖은 보통', () => {
  const cases = [
    [59, 40, 'min'], [140, 11, 'min'], [60, 12, 'narrow'], [80, 24, 'narrow'], [99, 40, 'narrow'],
    [140, 29, 'narrow'], [100, 30, 'normal'], [140, 40, 'normal'], [159, 40, 'normal'], [159, 30, 'normal'],
    [160, 30, 'wide'], [160, 40, 'wide'], [200, 60, 'wide'], [160, 29, 'narrow'], [200, 24, 'narrow'], [160, 11, 'min'],
  ];
  for (const [W, H, want] of cases) assert.equal(layoutOf(W, H), want, `${W}x${H}`);
});

test('detailOpen: 기본은 보통만 열림. d 로 고른 값은 그 배치에만 남고, 최소는 늘 닫힘. boolean showDetail 은 고정값', () => {
  assert.equal(detailOpen({ showDetail: 'auto' }, 140, 40), true);
  assert.equal(detailOpen({ showDetail: 'auto' }, 80, 24), false);
  const narrowOpen = { showDetail: 'auto', detailBy: { narrow: true, normal: null } };
  assert.equal(detailOpen(narrowOpen, 80, 24), true);
  assert.equal(detailOpen(narrowOpen, 140, 40), true, '보통은 기본값(열림) 그대로');
  const normalClosed = { showDetail: 'auto', detailBy: { narrow: null, normal: false } };
  assert.equal(detailOpen(normalClosed, 140, 40), false);
  assert.equal(detailOpen(normalClosed, 80, 24), false, '좁음은 기본값(접힘) 그대로');
  assert.equal(detailOpen({ ...narrowOpen, detailPeek: true, showDetail: true }, 50, 40), false, '최소는 무엇이든 닫힘');
  assert.equal(detailOpen({ showDetail: true }, 80, 24), true);
  assert.equal(detailOpen({ showDetail: false }, 140, 40), false);
});

test('d 는 지금 배치의 값만 뒤집어 기억하고, 최소 배치에서는 토스트만 띄운다', () => {
  const notes = [];
  const act = { notice: (k) => notes.push(k), quit() {}, refresh() {}, move() {}, next() {} };
  const view = { data: { sessions: [mk('a')] }, selectedId: 'a', showDetail: 'auto', detailBy: { narrow: null, normal: null }, filter: '', focus: null, cols: 80, rows: 24 };
  onKey(view, 'd', act);
  assert.deepEqual(view.detailBy, { narrow: true, normal: null }, '좁음에서 연 것은 좁음에만');
  assert.equal(viewDetailOpen(view), true);
  Object.assign(view, { cols: 140, rows: 40 });
  onKey(view, 'd', act);
  assert.deepEqual(view.detailBy, { narrow: true, normal: false });
  Object.assign(view, { cols: 80, rows: 24 });
  assert.equal(viewDetailOpen(view), true, '보통에서 닫아도 좁음에서 연 값은 그대로');
  Object.assign(view, { cols: 50, rows: 24 });
  onKey(view, 'd', act);
  assert.deepEqual(view.detailBy, { narrow: true, normal: false }, '최소에서는 바꾸지 않는다');
  assert.deepEqual(notes, ['foot.tooSmall']);
});

test('화면 크기를 바꾸면 포커스와 고른 세션을 지킨다: 좁음에서는 패널을 열고, 최소에서는 표로', () => {
  const file = { path: '/w/a/x.js', edits: 1, add: 1, del: 0, at, hunks: [] };
  const view = { data: { sessions: [mk('a', { files: [file] }), mk('b')] }, selectedId: 'a', showDetail: 'auto', detailBy: { narrow: null, normal: null }, filter: '', focus: 'files', filePath: file.path, tab: 'all', cols: 120, rows: 30 };
  fixFocus(view);
  assert.equal(view.focus, 'files');
  Object.assign(view, { cols: 80, rows: 24 });
  fixFocus(view);
  assert.deepEqual([view.focus, view.selectedId, viewDetailOpen(view)], ['files', 'a', true]);
  Object.assign(view, { cols: 50, rows: 20 });
  fixFocus(view);
  assert.deepEqual([view.focus, view.selectedId], [null, 'a']);
});

test('tableWindow: 창 밖의 대기·멈춤 세션 행을 더하고, 결과는 오름차순이며 shown 줄을 넘지 않는다', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ s: i === 2 ? waiting(`w${i}`) : i === 6 ? stopped(`s${i}`) : mk(`n${i}`) }));
  const got = tableWindow(rows, 19, 19, 8);
  assert.equal(got.length, 8);
  assert.deepEqual(got, [...got].sort((a, b) => a - b));
  assert.ok(got.includes(2) && got.includes(6) && got.includes(19), JSON.stringify(got));
  assert.deepEqual(got.slice(2), [14, 15, 16, 17, 18, 19], '나머지는 고른 세션이 든 연속 창');
  assert.deepEqual(tableWindow(rows, 3, 3, 30), [...Array(20).keys()], '다 들어가면 전부');
  // 대기·멈춤이 줄보다 많으면 고른 세션 한 줄과 앞의 것부터.
  const busy = Array.from({ length: 10 }, (_, i) => ({ s: i < 6 ? waiting(`w${i}`) : mk(`n${i}`) }));
  assert.deepEqual(tableWindow(busy, 9, 9, 3), [0, 1, 9]);
});

test('80x24 에서 세션이 넘쳐도 위로 밀린 대기·멈춤 세션 행은 보이고, 보인 행 + 가려진 수 = 전체', () => {
  const list = [waiting('w1'), stopped('s1'), stopped('s2'), ...Array.from({ length: 27 }, (_, i) => mk(`n${String(i).padStart(2, '0')}`))];
  for (const [W, H] of [[80, 24], [120, 30], [140, 40]]) {
    const lines = screen(list, W, H);
    const tag = `${W}x${H}`;
    assert.equal(lines.length, H, `${tag} 높이`);
    assert.ok(lines.every((l) => width(l) <= W), `${tag} 폭`);
    const rows = lines.filter((l) => / claude .*세션-/.test(l));
    for (const id of ['w1', 's1', 's2', 'n26']) assert.ok(rows.some((l) => l.includes(`세션-${id}`)), `${tag} ${id} 보임`);
    const more = lines.map((l) => l.match(/… \+(\d+) 세션(.*)/)).find(Boolean);
    assert.ok(more, `${tag} 가려진 세션 줄`);
    assert.equal(rows.length + Number(more[1]), list.length, `${tag} 행 수`);
    assert.doesNotMatch(more[2], /대기|멈춤/, `${tag} 가려진 대기·멈춤 없음`);
  }
});

test('대기·멈춤이 표 줄보다 많으면 가려진 수를 (대기 N · 멈춤 M) 괄호 하나로, 0 인 항목은 빼고 센다', () => {
  const list = [...Array.from({ length: 6 }, (_, i) => waiting(`w${i}`)), stopped('s1'), stopped('s2'), ...Array.from({ length: 8 }, (_, i) => mk(`n${i}`))];
  const text = screen(list, 80, 12).join('\n');
  assert.match(text, /… \+\d+ 세션 \(대기 \d+ · 멈춤 2\) {2}↑↓ 로 이동/);
  const onlyWaiting = [...Array.from({ length: 8 }, (_, i) => waiting(`w${i}`)), ...Array.from({ length: 4 }, (_, i) => mk(`n${i}`))];
  const t2 = screen(onlyWaiting, 80, 12).join('\n');
  assert.match(t2, /… \+\d+ 세션 \(대기 \d+\) {2}↑↓ 로 이동/);
  assert.doesNotMatch(t2, /멈춤 0/);
});

test('좁은 배치의 미리보기 두 줄: 키 줄 바로 위, 이름·폴더·브랜치와 요약. 요청 글은 --show-requests 때만', () => {
  const list = [mk('a', { files: [{ path: '/w/a/x' }, { path: '/w/a/y' }] }), waiting('b', { waitDetail: '비밀 요청 내용' })];
  const a = screen(list, 80, 24, { selectedId: 'a' });
  assert.match(a[21], /^── 세션-a · \/w\/a · main ─+ ⏎ 상세 ─$/);
  assert.match(a[22], /다음 지시 대기 · \$1\.00 · ctx 10% · 파일 2/);
  assert.ok(!a.some((l) => l.startsWith('╭')), '상세 패널은 접혀 있다');
  const b = screen(list, 80, 24, { selectedId: 'b' });
  assert.match(b[22], /◆/);
  assert.ok(!b.join('\n').includes('비밀 요청'), '요청 본문은 옵션 없이 보이지 않는다');
  const shown = screen(list, 80, 24, { selectedId: 'b', showRequests: true });
  assert.match(shown[22], /비밀 요청 내용/);
  // 보통 배치와 최소 배치에는 미리보기가 없다.
  assert.ok(!screen(list, 140, 40, { selectedId: 'a' }).some((l) => /⏎ 상세 ─$/.test(l)));
  assert.ok(!screen(list, 50, 24, { selectedId: 'a' }).some((l) => /⏎ 상세 ─$/.test(l)));
});

test('원본을 보다 화면이 줄면 Esc 는 지금 배치를 따른다: 최소는 표로, 좁음은 패널을 열고 아티팩트 목록으로', () => {
  const art = { id: 'x1', title: '보고서', url: 'https://claude.ai/x', updatedAt: at };
  const act = { notice() {}, quit() {}, refresh() {}, move() {}, next() {}, loadArtifact: () => ({ kind: 'none' }) };
  const start = () => {
    const view = { data: { sessions: [mk('a', { artifacts: [art] })] }, selectedId: 'a', showDetail: 'auto', detailBy: { narrow: null, normal: null }, filter: '', focus: null, cols: 140, rows: 40 };
    onKey(view, 'v', act);
    onKey(view, KEY.enter, act);
    assert.equal(view.focus, 'artifact');
    return view;
  };
  const small = start();
  Object.assign(small, { cols: 50, rows: 20 });
  onKey(small, KEY.esc, act);
  assert.deepEqual([small.focus, small.artDoc], [null, null], '최소: 그려지지 않는 목록에 남지 않는다');
  const narrow = start();
  Object.assign(narrow, { cols: 80, rows: 24 });
  onKey(narrow, KEY.esc, act);
  assert.deepEqual([narrow.focus, viewDetailOpen(narrow)], ['artifacts', true], '좁음: 목록이 보이게 패널을 연다');
  const lines = render({ ...narrow, data: { ...narrow.data, usage: null, errors: [], at }, frame: 0, pins: [] }, 80, 24).map(strip);
  assert.ok(lines.some((l) => l.includes('보고서')), '목록이 화면에 있다');
});

test('최소 배치의 키 줄에는 상세로 들어가는 안내(⏎ d f)가 없다', () => {
  const foot = (W, H) => screen([mk('a', { files: [{ path: '/w/a/x' }] }), mk('b')], W, H, { selectedId: 'a' }).at(-1);
  assert.match(foot(80, 24), / d {2}칸 열기/);
  // 좁은 배치는 미리보기 가로줄에 ⏎ 상세가 있어 키 줄에는 두지 않는다. 보통 배치는 키 줄에 둔다 (#374).
  assert.doesNotMatch(foot(80, 24), /⏎ {2}상세/);
  assert.match(foot(140, 40), /⏎ {2}상세/);
  for (const [W, H] of [[50, 24], [140, 11]]) {
    assert.doesNotMatch(foot(W, H), / d {2}상세/, `${W}x${H}`);
    assert.doesNotMatch(foot(W, H), /⏎|f {2}파일/, `${W}x${H}`);
  }
});
