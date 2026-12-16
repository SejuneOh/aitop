// 칸 수가 정해진 자리에 그리는 기호: 상자 테두리, 가로줄, 막대, 상태 기호, 선택 표시.
// 모두 동아시아 폭이 모호한(A) 글자라, 2칸으로 그리는 터미널(AITOP_AMBIGUOUS=wide)에서는 1칸 ASCII 로 바꾼다.
// 그 밖의 글(·, → 등)은 text.mjs 의 width 가 2칸으로 세어 자리를 맞춘다.
// 그릴 때마다 고르므로 setAmbiguous 를 부른 뒤에도 바로 따른다.
import { ambiguousWide } from '../text.mjs';
import { EDGE, NO_COLOR } from './theme.mjs';

const NORMAL = {
  edge: EDGE,
  rule: '─',
  // 색이 없으면 채운 칸(█)과 빈칸(░)을 모양으로 가른다 (#293).
  bar: NO_COLOR ? { fill: '█', empty: '░' } : { fill: '▃', empty: '▃' },
  week: '▁▂▃▄▅▆▇█',
  // 시작할 때 헤더의 집계 진행 막대. 색이 없으면 채운 칸과 빈칸이 모양으로 갈리도록 ASCII 로 그린다.
  progress: NO_COLOR ? { l: '[', r: ']', fill: '#', empty: '.' } : { l: '▕', r: '▏', fill: '█', empty: '░' },
  // 모니터 잔디(#448)의 칸: 0(빈 칸)과 1~4 단계. 색이 있으면 같은 ■ 를 팔레트의 단계 색(heat)으로 칠하고,
  // 색이 없으면(NO_COLOR) 모양으로 단계가 갈린다 (빈 칸 · → ░ ▒ ▓ █).
  heat: NO_COLOR ? ['·', '░', '▒', '▓', '█'] : ['■', '■', '■', '■', '■'],
  // 상태 기호. 색이 없거나(NO_COLOR) 색약 팔레트여도 모양만으로 갈리도록 서로 겹치지 않게 둔다 (test/glyphs.test.mjs).
  // 기호 하나에는 뜻 하나만 둔다 (GLYPH_MEANING, test/glyph-meaning.test.mjs). 응답 대기는 깜빡이지 않는다: 움직이는 것은 스피너 하나.
  waiting: '◆',
  unseen: '●',
  // 상태를 모르는 실행 중 세션(Gemini 프로세스만 보임). 확인 전 ● 와 겹치지 않게 반쯤 찬 원.
  live: '◐',
  idle: '○',
  ended: '·',
  // 오류로 멈춤: 돌지 않는 ! 로 작업 중(스피너)과 구분한다.
  stopped: '!',
  done: '✓',
  select: '▌',
  tool: '▍',
  hot: '▲',
  member: '├─ ',
  memberLast: '└─ ',
  // 호출 트리(--report trace)의 이어지는 가지, 묶음 수, 완료·실패 표시.
  memberPipe: '│  ',
  times: '×',
  traceDone: '✓',
  traceFail: '✗',
  event: '•',
  cursor: '▏',
  pin: '★',
  // 팀원 행의 작업 경과 시간 앞 표시 (◷3m12s). IDLE 칸 자리에 서서 '마지막 활동 후' 로 읽히지 않게 한다 (#265).
  // ⏱ 는 이모지라 2칸으로 그리는 터미널이 있어 폭이 늘 1칸(N)인 시계 모양 ◷ 를 쓴다.
  elapsed: '◷',
  // 작업 중: 헤더 수, 호출 트리 실행 중 (스피너가 돌지 않는 자리). 점자는 폭이 늘 1칸(N)이다.
  working: '⠿',
  // 장부를 못 읽었을 때 화면 세션 누적 토큰.
  sum: 'Σ',
  // 묶기(g) 화면의 묶음 머리.
  group: '▾',
};

const SAFE = {
  edge: {
    normal: { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' },
    heavy: { tl: '#', tr: '#', bl: '#', br: '#', h: '=', v: '#' },
  },
  rule: '-',
  // 색이 없어도 채운 칸과 빈칸이 모양으로 갈리게 한다.
  bar: { fill: '#', empty: NO_COLOR ? '.' : '#' },
  week: '_.:-=+*#',
  progress: { l: '[', r: ']', fill: '#', empty: '.' },
  // 잔디 칸. 색이 있으면 빈 칸 . 과 쓴 칸 # (단계는 색), 색이 없으면 . : + * # 로 단계가 갈린다.
  heat: NO_COLOR ? ['.', ':', '+', '*', '#'] : ['.', '#', '#', '#', '#'],
  // 상태 기호는 서로, 그리고 선택 > · 접힘 + - 와도 겹치지 않게 둔다.
  // 응답 대기는 묻는 ? 로, 멈춤은 기본 세트와 같은 ! 로 둔다. 색약 팔레트에서 둘 다 노랑 계열이라 기호로만 갈린다.
  waiting: '?',
  unseen: '*',
  live: '@',
  idle: 'o',
  ended: '.',
  stopped: '!',
  // 폭이 모호하지 않아(N) 그대로 둔다.
  done: '✓',
  select: '>',
  tool: '|',
  hot: '^',
  member: '|- ',
  memberLast: '`- ',
  memberPipe: '|  ',
  times: 'x',
  // 완료·실패는 폭이 모호하지 않아(N) 기본 세트와 같다. + 는 접힘(+N), x 는 묶음 수(x3)와 겹친다.
  traceDone: '✓',
  traceFail: '✗',
  // 확인 전 * 와 겹치지 않게 목록 점은 - 로 둔다.
  event: '-',
  cursor: '|',
  // 확인 전 * 와 겹치지 않게.
  pin: '#',
  // ◷ 는 폭이 N 이라 그대로 둔다. ~ 는 게이지·예상 값과 겹친다 (#376).
  elapsed: '◷',
  working: '⠿',
  sum: 'sum',
  // - 는 가로줄·접힘, > 는 선택과 겹쳐 v 로 둔다.
  group: 'v',
};

export const glyphs = () => (ambiguousWide() ? SAFE : NORMAL);

// 도움말 범례처럼 기본 기호로 적어 둔 글을 지금 기호로 바꾼다.
const SWAP = { '◆': 'waiting', '●': 'unseen', '◐': 'live', '○': 'idle', '!': 'stopped', '✓': 'done', '·': 'ended', '★': 'pin', '▲': 'hot' };

// 표의 상태 칸과 그 앞뒤에 서는 기호, 팀원 경과 시간 앞 표시(elapsed), 헤더의 작업 중 수(working). 세트마다 서로 달라야 한다.
export const STATUS_KEYS = ['waiting', 'unseen', 'live', 'idle', 'stopped', 'done', 'ended', 'select', 'pin', 'elapsed', 'working'];

// 뜻이 있는 기호의 키 → 뜻. 뜻이 같으면 글자가 같아도 되고, 뜻이 다르면 글자가 달라야 한다 (test/glyph-meaning.test.mjs).
export const GLYPH_MEANING = {
  waiting: 'waiting', unseen: 'unseen', live: 'live', idle: 'idle', ended: 'ended',
  stopped: 'stopped', done: 'done', traceDone: 'done', traceFail: 'fail',
  working: 'working', select: 'select', tool: 'toolLive', hot: 'hot', times: 'count',
  event: 'bullet', cursor: 'cursor', pin: 'pin', elapsed: 'elapsed', sum: 'sum', group: 'group',
};
// 구조 글자(상자·가로줄·가지·막대)는 뜻이 아니라 모양이라 따로 둔다.
export const STRUCTURE_KEYS = ['edge', 'rule', 'bar', 'week', 'progress', 'heat', 'member', 'memberLast', 'memberPipe'];
export const glyphSets = () => ({ NORMAL, SAFE });
export const legendMark = (t) => (SWAP[t] ? glyphs()[SWAP[t]] : t);
