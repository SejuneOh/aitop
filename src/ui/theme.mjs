// 색: 팔레트, 색 코드, 테두리 글자. NO_COLOR 이면 색 코드를 넣지 않는다.
// 팔레트는 불러올 때 고른다: AITOP_THEME(bin 의 --theme) → COLORFGBG 의 배경색 → 어두운 테마.
// 실행 중에는 setTheme 이 PALETTE 와 파생 상수(BUDGET_COLOR, PHASE_COLOR)를 새 객체로 다시 묶는다 (#389).
// ESM 은 import 한 이름이 살아 있는 바인딩이라 다른 모듈의 PALETTE.x 는 다음 그리기부터 새 값을 본다.
// 그래서 다른 모듈은 모듈 맨 위에서 PALETTE 값을 상수에 복사해 두지 않는다 (함수 안에서 읽는다). theme.test.mjs 가 지킨다.
// 테마는 dark(기본), light, contrast(검은 배경용 고대비) 세 가지다. auto(또는 값 없음)는 COLORFGBG 로 dark/light 를 고른다.

export const NO_COLOR = Boolean(process.env.NO_COLOR);

export const THEMES = ['dark', 'light', 'contrast'];

// COLORFGBG 는 "글자;배경" 색 번호다. 배경이 7(밝은 회색) 이나 9~15(밝은 색) 면 밝은 배경으로 본다.
export function lightBackground(env = process.env) {
  const bg = Number(String(env.COLORFGBG ?? '').split(';').pop());
  return Number.isInteger(bg) && (bg === 7 || (bg >= 9 && bg <= 15));
}

// contrast 는 검은 배경을 가정하므로 COLORFGBG 를 보지 않는다. 밝은 배경이면 --doctor 가 경고한다 (doctor.mjs themeCheck).
export function pickTheme(env = process.env) {
  if (THEMES.includes(env.AITOP_THEME)) return env.AITOP_THEME;
  return lightBackground(env) ? 'light' : 'dark';
}

// 색 이름은 네 층이다 (#388). 이름은 쓰임새가 아니라 뜻을 따르고, 색 하나에는 뜻 하나만 둔다.
// - 바탕: 글자(text > muted > subtle), 장식(faint), 테두리(border), 길잡이(focus: 포커스·선택·제목·칩), 칩 위 글자(onChip), 배경(bgTab, bgSelect, bgBand)
// - 상태: 작업 중(work), 도구 실행(workTool), 응답 대기(wait, bgWait), 멈춤(stop), 지시 대기(idle), 종료(ended)
// - 신호: 주의(caution), 경고(warn), 성공(ok)
// - 데이터·정체성: 도구별 색(tools), 돈(money), diff 배경(diffAddBg, diffDelBg), 양(heat)
// heat 는 모니터 잔디(#448)의 진하기 다섯 단계 [빈 칸, 1, 2, 3, 4] 다. 뜻은 '얼마나 많이' 하나뿐인 새 색 묶음이라 상태색(work 등)을 빌려 쓰지 않는다.
// 한 계열의 밝기만 차례로 바꾼 순차 색이라 색상을 못 가려도 밝기로 단계가 읽힌다. 빈 칸은 장식(faint)처럼 배경에서 겨우 보이고,
// 1~4 단계는 터미널 배경과 선택 행 배경 모두에서 대비가 커지는 순서다 (theme.test.mjs).
// 팔레트에는 제 값이 있는 이름만 두고, 같은 값을 다른 뜻으로 쓰는 이름(별칭)은 withAliases 가 붙인다.
// 응답 대기 색(wait, bgWait)은 사람이 할 일에만 쓴다.
// 정보를 담은 글자색(text, muted, subtle, 상태·신호색)은 터미널 배경, 선택 행, 대기 행, 배경 띠 어디에서도 4.5:1 이상이다.
// faint 는 구분점이나 게이지 빈 칸 같은 장식에만 쓴다.
const DARK = {
  // 바탕
  text: '#e6e8ee',
  muted: '#babec8',
  // 글자 위계는 text > muted > subtle. subtle 은 가장 낮은 단계 (시각, 토큰 내역, 힌트, 종료 행)로 선택 행에서 4.5:1 바로 위에 둔다.
  subtle: '#999eae',
  faint: '#4b5060',
  border: '#2b2f3a',
  focus: '#7dd3fc',
  // 색 칩(키 안내, 로고) 위 글자
  onChip: '#0b0e14',
  bgTab: '#1d2433',
  // 변경 파일 목록의 배경 띠(bgBand) 위에서도 보이는 선택 행 배경
  bgSelect: '#2a3550',
  bgBand: '#141821',
  // 상태
  work: '#4ade80',
  workTool: '#38bdf8',
  wait: '#fbbf24',
  bgWait: '#2e2610',
  stop: '#f87878',
  idle: '#babec8',
  ended: '#999eae',
  // 신호. 주의는 대기 색과 헷갈리지 않는 자주 계열이다.
  caution: '#f0abfc',
  // 데이터·정체성. 돈은 대기(호박색)와 다른 연두 계열이다.
  money: '#a3e635',
  diffAddBg: '#10261a',
  diffDelBg: '#2c1517',
  // 잔디: GitHub 기여 그래프처럼 초록 계열. 1단계도 선택 행 배경(bgSelect)에서 보이게 GitHub 보다 밝게 시작한다.
  heat: ['#30353f', '#1d7a3e', '#2ba04f', '#45c968', '#8ef0a8'],
  tools: { claude: '#e8865f', codex: '#5eead4', gemini: '#8ab4f8' },
};

// 흰 배경용. 글자는 짙게, 배경 띠는 옅게 둔다.
const LIGHT = {
  text: '#1f2328',
  muted: '#495059',
  subtle: '#5f6771',
  faint: '#6e7781',
  border: '#d0d7de',
  bgTab: '#eaeef2',
  bgSelect: '#dbe7f7',
  bgWait: '#fff3cd',
  bgBand: '#f3f5f7',
  focus: '#0862cb',
  work: '#187533',
  wait: '#895c00',
  workTool: '#0550ae',
  caution: '#7649cb',
  idle: '#495059',
  ended: '#5f6771',
  stop: '#c5202c',
  money: '#3f6212',
  diffAddBg: '#dafbe1',
  diffDelBg: '#ffebe9',
  // 잔디: 흰 배경이라 거꾸로 짙어질수록 많다.
  heat: ['#e1e5ea', '#8fd99c', '#3fb65c', '#24863f', '#105c2a'],
  tools: { claude: '#ab4500', codex: '#097264', gemini: '#1f5fbf' },
  onChip: '#ffffff',
};

// 색약(적록 색약: 1형·2형) 팔레트. Okabe-Ito 색 계열을 터미널 배경에 맞게 밝기만 조정했다.
// 적록 색약은 빨강·초록·노랑을 노랑 계열 한 가지로, 파랑·보라를 파랑 계열로 본다. 그래서 꼭 갈라야 하는 쌍을 노랑 계열과 파랑 계열로 나눈다.
// 응답 대기(노랑) ↔ 돈(파랑), 작업 중·diff 더한 줄(청록) ↔ 경고·diff 지운 줄(주홍), 예산 주의(자주) ↔ 경고(주홍).
// 대기와 경고(멈춤)는 둘 다 노랑 계열로 보이지만 기호로 갈린다: 기본 ◆ 와 !, AITOP_AMBIGUOUS=wide 는 ? 와 ! (glyphs.mjs).
// 어두운 배경의 돈은 도구 실행(하늘색)과 같은 행에 서므로 같은 파랑 계열 안에서 훨씬 밝게 둔다.
// 글자·배경·도구 색은 기본 팔레트와 같고, 상태색과 diff 배경만 바꾼다. 대비 규칙은 기본 팔레트와 같다.
const DARK_CB = {
  ...DARK,
  bgWait: '#2b2808',
  work: '#3cc8a0',
  wait: '#f0e442',
  workTool: '#56b4e9',
  caution: '#e8a0c8',
  stop: '#ff8060',
  money: '#d4dcff',
  diffAddBg: '#0d2333',
  diffDelBg: '#331b0a',
  // 잔디: 적록 색약에게 초록 단계는 노랑 계열 한 색으로 뭉개지므로 Okabe-Ito 파랑 계열의 밝기 단계로 둔다.
  heat: ['#30353f', '#1f4f7a', '#2f78b8', '#4aa8e0', '#b5e2fa'],
};

const LIGHT_CB = {
  ...LIGHT,
  bgWait: '#fbf3c0',
  work: '#00735a',
  wait: '#6e5f00',
  workTool: '#0060a0',
  caution: '#9a3d76',
  stop: '#c03010',
  money: '#3a4fc0',
  diffAddBg: '#dcefff',
  diffDelBg: '#ffe8d6',
  heat: ['#e1e5ea', '#a6cdeb', '#5a9fd4', '#1f6fb0', '#0b3f73'],
};

// 검은 배경용 고대비 (#368). 저시력, 밝은 곳, 화면 공유처럼 대비가 더 필요할 때 쓴다.
// 정보 글자는 검은 배경, 선택 행, 대기 행, 배경 띠 어디에서도 7:1 이상(WCAG AAA), 테두리·장식(border, faint)도 3:1 이상이다.
// 처음부터 적록 색약 안전 색(Okabe-Ito 계열을 더 밝게)으로 만들어 색약 옵션을 켜도 이 팔레트를 그대로 쓴다.
// 대기(노랑) ↔ 돈(옅은 파랑), 작업 중·diff 더한 줄(청록·파랑) ↔ 경고·diff 지운 줄(주홍·주황), 예산 주의(자주) ↔ 경고(주홍).
// 위계 비율(text/muted 1.33, muted/subtle 1.35)과 색약 ΔE(workTool/money, work/stop 의 protan 16)는 규칙에 여유가 작다. 색을 바꾸면 함께 다시 잰다.
const CONTRAST = {
  text: '#ffffff',
  muted: '#dce0e6',
  subtle: '#bcc2cc',
  faint: '#7a8090',
  border: '#6b7080',
  bgTab: '#1c2029',
  bgSelect: '#1a2540',
  bgWait: '#211e00',
  bgBand: '#13161c',
  focus: '#8fdcff',
  work: '#4fe3bb',
  wait: '#f5e94a',
  workTool: '#80cfff',
  caution: '#f5b0d8',
  idle: '#dce0e6',
  ended: '#bcc2cc',
  stop: '#ffa488',
  money: '#dde3ff',
  diffAddBg: '#0a2a3a',
  diffDelBg: '#3a1c08',
  // 잔디: 색약 안전 팔레트라 색약판과 같은 파랑 계열, 대비를 더 벌린다. 빈 칸도 검은 배경에서 보인다.
  heat: ['#3a3f4a', '#2a6aa8', '#4f9be0', '#8fcdf5', '#e0f4ff'],
  tools: { claude: '#f5ae90', codex: '#6ff0dc', gemini: '#a8c8ff' },
  onChip: '#000000',
};

// AITOP_COLOR_BLIND=1 (bin 의 --color-blind, 설정 파일 colorBlind) 이면 배경에 맞는 색약 팔레트를 쓴다.
// 밝기(light/dark)와 색약 여부는 따로 고른다. 그래야 COLORFGBG 자동 판별을 색약 팔레트에서도 그대로 쓴다.
// contrast 는 그 자체로 색약 안전하므로 색약 옵션과 함께여도 contrast 하나다.
export const pickColorBlind = (env = process.env) => env.AITOP_COLOR_BLIND === '1';
export const paletteName = (theme, colorBlind) => (colorBlind && theme !== 'contrast' ? `${theme}-cb` : theme);

export let THEME = pickTheme();
export const COLOR_BLIND = pickColorBlind();
// 별칭: 값은 다른 이름과 같지만 뜻이 달라 이름을 따로 둔다. 나중에 한쪽 값만 바꿀 수 있게 쓰는 곳은 별칭으로 적는다.
const withAliases = (p) => ({
  ...p,
  // 키 칩 배경 (바탕)
  chipBg: p.muted,
  // 확인 전 (상태). 기호 ● 로 작업 중 스피너와 갈린다.
  unseen: p.work,
  // 끝난 팀원·호출 (상태)
  done: p.subtle,
  // 경고 신호: 게이지·ctx 85% 이상, 캐시 1분 미만, 도구 10분 경과, 원격 끊김, 오류 줄, 점검 누락, 아티팩트 원본 없음
  warn: p.stop,
  // 성공 신호: 토스트, 점검 찾음, 아티팩트 로컬 원본, 게이지 낮음
  ok: p.work,
  // 마크다운 코드·인용, 기록 머리줄, 이벤트 기호 (데이터)
  code: p.workTool,
  // diff 더한 줄·지운 줄 글자 (데이터)
  diffAdd: p.work,
  diffDel: p.stop,
  // Claude Desktop Cowork(#304) 세션은 claude 와 같은 색이다.
  tools: { ...p.tools, cowork: p.tools.claude },
});
export const PALETTES = Object.fromEntries(Object.entries({ dark: DARK, light: LIGHT, contrast: CONTRAST, 'dark-cb': DARK_CB, 'light-cb': LIGHT_CB }).map(([k, p]) => [k, withAliases(p)]));
export let PALETTE = PALETTES[paletteName(THEME, COLOR_BLIND)];

export const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(';');

// 색 깊이 (#456, Q5). truecolor(24비트 38;2), 256(38;5 의 6x6x6 큐브+회색), 16(기본 ANSI 30~37·90~97).
// 팔레트 값은 그대로 24비트로 두고, 낮은 깊이에서는 style() 이 그릴 때 가장 가까운 색으로 바꾼다.
// 고르는 순서: AITOP_COLOR(bin 이 --color > 환경 변수 > 설정 파일 color 로 정한다) → 자동 감지(detectColorDepth).
export const COLOR_DEPTHS = ['truecolor', '256', '16'];
const depthValue = (v) => (v === '24bit' ? 'truecolor' : COLOR_DEPTHS.includes(v) ? v : null);

// 자동 감지는 보수적이다: 24비트를 못 그린다고 확실히 알 때만 낮춘다. 그 밖에는 지금처럼 24비트다.
// COLORTERM 이 없어도 24비트를 그리는 터미널이 많아서(SSH 로 들어온 세션은 COLORTERM 이 넘어오지 않는다)
// "COLORTERM 이 없으면 256" 으로 하면 기존 사용자 대부분의 화면이 바뀐다. 그래서 알려진 경우만 낮춘다.
// - GNU screen(STY): 4.x 는 24비트를 못 넘기고, 바깥 터미널의 COLORTERM 을 물려받으므로 COLORTERM 보다 먼저 본다 → 256
// - COLORTERM=truecolor|24bit → 24비트
// - macOS 기본 Terminal.app(TERM_PROGRAM=Apple_Terminal): 24비트 코드를 엉뚱한 색으로 그린다 → 256
// - 리눅스 콘솔(TERM=linux): 16색 → 16
// tmux 는 바깥 터미널이 24비트를 못 그리면 tmux 가 직접 256색으로 바꿔 주므로 낮추지 않는다.
// 돌려주는 why 는 --doctor 가 근거로 보인다.
export function detectColorDepth(env = process.env) {
  if (env.STY) return { depth: '256', why: 'STY' };
  const ct = String(env.COLORTERM ?? '').toLowerCase();
  if (ct === 'truecolor' || ct === '24bit') return { depth: 'truecolor', why: 'COLORTERM' };
  if (env.TERM_PROGRAM === 'Apple_Terminal') return { depth: '256', why: 'TERM_PROGRAM' };
  if (env.TERM === 'linux') return { depth: '16', why: 'TERM' };
  return { depth: 'truecolor', why: 'default' };
}

export function pickColorDepth(env = process.env) {
  const v = depthValue(env.AITOP_COLOR);
  return v ? { depth: v, why: 'option' } : detectColorDepth(env);
}

export let COLOR_DEPTH = pickColorDepth().depth;
// 테스트용: 색 깊이를 바꾼다. 이전 값을 돌려준다.
export function _setColorDepth(depth) {
  const prev = COLOR_DEPTH;
  COLOR_DEPTH = depthValue(depth) ?? 'truecolor';
  return prev;
}

// 색 거리는 CIELAB(ΔE76)로 잰다. WCAG 상대 휘도는 낮춘 색의 대비를 지키는 데 쓴다.
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const linear = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
function lab(rgb) {
  const [r, g, b] = rgb.map(linear);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const Y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const Z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}
const dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const toHex = (rgb) => '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('');

// 256색 후보: 16~231 큐브(단계 0,95,135,175,215,255)와 232~255 회색(8+10i). 0~15 는 터미널마다 색이 달라 쓰지 않는다.
const CUBE = [0, 95, 135, 175, 215, 255];
let XTERM256;
const xterm256 = () =>
  (XTERM256 ??= [
    ...Array.from({ length: 216 }, (_, i) => [16 + i, [CUBE[Math.floor(i / 36)], CUBE[Math.floor(i / 6) % 6], CUBE[i % 6]]]),
    ...Array.from({ length: 24 }, (_, i) => [232 + i, [8 + 10 * i, 8 + 10 * i, 8 + 10 * i]]),
  ].map(([n, rgb]) => ({ n, rgb, lab: lab(rgb), lum: luminance(rgb) })));

const ratio = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
// 낮춘 색표의 글자 대비 규칙: 원래 대비가 4.5:1 이상이면 낮춘 뒤에도 4.5:1 과 원래의 90% 중 큰 값 이상, 그보다 낮은 장식 색은 원래의 90% 이상.
export const keptContrast = (c) => (c >= 4.5 ? Math.max(4.5, c * 0.9) : c * 0.9);

// 가장 가까운 256색 번호. on 을 주면(글자 뒤 배경 #rrggbb) 그 배경과의 대비가 keptContrast 이상인 후보 중에서 고른다.
// 글자색은 실제 배경(낮춘 뒤의 배경)과 원래 대비를 함께 받아 대비가 무너지지 않게 한다 (theme.test.mjs 가 잰다).
export function to256(h, on = null, want = 0) {
  const a = lab(rgbOf(h));
  const onLum = on == null ? null : luminance(rgbOf(on));
  let best = null;
  for (const c of xterm256()) {
    if (onLum != null && ratio(c.lum, onLum) < want) continue;
    const d = dist(a, c.lab);
    if (!best || d < best.d) best = { n: c.n, d };
  }
  // 대비를 지키는 후보가 없으면 그냥 가장 가까운 색. 큐브에 흰색·검정이 있어 실제로는 일어나지 않는다.
  return best ? best.n : to256(h);
}

// 256색 번호의 #rrggbb.
export function hex256(n) {
  if (n >= 232) return toHex(Array(3).fill(8 + 10 * (n - 232)));
  const i = n - 16;
  return toHex([CUBE[Math.floor(i / 36)], CUBE[Math.floor(i / 6) % 6], CUBE[i % 6]]);
}

// 글자·배경 한 쌍을 256색으로. 배경은 가장 가까운 색, 글자는 그 배경(없으면 테마의 터미널 배경 검정·흰색)에서 대비를 지킨다.
export function pair256(fg, bg, light = false) {
  const b = bg ? to256(bg) : null;
  if (!fg) return { fg: null, bg: b };
  const base = bg ?? (light ? '#ffffff' : '#000000');
  const on = b == null ? base : hex256(b);
  return { fg: to256(fg, on, keptContrast(ratio(luminance(rgbOf(fg)), luminance(rgbOf(base))))), bg: b };
}

// 16색 기준값 (xterm 기본). 실제 색은 터미널 테마가 정하므로 번호를 고르는 데만 쓴다.
export const ANSI16 = ['#000000', '#cd0000', '#00cd00', '#cdcd00', '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5', '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff'];
const GRAYS16 = [0, 8, 7, 15].map((n) => ({ n, L: lab(rgbOf(ANSI16[n]))[0] }));

// 가장 가까운 기본 ANSI 번호(0~15). 16색은 채도가 높아 Lab 거리로 고르면 옅은 색이 다 회색이 되므로
// 색상(hue)으로 계열을 고르고 밝기(L* 60 이상이거나 가장 센 채널이 95% 이상이면 밝은 색)로 보통·밝은 색을 고른다. 주황은 빨강으로 본다. 채도가 낮으면 회색 네 단계(0, 8, 7, 15) 중 밝기가 가까운 것.
// 배경(role 'bg')은 터미널 배경과 대비가 2:1 이 안 되는 옅은 띠(선택 행, 대기 행, 배경 띠, diff 배경)면 null 로 그리지 않는다.
// 16색에서 그런 띠는 터미널 배경과 같거나 글자를 덮는 진한 색이 되기 때문이다. 선택 행·대기 행은 기호(▶, ◆)와 굵기로 남는다.
// 칩(키 안내, 로고)처럼 진한 배경은 그대로 바꾼다.
export function to16(h, role = 'fg', light = false) {
  const rgb = rgbOf(h);
  if (role === 'bg') {
    const l = luminance(rgb);
    const t = light ? 1 : 0;
    if ((Math.max(l, t) + 0.05) / (Math.min(l, t) + 0.05) < 2) return null;
  }
  const [r, g, b] = rgb.map((x) => x / 255);
  const mx = Math.max(r, g, b);
  const d = mx - Math.min(r, g, b);
  const L = lab(rgb)[0];
  if (d < 0.12 || d / mx < 0.25) return GRAYS16.reduce((p, q) => (Math.abs(q.L - L) < Math.abs(p.L - L) ? q : p)).n;
  const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hue = (x * 60 + 360) % 360;
  // 빨강 1, 노랑 3, 초록 2, 청록 6, 파랑 4, 자주 5
  const base = hue < 30 || hue >= 330 ? 1 : hue < 70 ? 3 : hue < 160 ? 2 : hue < 210 ? 6 : hue < 260 ? 4 : 5;
  return L >= 60 || mx >= 0.95 ? base + 8 : base;
}

// 글자·배경 한 쌍을 16색 번호로. 배경이 없으면(또는 옅은 띠라 그리지 않으면) 글자가 터미널 배경색(어두운 테마 0, 밝은 테마 15)이 되지 않게 8 로 올린다.
// 테두리처럼 배경에 가까운 장식이 사라지지 않게 하려는 것이다. 칩 위 글자(onChip)는 칩 배경이 있으므로 그대로 둔다.
export function pair16(fg, bg, light = false) {
  const b = bg ? to16(bg, 'bg', light) : null;
  let f = fg ? to16(fg, 'fg', light) : null;
  if (f != null && b == null && f === (light ? 15 : 0)) f = 8;
  return { fg: f, bg: b };
}

const CODES = new Map();
const sgr16 = (n, base) => `\x1b[${base + (n & 7) + (n >= 8 ? 60 : 0)}m`;
// 글자·배경 색 코드. 24비트는 예전과 같은 바이트를 낸다 (화면 스냅숏이 그대로다).
function colorCodes(fg, bg) {
  if (COLOR_DEPTH === 'truecolor') return (fg ? `\x1b[38;2;${hex(fg)}m` : '') + (bg ? `\x1b[48;2;${hex(bg)}m` : '');
  const light = THEME === 'light';
  const key = `${COLOR_DEPTH}${light ? 'l' : 'd'}${fg ?? ''}/${bg ?? ''}`;
  let code = CODES.get(key);
  if (code === undefined) {
    if (COLOR_DEPTH === '256') {
      const p = pair256(fg, bg, light);
      code = (p.fg == null ? '' : `\x1b[38;5;${p.fg}m`) + (p.bg == null ? '' : `\x1b[48;5;${p.bg}m`);
    } else {
      const p = pair16(fg, bg, light);
      const [f, b] = [p.fg, p.bg];
      code = (f == null ? '' : sgr16(f, 30)) + (b == null ? '' : sgr16(b, 40));
    }
    CODES.set(key, code);
  }
  return code;
}

export function style({ fg, bg, bold, dim, italic } = {}) {
  if (NO_COLOR) return '';
  let s = '\x1b[0m';
  if (bold) s += '\x1b[1m';
  if (dim) s += '\x1b[2m';
  if (italic) s += '\x1b[3m';
  if (fg || bg) s += colorCodes(fg, bg);
  return s;
}

export const RESET = NO_COLOR ? '' : '\x1b[0m';

// OSC 8 클릭 링크 (#305). 색을 끈 화면(NO_COLOR, 파이프·파일 출력은 bin 이 NO_COLOR 를 켠다)과 터미널이 아닌 출력에서는 늘 평문이다.
// 그 밖에는 FORCE_HYPERLINK(1/0, supports-hyperlinks 관례)가 있으면 따르고, 없으면 OSC 8 을 그린다고 알려진 터미널만 켠다.
// tmux 는 3.4 부터 링크를 넘기고 그 전 판은 모르는 OSC 를 삼키므로 켠다. GNU screen 과 리눅스 콘솔은 끈다.
export function hyperlinks(env = process.env, tty = Boolean(process.stdout?.isTTY)) {
  if (env.NO_COLOR || !tty) return false;
  const force = env.FORCE_HYPERLINK;
  if (force != null && force !== '') return !['0', 'false'].includes(force);
  const term = env.TERM ?? '';
  if (term === 'dumb' || term === 'linux' || env.STY) return false;
  if (env.TMUX || env.WT_SESSION || env.KITTY_WINDOW_ID || env.WEZTERM_PANE || env.KONSOLE_VERSION || env.DOMTERM) return true;
  if (Number(env.VTE_VERSION) >= 5000) return true;
  if (/^(iTerm\.app|WezTerm|vscode|ghostty|Hyper|Tabby|rio|WarpTerminal)$/.test(env.TERM_PROGRAM ?? '')) return true;
  return /kitty|alacritty|foot|ghostty|wezterm/.test(term);
}

let LINKS = hyperlinks();
export const linksOn = () => LINKS;
// 테스트용: 링크 그리기를 켜고 끈다. 이전 값을 돌려준다.
export function _setLinks(on) {
  const prev = LINKS;
  LINKS = Boolean(on);
  return prev;
}
// 글자 t 를 url 로 가는 링크로 감싼다. 폭 계산은 감싸기 전의 t 로 한다 (draw.mjs line).
export const osc8 = (url, t) => `\x1b]8;;${url}\x1b\\${t}\x1b]8;;\x1b\\`;

// 하루 예산 경고. 주의(예상이 예산의 80% 이상)는 주의 신호색을, 초과 예상은 경고 신호색을 쓴다.
export const BUDGET_TOKEN = { caution: 'caution', warn: 'warn' };
const budgetColor = (P) => ({ caution: P[BUDGET_TOKEN.caution], warn: P[BUDGET_TOKEN.warn] });
export let BUDGET_COLOR = budgetColor(PALETTE);

const phaseColor = (P) => ({ tool: P.workTool, team: P.work, think: P.work, write: P.work, waiting: P.wait, idle: P.idle, ended: P.ended, done: P.done, unseen: P.unseen, stopped: P.stop });
export let PHASE_COLOR = phaseColor(PALETTE);

// 실행 중 테마 바꾸기 (#389). theme 은 THEMES 중 하나, colorBlind 는 시작 때 정한 색약 여부가 기본이다.
// 팔레트와 파생 상수를 함께 다시 묶는다. 설정 파일이나 환경 변수는 건드리지 않는다.
export function setTheme(theme, colorBlind = COLOR_BLIND) {
  if (!THEMES.includes(theme)) throw new Error(`unknown theme: ${theme}`);
  THEME = theme;
  PALETTE = PALETTES[paletteName(theme, colorBlind)];
  BUDGET_COLOR = budgetColor(PALETTE);
  PHASE_COLOR = phaseColor(PALETTE);
  return paletteName(theme, colorBlind);
}

// t 키 (#389): dark → light → contrast → dark 로 돌린다. 색약 모드면 dark-cb → light-cb → contrast → dark-cb 다.
// 색이 꺼져 있으면(NO_COLOR) 바꿀 것이 없으므로 아무것도 하지 않고 null 을 돌려준다. 바꿨으면 새 테마 이름.
export const nextTheme = (theme) => THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
export function cycleTheme() {
  if (NO_COLOR) return null;
  setTheme(nextTheme(THEME));
  return THEME;
}

// 상자 테두리. 포커스가 있으면 강조색으로, 색이 없으면 굵은 선으로 구분한다.
export const EDGE = {
  normal: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' },
  heavy: { tl: '┏', tr: '┓', bl: '┗', br: '┛', h: '━', v: '┃' },
};
