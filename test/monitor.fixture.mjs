// 모니터 화면(#441, #448) 시험 픽스처: 가짜 수집기 값(view.sys)과 세션. 벽시계를 쓰지 않고 NOW 로 고정한다.
// 잔디 데이터는 세션의 시간별 토큰 장부(activity, 키 = 1시간 칸 시작 ms)다. 칸은 NOW 가 든 칸에서 거꾸로 센다.
export const NOW = Date.UTC(2026, 11, 15, 3, 0, 42);
export const HOUR = 3600_000;
const GB = 1024 ** 3;
const MB = 1024 ** 2;
export const LAST = Math.floor(NOW / HOUR) * HOUR;

// ago: 몇 칸 전(0 = 지금 칸) → 토큰.
export const book = (byAgo) => Object.fromEntries(Object.entries(byAgo).map(([ago, v]) => [LAST - Number(ago) * HOUR, v]));

export function fakeSys({ net = true } = {}) {
  return {
    latest: { t: NOW, cpu: 0.37, mem: { used: 12.7 * GB, total: 31 * GB }, rx: net ? 1.2 * MB : null, tx: net ? 84 * 1024 : null, cores: 8, caps: { net } },
  };
}

// 받은 순서(collect 정렬)가 화면 순서다. 원격·종료 세션은 화면에 나오지 않아야 한다.
// fix-login 의 2칸 전 82k 가 화면 전체의 최댓값이다 (4단계).
export const sessions = () => [
  {
    id: 'c', tool: 'claude', name: 'docs-cleanup', live: true, pid: 303, status: 'waiting', phase: { kind: 'waiting', args: { what: 'approve Bash' } }, updatedAt: NOW - 12_000,
    tokens: { total: 400_000 }, cost: 0.4, costNoCache: 0.1, activity: book({ 0: 20_000, 1: 40_000, 5: 10_000, 30: 999 }), members: [],
  },
  {
    id: 'a', tool: 'claude', name: 'fix-login', live: true, pid: 101, status: 'busy', phase: { kind: 'tool', args: { what: 'Bash $ npm test' } }, updatedAt: NOW - 1000,
    tokens: { total: 200_000 }, cost: 2, costNoCache: 1, activity: book({ 0: 41_000, 2: 82_000, 3: 20_500, 9: 1 }), members: [{ id: 'm1', name: 'Explore', status: 'busy', phase: { kind: 'tool' } }],
  },
  {
    id: 'b', tool: 'codex', name: 'api-refactor', live: true, pid: 202, status: 'busy', phase: { kind: 'thinking' }, updatedAt: NOW - 2000,
    tokens: { total: 60_000 }, cost: 0.6, costNoCache: 0.2, activity: book({ 1: 30_000, 23: 30_000 }), members: [],
  },
  { id: 'd', tool: 'cowork', name: 'desktop-task', live: true, pid: null, status: 'idle', phase: { kind: 'idle' }, updatedAt: NOW - 600_000, tokens: { total: 0 }, cost: 0, activity: {}, members: [] },
  { id: 'f', tool: 'gemini', name: 'gemini-cli', live: true, pid: 404, status: 'live', phase: { kind: 'idle' }, members: [] },
  { id: 'r', tool: 'claude', name: 'remote-one', live: true, pid: 101, host: 'box', status: 'busy', phase: { kind: 'tool' }, activity: book({ 0: 999_999 }), members: [] },
  { id: 'e', tool: 'claude', name: 'old', live: false, pid: null, status: 'ended', phase: { kind: 'ended' }, activity: book({ 0: 999_999 }), members: [] },
];

export const usage = () => ({ today: { cost: 5.38, costNoCache: 1.2, tokens: 3_600_000 }, week: { cost: 40, tokens: 1e7 }, lastHour: { cost: 0 }, days7: [] });

export const monitorView = (over = {}) => ({
  data: { sessions: sessions(), at: NOW, errors: [], usage: usage() },
  monitor: true,
  monitorSel: 'a',
  sys: fakeSys(),
  wsl: true,
  frame: 0,
  filter: '',
  pins: [],
  sort: 'default',
  group: 'none',
  ...over,
});
