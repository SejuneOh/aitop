// 심전도 모양 점자 그래프 (#440). 모니터 화면(#441)이 AI 박동·CPU·RAM·네트워크 줄을 그릴 때 쓴다.
// 순수 함수다: 타이머·입출력·Date.now 없이, 지금 시각(now)을 인자로 받는다.
//
// 점자 한 칸은 가로 2점 x 세로 4점이라, 폭 W칸·높이 H줄이면 2W x 4H 점 격자에 그린다.
// 병원 모니터처럼 쓸고 지나간다(sweep): 시각 t 의 가로 위치는 (t mod windowMs) 를 폭에 펼친 자리다.
// 쓰는 자리(head)는 now 의 칸이고, 그 오른쪽 gap 칸은 비우며(지우개), 그 너머에는 한 바퀴 전 선이 남는다.
// 그래프에는 최근 windowMs 안의 값만 들어가므로 한 자리에 두 바퀴가 겹치지 않는다.
//
// API
//   ecgSeries({ samples, now, windowMs, width, height, warnAt = 0.85, gap, holdMs = 0, noColor = NO_COLOR })
//     samples: [{ t: ms, v: 0..1 | null }] (null 은 값 없음: 선을 끊는다). 시각 순이 아니어도 된다.
//     v 는 0..1 로 자른다. v >= warnAt 인 부분은 caution 색, 나머지 선은 focus 색.
//     holdMs: 마지막 값이 now 보다 holdMs 이내로 오래됐으면 그 값을 now(쓰는 자리)까지 평평하게 잇는다.
//             기본 0(잇지 않음). 수집 간격을 넘겨 주면 선이 쓰는 자리에 닿고, 수집이 멈추면 선도 멈춘다.
//     noColor 이면 색 대신 모양으로: warnAt 이상인 부분을 아래로 한 점 이상 두껍게(주의 선 높이까지) 채운다.
//   ecgBeats({ beats, now, windowMs, width, height, gap })
//     beats: [{ t: ms, size: 0..1 }] (size 는 부르는 쪽이 이미 로그 비율로 바꾼 값).
//     평평한 기준선 위에 박동마다 작은 봉우리(P) → 뾰족한 위(R, 높이 ~ size) → 짧은 아래(S) → 작은 봉우리(T) 를 t 자리에 그린다.
//     선 색은 work. 겹친 박동은 점마다 기준선에서 더 먼 쪽을 따른다.
//   둘 다 { rows, head } 를 돌려준다.
//     rows: 높이만큼의 줄. 줄마다 [{ t, fg }] 조각 배열이고, 이웃한 같은 색 칸은 한 조각으로 합친다.
//           빈 칸(지우개 포함)은 공백이고 fg 가 없다. 줄마다 화면 폭이 정확히 width 칸이다 (점자는 늘 1칸 폭).
//     head: 쓰는 자리의 칸 번호(0..width-1). 화면이 이 칸에 ▌ 를 덧그린다. 폭이나 높이가 0 이면 null.
//   gap(지우개 칸 수) 기본은 폭의 4%(최소 1칸)이고, 폭-1 칸을 넘지 않는다.
//   brailleCell(bits): 점 비트(0..255, 유니코드 점자 순서)를 점자 글자로. brailleBit(dx, dy): 칸 안 점 (dx 0..1, dy 0..3) 의 비트.
//   sweepX(t, now, windowMs, w): 시각 t 가 그려지는 칸 번호. 창(now-windowMs, now] 밖이면 null.
import { NO_COLOR, PALETTE } from './theme.mjs';

// 유니코드 점자 점 번호: 왼쪽 열 위→아래 1,2,3,7 / 오른쪽 열 4,5,6,8.
const BITS = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
];
export const brailleBit = (dx, dy) => BITS[dx][dy];
export const brailleCell = (bits) => String.fromCharCode(0x2800 + (bits & 0xff));

const EMPTY = 0;
const LINE = 1;
const WARN = 2;

const size = (n) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
const defaultGap = (w) => Math.max(0, Math.min(w - 1, Math.max(1, Math.round(w * 0.04))));
// 펼치지 않은(바퀴 수를 지우지 않은) 점 열 번호. 바퀴를 넘는 선도 이 좌표에서 이어 그린 뒤 나머지로 접는다.
const dotX = (t, windowMs, cols) => Math.floor((t * cols) / windowMs);
const mod = (a, n) => ((a % n) + n) % n;

export function sweepX(t, now, windowMs, w) {
  const cols = size(w) * 2;
  if (!cols || !(windowMs > 0) || !Number.isFinite(t) || !Number.isFinite(now)) return null;
  const x = dotX(t, windowMs, cols);
  const xNow = dotX(now, windowMs, cols);
  if (x > xNow || x <= xNow - cols) return null;
  return Math.floor(mod(x, cols) / 2);
}

// 점 격자: 열 cols x 줄 rows, 값은 EMPTY/LINE/WARN. 펼친 열 [lo, hi] 밖은 그리지 않는다.
function canvas(w, h, now, windowMs) {
  const cols = w * 2;
  const rows = h * 4;
  const xNow = dotX(now, windowMs, cols);
  const grid = new Uint8Array(cols * rows);
  const lo = xNow - cols + 1;
  const put = (x, y, kind) => {
    if (x < lo || x > xNow || y < 0 || y >= rows) return;
    const i = mod(x, cols) * rows + y;
    if (grid[i] < kind) grid[i] = kind;
  };
  return { cols, rows, xNow, lo, grid, put };
}

// (x0,y0)→(x1,y1) 선분. 점 열마다 [x-0.5, x+0.5] 구간에서 선이 지나는 높이를 모두 채워 끊기지 않는 선이 된다.
// kindAt(x): 그 열의 점 종류 (주의 여부). 펼친 좌표 그대로 받는다.
function segment(c, x0, y0, x1, y1, kindAt) {
  if (x1 < x0) [x0, y0, x1, y1] = [x1, y1, x0, y0];
  const from = Math.max(x0, c.lo);
  const to = Math.min(x1, c.xNow);
  const at = (x) => (x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
  for (let x = from; x <= to; x++) {
    const ya = x1 === x0 ? y0 : at(Math.max(x0, x - 0.5));
    const yb = at(Math.min(x1, x + 0.5));
    const top = Math.round(Math.min(ya, yb));
    const bottom = Math.round(Math.max(ya, yb));
    const kind = kindAt(x);
    for (let y = top; y <= bottom; y++) c.put(x, y, kind);
  }
}

// 격자를 줄 조각으로. head 칸의 now 뒤 점과 지우개 칸은 비운다.
function toRows(c, w, h, gap, colorOf) {
  const headDot = mod(c.xNow, c.cols);
  const head = Math.floor(headDot / 2);
  const erased = new Uint8Array(w);
  for (let k = 1; k <= gap; k++) erased[(head + k) % w] = 1;
  const out = [];
  for (let r = 0; r < h; r++) {
    const segs = [];
    for (let cx = 0; cx < w; cx++) {
      let bits = 0;
      let kind = EMPTY;
      if (!erased[cx]) {
        for (let dx = 0; dx < 2; dx++) {
          const x = cx * 2 + dx;
          // head 칸에서 now 보다 뒤인 점 열은 가장 오래된 값이라 지운다.
          if (cx === head && x > headDot) continue;
          for (let dy = 0; dy < 4; dy++) {
            const k = c.grid[x * c.rows + r * 4 + dy];
            if (!k) continue;
            bits |= BITS[dx][dy];
            if (k > kind) kind = k;
          }
        }
      }
      const t = bits ? brailleCell(bits) : ' ';
      const fg = bits ? colorOf(kind) : undefined;
      const last = segs[segs.length - 1];
      if (last && last.fg === fg) last.t += t;
      else segs.push(fg ? { t, fg } : { t });
    }
    out.push(segs);
  }
  return { rows: out, head };
}

function blank(w, h) {
  return { rows: Array.from({ length: h }, () => (w ? [{ t: ' '.repeat(w) }] : [])), head: null };
}

function setup(width, height, now, windowMs, gap) {
  const w = size(width);
  const h = size(height);
  if (!w || !h || !(windowMs > 0) || !Number.isFinite(now)) return null;
  const g = gap == null ? defaultGap(w) : Math.max(0, Math.min(w - 1, size(gap)));
  return { w, h, g, c: canvas(w, h, now, windowMs) };
}

export function ecgSeries({ samples = [], now, windowMs, width, height, warnAt = 0.85, gap, holdMs = 0, noColor = NO_COLOR } = {}) {
  const s = setup(width, height, now, windowMs, gap);
  if (!s) return blank(size(width), size(height));
  const { w, h, g, c } = s;
  const yOf = (v) => (1 - v) * (c.rows - 1);
  // 창 안의 값과, 창 앞 마지막 값 하나(선이 창 왼쪽 끝에서 끊기지 않게). now 뒤 값은 아직 오지 않은 것으로 본다.
  const pts = [];
  // 배열이 아니면(null 등) 값 없음으로 본다.
  for (const p of Array.isArray(samples) ? samples : []) {
    if (!p || !Number.isFinite(p.t) || p.t > now) continue;
    const v = p.v == null || !Number.isFinite(p.v) ? null : Math.min(1, Math.max(0, p.v));
    pts.push({ x: dotX(p.t, windowMs, c.cols), t: p.t, v });
  }
  pts.sort((a, b) => a.t - b.t);
  const last = pts[pts.length - 1];
  if (last && last.v != null && last.t < now && now - last.t <= holdMs) pts.push({ x: c.xNow, t: now, v: last.v });
  let first = pts.findIndex((p) => p.x >= c.lo);
  if (first < 0) first = pts.length;
  const use = pts.slice(Math.max(0, first - 1));
  // 주의 선 높이 (noColor 에서 두껍게 채울 아래 끝).
  const yWarn = Math.round(yOf(Math.min(1, Math.max(0, warnAt))));
  const fill = (x, y0, y1) => {
    if (!noColor) return;
    const lo = Math.round(Math.max(y0, y1));
    for (let y = lo + 1; y <= Math.max(lo + 1, yWarn); y++) c.put(x, y, WARN);
  };
  for (let i = 0; i < use.length; i++) {
    const a = use[i];
    if (a.v == null) continue;
    const b = use[i + 1];
    const warnOf = (x) => {
      // 열 x 에서 선의 값. 선분 위 보간 값으로 주의 여부를 가른다.
      const v = !b || b.v == null || b.x === a.x ? a.v : a.v + ((b.v - a.v) * (x - a.x)) / (b.x - a.x);
      return v >= warnAt ? WARN : LINE;
    };
    if (!b || b.v == null) {
      // 이웃 없는 점 하나.
      if (!use[i - 1] || use[i - 1].v == null) {
        c.put(a.x, Math.round(yOf(a.v)), warnOf(a.x));
        if (warnOf(a.x) === WARN) fill(a.x, yOf(a.v), yOf(a.v));
      }
      continue;
    }
    segment(c, a.x, yOf(a.v), b.x, yOf(b.v), warnOf);
    if (noColor) {
      for (let x = Math.max(a.x, c.lo); x <= Math.min(b.x, c.xNow); x++) {
        if (warnOf(x) !== WARN) continue;
        const y = b.x === a.x ? yOf(Math.max(a.v, b.v)) : yOf(a.v + ((b.v - a.v) * (x - a.x)) / (b.x - a.x));
        fill(x, y, y);
      }
    }
  }
  return toRows(c, w, h, g, (k) => (k === WARN ? PALETTE.caution : PALETTE.focus));
}

// 박동 한 개의 모양: [점 열 차이, 기준선에서의 높이(위가 +)]. R 이 t 자리(0)다.
const beatShape = (R, P, S) => [
  [-5, 0], [-4, P], [-3, P], [-2, 0], [-1, 0], [0, R], [1, -S], [2, 0], [3, 0], [4, P], [5, P], [6, 0],
];
const BEAT_LEFT = -5;
const BEAT_RIGHT = 6;

export function ecgBeats({ beats = [], now, windowMs, width, height, gap } = {}) {
  const s = setup(width, height, now, windowMs, gap);
  if (!s) return blank(size(width), size(height));
  const { w, h, g, c } = s;
  // 기준선 아래로 S 가 내려갈 자리를 남긴다. 높이 1줄(4점)이면 위 2점, 기준선, 아래 1점.
  const S = Math.max(1, Math.round(c.rows * 0.12));
  const base = c.rows - 1 - S;
  const P = Math.max(1, Math.round(base * 0.1));
  // 점 열마다 기준선에서의 높이. 겹치면 기준선에서 더 먼 값을 남긴다.
  const span = c.cols;
  const off = new Float64Array(span);
  for (const b of Array.isArray(beats) ? beats : []) {
    if (!b || !Number.isFinite(b.t) || b.t > now) continue;
    const x0 = dotX(b.t, windowMs, c.cols);
    if (x0 + BEAT_RIGHT < c.lo || x0 + BEAT_LEFT > c.xNow) continue;
    const sz = Number.isFinite(b.size) ? Math.min(1, Math.max(0, b.size)) : 0;
    // 아주 작은 박동도 P 보다 높게 보인다.
    const R = Math.min(base, Math.max(P + 1, Math.round(sz * base)));
    const shape = beatShape(R, Math.min(P, R), S);
    for (let k = 0; k + 1 < shape.length; k++) {
      const [d0, v0] = shape[k];
      const [d1, v1] = shape[k + 1];
      for (let d = d0; d < d1; d++) {
        const x = x0 + d;
        if (x < c.lo || x > c.xNow) continue;
        const v = v0 + ((v1 - v0) * (d - d0)) / (d1 - d0);
        const i = x - c.lo;
        if (Math.abs(v) > Math.abs(off[i])) off[i] = v;
      }
    }
  }
  // 창 전체를 한 선으로 잇는다. 박동이 없는 자리는 기준선.
  const kind = () => LINE;
  let prevY = base - off[0];
  c.put(c.lo, Math.round(prevY), LINE);
  for (let i = 1; i < span; i++) {
    const y = base - off[i];
    segment(c, c.lo + i - 1, prevY, c.lo + i, y, kind);
    prevY = y;
  }
  return toRows(c, w, h, g, () => PALETTE.work);
}
