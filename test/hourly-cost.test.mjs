// 시간 단위 비용 계열 (#460): 로컬 1시간 칸 배분, 자정·DST 경계, 도구·모델 합 = 일 합계 = --report 숫자.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { makeClaudeHome, assistant, usage } from './fixture.mjs';

const fx = makeClaudeHome();
// Codex 기록도 함께 센다 (도구별 몫).
process.env.CODEX_HOME = join(dirname(fx.home), 'codex');
const { collectLedger } = await import('../src/sources/claude-ledger.mjs');
const { HOUR_MS, HOUR_KEEP, addHour, hourStart, hourlyOf, dayKey } = await import('../src/sources/common.mjs');
const { buildReport } = await import('../src/report.mjs');
const { toJson } = await import('../src/json.mjs');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} != ${b}`);
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);

// TZ 를 잠시 바꿔 fn 을 부른다 (Node 는 process.env.TZ 를 바꾸면 바로 따른다).
function inTz(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

test('hourStart: 로컬 정각 기준. 시차가 30분 단위인 곳도 로컬 정각이다', () => {
  inTz('Asia/Seoul', () => {
    // 2026-12-17 09:40 KST = 00:40Z → 09:00 KST = 00:00Z
    assert.equal(hourStart(Date.parse('2026-12-17T00:40:12.345Z')), Date.parse('2026-12-17T00:00:00Z'));
  });
  inTz('Asia/Kolkata', () => {
    // 08:40 IST = 03:10Z → 08:00 IST = 02:30Z (UTC 정각 내림이 아니다)
    assert.equal(hourStart(Date.parse('2026-12-17T03:10:00Z')), Date.parse('2026-12-17T02:30:00Z'));
  });
});

test('addHour·hourlyOf: 칸 배분과 자정 경계 (KST). 자정 전 줄은 어제 칸, 자정 후 줄은 오늘 칸', () => {
  inTz('Asia/Seoul', () => {
    const at = (s) => Date.parse(s);
    const h = {};
    addHour(h, at('2026-12-16T23:59:59.999+09:00'), 'claude-opus-5-5', 100, 1);
    addHour(h, at('2026-12-17T00:00:00.000+09:00'), 'claude-opus-5-5', 200, 2);
    addHour(h, at('2026-12-17T00:59:00+09:00'), 'claude-haiku-5-5', 50, 0.5);
    addHour(h, at('2026-12-17T01:00:00+09:00'), 'gpt-x', 10, 0, true);
    const now = at('2026-12-17T01:30:00+09:00');
    const bins = hourlyOf([{ tool: 'claude', hours: h }], now);
    assert.equal(bins.length, HOUR_KEEP);
    assert.equal(bins.at(-1).at, at('2026-12-17T01:00:00+09:00'), '마지막 칸은 지금 칸');
    const [b23, b00, b01] = bins.slice(-3);
    assert.equal(dayKey(b23.at), '2026-12-16');
    assert.equal(dayKey(b00.at), '2026-12-17');
    assert.equal(b23.cost, 1);
    assert.equal(b00.cost, 2.5);
    assert.deepEqual(Object.keys(b00.models).sort(), ['claude-haiku-5-5', 'claude-opus-5-5']);
    assert.equal(b01.unknown, true, '가격 모르는 모델 표시');
    assert.equal(b01.models['gpt-x'].unknown, true);
    for (let i = 1; i < bins.length; i++) assert.equal(bins[i].at - bins[i - 1].at, HOUR_MS, 'KST 는 칸이 모두 1시간');
  });
});

test('DST 가을 (America/New_York 2026-11-01): 01시가 두 번 오면 두 칸이고, 48칸이 실제 48시간이다', () => {
  inTz('America/New_York', () => {
    const first = Date.parse('2026-11-01T05:30:00Z'); // 01:30 EDT
    const second = Date.parse('2026-11-01T06:30:00Z'); // 01:30 EST
    assert.equal(new Date(first).getHours(), 1);
    assert.equal(new Date(second).getHours(), 1);
    assert.equal(hourStart(first), Date.parse('2026-11-01T05:00:00Z'));
    assert.equal(hourStart(second), Date.parse('2026-11-01T06:00:00Z'), '두 번째 01시는 앞 칸으로 접히지 않는다');
    const h = {};
    addHour(h, first, 'm', 1, 1);
    addHour(h, second, 'm', 1, 2);
    const now = Date.parse('2026-11-01T07:10:00Z'); // 02:10 EST
    const bins = hourlyOf([{ tool: 'codex', hours: h }], now);
    for (let i = 1; i < bins.length; i++) assert.equal(bins[i].at - bins[i - 1].at, HOUR_MS);
    assert.equal(bins.at(-1).at - bins[0].at, (HOUR_KEEP - 1) * HOUR_MS);
    assert.deepEqual(bins.slice(-3).map((b) => b.cost), [1, 2, 0]);
    assert.equal(bins.at(-2).tools.codex.cost, 2);
  });
});

test('DST 봄 (America/New_York 2026-03-08): 없는 02시 칸은 없고, 01시 다음 칸이 03시다', () => {
  inTz('America/New_York', () => {
    const a = Date.parse('2026-03-08T06:59:00Z'); // 01:59 EST
    const b = Date.parse('2026-03-08T07:00:00Z'); // 03:00 EDT
    assert.equal(new Date(b).getHours(), 3);
    const h = {};
    addHour(h, a, 'm', 1, 1);
    addHour(h, b, 'm', 1, 4);
    const bins = hourlyOf([{ tool: 'claude', hours: h }], Date.parse('2026-03-08T07:30:00Z'));
    assert.deepEqual(bins.slice(-2).map((x) => [new Date(x.at).getHours(), x.cost]), [[1, 1], [3, 4]]);
    for (let i = 1; i < bins.length; i++) assert.equal(bins[i].at - bins[i - 1].at, HOUR_MS);
  });
});

test('addHour: 48칸보다 오래된 칸은 지우고, 시계보다 크게 앞선 줄은 앞 칸을 지우지 않는다', () => {
  const now = hourStart(Date.now());
  const h = {};
  addHour(h, now - 10 * HOUR_MS, 'm', 1, 1);
  addHour(h, now + 100 * HOUR_MS, 'm', 1, 1);
  assert.ok(h[now - 10 * HOUR_MS], '미래 줄이 앞 칸을 지우지 않는다');
  addHour(h, now, 'm', 1, 1);
  addHour(h, now - HOUR_KEEP * HOUR_MS, 'm', 1, 1);
  assert.equal(h[now - HOUR_KEEP * HOUR_MS], undefined, '48칸 밖은 넣지 않는다');
});

// 실제 경로: 가짜 Claude·Codex 기록 → collectLedger.hourly. 지금을 오늘 자정 + 30분으로 두어 자정 경계를 늘 지나게 한다.
test('collectLedger.hourly: 도구·모델 합이 칸 합계와 같고, 오늘 칸 합 = today = --report daily 숫자', () => {
  const mid = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
  const NOW = mid + 30 * 60_000;
  const row = (id, at, out, model) => ({ ...assistant(id, [{ type: 'text', text: 'ok' }], usage(1000, out), model), timestamp: new Date(at).toISOString() });
  fx.transcript('hourly-1', [
    row('a1', mid - 60_000, 5000, 'claude-opus-5-5'), // 어제 마지막 칸
    row('a2', mid + 60_000, 2000, 'claude-opus-5-5'), // 오늘 첫 칸
    row('a3', mid + 10 * 60_000, 3000, 'claude-haiku-5-5'),
    row('a4', mid - 5 * HOUR_MS, 7000, 'claude-sonnet-5'),
    row('a5', mid - 60 * HOUR_MS, 9000, 'claude-opus-5-5'), // 48칸 밖
  ]);
  const d = new Date(mid);
  const dir = join(process.env.CODEX_HOME, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const count = (at, input, output) => ({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: 0, output_tokens: output, total_tokens: input + output } } } });
  writeFileSync(
    join(dir, 'rollout-hourly.jsonl'),
    [{ type: 'session_meta', payload: { id: 'h', cwd: '/w' } }, { type: 'turn_context', payload: { model: 'gpt-5.1-codex', cwd: '/w' } }, count(mid - 30 * 60_000, 100_000, 1000), count(mid + 20 * 60_000, 300_000, 5000)]
      .map((r) => JSON.stringify(r))
      .join('\n') + '\n',
  );

  const u = collectLedger({ now: NOW, fold: false });
  const bins = u.hourly;
  assert.equal(bins.length, HOUR_KEEP);
  assert.equal(bins.at(-1).at, hourStart(NOW));
  for (const b of bins) {
    near(sum(Object.values(b.tools), (x) => x.cost), b.cost, '도구 합 = 칸');
    near(sum(Object.values(b.models), (x) => x.cost), b.cost, '모델 합 = 칸');
    assert.equal(sum(Object.values(b.tools), (x) => x.tokens), b.tokens);
  }
  const today = bins.filter((b) => dayKey(b.at) === dayKey(NOW));
  assert.ok(today.length >= 1);
  near(sum(today, (b) => b.cost), u.today.cost, '오늘 칸 합 = today');
  assert.equal(sum(today, (b) => b.tokens), u.today.tokens);
  const last = bins.at(-1);
  assert.deepEqual(Object.keys(last.tools).sort(), ['claude', 'codex']);
  assert.deepEqual(Object.keys(last.models).sort(), ['claude-haiku-5-5', 'claude-opus-5-5', 'gpt-5.1-codex']);
  // 어제 마지막 칸: 자정 1분 전 Claude + 30분 전 Codex.
  const prev = bins.at(-2);
  assert.equal(dayKey(prev.at), dayKey(mid - 1));
  assert.deepEqual(Object.keys(prev.tools).sort(), ['claude', 'codex']);

  // --report daily (오늘·어제) 와 도구별·모델별 숫자가 같다.
  for (const by of ['tool', 'model']) {
    const r = buildReport(u.books, { by, days: 2, now: NOW });
    for (const row of r.rows) {
      const hs = bins.filter((b) => dayKey(b.at) === row.date);
      // 어제는 48칸 창이 하루 전체를 덮는다 (지금이 자정 30분 뒤라 창 시작은 그제 23시 무렵). 60시간 전 줄은 그제라 빠진다.
      near(sum(hs, (b) => b.cost), row.cost, `${by} ${row.date} 합계`);
      for (const c of r.columns) near(sum(hs, (b) => (by === 'tool' ? b.tools : b.models)[c]?.cost ?? 0), row.items[c]?.cost ?? 0, `${by} ${row.date} ${c}`);
    }
  }

  // --json: 추가 필드 usage.last48hours.hourly (오래된 칸 → 지금 칸).
  const j = toJson({ sessions: [], usage: u, at: NOW, limits: null });
  assert.equal(j.usage.last48hours.hourly.length, HOUR_KEEP);
  assert.equal(j.usage.last48hours.hourly.at(-1).at, new Date(hourStart(NOW)).toISOString());
  near(j.usage.last48hours.hourly.at(-1).tools.codex.cost, Math.round(last.tools.codex.cost * 1e4) / 1e4);
});

test('hourlyOf: 다른 시간대(30분 시차)에서 만든 칸 키도 지금 시간대의 칸으로 다시 맞춘다', () => {
  const now = Date.now();
  // 지금 시간대 칸 시작에서 30분 어긋난 키 (예: KST 에서 만든 캐시를 IST 에서 읽는 경우)
  const shifted = hourStart(now) - HOUR_MS + 30 * 60_000;
  const bins = hourlyOf([{ tool: 'claude', hours: { [shifted]: { tokens: 10, cost: 1, unknown: false, models: { m: { tokens: 10, cost: 1, unknown: false } } } } }], now);
  assert.equal(bins.reduce((s, b) => s + b.cost, 0), 1);
});
