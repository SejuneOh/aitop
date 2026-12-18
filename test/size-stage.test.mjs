// 화면 크기 단계 sizeStage 와 설정 layout (#454, v2 결정 Q4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAYOUT_DEFAULT, LAYOUT_MAX, STAGES, layoutLimits, sizeStage } from '../src/ui/stage.mjs';

const root = mkdtempSync(join(tmpdir(), 'aitop-stage-'));
process.env.XDG_CACHE_HOME = join(root, 'cache');
const { checkLayout, configJson, configText, readConfigFile, resolveConfig } = await import('../src/config.mjs');

const fileOf = (body) => {
  const path = join(mkdtempSync(join(root, 'cfg-')), 'config.json');
  writeFileSync(path, JSON.stringify(body), { mode: 0o600 });
  return readConfigFile(path);
};

test('sizeStage 기본 기준: 100x30 이상 dashboard, 60x16 이상 mini, 그보다 작으면 pick', () => {
  assert.deepEqual(STAGES, ['dashboard', 'mini', 'pick']);
  assert.deepEqual(LAYOUT_DEFAULT, { full: [100, 30], mini: [60, 16] });
  // 폭 경계 99/100, 높이 경계 29/30
  assert.equal(sizeStage(100, 30), 'dashboard');
  assert.equal(sizeStage(99, 30), 'mini');
  assert.equal(sizeStage(100, 29), 'mini');
  assert.equal(sizeStage(400, 120), 'dashboard');
  // 폭 경계 59/60, 높이 경계 15/16
  assert.equal(sizeStage(60, 16), 'mini');
  assert.equal(sizeStage(59, 16), 'pick');
  assert.equal(sizeStage(60, 15), 'pick');
  // 한쪽만 넓어도 다른 쪽이 모자라면 아래 단계
  assert.equal(sizeStage(300, 15), 'pick');
  assert.equal(sizeStage(59, 200), 'pick');
  assert.equal(sizeStage(99, 200), 'mini');
  assert.equal(sizeStage(0, 0), 'pick');
  // null·빈 객체는 기본값과 같다
  assert.equal(sizeStage(100, 30, null), 'dashboard');
  assert.equal(sizeStage(99, 30, {}), 'mini');
});

test('sizeStage 설정 덮어쓰기: 준 항목만 바뀌고 나머지는 기본값', () => {
  const cfg = { full: [120, 40] };
  assert.deepEqual(layoutLimits(cfg), { full: [120, 40], mini: [60, 16] });
  assert.equal(sizeStage(120, 40, cfg), 'dashboard');
  assert.equal(sizeStage(119, 40, cfg), 'mini');
  assert.equal(sizeStage(120, 39, cfg), 'mini');
  assert.equal(sizeStage(100, 30, cfg), 'mini');
  assert.equal(sizeStage(59, 16, cfg), 'pick');
  const small = { mini: [40, 10] };
  assert.equal(sizeStage(59, 15, small), 'mini');
  assert.equal(sizeStage(40, 10, small), 'mini');
  assert.equal(sizeStage(39, 10, small), 'pick');
  assert.equal(sizeStage(100, 30, small), 'dashboard');
});

test('설정 layout: 올바른 항목만 받고, 잘못된 항목은 그 항목만 무시하고 알린다', () => {
  const f = fileOf({ theme: 'light', layout: { full: [120, 40], mini: [60, '16'], big: [1, 1] } });
  assert.deepEqual(f.values, { theme: 'light', layout: { full: [120, 40] } });
  assert.equal(f.problems.length, 2);
  assert.match(f.problems.join('\n'), /layout 의 mini 항목을 무시합니다/);
  assert.match(f.problems.join('\n'), /layout 의 "big" 항목을 무시합니다/);
  const cfg = resolveConfig({ env: {}, file: f });
  assert.deepEqual(cfg.values.layout, { value: { full: [120, 40] }, source: 'file' });
  assert.equal(sizeStage(100, 30, cfg.values.layout.value), 'mini');
  // --doctor·--print-config 가 보이는 problems 와 --json 에 남는다
  assert.equal(cfg.problems.length, 2);
  assert.deepEqual(configJson(cfg).values.layout.value, { full: [120, 40] });
  const text = configText(cfg);
  assert.match(text, /^layout {8}full=120x40,mini=60x16 file$/m);
  assert.match(text, /^! .*layout 의 mini 항목을 무시합니다/m);
});

test('설정 layout: 잘못된 값 모양', () => {
  for (const bad of [[100, 30, 1], [100], [0, 16], [-1, 16], [100.5, 30], [LAYOUT_MAX + 1, 30], 'big', null, { w: 1 }]) {
    const c = checkLayout({ full: bad });
    assert.deepEqual(c.value, {}, JSON.stringify(bad));
    assert.equal(c.problems.length, 1, JSON.stringify(bad));
  }
  assert.deepEqual(checkLayout({ full: [LAYOUT_MAX, 1] }), { value: { full: [LAYOUT_MAX, 1] }, problems: [] });
  // 객체가 아니면 키 전체를 무시한다
  for (const bad of [[100, 30], 'dashboard', 3, null]) {
    const c = checkLayout(bad);
    assert.equal(c.value, undefined);
    assert.match(c.problems[0], /layout 값 .* 잘못되어 무시합니다/);
  }
  const f = fileOf({ layout: [100, 30] });
  assert.deepEqual(f.values, {});
  const cfg = resolveConfig({ env: {}, file: f });
  assert.deepEqual(cfg.values.layout, { value: null, source: 'default' });
  assert.match(configText(cfg), /^layout {8}full=100x30,mini=60x16 default$/m);
});
