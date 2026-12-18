// 시간 단위 비용 계열 (#460): 설정 가격(prices)을 반영하고, 가격 지문(PRICE_TAG)이 바뀌면 다시 센다.
// #460 전의 장부 캐시(시간 칸 없음)는 최근 기록이면 버리고 다시 읽는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClaudeHome, assistant, usage } from './fixture.mjs';

const fx = makeClaudeHome();
const { UsageTracker } = await import('../src/sources/claude-ledger.mjs');
const { setCustomPrices } = await import('../src/pricing.mjs');
const { flushCache, loadCache, markDirty } = await import('../src/cache.mjs');
const { hourStart, hoursMissing, HOUR_KEEP, HOUR_MS } = await import('../src/sources/common.mjs');
const { createBudget } = await import('../src/tail.mjs');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} != ${b}`);
const M = 1e6;
const AT = Date.now() - 20 * 60_000;
const row = (id, model, input, output) => ({ ...assistant(id, [{ type: 'text', text: 'ok' }], usage(input, output), model), timestamp: new Date(AT).toISOString() });
const path = fx.transcript('prices-1', [row('p1', 'my-model', 1 * M, 1 * M), row('p2', 'claude-opus-5-5', 1 * M, 0)]);
const hourOf = (t) => t.hours[hourStart(AT)];

test('설정 prices: 시간 칸 비용이 설정 가격으로 매겨지고, 지문이 바뀌면 캐시를 쓰지 않고 다시 센다', () => {
  try {
    setCustomPrices({ 'my-model': { input: 1, output: 2 }, 'claude-opus-5-5': { input: 3, output: 15 } });
    const a = new UsageTracker(path);
    a.update(createBudget());
    flushCache();
    near(hourOf(a).models['my-model'].cost, 1 + 2, '설정 가격 my-model');
    near(hourOf(a).models['claude-opus-5-5'].cost, 3, '설정 가격 덮어쓰기');
    near(hourOf(a).cost, a.days[Object.keys(a.days)[0]].cost, '칸 = 그날 합계');
    assert.ok(loadCache(path, 'ledger2')?.hours, '캐시에 시간 칸을 남긴다');

    // 같은 지문이면 캐시에서 그대로 불러온다.
    const same = new UsageTracker(path);
    assert.ok(same.tail.offset > 0, '같은 지문은 캐시를 쓴다');
    near(hourOf(same).cost, hourOf(a).cost);

    // 단가가 바뀌면 지문(캐시 폴더)이 바뀌어 처음부터 다시 센다.
    setCustomPrices({ 'my-model': { input: 10, output: 20 }, 'claude-opus-5-5': { input: 3, output: 15 } });
    const b = new UsageTracker(path);
    assert.equal(b.tail.offset, 0, '지문이 바뀌면 캐시를 쓰지 않는다');
    b.update(createBudget());
    near(hourOf(b).models['my-model'].cost, 10 + 20, '새 단가로 다시 센다');
    assert.equal(hourOf(b).unknown, false);
  } finally {
    setCustomPrices(null);
  }
});

test('설정 prices 가 없으면 모르는 모델은 unknown 으로 남고 비용 0', () => {
  const t = new UsageTracker(fx.transcript('prices-2', [row('q1', 'my-model', 1 * M, 1 * M)]));
  t.update(createBudget());
  assert.equal(hourOf(t).cost, 0);
  assert.equal(hourOf(t).unknown, true);
  assert.equal(hourOf(t).models['my-model'].unknown, true);
});

test('#460 전 캐시(시간 칸 없음): 최근 48시간 안에 바뀐 기록은 버리고 다시 읽고, 오래된 기록은 그대로 쓴다', () => {
  const p = fx.transcript('legacy-1', [row('l1', 'claude-opus-5-5', 1 * M, 0)]);
  const t = new UsageTracker(p);
  t.update(createBudget());
  // 시간 칸이 없는 예전 모양으로 캐시를 덮어쓴다.
  markDirty(p, () => ({ ...t.snapshot(), hours: undefined }), 'ledger2');
  flushCache();
  assert.equal(loadCache(p, 'ledger2').hours, undefined);
  const again = new UsageTracker(p);
  assert.equal(again.tail.offset, 0, '최근 기록은 다시 읽는다');
  again.update(createBudget());
  assert.ok(hourOf(again).cost > 0);

  assert.equal(hoursMissing({ offset: 1 }, Date.now() - (HOUR_KEEP + 1) * HOUR_MS), false, '48시간 넘게 안 바뀐 기록은 캐시를 그대로 쓴다');
  assert.equal(hoursMissing({ offset: 1 }, NaN), true, '수정 시각을 모르면 다시 읽는다');
  assert.equal(hoursMissing({ offset: 1, hours: {} }, Date.now()), false);
});
