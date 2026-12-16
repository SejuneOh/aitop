// #440 심전도 모양 점자 그래프: 연속 값 선, sweep 지우개, 박동 모양, 85% 주의 색, NO_COLOR 모양, 경계 값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brailleBit, brailleCell, ecgBeats, ecgSeries, sweepX } from '../src/ui/ecg.mjs';
import { COLOR_BLIND, PALETTE, PALETTES, THEME, setTheme } from '../src/ui/theme.mjs';
import { width } from '../src/text.mjs';

const text = (r) => r.rows.map((s) => s.map((x) => x.t).join(''));
// 색 이름 줄: 조각마다 '토큰칸수' (빈 칸은 '.'). 지금 팔레트 값으로 토큰을 찾는다.
const runs = (r) => r.rows.map((s) => s.map((x) => `${x.fg ? Object.keys(PALETTE).find((k) => PALETTE[k] === x.fg) : '.'}${[...x.t].length}`).join(' '));

// 창 20초, 폭 10칸 → 점 열 하나가 1초. now 15.5초 → 쓰는 자리는 칸 7, 지우개는 칸 8.
const NOW = 15_500;
const WIN = 20_000;
const ramp = Array.from({ length: 16 }, (_, i) => ({ t: i * 1000, v: i / 15 }));

function shapeOk(r, w, h) {
  assert.equal(r.rows.length, h);
  for (const segs of r.rows) {
    assert.equal(width(segs.map((x) => x.t).join('')), w, '줄 폭이 정확히 W 칸');
    for (const x of segs) assert.ok(x.t.length > 0, '빈 조각이 없다');
    for (let i = 1; i < segs.length; i++) assert.notEqual(segs[i].fg, segs[i - 1].fg, '이웃한 같은 색 칸은 합친다');
  }
}

test('점자 글자: 점 비트와 글자', () => {
  assert.equal(brailleCell(0), '⠀');
  assert.equal(brailleCell(0xff), '⣿');
  assert.equal(brailleCell(brailleBit(0, 0) | brailleBit(1, 3)), '⢁');
  assert.equal(brailleCell(brailleBit(0, 3)), '⡀');
});

test('sweepX: t mod 창 을 폭에 펼치고, 창 밖은 null', () => {
  assert.equal(sweepX(NOW, NOW, WIN, 10), 7);
  assert.equal(sweepX(0, NOW, WIN, 10), 0);
  assert.equal(sweepX(18_500, 35_500, WIN, 10), 9, '한 바퀴 전 값은 쓰는 자리 오른쪽에');
  assert.equal(sweepX(NOW + 1000, NOW, WIN, 10), null, '아직 오지 않은 시각');
  assert.equal(sweepX(NOW - WIN, NOW, WIN, 10), null, '창보다 오래된 시각');
  assert.equal(sweepX(0, NOW, 0, 10), null);
  assert.equal(sweepX(0, NOW, WIN, 0), null);
});

test('연속 값 선: 이어진 선, 85% 이상은 caution, 지우개 칸은 비운다', () => {
  const r = ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: 10, height: 2 });
  shapeOk(r, 10, 2);
  assert.equal(r.head, 7);
  assert.deepEqual(text(r), ['    ⣀⡤⠖⠋  ', '⣠⠴⠚⠉⠁     ']);
  assert.deepEqual(runs(r), ['.4 focus2 caution2 .2', 'focus5 .5']);
});

test('sweep: 쓰는 자리 너머에는 한 바퀴 전 선이 남고, 바로 뒤 지우개 칸은 빈다', () => {
  const flat = Array.from({ length: 41 }, (_, i) => ({ t: i * 1000, v: 0.5 }));
  const r = ecgSeries({ samples: flat, now: 35_500, windowMs: WIN, width: 10, height: 1, gap: 2 });
  assert.equal(r.head, 7);
  const row = text(r)[0];
  assert.equal(row.slice(8, 10), '  ', '지우개 2칸');
  assert.notEqual(row[7], ' ', '쓰는 자리에는 지금 값');
  assert.notEqual(row[0], ' ', '지우개 너머(바퀴를 돈 왼쪽)에도 선');
  // 지우개 너머 오른쪽 끝이 없으므로 gap 1 로 칸 9 의 한 바퀴 전 선을 본다.
  assert.notEqual(text(ecgSeries({ samples: flat, now: 35_500, windowMs: WIN, width: 10, height: 1, gap: 1 }))[0][9], ' ');
});

test('null 은 선을 끊는다', () => {
  const s = ramp.map((p, i) => (i === 4 ? { ...p, v: null } : { ...p, v: 0.5 }));
  const r = ecgSeries({ samples: s, now: NOW, windowMs: WIN, width: 10, height: 1, gap: 1 });
  // 점 열 3 과 5 사이가 끊긴다: 칸 2(점 열 4·5)에는 오른쪽 점만 남는다.
  assert.equal(text(r)[0], '⠤⠤⠠⠤⠤⠤⠤⠤  ');
});

test('모두 0 은 맨 아래 점 줄, 모두 1 은 맨 위 점 줄이고 모두 caution', () => {
  const zero = ecgSeries({ samples: ramp.map((p) => ({ ...p, v: 0 })), now: NOW, windowMs: WIN, width: 10, height: 2 });
  assert.deepEqual(text(zero), ['          ', '⣀⣀⣀⣀⣀⣀⣀⣀  ']);
  assert.deepEqual(runs(zero), ['.10', 'focus8 .2']);
  const one = ecgSeries({ samples: ramp.map((p) => ({ ...p, v: 1 })), now: NOW, windowMs: WIN, width: 10, height: 2 });
  assert.deepEqual(text(one), ['⠉⠉⠉⠉⠉⠉⠉⠉  ', '          ']);
  assert.deepEqual(runs(one), ['caution8 .2', '.10']);
  // 범위 밖 값은 자른다.
  assert.deepEqual(text(ecgSeries({ samples: ramp.map((p) => ({ ...p, v: 7 })), now: NOW, windowMs: WIN, width: 10, height: 2 })), text(one));
});

test('NO_COLOR 모양: 85% 이상 부분이 두꺼워진다 (그 밖은 같다)', () => {
  const r = ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: 10, height: 2, noColor: true });
  assert.deepEqual(text(r), ['    ⣀⡤⠶⠛  ', '⣠⠴⠚⠉⠁     ']);
  // 높이 1 줄에서도 맨 위 값은 두 점 이상 두께다.
  const one = ecgSeries({ samples: ramp.map((p) => ({ ...p, v: 1 })), now: NOW, windowMs: WIN, width: 4, height: 1, noColor: true });
  assert.ok(text(one)[0].includes('⠛'));
});

test('NO_COLOR 환경에서는 기본으로 모양 표시를 켠다', () => {
  const src = pathToFileURL(join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'ui', 'ecg.mjs')).href;
  const code = `const { ecgSeries } = await import(process.argv[1]);
const s = Array.from({ length: 16 }, (_, i) => ({ t: i * 1000, v: i / 15 }));
console.log(ecgSeries({ samples: s, now: 15500, windowMs: 20000, width: 10, height: 2 }).rows.map((r) => r.map((x) => x.t).join('')).join('|'));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, src], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.replace(/\n$/, ''), '    ⣀⡤⠶⠛  |⣠⠴⠚⠉⠁     ');
});

test('박동: 기준선 위에 P → R(위) → S(아래) → T, 높이는 size 를 따른다', () => {
  const big = ecgBeats({ beats: [{ t: 8_000, size: 1 }], now: NOW, windowMs: WIN, width: 10, height: 2 });
  shapeOk(big, 10, 2);
  assert.equal(big.head, 7);
  assert.deepEqual(text(big), ['   ⢀⡇     ', '⠤⠤⠶⠼⢹⡤⠶⠤ ⠤']);
  assert.deepEqual(runs(big), ['.3 work2 .5', 'work8 .1 work1']);
  const small = ecgBeats({ beats: [{ t: 8_000, size: 0.3 }], now: NOW, windowMs: WIN, width: 10, height: 2 });
  assert.deepEqual(text(small), ['          ', '⠤⠤⠶⠴⢧⡤⠶⠤ ⠤']);
  const none = ecgBeats({ beats: [], now: NOW, windowMs: WIN, width: 10, height: 2 });
  assert.deepEqual(text(none), ['          ', '⠤⠤⠤⠤⠤⠤⠤⠤ ⠤'], '박동이 없으면 평평한 기준선');
});

test('박동: 겹침, 창 밖, 아직 오지 않은 박동, 이상한 값에도 무너지지 않는다', () => {
  const beats = [{ t: 8_000, size: 1 }, { t: 8_000, size: 0.2 }, { t: 8_500, size: 0.6 }, { t: 9_000, size: NaN }, { t: -50_000, size: 1 }, { t: NOW + 3000, size: 1 }, null, { t: 'x' }];
  const r = ecgBeats({ beats, now: NOW, windowMs: WIN, width: 10, height: 2 });
  shapeOk(r, 10, 2);
  const far = ecgBeats({ beats: [{ t: -50_000, size: 1 }, { t: NOW + 3000, size: 1 }], now: NOW, windowMs: WIN, width: 10, height: 2 });
  assert.deepEqual(text(far), text(ecgBeats({ beats: [], now: NOW, windowMs: WIN, width: 10, height: 2 })));
});

test('경계: 폭 1·높이 1, 값 없음, 0 크기, 창이 값 간격보다 작음, 순서 뒤섞임', () => {
  for (const [w, h] of [[1, 1], [1, 4], [2, 1], [3, 2], [200, 4]]) {
    shapeOk(ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: w, height: h }), w, h);
    shapeOk(ecgBeats({ beats: [{ t: 15_000, size: 1 }], now: NOW, windowMs: WIN, width: w, height: h }), w, h);
  }
  assert.equal(ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: 1, height: 1 }).head, 0);
  const empty = ecgSeries({ samples: [], now: NOW, windowMs: WIN, width: 6, height: 2 });
  shapeOk(empty, 6, 2);
  assert.deepEqual(text(empty), ['      ', '      ']);
  const nulls = ecgSeries({ samples: ramp.map((p) => ({ ...p, v: null })), now: NOW, windowMs: WIN, width: 6, height: 2 });
  assert.deepEqual(text(nulls), text(empty));
  for (const bad of [{ width: 0 }, { height: 0 }, { windowMs: 0 }, { now: NaN }]) {
    const r = ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: 4, height: 2, ...bad });
    assert.equal(r.head, null);
    assert.equal(r.rows.length, bad.height === 0 ? 0 : 2);
  }
  // 창(300ms)이 값 간격(1초)보다 작다: 창 안에 값이 없으면 비고, holdMs 로 마지막 값을 쓰는 자리까지 이으면 보인다.
  const tiny = ecgSeries({ samples: ramp, now: NOW, windowMs: 300, width: 10, height: 2 });
  shapeOk(tiny, 10, 2);
  assert.equal(text(tiny).join('').trim(), '');
  const held = ecgSeries({ samples: ramp, now: NOW, windowMs: 300, width: 10, height: 2, holdMs: 1000 });
  shapeOk(held, 10, 2);
  assert.match(text(held)[0], /[⠁-⣿]/, '창 앞 값과 이은 선이 보인다');
  // 수집이 멈춰 마지막 값이 holdMs 보다 오래되면 잇지 않는다.
  assert.deepEqual(ecgSeries({ samples: ramp, now: NOW + 5000, windowMs: WIN, width: 10, height: 2, holdMs: 1000 }), ecgSeries({ samples: ramp, now: NOW + 5000, windowMs: WIN, width: 10, height: 2 }));
  const shuffled = [...ramp].reverse();
  assert.deepEqual(ecgSeries({ samples: shuffled, now: NOW, windowMs: WIN, width: 10, height: 2 }), ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: 10, height: 2 }));
});

test('null·배열 아닌 입력은 값 없음으로 본다', () => {
  for (const bad of [null, 5, 'x', {}]) {
    const a = ecgSeries({ samples: bad, now: NOW, windowMs: WIN, width: 7, height: 3 });
    shapeOk(a, 7, 3);
    assert.deepEqual(text(a), ['       ', '       ', '       ']);
    shapeOk(ecgBeats({ beats: bad, now: NOW, windowMs: WIN, width: 7, height: 3 }), 7, 3);
  }
});

test('5개 팔레트: 선 focus, 주의 caution, 박동 work 를 지금 팔레트에서 읽는다', () => {
  const before = THEME;
  try {
    for (const [theme, cb] of [['dark', false], ['light', false], ['contrast', false], ['dark', true], ['light', true]]) {
      const name = setTheme(theme, cb);
      const P = PALETTES[name];
      const fgs = (r) => new Set(r.rows.flat().map((x) => x.fg).filter(Boolean));
      assert.deepEqual(fgs(ecgSeries({ samples: ramp, now: NOW, windowMs: WIN, width: 10, height: 2 })), new Set([P.focus, P.caution]), name);
      assert.deepEqual(fgs(ecgBeats({ beats: [{ t: 8_000, size: 1 }], now: NOW, windowMs: WIN, width: 10, height: 2 })), new Set([P.work]), name);
    }
  } finally {
    setTheme(before, COLOR_BLIND);
  }
});
