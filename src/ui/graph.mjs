// 시계열 그래프 그리기 (#475): 점자 영역 그래프(brailleArea)와 한 줄 스파크라인(sparkline).
// 비용 24시간 그래프(#477)와 리소스 CPU·RAM 그래프(#478)가 같이 쓴다. 순수 함수이고 색·축 이름·최대값 표시는 부르는 쪽이 한다.
// 글자만 돌려주므로 부르는 쪽이 { t, fg } 조각으로 감싼다.
//
// 값 규칙 (levelBar 와 같다): 숫자가 아니거나 NaN·Infinity·음수인 값은 0 으로 본다. 0 은 빈 칸, 0 보다 크면 최소 한 단계는 보인다.
// max 가 0 보다 큰 유한한 수가 아니면 값들의 최대값을 쓴다. max 를 넘는 값은 맨 위에서 자른다.
// 길이: 값이 자리보다 많으면 마지막(최근) 값만, 적으면 오른쪽에 붙이고 왼쪽을 비운다 (최근 값이 늘 오른쪽 끝).
// 빈 칸은 공백(' ')이다: 빈 점자(U+2800)는 글꼴에 따라 점 자리가 보이는 터미널이 있다.
import { glyphs } from './glyphs.mjs';

const clean = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
const count = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const scaleOf = (v, max) => (Number.isFinite(max) && max > 0 ? max : Math.max(0, ...v));

// 값 목록을 n 자리에 맞춘다. 모자라면 앞을 null(그릴 것 없음)로 채운다.
function fit(values, n) {
  if (n === 0) return [];
  const v = (Array.isArray(values) ? values : []).map(clean).slice(-n);
  return [...Array(Math.max(0, n - v.length)).fill(null), ...v];
}

// v 를 0..steps 단계로. 0 보다 크면 최소 1단계, max 이상이면 steps. 딱 경계인 값이 소수 오차로 한 단계 오르지 않게 1e-9 를 뺀다.
function level(v, max, steps) {
  if (!(v > 0) || !(max > 0)) return 0;
  return Math.min(steps, Math.max(1, Math.ceil((v / max) * steps - 1e-9)));
}

// 점자 한 칸의 점 비트. [점 줄(위→아래)][왼쪽, 오른쪽].
const DOT = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

// 점자 영역 그래프. 한 칸에 가로 2 x 세로 4 점이라 값 하나가 점 한 세로줄이다: cols 칸에 값 cols*2 개, 높이 rows*4 단계.
// 돌려주는 것: rows 개의 문자열(맨 위 줄부터), 각 cols 칸 (점자·공백 모두 폭 1칸).
// opts.block: 점자를 못 쓰는 환경(글꼴 문제)의 대체 모드. 블록 막대(glyphs().week, 폭이 모호한 터미널은 ASCII)로 같은 모양을 그린다.
//   이때 한 칸이 값 하나라 두 값 중 큰 값을 쓰고(뾰족한 값이 사라지지 않게), 높이는 rows*8 단계다.
export function brailleArea(values, cols, rows, max, { block = false } = {}) {
  const C = count(cols);
  const R = count(rows);
  if (R === 0) return [];
  if (block) return blockArea(values, C, R, max);
  const v = fit(values, C * 2);
  const top = scaleOf(v.map((x) => x ?? 0), max);
  const h = v.map((x) => (x == null ? 0 : level(x, top, R * 4)));
  const out = [];
  for (let r = 0; r < R; r++) {
    let s = '';
    // 이 줄 맨 아래 점의 높이 (아래에서 센 점 수).
    const base = (R - 1 - r) * 4;
    for (let c = 0; c < C; c++) {
      let bits = 0;
      for (let side = 0; side < 2; side++) {
        const hv = h[c * 2 + side];
        for (let d = 0; d < 4; d++) if (hv > base + (3 - d)) bits |= DOT[d][side];
      }
      s += bits ? String.fromCodePoint(0x2800 + bits) : ' ';
    }
    out.push(s);
  }
  return out;
}

function blockArea(values, C, R, max) {
  const bars = glyphs().week;
  const v = fit(values, C * 2);
  const top = scaleOf(v.map((x) => x ?? 0), max);
  const h = [];
  for (let c = 0; c < C; c++) {
    const a = v[c * 2];
    const b = v[c * 2 + 1];
    h.push(a == null && b == null ? 0 : level(Math.max(a ?? 0, b ?? 0), top, R * 8));
  }
  const out = [];
  for (let r = 0; r < R; r++) {
    const base = (R - 1 - r) * 8;
    out.push(h.map((x) => (x > base ? bars[Math.min(8, x - base) - 1] : ' ')).join(''));
  }
  return out;
}

// 한 줄 스파크라인. 길이는 늘 cols 칸이고 값 하나가 한 칸이다.
// 0 은 가장 낮은 막대(▁), 0 보다 크면 ▂ 이상이라 색이 없어도 갈린다 (levelBar 와 같은 단계). 값이 없는 앞자리는 공백.
// 기호는 glyphs().week 라 폭이 모호한 터미널(AITOP_AMBIGUOUS=wide)에서는 1칸 ASCII 로 바뀐다.
export function sparkline(values, cols, max) {
  const bars = glyphs().week;
  const v = fit(values, count(cols));
  const top = scaleOf(v.map((x) => x ?? 0), max);
  return v.map((x) => (x == null ? ' ' : bars[level(x, top, 7)])).join('');
}
