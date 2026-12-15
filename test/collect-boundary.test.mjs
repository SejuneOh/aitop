// 수집과 화면의 경계 (#394): collect() 결과는 평범한 데이터(객체·배열·숫자·문자열·불리언·null)이고,
// 그 결과를 structuredClone 으로 복사해 그려도 같은 화면이 나온다. 그리기는 수집 결과를 바꾸지 않는다.
// 가짜 Claude 홈(fixture.mjs)만 읽는다. 실제 사용자 폴더는 보지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utimesSync } from 'node:fs';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';

const fx = makeClaudeHome();
// 수집과 그리기에 같은 시각을 넘긴다 (Date.now 를 바꿔치기하지 않는다).
const AT = Date.now();

const { collect, _setWallClock } = await import('../src/collect.mjs');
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
  // 기간 보기(#392)용 usage.books 도 이 검사에 든다.
  assert.ok(data.usage.books.length >= 1, 'usage.books 가 있다');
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

// now 를 주지 않으면 data.at 은 예전처럼 수집을 마친 시각이다. 읽은 기록의 마지막 시각보다 앞서지 않는다
// (캐시가 빈 첫 --once --json 에서 at 이 세션의 lastActivityAt 보다 앞서지 않게).
// 벽시계는 고정 시각으로 바꿔 낀다. WSL2 처럼 부하 중에 벽시계가 뒤로 수십 ms 물러나면 먼저 쓴 파일의 mtime 이
// 나중에 읽은 Date.now 보다 커져 흔들렸다 (#429). 수집 중에 기록이 쓰인 것처럼 mtime 을 시작 시각 뒤로 둔다.
test('now 를 주지 않으면 data.at 은 수집을 마친 시각이라 읽은 기록 시각보다 앞서지 않는다', () => {
  const path = fx.transcript('aaaaaaaa-1', [user('작업 시작')]);
  fx.append(path, [assistant('m9', [{ type: 'text', text: '끝' }], usage(1, 1))]);
  // utimes 는 초 단위 소수라 ms 가 어긋날 수 있다. 시각을 초에 맞춘다.
  const T = Math.floor(AT / 1000) * 1000 + 60_000;
  utimesSync(path, (T + 5_000) / 1000, (T + 5_000) / 1000);
  // 첫 호출(수집 시작)은 T, 그 뒤(수집 끝)는 T + 10초.
  let reads = 0;
  const prev = _setWallClock(() => (reads++ ? T + 10_000 : T));
  let data;
  try {
    data = collect({ showEnded: true });
  } finally {
    _setWallClock(prev);
  }
  assert.equal(reads, 2, '시작과 끝에 한 번씩 읽는다');
  assert.equal(data.at, T + 10_000, '수집을 마친 시각');
  const latest = Math.max(...data.sessions.flatMap((s) => [s.updatedAt ?? 0, ...(s.members ?? []).map((m) => m.lastActivityAt ?? 0), ...(s.events ?? []).map((e) => e.at ?? 0)]));
  assert.equal(latest, T + 5_000, '수집 중에 쓰인 기록 시각');
  assert.ok(data.at >= latest, `at ${data.at} >= 기록 ${latest}`);
  assert.equal(collect({ showEnded: true, now: AT }).at, AT, 'now 를 주면 그 값');
});
