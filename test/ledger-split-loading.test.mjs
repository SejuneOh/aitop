// #462 리뷰: 나눠 읽는 첫 바퀴에서 아직 다루지 않은 기록도 '집계 중'(loading) 진행률에 든다.
// 캐시 없이 큰 기록(합 약 12MB, 20개)을 작은 한도로 나눠 읽으면, 바퀴를 마치기 전 값은 집계 중이어야 한다 (덜 읽은 합계를 다 읽은 값처럼 보이지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClaudeHome, assistant, usage } from './fixture.mjs';

const fx = makeClaudeHome();
const { stepLedger, _test } = await import('../src/sources/claude-ledger.mjs');
const { createBudget } = await import('../src/tail.mjs');

const NOW = Date.now();
const pad = 'x'.repeat(5000);
for (let f = 0; f < 20; f++) {
  const rows = [];
  for (let i = 0; i < 120; i++) {
    rows.push({ ...assistant(`f${f}-m${i}`, [{ type: 'text', text: pad }], usage(1000, 100)), timestamp: new Date(NOW - i * 60_000).toISOString() });
  }
  fx.transcript(`big-${f}`, rows);
}

test('stepLedger: 첫 바퀴 도중의 값은 집계 중이고, 진행률이 오르며, 바퀴를 마치면 집계 중이 아니다', () => {
  _test.resetStep();
  const seen = [];
  let r;
  let steps = 0;
  do {
    r = stepLedger({ budget: createBudget(1e6, 20), now: NOW, fold: false });
    seen.push(r.usage.loading);
    steps++;
    assert.ok(steps < 200);
  } while (!r.done);
  assert.ok(steps > 5, `여러 번에 나눠 읽었다 (${steps})`);
  const during = seen.slice(0, -1);
  // 앞쪽 조각(남은 바이트가 4MB 넘게 있는 동안)은 모두 집계 중이다.
  assert.ok(during[0] != null && during[0] < 0.2, `첫 조각 진행률 ${during[0]}`);
  const shown = during.filter((x) => x != null);
  assert.ok(shown.length >= 3, `집계 중 조각 수 ${shown.length} / ${during.length}`);
  for (let i = 1; i < shown.length; i++) assert.ok(shown[i] >= shown[i - 1], `진행률이 줄지 않는다 ${shown}`);
  assert.equal(r.usage.loading, null);
});
