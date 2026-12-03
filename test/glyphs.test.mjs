// 상태 기호가 세트(기본·AITOP_AMBIGUOUS=wide)마다 서로 겹치지 않는지 (#263).
// 색이 없거나(NO_COLOR) 색약 팔레트에서는 기호 모양이 상태를 가르는 유일한 단서다.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { glyphSets, glyphs, legendMark, STATUS_KEYS } from '../src/ui/glyphs.mjs';
import { glyph, glyphMoves, SPIN } from '../src/ui/draw.mjs';
import { legend } from '../src/ui/chrome.mjs';
import { setAmbiguous } from '../src/text.mjs';

afterEach(() => setAmbiguous('narrow'));

for (const [name, G] of Object.entries(glyphSets())) {
  test(`${name}: 상태 기호·선택·고정이 서로 다르고 접힘 + - 나 스피너와도 겹치지 않는다`, () => {
    const marks = STATUS_KEYS.map((k) => G[k]);
    assert.ok(marks.every(Boolean), `${name}: 빠진 기호`);
    assert.equal(new Set(marks).size, marks.length, `${name}: ${STATUS_KEYS.map((k) => `${k}=${G[k]}`).join(' ')}`);
    for (const m of marks) {
      assert.ok(!['+', '-'].includes(m), `${name}: ${m} 은 접힘 표시와 겹친다`);
      assert.ok(!SPIN.includes(m), `${name}: ${m} 은 스피너와 겹친다`);
    }
  });
}

test('팀원 경과 시간 앞 표시도 상태 기호 검사에 들어 있다: 두 세트 모두 ◷ (#265, #376)', () => {
  assert.ok(STATUS_KEYS.includes('elapsed'));
  const { NORMAL, SAFE } = glyphSets();
  assert.equal(NORMAL.elapsed, '◷');
  // ~ 는 게이지·예상 값과 겹쳐 쓰지 않는다. ◷ 는 폭이 N 이라 wide 에서도 1칸이다.
  assert.equal(SAFE.elapsed, '◷');
  setAmbiguous('wide');
  assert.equal(glyphs().elapsed, '◷');
  setAmbiguous('narrow');
  assert.equal(glyphs().elapsed, '◷');
});

const S = (status, kind, extra = {}) => ({ tool: 'claude', status, phase: { kind }, ...extra });
const ROWS = [S('waiting', 'waiting'), S('idle', 'unseen'), S('live', 'idle', { tool: 'gemini' }), S('idle', 'idle'), S('idle', 'stopped'), S('idle', 'done'), S('ended', 'ended')];

test('표의 상태 칸은 응답 대기·확인 전·실행 중·대기·멈춤·완료·종료를 모든 프레임에서 서로 다른 기호로 그린다', () => {
  for (const mode of ['narrow', 'wide']) {
    setAmbiguous(mode);
    for (let frame = 0; frame < 8; frame++) {
      const got = ROWS.map((s) => glyph(s, frame).t);
      assert.equal(new Set(got).size, got.length, `${mode} frame ${frame}: ${got.join(' ')}`);
    }
  }
  // 응답 대기는 어느 세트에서도 깜빡이지 않는다: 움직이는 것은 스피너 하나 (#376).
  for (const mode of ['narrow', 'wide']) {
    setAmbiguous(mode);
    assert.equal(glyphMoves(S('waiting', 'waiting')), false, `${mode}: 응답 대기는 다시 그릴 필요가 없다`);
    assert.equal(glyphMoves(S('busy', 'tool')), true, `${mode}: 스피너는 그대로 돈다`);
    assert.equal(glyph(S('waiting', 'waiting'), 0).t, glyph(S('waiting', 'waiting'), 7).t);
  }
  setAmbiguous('wide');
  assert.equal(glyph(S('waiting', 'waiting'), 0).t, '?');
  assert.equal(glyph(S('idle', 'stopped'), 0).t, '!');
  assert.equal(glyph(S('idle', 'unseen'), 0).t, '*');
  assert.equal(glyph(S('live', 'idle', { tool: 'gemini' }), 0).t, '@');
});

test('범례의 상태 기호도 지금 세트를 따르고 서로 겹치지 않는다', () => {
  for (const mode of ['narrow', 'wide']) {
    setAmbiguous(mode);
    const L = legend();
    // 첫 묶음(상태 기호): 제목 다음부터 빈 줄 전까지. 스피너는 뺀다.
    const marks = L.slice(1, L.findIndex(([k]) => k === ''))
      .filter(([k]) => !SPIN.includes(k))
      .map(([k]) => legendMark(k));
    assert.equal(new Set(marks).size, marks.length, `${mode}: ${marks.join(' ')}`);
    for (const k of ['waiting', 'unseen', 'live', 'idle', 'stopped', 'ended', 'pin']) assert.ok(marks.includes(glyphs()[k]), `${mode}: ${k} 이 범례에 없다 (${marks.join(' ')})`);
  }
});
