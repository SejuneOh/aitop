// 설정 파일 prices 로 모델 가격 덮어쓰기·추가 (#457).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'aitop-prices-'));
process.env.XDG_CACHE_HOME = join(root, 'cache');
const { checkPrices, configText, readConfigFile, resolveConfig } = await import('../src/config.mjs');
const pricing = await import('../src/pricing.mjs');
const { claudeCost, codexCost, geminiCost, vecCost, setCustomPrices, hasCustomPrices, priceTag, PRICE_TABLES, LOOKUP_REV } = pricing;
const cache = await import('../src/cache.mjs');
const { emptyArchive, readArchive } = await import('../src/monthly.mjs');
const { render } = await import('../src/ui.mjs');

const BASE = priceTag([...PRICE_TABLES, LOOKUP_REV]);
const M = 1e6;
const u = (input, output, cacheRead = 0) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead });
const fileOf = (body) => {
  const path = join(mkdtempSync(join(root, 'cfg-')), 'config.json');
  writeFileSync(path, JSON.stringify(body), { mode: 0o600 });
  return readConfigFile(path);
};

test('설정 prices: 올바른 항목만 받고, 잘못된 항목은 그 항목만 무시하고 알린다', () => {
  const f = fileOf({
    theme: 'light',
    prices: {
      'claude-opus-5-5': { input: 3, output: 15 },
      'my-model': { input: 0.5, output: 2, cacheRead: 0.05 },
      neg: { input: -1, output: 2 },
      str: { input: '3', output: 2 },
      field: { input: 1, output: 2, price: 3 },
      half: { input: 1 },
      empty: {},
      'claude-haiku-5-5': { long: { over: 0, input: 1, output: 2 } },
      'gpt-5.5': { fast: 0 },
    },
  });
  assert.deepEqual(Object.keys(f.values.prices), ['claude-opus-5-5', 'my-model']);
  assert.equal(f.values.theme, 'light', '다른 키는 그대로 받는다');
  assert.equal(f.problems.length, 7);
  for (const name of ['neg', 'str', 'field', 'half', 'empty', 'claude-haiku-5-5', 'gpt-5.5']) assert.ok(f.problems.some((p) => p.includes(`"${name}"`)), name);
  assert.ok(f.problems.some((p) => p.includes('"price"')), '모르는 필드 이름을 보인다');
  const cfg = resolveConfig({ env: {}, file: f });
  assert.equal(cfg.values.prices.source, 'file');
  assert.equal(cfg.problems.length, 7, '--doctor·--print-config 가 보이는 problems');
});

test('설정 prices: 코드 표에 있는 모델은 일부 필드만 줘도 되고, long·fast 도 받는다', () => {
  const c = checkPrices({ 'claude-opus-5-5': { output: 30 }, 'claude-haiku-5-5': { long: { over: 50_000, input: 1, output: 3 } }, 'claude-opus-5': { fast: 3 } });
  assert.deepEqual(c.problems, []);
  assert.equal(Object.keys(c.value).length, 3);
});

test('설정 prices: 객체가 아니면 키 전체를 무시한다', () => {
  for (const bad of [[], 'x', 3, null]) {
    const c = checkPrices(bad);
    assert.equal(c.value, undefined);
    assert.equal(c.problems.length, 1);
  }
});

test('덮어쓰기: 적은 필드만 바뀌고 나머지는 코드 단가, 모델 이름 꼬리([1m] 등)도 같은 규칙으로 찾는다', () => {
  const before = claudeCost('claude-opus-5-5', u(M, M, M)).total;
  setCustomPrices({ 'claude-opus-5-5': { input: 3 } });
  try {
    // input 3 + output 20(코드) + cacheRead 0.2(코드)
    assert.equal(claudeCost('claude-opus-5-5', u(M, M, M)).total, 3 + 20 + 0.2);
    assert.equal(claudeCost('claude-opus-5-5[1m]', u(M, 0)).total, 3);
    assert.equal(vecCost('claude', 'claude-opus-5-5', [M, 0, 0, 0, 0]), 3);
    assert.ok(hasCustomPrices());
  } finally {
    setCustomPrices(null);
  }
  assert.equal(claudeCost('claude-opus-5-5', u(M, M, M)).total, before, '비우면 코드 가격표로 돌아간다');
  assert.equal(hasCustomPrices(), false);
});

test('덮어쓰기: Codex·Gemini 모델도 바뀐다 (Gemini 는 날짜와 상관없이 같은 값)', () => {
  setCustomPrices({ 'gpt-5.5': { input: 1, output: 2, cacheRead: 0.1 }, 'gemini-4-argon': { input: 1 } });
  try {
    assert.equal(codexCost('gpt-5.5-2026-01-01', { input: M, output: M, cacheRead: M }).total, 1 + 2 + 0.1);
    assert.equal(geminiCost('gemini-4-argon', { input: M, output: M }, Date.parse('2026-11-01')).total, 1 + 10);
    assert.equal(geminiCost('gemini-4-argon', { input: M, output: M }, Date.parse('2026-12-15')).total, 1 + 20);
  } finally {
    setCustomPrices(null);
  }
});

test('추가: 표에 없는 모델에 값을 매긴다. 캐시 읽기를 주지 않으면 입력가의 0.1배', () => {
  assert.equal(claudeCost('claude-new-9', u(M, M)), null);
  assert.equal(codexCost('gpt-local', { input: M, output: M }), null);
  setCustomPrices({ 'claude-new-9': { input: 2, output: 8 }, 'gpt-local': { input: 1, output: 4 }, 'gemini-local': { input: 1, output: 2, cacheRead: 0.5 } });
  try {
    assert.equal(claudeCost('claude-new-9', u(M, M, M)).total, 2 + 8 + 0.2);
    assert.equal(codexCost('gpt-local', { input: M, output: M, cacheRead: M }).total, 1 + 4 + 0.1);
    assert.equal(geminiCost('gemini-local', { input: M, output: M, cacheRead: M }).total, 1 + 2 + 0.5);
    assert.equal(vecCost('codex', 'gpt-local', [M, M, M, 0, 0]), 1 + 4 + 0.1);
  } finally {
    setCustomPrices(null);
  }
});

test('지문(PRICE_TAG): 설정 가격이 바뀌면 바뀌고, 순서만 다르면 같고, 비우면 코드 표의 지문으로 돌아간다', () => {
  assert.equal(pricing.PRICE_TAG, BASE);
  const a = setCustomPrices({ 'claude-opus-5-5': { input: 3, output: 15 }, 'my-model': { input: 1, output: 2 } });
  assert.notEqual(a, BASE);
  assert.equal(pricing.PRICE_TAG, a, '모듈의 PRICE_TAG 도 같이 바뀐다');
  assert.equal(setCustomPrices({ 'my-model': { output: 2, input: 1 }, 'claude-opus-5-5': { output: 15, input: 3 } }), a, '순서는 지문에 영향이 없다');
  assert.notEqual(setCustomPrices({ 'claude-opus-5-5': { input: 3, output: 16 }, 'my-model': { input: 1, output: 2 } }), a, '단가');
  assert.notEqual(setCustomPrices({ 'claude-opus-5-5': { input: 3, output: 15 } }), a, '모델 빼기');
  assert.equal(setCustomPrices({}), BASE);
  assert.equal(setCustomPrices(null), BASE);
});

test('캐시 폴더는 설정 가격의 지문을 따라 바뀐다 (예전 가격으로 센 캐시를 쓰지 않는다)', () => {
  assert.ok(cache.CACHE_DIR.endsWith(`-${BASE}`));
  const tag = setCustomPrices({ 'claude-opus-5-5': { input: 3 } });
  try {
    cache.loadCache(join(root, 'none.jsonl'));
    assert.ok(cache.CACHE_DIR.endsWith(`-${tag}`), cache.CACHE_DIR);
  } finally {
    setCustomPrices(null);
  }
  cache.loadCache(join(root, 'none.jsonl'));
  assert.ok(cache.CACHE_DIR.endsWith(`-${BASE}`));
});

test('월별 보관함은 설정 가격이 바뀌면 벡터로 다시 계산한다', () => {
  const file = join(root, 'monthly.json');
  const a = { ...emptyArchive(), months: { '2026-11': [{ t: 'claude', m: 'claude-opus-5-5', p: null, n: M, c: 4, u: [M, 0, 0, 0, 0] }] } };
  writeFileSync(file, JSON.stringify(a));
  assert.equal(readArchive(file).archive.months['2026-11'][0].c, 4, '같은 지문이면 그대로');
  setCustomPrices({ 'claude-opus-5-5': { input: 3 } });
  try {
    const r = readArchive(file).archive;
    assert.equal(r.months['2026-11'][0].c, 3);
    assert.equal(r.price, pricing.PRICE_TAG);
  } finally {
    setCustomPrices(null);
  }
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).price, BASE, '읽기만으로 파일을 바꾸지 않는다');
});

test('--print-config 는 설정 가격을 쓰는 중임과 덮어쓰기·추가를 보인다', () => {
  const cfg = resolveConfig({ env: {}, file: fileOf({ prices: { 'claude-opus-5-5': { input: 3 }, 'my-model': { input: 1, output: 2 }, bad: { input: -1 } } }) });
  const text = configText(cfg);
  assert.match(text, /prices +2개 모델 +file/);
  assert.match(text, /설정 가격 사용 중/);
  assert.match(text, /claude-opus-5-5 +덮어쓰기/);
  assert.match(text, /my-model +추가/);
  assert.match(text, /! prices 의 "bad" 항목을 무시합니다/);
  const none = configText(resolveConfig({ env: {}, file: fileOf({}) }));
  assert.doesNotMatch(none, /설정 가격 사용 중/);
  assert.match(none, /prices +- +default/);
});

test('헤더의 API 표시 뒤에 설정 가격 표지가 붙는다 (쓰지 않으면 붙지 않는다)', () => {
  const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
  const at = Date.now();
  const sess = { tool: 'claude', id: 'a', name: 'a', cwd: '/w', status: 'idle', live: true, phase: { kind: 'idle' }, updatedAt: at, tokens: { total: 1000 }, cost: 1, context: {}, members: [], events: [] };
  const usage = { today: { cost: 52.1, tokens: 1e8 }, week: { cost: 644, tokens: 1e9 }, loading: null };
  const head = () => strip(render({ data: { sessions: [sess], usage, errors: [], at }, selectedId: 'a', showDetail: false, frame: 0 }, 160, 30)[0]);
  assert.match(head(), /API 환산 +오늘/);
  setCustomPrices({ 'claude-opus-5-5': { input: 3 } });
  try {
    assert.match(head(), /API 환산·설정가 +오늘/);
  } finally {
    setCustomPrices(null);
  }
});

test('설정 키도 세션 모델과 같은 규칙으로 다듬는다: 덮어쓰기로 보이는 키는 실제 비용도 바꾼다 (#457 리뷰)', () => {
  const base = claudeCost('claude-opus-5-5', u(M, 0)).total;
  assert.equal(base, 4);
  for (const key of ['claude-opus-5-5-latest', 'anthropic.claude-opus-5-5-v1:0', 'claude-opus-5-5[1m]']) {
    const c = checkPrices({ [key]: { input: 3 } });
    assert.deepEqual(c.problems, [], key);
    assert.ok(pricing.knownModel(key), `${key} 는 덮어쓰기`);
    assert.match(configText(resolveConfig({ env: {}, file: fileOf({ prices: { [key]: { input: 3 } } }) })), /→ claude-opus-5-5 +덮어쓰기/, key);
    setCustomPrices(c.value);
    try {
      assert.equal(claudeCost('claude-opus-5-5', u(M, 0)).total, 3, key);
      assert.equal(claudeCost('us.anthropic.claude-opus-5-5', u(M, 0)).total, 3, key);
      assert.equal(pricing.PRICE_TAG, priceTag([...PRICE_TABLES, LOOKUP_REV, { custom: { 'claude-opus-5-5': { input: 3 } } }]), `${key}: 지문은 다듬은 키 기준`);
    } finally {
      setCustomPrices(null);
    }
  }
  const c = checkPrices({ 'gpt-5.5-2026-01-01': { input: 1 } });
  assert.deepEqual(c.problems, []);
  setCustomPrices(c.value);
  try {
    assert.equal(codexCost('gpt-5.5', { input: M, output: 0, cacheRead: 0 }).total, 1);
  } finally {
    setCustomPrices(null);
  }
  assert.equal(codexCost('gpt-5.5', { input: M, output: 0, cacheRead: 0 }).total, 5);
});

test('다듬은 키가 겹치면 먼저 적은 항목만 쓰고 나머지는 알린다', () => {
  const c = checkPrices({ 'claude-opus-5-5': { input: 3 }, 'claude-opus-5-5-latest': { input: 9 } });
  assert.deepEqual(Object.keys(c.value), ['claude-opus-5-5']);
  assert.equal(c.problems.length, 1);
  assert.match(c.problems[0], /"claude-opus-5-5-latest"/);
  setCustomPrices({ 'claude-opus-5-5': { input: 3 }, 'claude-opus-5-5-latest': { input: 9 } });
  try {
    assert.equal(claudeCost('claude-opus-5-5', u(M, 0)).total, 3, 'setCustomPrices 도 먼저 적은 쪽');
  } finally {
    setCustomPrices(null);
  }
});
