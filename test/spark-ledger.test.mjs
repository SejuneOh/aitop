// #390 실제 경로: 가짜 Claude 기록 → collectLedger 의 lastHourBins → 헤더 스파크라인. 실제 사용자 기록은 읽지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClaudeHome, assistant, usage } from './fixture.mjs';

const fx = makeClaudeHome();
const { collectLedger } = await import('../src/sources/claude-ledger.mjs');
const { SLOT_MS, lastHourOf } = await import('../src/sources/common.mjs');
const { header } = await import('../src/ui/table.mjs');
const { width } = await import('../src/text.mjs');

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const round = (x) => Math.round(x * 1e6) / 1e6;

test('collectLedger: 기록의 5분 칸을 10분 칸 6개로 묶어 내고, 합이 lastHour 와 같으며, 헤더가 그것으로 스파크라인을 그린다', () => {
  // 5분 경계에서 조금 지난 시각을 지금으로 둔다 (지금 칸이 덜 찬 칸).
  const NOW = Math.floor(Date.now() / SLOT_MS) * SLOT_MS + 90_000;
  const row = (id, minAgo, out) => ({ ...assistant(id, [{ type: 'text', text: 'ok' }], usage(1000, out)), timestamp: new Date(NOW - minAgo * 60_000).toISOString() });
  fx.transcript('sssssss-1', [
    row('m1', 80, 5000), // 1시간 밖
    row('m2', 52, 1000), // 첫 칸
    row('m3', 25, 2000),
    row('m4', 1, 8000), // 지금 칸
  ]);
  const u = collectLedger({ now: NOW, fold: false });
  assert.equal(u.lastHourBins.length, 6);
  const sum = u.lastHourBins.reduce((a, b) => a + b.cost, 0);
  assert.ok(u.lastHour.cost > 0);
  assert.equal(round(sum), round(u.lastHour.cost), '6칸 합 = /h 숫자');
  assert.equal(round(u.lastHourBins.reduce((a, b) => a + b.costNoCache, 0)), round(u.lastHour.costNoCache));
  const nz = u.lastHourBins.map((b) => b.cost > 0);
  // 지금 = 칸 경계 + 1분 30초. 25분 전은 경계 기준 23분 30초 전이라 cur-25분 칸, 거꾸로 셋째 묶음(넷째 칸)이다.
  assert.deepEqual(nz, [true, false, false, true, false, true], '52분 전 → 첫 칸, 25분 전 → 넷째 칸, 1분 전 → 지금 칸');
  assert.ok(u.lastHourBins[5].cost > u.lastHourBins[3].cost && u.lastHourBins[3].cost > u.lastHourBins[0].cost);

  const sess = { tool: 'claude', id: 'a', name: 'a', cwd: '/w', status: 'busy', live: true, phase: { kind: 'think' }, updatedAt: NOW, tokens: { total: 1 }, cost: 1, context: {}, members: [], events: [] };
  const line = strip(header({ data: { sessions: [sess], usage: u, at: NOW }, costMode: 'api' }, 160));
  assert.equal(width(line), 160);
  assert.match(line, /\(\$[\d.]+\/h [▂-█]▁▁[▂-█]▁█\)/, line);
});
