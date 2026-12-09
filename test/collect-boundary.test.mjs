// 수집과 화면의 경계 (#394): collect() 결과는 평범한 데이터(객체·배열·숫자·문자열·불리언·null)이고,
// 그 결과를 structuredClone 으로 복사해 그려도 같은 화면이 나온다. 그리기는 수집 결과를 바꾸지 않는다.
// 가짜 Claude 홈(fixture.mjs)만 읽는다. 실제 사용자 폴더는 보지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';

const fx = makeClaudeHome();
// 수집과 그리기에 같은 시각을 넘긴다 (Date.now 를 바꿔치기하지 않는다).
const AT = Date.now();

const { collect } = await import('../src/collect.mjs');
const { render } = await import('../src/ui.mjs');
const { toJson } = await import('../src/json.mjs');

fx.session({ sessionId: 'aaaaaaaa-1', name: 'demo', updatedAt: AT });
fx.transcript('aaaaaaaa-1', [user('작업 시작'), assistant('m1', [{ type: 'tool_use', id: 't1', name: 'Agent', input: { subagent_type: 'Explore' } }, { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/work/demo/a.mjs', old_string: 'a', new_string: 'b' } }], usage(10, 5, 100))]);
fx.subagent('aaaaaaaa-1', 'sub1', { agentType: 'Explore', description: '파일 조사', toolUseId: 't1' }, [assistant('s1', [{ type: 'tool_use', id: 'x', name: 'Grep', input: { pattern: 'TODO' } }], usage(1, 2))]);

// 평범한 데이터가 아닌 값의 경로 목록. 같은 객체를 두 번 만나면(공유·순환 참조) 그것도 적는다.
function oddValues(root) {
  const found = [];
  const seen = new WeakMap();
  const walk = (v, path) => {
    const t = typeof v;
    if (t === 'function' || t === 'symbol' || t === 'bigint') return found.push(`${path}: ${t}`);
    if (v === undefined) return found.push(`${path}: undefined`);
    if (!v || t !== 'object') return;
    if (seen.has(v)) return found.push(`${path}: 공유 참조 (= ${seen.get(v)})`);
    seen.set(v, path);
    const proto = Object.getPrototypeOf(v);
    if (!(proto === Object.prototype || proto === null || Array.isArray(v))) return found.push(`${path}: ${proto?.constructor?.name ?? '?'}`);
    for (const k of Object.keys(v)) walk(v[k], `${path}.${k}`);
  };
  walk(root, 'data');
  return found;
}

const viewOf = (data, extra = {}) => ({ data, selectedId: data.sessions[0]?.id ?? null, showDetail: 'auto', detailBy: { narrow: null, normal: null }, showEnded: true, frame: 0, filter: '', tab: 'now', costMode: 'api', sort: 'default', group: 'none', pins: [], ready: true, budgetDay: 10, ...extra });
const SCREENS = [
  ['표', {}, 140, 30],
  ['상세', { showDetail: true }, 140, 44],
  ['파일 탭', { showDetail: true, tab: 'files' }, 140, 44],
  ['좁은 화면', {}, 70, 20],
];

test('collect 결과는 평범한 데이터라 structuredClone 이 된다', () => {
  const data = collect({ showEnded: true, now: AT });
  assert.ok(data.sessions.length >= 1, '가짜 홈의 세션이 보인다');
  assert.deepEqual(oddValues(data), []);
  assert.deepEqual(structuredClone(data), data);
});

test('collect 결과를 복사해 그려도 같은 화면이 나오고, 그리기는 수집 결과를 바꾸지 않는다', () => {
  const data = collect({ showEnded: true, now: AT });
  const before = JSON.stringify(data);
  for (const [name, extra, W, H] of SCREENS) {
    const a = render(viewOf(data, extra), W, H, AT);
    const b = render(viewOf(structuredClone(data), extra), W, H, AT);
    assert.deepEqual(b, a, name);
    assert.ok(a.join('\n').includes('demo'), `${name}: 세션이 화면에 보인다`);
  }
  assert.equal(JSON.stringify(data), before);
});

// 화면 상태(확인 전 표시 view.unseen, 도구 점검 view.tools)는 수집 결과 밖에 두고 그릴 때 덧씌운다.
// 예전처럼 수집 결과에 직접 섞은 화면과 같아야 한다.
test('화면 상태는 view 에 따로 두고 그릴 때 덧씌운다 (수집 결과는 그대로)', () => {
  const data = collect({ showEnded: true, now: AT });
  const id = data.sessions[0].id;
  const tools = { tools: { claude: { tool: 'claude', state: 'ok', path: '~/.claude', records: 1, lastAt: AT, running: 1 } } };
  const before = JSON.stringify(data);
  const mixed = { ...data, tools, sessions: data.sessions.map((s) => (s.id === id ? { ...s, unseen: true, phase: { kind: 'unseen' } } : s)) };
  for (const [name, extra, W, H] of SCREENS) {
    const apart = render(viewOf(structuredClone(data), { ...extra, selectedId: null, unseen: new Set([id]), tools }), W, H, AT);
    assert.deepEqual(apart, render(viewOf(mixed, { ...extra, selectedId: null }), W, H, AT), name);
  }
  assert.ok(render(viewOf(data, { selectedId: null, unseen: new Set([id]), tools }), 140, 30, AT).join('\n').includes('●'), '확인 전 표시가 보인다');
  assert.equal(JSON.stringify(data), before, '수집 결과에 unseen·tools 가 섞이지 않는다');
  assert.deepEqual(toJson(data, null, { tools }).tools, toJson({ ...data, tools }).tools, '--json 은 도구 점검을 인자로 받는다');
});
