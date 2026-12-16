// 모니터 화면(#441) 시험 픽스처: 가짜 수집기 값(view.sys)과 세션. 벽시계를 쓰지 않고 NOW 로 고정한다.
export const NOW = Date.UTC(2026, 11, 15, 3, 0, 42);
const GB = 1024 ** 3;
const MB = 1024 ** 2;

function series() {
  const cpu = [];
  const mem = [];
  const rx = [];
  const tx = [];
  for (let i = 0; i <= 180; i++) {
    const t = NOW - (180 - i) * 1000;
    // 끝 무렵(30~15초 전)에 90% 를 넘는 봉우리: 주의 색 구간.
    cpu.push({ t, v: 0.2 + 0.15 * Math.sin(i / 7) + (i > 150 && i < 165 ? 0.55 : 0) });
    mem.push({ t, used: 11.2 * GB + i * 1e6, total: 31.3 * GB });
    rx.push({ t, bps: 200e3 + 150e3 * Math.sin(i / 5) ** 2 });
    tx.push({ t, bps: 40e3 + 30e3 * Math.cos(i / 9) ** 2 });
  }
  return { cpu, mem, rx, tx };
}

// cores 8: procs 의 cpu(코어 단위) 0.96 → PC 전체의 12%.
export function fakeSys({ net = true } = {}) {
  return {
    latest: { t: NOW, cpu: 0.37, mem: { used: 11.2 * GB, total: 31.3 * GB }, rx: net ? 1.2 * MB : null, tx: net ? 84 * 1024 : null, cores: 8, caps: { net, procs: true } },
    series: net ? series() : { ...series(), rx: [], tx: [] },
    procs: new Map([
      [101, { cpu: 0.96, rss: 420 * MB, count: 4, top: [{ name: 'npm test', cpu: 0.64 }, { name: 'node', cpu: 0.24 }] }],
      [202, { cpu: 0.32, rss: 180 * MB, count: 1, top: [] }],
      [303, { cpu: 0, rss: 210 * MB, count: 1, top: [] }],
      // 404 는 첫 표본이라 CPU 를 아직 모른다.
      [404, { cpu: null, rss: 90 * MB, count: 1, top: [] }],
    ]),
  };
}

const beats = (offs, out = 800) => offs.map((o) => ({ at: NOW - o * 1000, out }));

// 받은 순서(collect 정렬)는 CPU 순과 다르게 둔다. 원격·종료 세션은 화면에 나오지 않아야 한다.
export const sessions = () => [
  { id: 'c', tool: 'claude', name: 'docs-cleanup', live: true, pid: 303, status: 'waiting', phase: { kind: 'waiting' }, beats: [], members: [] },
  { id: 'a', tool: 'claude', name: 'fix-login', live: true, pid: 101, status: 'busy', phase: { kind: 'tool' }, beats: beats([2, 9, 14, 30, 41, 55, 70]), members: [] },
  { id: 'b', tool: 'codex', name: 'api-refactor', live: true, pid: 202, status: 'busy', phase: { kind: 'thinking' }, beats: beats([5, 22, 48], 3000), members: [] },
  { id: 'd', tool: 'cowork', name: 'desktop-task', live: true, pid: null, status: 'idle', phase: { kind: 'idle' }, beats: [], members: [] },
  { id: 'f', tool: 'gemini', name: 'gemini-cli', live: true, pid: 404, status: 'live', phase: { kind: 'idle' }, members: [] },
  { id: 'r', tool: 'claude', name: 'remote-one', live: true, pid: 101, host: 'box', status: 'busy', phase: { kind: 'tool' }, members: [] },
  { id: 'e', tool: 'claude', name: 'old', live: false, pid: null, status: 'ended', phase: { kind: 'ended' }, members: [] },
];

export const monitorView = (over = {}) => ({
  data: { sessions: sessions(), at: NOW, errors: [] },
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
