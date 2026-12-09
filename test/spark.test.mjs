// #390 헤더 지출 스파크라인과 상세 24시간 막대의 최대값·눈금. levelBar 경계 값도 여기서 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelBar } from '../src/ui/draw.mjs';
import { glyphs } from '../src/ui/glyphs.mjs';
import { setAmbiguous, width } from '../src/text.mjs';

const bar = (v) => levelBar(v).map((x) => x.t).join('');

test('levelBar: 빈 목록·0·칸 하나·모두 같음·큰 튐', () => {
  assert.deepEqual(levelBar([]), []);
  assert.equal(bar([0]), '▁');
  assert.equal(bar([0, 0, 0]), '▁▁▁');
  assert.equal(bar([5]), '█');
  assert.equal(bar([1, 1, 1]), '███');
  assert.equal(bar([1, 1000]), '▂█', '아주 작은 값도 ▂ 로 남는다');
  assert.equal(bar([1, 100, 2, 3]), '▂█▂▂', '큰 튐은 선형 그대로');
});

test('levelBar: NaN·Infinity·음수·null·글자는 0 으로 보고, 모든 조각에 글자가 있고 폭이 칸 수와 같다', () => {
  const cases = [[NaN, 2], [Infinity, 1], [-Infinity, 4], [-3, 2], [null, undefined, 7], ['5', 5], [NaN, NaN], [Infinity, Infinity]];
  for (const v of cases) {
    const out = levelBar(v);
    assert.equal(out.length, v.length, String(v));
    for (const x of out) assert.ok(typeof x.t === 'string' && x.t.length === 1 && glyphs().week.includes(x.t), `${v}: ${x.t}`);
    assert.equal(width(out.map((x) => x.t).join('')), v.length);
  }
  assert.equal(bar([NaN, 2]), '▁█', 'NaN 하나가 막대 전체를 ▁ 로 만들지 않는다');
  assert.equal(bar([Infinity, 1]), '▁█');
  assert.equal(bar([-3, 2]), '▁█');
  assert.equal(bar([NaN, NaN]), '▁▁');
  setAmbiguous('wide');
  try {
    assert.equal(bar([NaN, Infinity, 0, 4]), '___#');
  } finally {
    setAmbiguous('narrow');
  }
});
