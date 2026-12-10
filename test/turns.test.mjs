import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';

const fx = makeClaudeHome();
const { collectClaude } = await import('../src/sources/claude.mjs');
const { ClaudeTracker } = await import('../src/sources/claude-tracker.mjs');
const { createBudget } = await import('../src/tail.mjs');
const { flushCache } = await import('../src/cache.mjs');
const { claudeCost } = await import('../src/pricing.mjs');
const { turnTabs, visibleFiles, turnCosts } = await import('../src/turns.mjs');
const { onKey, KEY } = await import('../src/keys.mjs');
const { render } = await import('../src/ui.mjs');

const t0 = Date.parse('2026-10-30T05:00:00Z');
const ts = (min) => new Date(t0 + min * 60_000).toISOString();
const prompt = (text, min) => ({ ...user(text), timestamp: ts(min) });
const edit = (filePath, min) => ({ ...user([{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }]), timestamp: ts(min), toolUseResult: { filePath, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }] } });
const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');

function session() {
  fx.session({ sessionId: 'tttttttt-1' });
  fx.transcript('tttttttt-1', [
    prompt('로그인 고쳐줘', 0),
    edit('/work/demo/src/login.mjs', 1),
    edit('/work/demo/src/login.mjs', 2),
    prompt('질문만 할게', 5),
    prompt('footer 정리해줘', 10),
    assistant('m1', [{ type: 'tool_use', id: 'ta', name: 'Agent', input: {} }], usage(1, 1)),
    edit('/work/demo/src/ui.mjs', 11),
    edit('/work/demo/package-lock.json', 12),
  ]);
  fx.subagent('tttttttt-1', 'q', { agentType: 'general-purpose', toolUseId: 'ta' }, [prompt('서브에이전트 지시', 11), edit('/work/demo/src/footer.mjs', 13)]);
  return collectClaude({ showEnded: false, budget: createBudget() }).find((s) => s.id === 'tttttttt-1');
}

test('지시마다 시각을 남기고, 이번 지시 탭에는 마지막 지시 뒤에 고친 파일만 보인다', () => {
  const s = session();
  assert.deepEqual(s.turns.map((t) => [t.n, t.text]), [[1, '로그인 고쳐줘'], [2, '질문만 할게'], [3, 'footer 정리해줘']]);
  const tabs = turnTabs(s);
  assert.deepEqual(tabs.map((t) => t.label), ['이번 지시', 'T1', '전체'], '편집이 없는 지시(T2)는 탭이 없다');
  const now = visibleFiles(s, 'now').map((f) => [f.path.split('/').pop(), f.edits]);
  assert.deepEqual(now, [['footer.mjs', 1], ['ui.mjs', 1], ['package-lock.json', 1]], '서브에이전트 편집도 들어가고 lock 파일은 끝');
  assert.deepEqual(visibleFiles(s, 1).map((f) => [f.path.split('/').pop(), f.edits]), [['login.mjs', 2]]);
  assert.equal(visibleFiles(s, 'all').length, 4);
});

test('목록에서 ←/→ 로 탭을 바꾸고, 바꾼 탭의 첫 파일을 고른다', () => {
  const s = session();
  const view = { data: { sessions: [s] }, selectedId: s.id, showDetail: true, focus: null, tab: 'now', filePath: null };
  const act = { quit() {}, refresh() {}, move() {}, next() {}, keepVisible() {} };
  const press = (...keys) => keys.forEach((k) => onKey(view, k, act));
  press('f');
  assert.equal(view.filePath, '/work/demo/src/footer.mjs');
  press(KEY.right);
  assert.deepEqual([view.tab, view.filePath, view.focus], [1, '/work/demo/src/login.mjs', 'files']);
  press(KEY.right, KEY.right);
  assert.equal(view.tab, 'all', '끝에서 멈춘다');
  press(KEY.left, KEY.left, KEY.left);
  assert.equal(view.tab, 'now');
  press(KEY.enter, KEY.left);
  assert.equal(view.focus, 'diff', 'diff 에서 ← 는 아무 일 없다 (#378)');
  press(KEY.esc);
  assert.equal(view.focus, 'files', '뒤로는 Esc');
});

test('이번 지시에 고친 파일이 없으면 한 줄로 접고, 목록에 들어가면 안내와 다른 지시로 가는 길이 보인다', () => {
  const s = session();
  s.turns = [...s.turns, { n: 4, at: t0 + 20 * 60_000, text: '테스트 돌려줘' }];
  const view = { data: { sessions: [s], usage: null, errors: [], at: Date.now() }, selectedId: s.id, showDetail: true, frame: 0, focus: null, tab: 'now', filePath: null };
  const out = render(view, 120, 30).map(strip).join('\n');
  assert.match(out, /변경 파일 · 이번 지시 0개/);
  assert.doesNotMatch(out, /편집 기록 · Bash 제외/);
  const act = { quit() {}, refresh() {}, move() {}, next() {}, keepVisible() {} };
  onKey(view, 'f', act);
  assert.deepEqual([view.focus, view.filePath], ['files', null]);
  const opened = render(view, 120, 30).map(strip).join('\n');
  assert.match(opened, /"테스트 돌려줘"/);
  assert.match(opened, /· 이 지시에서는 고친 파일 없음/);
  onKey(view, KEY.enter, act);
  assert.equal(view.focus, 'files', '고를 파일이 없으면 diff 를 열지 않는다');
  onKey(view, KEY.right, act);
  assert.equal(view.tab, 3);
  assert.equal(view.filePath, '/work/demo/src/footer.mjs');
});

// ── 지시별 비용 (#403) ──
const reply = (id, u, min, model) => ({ ...assistant(id, [{ type: 'text', text: 'ok' }], u, model), timestamp: ts(min) });
const price = (u, model = 'claude-opus-5-5') => claudeCost(model, u);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} != ${b}`);
const sum = (tc) => tc.turns.reduce((a, x) => a + x.cost, tc.before);
const U1 = usage(1000, 200);
const U2 = usage(3000, 500, 20_000);
const U3 = usage(500, 100);
const US = usage(2000, 800, 1000, 500);

function costSession(id, rows, sub = null) {
  fx.session({ sessionId: id });
  fx.transcript(id, rows);
  if (sub) fx.subagent(id, 'c1', { agentType: 'Explore', toolUseId: 'ta' }, sub);
  return collectClaude({ showEnded: false, budget: createBudget() }).find((s) => s.id === id);
}

test('지시별 비용: 합이 세션 비용과 같고, 서브에이전트는 부른 지시(T3)에, 같은 message.id 는 한 번만 센다', () => {
  const s = costSession(
    'cost0001-a',
    [
      prompt('첫 지시', 0),
      reply('a1', U1, 1),
      prompt('둘째 지시', 5),
      reply('a2', U2, 6),
      // 같은 message.id 가 블록마다 다시 나와도 한 번만 센다.
      reply('a2', U2, 6),
      prompt('셋째 지시', 10),
      { ...assistant('a3', [{ type: 'tool_use', id: 'ta', name: 'Agent', input: {} }], U3), timestamp: ts(11) },
      prompt('넷째 지시', 20),
      reply('a4', U1, 21),
    ],
    [{ ...user('서브 지시'), timestamp: ts(12) }, { ...assistant('s1', [{ type: 'text', text: 'done' }], US), timestamp: ts(13) }],
  );
  const tc = turnCosts(s);
  assert.ok(tc);
  near(sum(tc), s.cost, '합 = 세션 비용');
  assert.equal(tc.before, 0);
  assert.deepEqual(tc.turns.map((x) => x.n), [1, 2, 3, 4]);
  near(tc.turns[0].cost, price(U1).total);
  near(tc.turns[1].cost, price(U2).total, '반복된 a2 는 한 번');
  near(tc.turns[2].cost, price(U3).total + price(US).total, '서브에이전트는 T3');
  near(tc.turns[3].cost, price(U1).total);
  // 캐시 제외 보기도 같은 규칙으로 나눈다.
  const net = turnCosts(s, 'net');
  near(sum(net), s.costNoCache);
  near(net.turns[2].cost, price(U3).noCache + price(US).noCache);
  assert.equal(turnCosts(s), tc, '같은 세션이면 다시 계산하지 않는다');
});

test('지시별 비용: 지시 하나, 비용 0, 가격표에 없는 모델', () => {
  const one = costSession('cost0002-a', [prompt('하나뿐', 0), reply('b1', U2, 1)]);
  const t1 = turnCosts(one);
  assert.equal(t1.turns.length, 1);
  near(t1.turns[0].cost, one.cost);
  assert.equal(t1.before, 0);

  const zero = costSession('cost0003-a', [prompt('질문', 0), prompt('또 질문', 3)]);
  assert.deepEqual(turnCosts(zero), { before: 0, turns: [{ n: 1, at: t0, cost: 0 }, { n: 2, at: t0 + 3 * 60_000, cost: 0 }] });

  const odd = costSession('cost0004-a', [prompt('알 수 없는 모델', 0), reply('c1', U1, 1, 'mystery-model-9'), prompt('아는 모델', 5), reply('c2', U1, 6)]);
  assert.equal(odd.costUnknown, true);
  const t3 = turnCosts(odd);
  near(t3.turns[0].cost, 0, '가격을 모르는 몫은 0 으로 센다 (세션 비용과 같은 규칙)');
  near(t3.turns[1].cost, price(U1).total);
  near(sum(t3), odd.cost);
});

test('지시별 비용: 첫 지시보다 앞선 비용·서브에이전트는 before 에 들어가고, c 가 없는 지시가 있으면 null', () => {
  const s = costSession(
    'cost0005-a',
    [reply('d0', U2, 0), { ...assistant('d1', [{ type: 'tool_use', id: 'ta', name: 'Agent', input: {} }], U3), timestamp: ts(1) }, prompt('이제 지시', 10), reply('d2', U1, 11)],
    [{ ...user('먼저 돈 서브'), timestamp: ts(2) }, { ...assistant('s9', [{ type: 'text', text: 'x' }], US), timestamp: ts(3) }],
  );
  const tc = turnCosts(s);
  near(tc.before, price(U2).total + price(U3).total + price(US).total);
  near(tc.turns[0].cost, price(U1).total);
  near(sum(tc), s.cost);

  assert.equal(turnCosts({ ...s, turns: s.turns.map(({ c, ...rest }) => rest) }), null, 'c 가 없는 지시');
  assert.equal(turnCosts({ ...s, turnCost: null }), null, '재료가 없다');
  assert.equal(turnCosts({ ...s, cost: null }), null, '세션 비용을 모른다');
  assert.equal(turnCosts({ ...s, cost: s.cost + 1 }), null, '나눈 합이 세션 비용과 다르면 보이지 않는다');
  assert.equal(turnCosts({ ...s, turns: [] }), null);
});

test('지시별 비용: 캐시에서 이어 읽어도 처음부터 읽은 것과 같다', () => {
  const p = fx.transcript('cost0006-a', [prompt('캐시 전 지시', 0), reply('e1', U1, 1), prompt('둘째', 5), reply('e2', U2, 6)]);
  const a = new ClaudeTracker(p);
  a.update(createBudget());
  flushCache();
  fx.append(p, [reply('e2', U2, 6), prompt('캐시 뒤 지시', 10), reply('e3', U3, 11)]);
  const b = new ClaudeTracker(p);
  assert.equal(b.turns.length, 2, '캐시에서 지시(c 포함)를 되살린다');
  assert.ok(b.turns.every((t) => Number.isFinite(t.c) && Number.isFinite(t.cn)));
  b.update(createBudget());
  const copy = p.replace(/\.jsonl$/, '-copy.jsonl');
  copyFileSync(p, copy);
  const fresh = new ClaudeTracker(copy);
  fresh.update(createBudget());
  assert.deepEqual(b.turns.map((t) => [t.n, t.c, t.cn]), fresh.turns.map((t) => [t.n, t.c, t.cn]));
  near(b.cost, fresh.cost);
  near(b.turns[2].c, price(U1).total + price(U2).total);
});

test('지시별 비용: 지시가 50개를 넘으면 밀려난 지시의 비용은 before 에 들어가고 합은 그대로다', () => {
  const rows = [];
  for (let i = 0; i < 55; i++) rows.push(prompt(`지시 ${i + 1}`, i * 2), reply(`m${i}`, i % 2 ? U1 : U3, i * 2 + 1));
  const s = costSession('cost0007-a', rows);
  assert.equal(s.turns.length, 50);
  assert.equal(s.turns[0].n, 6);
  const tc = turnCosts(s);
  near(tc.before, 3 * price(U3).total + 2 * price(U1).total, '밀려난 지시 1~5');
  near(sum(tc), s.cost);
  near(tc.turns.at(-1).cost, price(U3).total);
});
