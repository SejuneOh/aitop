// #462: 7일 장부를 화면 갱신 밖에서 나눠 읽는다. 나눠 읽어도 한 번에 읽은 것과 합계가 같고, 갱신(collect)은 장부를 읽지 않는다.
// 실제 사용자 기록은 읽지 않는다 (가짜 Claude·Codex·agy 폴더).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { makeClaudeHome, assistant, usage } from './fixture.mjs';
import * as agyFx from './agy-fixture.mjs';
import { loadSqlite } from '../src/sqlite.mjs';

const fx = makeClaudeHome();
const base = dirname(fx.home);
const AGY = join(base, 'agy');
process.env.AITOP_AGY_HOME = AGY;
process.env.CODEX_HOME = join(base, 'codex');
mkdirSync(join(AGY, 'conversations'), { recursive: true });

const { collectLedger, stepLedger, _test: ledgerTest } = await import('../src/sources/claude-ledger.mjs');
const { collectAgyLedger, _test: agyTest } = await import('../src/sources/agy-ledger.mjs');
const { _test: codexTest } = await import('../src/sources/codex-ledger.mjs');
const { createBudget } = await import('../src/tail.mjs');
const { collect } = await import('../src/collect.mjs');
const { createLedgerRunner } = await import('../src/ledger-run.mjs');

const sqlite = loadSqlite();
const NOW = Date.now();
const HOUR = 3600_000;

// Claude 기록 여러 개 (날짜·모델이 섞이고, 같은 응답이 여러 줄로 반복된다). 한 기록은 길어서 바이트 한도에 여러 번 걸린다.
for (let f = 0; f < 6; f++) {
  const rows = [];
  for (let i = 0; i < (f === 0 ? 80 : 6); i++) {
    const at = NOW - ((f * 7 + i) % 60) * HOUR - i * 1000;
    const u = usage(1000 + i * 17 + f, 300 + i * 5, 5000 * (i % 3), 200 * (f % 2));
    const model = i % 2 ? 'claude-opus-5-5' : 'claude-sonnet-4-5';
    const row = { ...assistant(`f${f}-m${i}`, [{ type: 'text', text: 'ok'.repeat(20) }], u, model), timestamp: new Date(at).toISOString() };
    rows.push(row);
    // 같은 응답의 뒷줄 (출력이 늘어남).
    if (i % 4 === 0) rows.push({ ...row, message: { ...row.message, usage: { ...u, output_tokens: u.output_tokens + 50 } } });
  }
  fx.transcript(`sess-${f}`, rows, f < 3 ? '-work-a' : '-work-b');
}

// Codex 기록 하나.
{
  const d = new Date(NOW);
  const dir = join(process.env.CODEX_HOME, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const count = (at, input, output) => ({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: 0, output_tokens: output, total_tokens: input + output } } } });
  const rows = [{ type: 'session_meta', payload: { id: 'c1', cwd: '/w' } }, { type: 'turn_context', payload: { model: 'gpt-5.1-codex', cwd: '/w' } }, count(NOW - 2 * HOUR, 10_000, 500), count(NOW - HOUR, 30_000, 900)];
  writeFileSync(join(dir, 'rollout-c1.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

// agy CLI 대화 여러 개 (node:sqlite 가 있을 때만).
if (sqlite) {
  for (let c = 0; c < 5; c++) {
    agyFx.makeSteps(AGY, `agy-${c}`, [agyFx.prompt('a', NOW - (c + 1) * HOUR), agyFx.reply('b', null, NOW - c * HOUR)]);
    agyFx.makeConversation(AGY, `agy-${c}`, [
      { model: 'gemini-3.5-flash-lite', input: 1000 * (c + 1), output: 100, cacheRead: 50, step: 0 },
      { model: 'gemini-3.5-flash-lite', input: 10, output: 2000 + c, step: 1 },
    ]);
  }
}

// 다시 켠 것처럼 메모리를 비운다 (캐시는 저장하지 않으므로 매번 처음부터 읽는다).
const fresh = () => {
  ledgerTest.resetStep();
  ledgerTest.resetFold();
  agyTest.reset();
  codexTest.reset();
};

// 화면·--json 이 쓰는 값만 견준다.
const pick = (u) => ({ today: u.today, week: u.week, days7: u.days7, lastHour: u.lastHour, lastHourBins: u.lastHourBins, recentToday: u.recentToday, hourly: u.hourly, books: u.books, loading: u.loading });

beforeEach(fresh);

test('stepLedger: 아주 작은 한도로 여러 번에 나눠 읽어도 한 번에 읽은 것(collectLedger)과 합계가 같다', () => {
  const whole = collectLedger({ budget: createBudget(), now: NOW, fold: false });
  assert.ok(whole.week.tokens > 0 && whole.today.cost > 0);
  if (sqlite) assert.ok(whole.books.some((b) => b.tool === 'agy'), 'agy 장부가 들어 있다');
  assert.ok(whole.books.some((b) => b.tool === 'codex'), 'Codex 장부가 들어 있다');

  fresh();
  // 시간 한도 0ms: 한 번에 기록 하나씩. 바이트 한도 2KB: 긴 기록은 여러 번에 나눠 읽는다.
  let r;
  let steps = 0;
  do {
    r = stepLedger({ budget: createBudget(2048, 0), now: NOW, fold: false });
    steps++;
    assert.ok(steps < 500, '한 바퀴가 끝난다');
  } while (!r.done);
  assert.ok(steps > 6, `여러 번에 나눠 읽었다 (${steps}번)`);
  assert.deepEqual(pick(r.usage), pick(whole));

  // 다음 바퀴(새로 읽을 것 없음)도 같은 값이다.
  do r = stepLedger({ budget: createBudget(2048, 0), now: NOW, fold: false });
  while (!r.done);
  assert.deepEqual(pick(r.usage), pick(whole));
});

test('stepLedger: 바퀴 도중의 값은 덜 읽은 동안 집계 중(loading)이고, 한 바퀴를 마치면 끝난다', () => {
  // 바이트 한도를 작게 줘 첫 조각에서 긴 기록을 다 읽지 못하게 한다.
  const first = stepLedger({ budget: createBudget(64, 0), now: NOW, fold: false });
  assert.equal(first.done, false);
  let r = first;
  while (!r.done) r = stepLedger({ budget: createBudget(), now: NOW, fold: false });
  assert.equal(r.usage.loading, null, '다 읽으면 집계 중이 아니다');
});

test('stepLedger: 목록을 다시 만들 때 Claude 폴더 훑기를 여러 번에 나눠도 합계가 같다', () => {
  const whole = collectLedger({ budget: createBudget(), now: NOW, fold: false });
  fresh();
  let r;
  do r = stepLedger({ budget: createBudget(Infinity, 0), now: NOW, fold: false });
  while (!r.done);
  ledgerTest.relist();
  // 첫 조각은 폴더 하나만 훑고 지난 값을 낸다.
  r = stepLedger({ budget: createBudget(Infinity, 0), now: NOW, fold: false });
  assert.equal(r.done, false);
  assert.deepEqual(pick(r.usage), pick(whole), '훑는 동안은 지난 값');
  let steps = 1;
  do {
    r = stepLedger({ budget: createBudget(Infinity, 0), now: NOW, fold: false });
    steps++;
  } while (!r.done && steps < 200);
  assert.ok(r.done && steps > 3, `여러 번에 나눠 훑었다 (${steps})`);
  assert.deepEqual(pick(r.usage), pick(whole));
});

test('stepLedger: 바퀴 도중에 agy 목록을 다시 만들어도(나눠 stat) 합계가 같다', { skip: !sqlite && 'node:sqlite 없음' }, () => {
  const whole = collectLedger({ budget: createBudget(), now: NOW, fold: false });
  fresh();
  let r;
  do r = stepLedger({ budget: createBudget(Infinity, 0), now: NOW, fold: false });
  while (!r.done);
  // 목록 재사용 시간이 지난 것처럼 한다. 다음 바퀴의 agy 목록은 CLI 기록 stat 을 여러 번에 나눠 하고, 그동안 지난 목록을 쓴다.
  agyTest.relist();
  let steps = 0;
  do {
    r = stepLedger({ budget: createBudget(Infinity, 0), now: NOW, fold: false });
    steps++;
  } while (!r.done && steps < 200);
  assert.ok(r.done);
  assert.deepEqual(pick(r.usage), pick(whole));
});

test('collectAgyLedger split: 목록을 부를 때마다 새로 만들어도(미룬 앱 기록 등) CLI 확인이 멈춘 곳부터 이어 가 한 바퀴를 마친다', { skip: !sqlite && 'node:sqlite 없음' }, () => {
  collectAgyLedger({ budget: createBudget(), now: NOW, split: true });
  let done = false;
  let calls = 0;
  while (!done && calls < 20) {
    // 목록 재사용 시간이 늘 지난 것처럼 (listed.at = 0). 부를 때마다 새 목록 배열이 온다.
    agyTest.relist();
    done = collectAgyLedger({ budget: createBudget(Infinity, 0), now: NOW, split: true }).cliDone;
    calls++;
  }
  assert.ok(done, `한 바퀴를 마친다 (${calls}번)`);
  assert.ok(calls >= 5, `기록마다 나눠 봤다 (${calls})`);
});

test('collect: ledger 를 주면 장부를 읽지 않고 그 값을 쓰며, 장부 한도는 more 에 들지 않는다', () => {
  const marker = { today: { tokens: 1, cost: 0, costNoCache: 0, unknown: false }, loading: 0.5 };
  let calls = 0;
  const data = collect({ budgetBytes: 1, budgetMs: 1, prof: true, ledger: () => (calls++, marker) });
  assert.equal(data.usage, marker);
  assert.equal(calls, 1);
  assert.equal(data.prof.budgets.usage, undefined, '갱신 안에서 장부 한도를 만들지 않았다');
  assert.equal(data.more, data.sessionsMore);
});

test('createLedgerRunner: 조각은 타이머로만 돌고, 바퀴 도중이면 짧게, 마치면 길게 쉰다', () => {
  const timers = [];
  const timer = (fn, ms) => (timers.push({ fn, ms }), timers.length);
  const results = [{ usage: { v: 1 }, done: false }, { usage: { v: 2 }, done: true }];
  let n = 0;
  const run = createLedgerRunner({ step: () => results[n++], timer, clear: () => {}, idleMs: 1000, gapMs: 15 });
  // 갱신이 마지막 값을 읽는 것만으로는 조각이 돌지 않는다.
  for (let i = 0; i < 5; i++) collect({ ledger: () => run.usage });
  assert.equal(n, 0);
  run.start(0);
  assert.equal(timers.length, 1);
  timers.shift().fn();
  assert.deepEqual(run.usage, { v: 1 });
  assert.equal(run.busy, true);
  assert.equal(timers[0].ms, 15, '바퀴 도중이면 짧게 쉰다');
  timers.shift().fn();
  assert.deepEqual(run.usage, { v: 2 });
  assert.equal(run.busy, false);
  assert.equal(timers[0].ms, 1000, '바퀴를 마치면 길게 쉰다');
  run.stop();
  timers.shift().fn();
  assert.equal(n, 2, '멈춘 뒤에는 돌지 않는다');
});

test('createLedgerRunner: 조각이 실패하면 지난 값을 두고 오류를 남기며, 바로 되풀이하지 않는다', () => {
  const timers = [];
  let n = 0;
  const run = createLedgerRunner({
    step: () => {
      if (n++) throw new Error('boom');
      return { usage: { v: 1 }, done: false };
    },
    timer: (fn, ms) => timers.push({ fn, ms }),
    clear: () => {},
  });
  run.start(0);
  timers.shift().fn();
  timers.shift().fn();
  assert.deepEqual(run.usage, { v: 1 });
  assert.equal(run.error?.message, 'boom');
  assert.equal(timers[0].ms, 1000);
});

test('createLedgerRunner: 실제 장부 조각 하나는 시간 한도 안에서 멈춘다 (한 바퀴를 한 번에 하지 않는다)', () => {
  const run = createLedgerRunner({ sliceMs: 0, timer: () => 0, clear: () => {} });
  const r = run.runOnce();
  assert.equal(r.done, false);
  assert.ok(run.usage, '첫 조각부터 (덜 읽은) 값이 있다');
  let steps = 1;
  while (!run.runOnce().done) steps++;
  assert.ok(steps >= 6, `기록마다 나눠 돈다 (${steps})`);
  assert.equal(run.busy, false);
});
