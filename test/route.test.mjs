// 화면 경로 스택 (#453): push·pop·replace·top 순수 함수와, 지금 화면 상태(view)에서 만든 경로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT, pop, push, replace, routeOf, screenOf, top } from '../src/ui/route.mjs';
import { helpContext } from '../src/help.mjs';

const names = (stack) => stack.map((r) => r.name);

test('push: 위에 하나 쌓고 원래 스택은 그대로 둔다', () => {
  const a = [ROOT];
  const b = push(a, { name: 'detail', id: 's1' });
  assert.deepEqual(names(b), ['dashboard', 'detail']);
  assert.deepEqual(names(a), ['dashboard']);
  assert.notEqual(a, b);
});

test('pop: 맨 위를 빼고, 대시보드만 남았으면 그대로', () => {
  const s = push(push([ROOT], { name: 'detail', id: 's1' }), { name: 'files', id: 's1' });
  assert.deepEqual(names(pop(s)), ['dashboard', 'detail']);
  assert.deepEqual(names(pop(pop(s))), ['dashboard']);
  const root = [ROOT];
  assert.equal(pop(root), root);
  assert.deepEqual(names(s), ['dashboard', 'detail', 'files']);
});

test('replace: 맨 위만 바꾸고 아래는 그대로, 원래 스택은 그대로', () => {
  const s = push([ROOT], { name: 'files', id: 's1' });
  const r = replace(s, { name: 'artifacts', id: 's1' });
  assert.deepEqual(names(r), ['dashboard', 'artifacts']);
  assert.deepEqual(names(s), ['dashboard', 'files']);
  assert.deepEqual(names(replace([], ROOT)), ['dashboard']);
});

test('top: 맨 위 경로, 비었으면 대시보드', () => {
  assert.equal(top([ROOT, { name: 'help' }]).name, 'help');
  assert.equal(top([]), ROOT);
});

test('routeOf: 상세 깊이(focus)는 대시보드 위에 단계로 쌓인다', () => {
  const v = { selectedId: 's1', filePath: 'a.js', artifactId: 'x' };
  assert.deepEqual(names(routeOf({ ...v, focus: null })), ['dashboard']);
  assert.deepEqual(names(routeOf({ ...v, focus: 'detail' })), ['dashboard', 'detail']);
  assert.deepEqual(names(routeOf({ ...v, focus: 'files' })), ['dashboard', 'detail', 'files']);
  assert.deepEqual(names(routeOf({ ...v, focus: 'artifacts' })), ['dashboard', 'detail', 'artifacts']);
  assert.deepEqual(routeOf({ ...v, focus: 'diff' }).at(-1), { name: 'diff', id: 's1', path: 'a.js' });
  assert.deepEqual(names(routeOf({ ...v, focus: 'diff' })), ['dashboard', 'detail', 'files', 'diff']);
  assert.deepEqual(routeOf({ ...v, focus: 'artifact' }).at(-1), { name: 'artifact', id: 's1', artifactId: 'x' });
  assert.deepEqual(names(routeOf({ ...v, focus: 'artifact' })), ['dashboard', 'detail', 'artifacts', 'artifact']);
  // 모르는 focus 는 대시보드 (예전 depthOf 0 과 같다).
  assert.deepEqual(names(routeOf({ ...v, focus: 'nope' })), ['dashboard']);
});

test('routeOf: 모니터·기간 보기·도움말은 지금 깊이 위에 덮인다, 도움말이 맨 위', () => {
  assert.deepEqual(names(routeOf({ focus: 'files', monitor: true })), ['dashboard', 'detail', 'files', 'monitor']);
  assert.deepEqual(names(routeOf({ focus: 'detail', period: true, help: true })), ['dashboard', 'detail', 'period', 'help']);
  assert.equal(screenOf({ monitor: true, help: true }), 'help');
  assert.equal(screenOf({ focus: 'diff', period: true }), 'period');
  assert.equal(screenOf({}), 'dashboard');
  // 닫으면(pop) 덮이기 전 자리로 돌아간다.
  assert.deepEqual(names(pop(routeOf({ focus: 'artifacts', monitor: true }))), names(routeOf({ focus: 'artifacts' })));
});

test('helpContext: 도움말 아래 경로를 따른다 (대시보드는 table)', () => {
  assert.equal(helpContext({ help: true }), 'table');
  assert.equal(helpContext({ help: true, focus: 'files' }), 'files');
  assert.equal(helpContext({ help: true, focus: 'diff', monitor: true }), 'monitor');
  assert.equal(helpContext({ help: true, focus: 'diff', period: true }), 'period');
  assert.equal(helpContext({ focus: 'nope' }), 'table');
});

test('routeOf: 메뉴 탭 2~5 (#489) 는 세션 탭의 깊이 대신 section 하나를 쌓는다 (세션 탭 상태는 view 에 남는다)', () => {
  const v = { tabs: true, selectedId: 's1', focus: 'files', filePath: 'a.js' };
  assert.deepEqual(names(routeOf({ ...v, menu: 'sessions' })), ['dashboard', 'detail', 'files']);
  assert.deepEqual(routeOf({ ...v, menu: 'cost' }), [ROOT, { name: 'section', section: 'cost' }]);
  assert.deepEqual(names(routeOf({ ...v, menu: 'progress', monitor: true, help: true })), ['dashboard', 'section', 'monitor', 'help']);
  assert.equal(screenOf({ ...v, menu: 'limits' }), 'section');
  // 메뉴 탭이 없는 화면(--once·픽스처)은 menu 를 보지 않는다. 모르는 탭은 세션 탭.
  assert.deepEqual(names(routeOf({ ...v, tabs: undefined, menu: 'cost' })), ['dashboard', 'detail', 'files']);
  assert.deepEqual(names(routeOf({ ...v, menu: 'nope' })), ['dashboard', 'detail', 'files']);
  assert.equal(helpContext({ ...v, menu: 'resources', help: true }), 'tabs');
});
