// 설정 layout (#454). #489 부터 화면은 메뉴 탭이라 쓰지 않는다: 오류 없이 받아 두고 쓰지 않는 설정이라고 알린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAYOUT_DEFAULT, LAYOUT_MAX, layoutLimits } from '../src/ui/stage.mjs';
import * as stage from '../src/ui/stage.mjs';

const root = mkdtempSync(join(tmpdir(), 'aitop-stage-'));
process.env.XDG_CACHE_HOME = join(root, 'cache');
const { checkLayout, configJson, configText, readConfigFile, resolveConfig } = await import('../src/config.mjs');
const { doctorText } = await import('../src/doctor.mjs');

const fileOf = (body) => {
  const path = join(mkdtempSync(join(root, 'cfg-')), 'config.json');
  writeFileSync(path, JSON.stringify(body), { mode: 0o600 });
  return readConfigFile(path);
};
const UNUSED = /layout 은 쓰지 않는 설정입니다/;

test('기본값과 덮어쓰기 (--print-config 가 보인다). 크기 단계 함수는 없앴다', () => {
  assert.deepEqual(LAYOUT_DEFAULT, { full: [100, 30], mini: [60, 16] });
  assert.deepEqual(layoutLimits({ full: [120, 40] }), { full: [120, 40], mini: [60, 16] });
  assert.deepEqual(layoutLimits(null), LAYOUT_DEFAULT);
  assert.equal(stage.sizeStage, undefined);
  assert.equal(stage.overviewOn, undefined);
});

test('설정 layout: 받아 두고 쓰지 않는 설정이라고 알린다. 잘못된 항목은 그 항목만 무시하고 알린다', () => {
  const ok = fileOf({ layout: { full: [120, 40] } });
  assert.deepEqual(ok.values, { layout: { full: [120, 40] } });
  assert.equal(ok.problems.length, 1);
  assert.match(ok.problems[0], UNUSED);
  const f = fileOf({ theme: 'light', layout: { full: [120, 40], mini: [60, '16'], big: [1, 1] } });
  assert.deepEqual(f.values, { theme: 'light', layout: { full: [120, 40] } });
  assert.equal(f.problems.length, 3);
  assert.match(f.problems[0], UNUSED);
  assert.match(f.problems.join('\n'), /layout 의 mini 항목을 무시합니다/);
  assert.match(f.problems.join('\n'), /layout 의 "big" 항목을 무시합니다/);
  const cfg = resolveConfig({ env: {}, file: f });
  assert.deepEqual(cfg.values.layout, { value: { full: [120, 40] }, source: 'file' });
  // --doctor·--print-config 가 보이는 problems 와 --json 에 남는다
  assert.equal(cfg.problems.length, 3);
  assert.deepEqual(configJson(cfg).values.layout.value, { full: [120, 40] });
  const text = configText(cfg);
  assert.match(text, /^layout {8}full=120x40,mini=60x16 file$/m);
  assert.match(text, /^! .*layout 은 쓰지 않는 설정입니다/m);
  assert.match(text, /^! .*layout 의 mini 항목을 무시합니다/m);
  // --doctor 의 설정 줄 아래에 알린다.
  assert.match(doctorText({ platform: 'linux', processes: true, tools: {}, config: cfg }, '0.0.0'), /! layout 은 쓰지 않는 설정입니다/);
  // layout 이 없으면 알리지 않는다.
  const none = resolveConfig({ env: {}, file: fileOf({ theme: 'light' }) });
  assert.doesNotMatch(none.problems.join('\n'), UNUSED);
});

test('설정 layout: 잘못된 값 모양', () => {
  for (const bad of [[100, 30, 1], [100], [0, 16], [-1, 16], [100.5, 30], [LAYOUT_MAX + 1, 30], 'big', null, { w: 1 }]) {
    const c = checkLayout({ full: bad });
    assert.deepEqual(c.value, {}, JSON.stringify(bad));
    assert.equal(c.problems.length, 2, JSON.stringify(bad));
  }
  assert.deepEqual(checkLayout({ full: [LAYOUT_MAX, 1] }).value, { full: [LAYOUT_MAX, 1] });
  // 객체가 아니면 키 전체를 무시한다
  for (const bad of [[100, 30], 'dashboard', 3, null]) {
    const c = checkLayout(bad);
    assert.equal(c.value, undefined);
    assert.match(c.problems[0], UNUSED);
    assert.match(c.problems[1], /layout 값 .* 잘못되어 무시합니다/);
  }
  const f = fileOf({ layout: [100, 30] });
  assert.deepEqual(f.values, {});
  const cfg = resolveConfig({ env: {}, file: f });
  assert.deepEqual(cfg.values.layout, { value: null, source: 'default' });
  assert.match(configText(cfg), /^layout {8}full=100x30,mini=60x16 default$/m);
});
