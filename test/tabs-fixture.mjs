// 메뉴 탭(#489) 시험용 고정 데이터 (#480 대시보드 픽스처에서 옮김). 탭 2~5 패널이 모두 내용을 갖게 진행 상황·비용·리소스·한도 픽스처를 하나로 모았다.
// 시각은 AT 하나로 고정하고, 시각 글(15:08 등)이 지역 시간대에 따라 바뀌지 않게 부르는 쪽이 TZ=UTC 로 돌린다.
import { hourStart, dayKey, lastDays } from '../src/sources/common.mjs';

export const AT = Date.UTC(2026, 11, 18, 15, 8, 30);
const m = (n) => AT - n * 60_000;
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const res = (cpu, rss, shared = 1) => ({ cpu, rss, procs: 3, shared, at: AT });

export const SESSIONS = [
  {
    id: 'a', name: 'fix-login', tool: 'claude', live: true, status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash $ npm test' } }, waitSince: m(2), updatedAt: m(2), pid: 4415,
    context: { used: 164_000, window: 200_000 }, resources: res(1, 455 * MB),
    events: [{ at: m(3), kind: 'prompt', text: '로그인 고쳐 줘' }], series: [{ at: m(3), kind: 'prompt' }, { at: m(2), kind: 'wait' }],
  },
  {
    id: 'b', name: 'docs-cleanup', tool: 'codex', live: true, status: 'busy', phase: { kind: 'tool', args: { what: 'apply_patch README.md' } }, toolStartedAt: m(36), updatedAt: m(0.2), pid: 4120,
    context: { used: 120_000, window: 258_400 }, resources: res(18.4, 612 * MB),
    events: [{ at: m(0.4), kind: 'tool', text: 'apply_patch README.md' }],
  },
  {
    id: 'c', name: 'release-notes', tool: 'claude', live: true, status: 'busy', phase: { kind: 'think' }, updatedAt: m(1), pid: 4388,
    context: { used: 30_000, window: 200_000 }, resources: res(9, 480 * MB),
    events: [{ at: m(6), kind: 'prompt', text: 'PR 설명 초안 써 줘' }, { at: m(3), kind: 'tool', text: '$ git status' }], series: [{ at: m(6), kind: 'prompt' }],
  },
  {
    id: 'd', name: 'hq', tool: 'claude', live: true, status: 'idle', phase: { kind: 'idle' }, updatedAt: m(4.5), cacheExpiresAt: AT + 40_000, cacheTtl: 300, pid: 3907,
    context: { used: 980_000, window: 1_000_000 }, resources: res(0, 301 * MB),
    events: [{ at: m(13), kind: 'reply', text: '정리했습니다' }], series: [{ at: m(13), kind: 'end' }],
  },
  { id: 'e', name: 'auth-bot', tool: 'claude', live: true, status: 'idle', phase: { kind: 'stopped', msg: 'stopAuth' }, updatedAt: m(20) },
  { id: 'g', name: 'idle-long', tool: 'claude', live: true, status: 'idle', phase: { kind: 'idle' }, updatedAt: m(1), cacheExpiresAt: AT + 30 * 60_000, cacheTtl: 3600 },
  { id: 'f', name: 'old', tool: 'codex', live: false, status: 'ended', phase: { kind: 'ended' }, events: [{ at: m(30), kind: 'reply', text: '끝' }] },
].map((s) => ({ files: [], turns: [], members: [], artifacts: [], cost: 1, model: 'claude-opus-5-5', cwd: '/work/demo', ...s }));

const COSTS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 4, 9, 12, 8, 3, 0, 0, 0, 0, 0, 0, 0, 2, 6, 10, 14, 18, 22, 30, 26, 20, 15, 12, 9, 6, 3, 2, 0, 0, 0, 0, 0, 5, 8, 12, 17, 21, 17];

export function usage() {
  const today = dayKey(AT);
  const yesterday = lastDays(2, AT)[1];
  return {
    now: AT,
    today: { tokens: 230e6, cost: 117.2, costNoCache: 21.4, unknown: false },
    week: { tokens: 1, cost: 1589, costNoCache: 300, unknown: false },
    lastHour: { cost: 17.1, costNoCache: 3 },
    hourly: COSTS.map((cost, i) => ({ at: hourStart(AT) - (COSTS.length - 1 - i) * 3600_000, tokens: cost ? 1 : 0, cost, unknown: false, tools: {}, models: {} })),
    books: [
      { tool: 'claude', days: { [today]: { tokens: 1, cost: 85.6, costNoCache: 15, models: { 'claude-opus-5-5': { tokens: 1, cost: 70.3, u: [10e6, 3e6, 190e6, 14e6, 0] }, 'claude-sonnet-5': { tokens: 1, cost: 15.3 } } }, [yesterday]: { tokens: 1, cost: 50, costNoCache: 9, models: { 'claude-opus-5-5': { tokens: 1, cost: 50 } } } } },
      { tool: 'codex', days: { [today]: { tokens: 1, cost: 31.6, costNoCache: 6.4, models: { 'gpt-5.5': { tokens: 1, cost: 31.6, u: [1e6, 0, 0, 0, 0] } } } } },
    ],
    loading: null,
  };
}

export const LIMITS = { at: AT - 120_000, fiveHour: { pct: 41, resetsAt: AT + 2 * 3600_000 }, sevenDay: { pct: 83, resetsAt: AT + 3 * 86_400_000 } };

// 리소스 패널 값 (bin 이 view.res 에 넣는 모양). 이력은 2분(120 표본).
export const RES = {
  sys: { t: AT, cpu: 0.32, mem: { used: 10.8 * GB, total: 31 * GB }, rx: 18 * 1024, tx: 2 * 1024, cores: 8, caps: { net: true } },
  history: Array.from({ length: 120 }, (_, i) => ({ t: AT - (119 - i) * 1000, cpu: i < 60 ? 0.2 : i < 100 ? 0.45 : 0.9, mem: 0.35 })),
  self: { pid: 4502, cpu: 2, rss: 88 * MB },
  method: 'proc',
  wsl: true,
};

export const data = (extra = {}) => ({ sessions: SESSIONS, usage: usage(), errors: [], at: AT, limits: LIMITS, ...extra });

// 실시간 화면의 view (bin 이 켜는 tabs·menu 와 표 상태 칸).
export const tabsView = (extra = {}) => ({
  data: data(),
  tabs: true,
  menu: 'sessions',
  res: RES,
  selectedId: 'a',
  showDetail: 'auto',
  detailBy: { narrow: null, normal: null, wide: null },
  frame: 0,
  tab: 'now',
  filter: '',
  searching: false,
  help: false,
  period: false,
  focus: null,
  costMode: 'api',
  sort: 'default',
  group: 'none',
  pins: [],
  showEnded: true,
  budgetDay: 10,
  ...extra,
});
