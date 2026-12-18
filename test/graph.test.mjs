import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { brailleArea, sparkline } from '../src/ui/graph.mjs';
import { setAmbiguous, width } from '../src/text.mjs';

after(() => setAmbiguous('narrow'));

const FULL = '⣿';
const isBraille = (ch) => ch === ' ' || (ch.codePointAt(0) >= 0x2800 && ch.codePointAt(0) <= 0x28ff);
// 모양 확인: 줄 목록의 칸마다 width 가 1 이고 줄 폭이 cols 인지.
const shape = (lines, cols, rows) => {
  assert.equal(lines.length, rows);
  for (const l of lines) {
    assert.equal(width(l), cols);
    assert.equal([...l].length, cols);
  }
};

test('점자 영역: 빈 배열과 모두 0 은 빈 칸만, 폭은 그대로', () => {
  for (const v of [[], [0, 0, 0, 0, 0, 0, 0, 0], undefined]) {
    const g = brailleArea(v, 4, 2, 10);
    shape(g, 4, 2);
    assert.deepEqual(g, ['    ', '    ']);
  }
  // max 를 주지 않아도 모두 0 이면 빈 칸 (0 으로 나누지 않는다).
  assert.deepEqual(brailleArea([0, 0], 1, 1), [' ']);
});

test('점자 영역: max 값은 꽉 찬 세로줄, 넘는 값은 맨 위에서 자른다', () => {
  assert.deepEqual(brailleArea([10, 10], 1, 2, 10), [FULL, FULL]);
  assert.deepEqual(brailleArea([999, 10], 1, 2, 10), [FULL, FULL]);
  // 왼쪽만 max: 왼쪽 점 1·2·3·7 (0x47)
  assert.deepEqual(brailleArea([10, 0], 1, 1, 10), ['⡇']);
  // 오른쪽만 max: 오른쪽 점 4·5·6·8 (0xB8)
  assert.deepEqual(brailleArea([0, 10], 1, 1, 10), ['⢸']);
});

test('점자 영역: 한 값만 크면 그 세로줄만 솟고, 작은 양수도 점 하나는 보인다', () => {
  const g = brailleArea([0, 0, 0, 8, 0, 0], 3, 2, 8);
  shape(g, 3, 2);
  assert.deepEqual(g, [' ⢸ ', ' ⢸ ']);
  // 높이 8 점 중 1 점: 맨 아래 줄 맨 아래 점만.
  assert.deepEqual(brailleArea([1, 0], 1, 2, 8), [' ', '⡀']);
  // 아주 작은 양수도 최소 1 점.
  assert.deepEqual(brailleArea([0.001, 0], 1, 2, 8), [' ', '⡀']);
  // 절반: 아래 줄만 꽉.
  assert.deepEqual(brailleArea([4, 4], 1, 2, 8), [' ', FULL]);
});

test('점자 영역: max 를 주지 않으면 값들의 최대값이 꼭대기다', () => {
  assert.deepEqual(brailleArea([5, 5], 1, 1), [FULL]);
  assert.deepEqual(brailleArea([5, 5], 1, 1, NaN), [FULL]);
  assert.deepEqual(brailleArea([5, 5], 1, 1, -3), [FULL]);
});

test('점자 영역: 값이 cols*2 보다 많으면 최근 값만, 적으면 오른쪽에 붙인다', () => {
  // 많을 때: 마지막 두 값만 남는다.
  assert.deepEqual(brailleArea([10, 10, 10, 0, 10], 1, 1, 10), ['⢸']);
  // 적을 때: 값 하나가 오른쪽 끝 칸의 오른쪽 세로줄.
  const g = brailleArea([10], 3, 1, 10);
  shape(g, 3, 1);
  assert.equal(g[0], '  ⢸');
});

test('점자 영역: 음수·NaN·Infinity·숫자 아닌 값은 0 으로 본다', () => {
  assert.deepEqual(brailleArea([-5, NaN, Infinity, 'x', null, 10], 3, 1, 10), ['  ⢸']);
  // NaN 이 최대값을 망가뜨리지 않는다.
  assert.deepEqual(brailleArea([NaN, 4], 1, 1), ['⢸']);
});

test('점자 영역: cols·rows 가 0 이거나 잘못되면 빈 결과', () => {
  assert.deepEqual(brailleArea([1, 2], 3, 0, 2), []);
  assert.deepEqual(brailleArea([1, 2], 0, 2, 2), ['', '']);
  assert.deepEqual(brailleArea([1, 2], NaN, -1, 2), []);
});

test('점자 영역: 여러 칸·여러 줄 모양과 글자 폭 (폭이 모호한 터미널에서도 1칸)', () => {
  const v = Array.from({ length: 40 }, (_, i) => (i * 7) % 13);
  for (const mode of ['narrow', 'wide']) {
    setAmbiguous(mode);
    const g = brailleArea(v, 20, 3, 12);
    shape(g, 20, 3);
    for (const l of g) for (const ch of l) assert.ok(isBraille(ch), ch);
  }
  setAmbiguous('narrow');
});

test('대체 모드: 블록 막대로 같은 모양, 두 값 중 큰 값', () => {
  assert.deepEqual(brailleArea([], 3, 2, 10, { block: true }), ['   ', '   ']);
  assert.deepEqual(brailleArea([0, 0, 0, 0], 2, 1, 10, { block: true }), ['  ']);
  // max 와 넘는 값은 모든 줄이 █.
  assert.deepEqual(brailleArea([10, 0, 0, 50], 2, 2, 10, { block: true }), ['██', '██']);
  // 높이 16 단계 중 4: 아래 줄 ▄, 위 줄 빈 칸. 0 이 아닌 작은 값은 최소 ▁.
  assert.deepEqual(brailleArea([0, 2.5, 0.01, 0], 2, 2, 10, { block: true }), ['  ', '▄▁']);
  // 값이 적으면 오른쪽에 붙고, 많으면 최근 값만.
  assert.deepEqual(brailleArea([10], 3, 1, 10, { block: true }), ['  █']);
  assert.deepEqual(brailleArea([10, 10, 0, 5], 1, 1, 10, { block: true }), ['▄']);
  // 음수·NaN 은 0.
  assert.deepEqual(brailleArea([-1, NaN, 10, 0], 2, 1, 10, { block: true }), [' █']);
  shape(brailleArea(Array.from({ length: 30 }, (_, i) => i), 15, 4, 29, { block: true }), 15, 4);
});

test('대체 모드: 폭이 모호한 터미널에서는 1칸 ASCII 막대(glyphs().week)를 쓴다', () => {
  setAmbiguous('wide');
  const g = brailleArea([10, 0, 2.5, 0, 0, 0], 3, 2, 10, { block: true });
  shape(g, 3, 2);
  assert.deepEqual(g, ['#  ', '#- ']);
  setAmbiguous('narrow');
});

test('스파크라인: 길이는 늘 cols, 단계는 levelBar 와 같다', () => {
  assert.equal(sparkline([], 5, 10), '     ');
  assert.equal(sparkline([0, 0, 0], 3, 10), '▁▁▁');
  assert.equal(sparkline([0, 0, 0], 3), '▁▁▁');
  assert.equal(sparkline([0, 0, 10, 0], 4, 10), '▁▁█▁');
  assert.equal(sparkline([0.01, 5, 10, 20], 4, 10), '▂▅██');
  // max 없으면 값들의 최대값.
  assert.equal(sparkline([1, 7], 2), '▂█');
  // 많으면 최근 값만, 적으면 앞을 비운다.
  assert.equal(sparkline([10, 10, 0, 10], 2, 10), '▁█');
  assert.equal(sparkline([10], 3, 10), '  █');
  // 음수·NaN·Infinity 는 0.
  assert.equal(sparkline([-1, NaN, Infinity, 10], 4, 10), '▁▁▁█');
  assert.equal(sparkline([1, 2], 0, 2), '');
  assert.equal(width(sparkline([1, 2, 3, 4, 5, 6, 7, 8], 8)), 8);
});

test('스파크라인: 폭이 모호한 터미널에서는 1칸 ASCII', () => {
  setAmbiguous('wide');
  const s = sparkline([0, 1, 7], 3, 7);
  assert.equal(s, '_.#');
  assert.equal(width(s), 3);
  setAmbiguous('narrow');
});
