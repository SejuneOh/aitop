// 모니터 화면(#441)에 쓸 시스템·세션 프로세스 사용량을 모은다 (#439). 화면은 여기서 만들지 않는다.
// 읽기만 한다: 디스크에 쓰지 않고, 프로세스에 신호를 보내지 않고, 네트워크 요청을 하지 않는다. 값은 메모리 고리 버퍼(최근 3분)에만 둔다.
//
// 쓰는 법:
//   const st = createSysStat();               // 시험은 { now, os, platform, readFile, table, runNetstat, ticks, netTimeoutMs } 를 바꿔 끼운다
//   st.sample({ detail, pids });              // 1초마다 부른다. detail=false 면 시스템 CPU·RAM 만 (os.cpus() 한 번 + totalmem·freemem)
//                                             // detail=true 면 네트워크와 pids(세션 에이전트 pid 목록)의 프로세스 트리도
//   st.series()  → { cpu: [{ t, v }], mem: [{ t, used, total }], rx: [{ t, bps }], tx: [{ t, bps }] }
//                  t: ms. cpu v: PC 전체 사용률 0..1. mem: 바이트. bps: 초당 바이트. 최근 3분(windowMs)만, 오래된 것부터.
//                  첫 표본처럼 차이를 낼 수 없으면 점을 넣지 않는다. 네트워크를 모르는 OS(Windows)는 rx·tx 가 늘 빈 배열이다.
//   st.latest()  → { t, cpu, mem: { used, total }, rx, tx, cores, caps: { net, procs } }
//                  cpu·rx·tx 는 모르면 null. caps.net: 네트워크를 읽을 수 있는 OS 인지, caps.procs: 프로세스별 숫자를 읽을 수 있는지.
//   st.procs()   → Map(pid → { cpu, rss, count, top: [{ name, cpu }] } | null)
//                  마지막 detail 표본에서 받은 pid 만 든다. 그 pid 의 프로세스를 못 찾으면 null.
//                  cpu: 에이전트와 모든 하위 프로세스의 합, 코어 단위(1 = 한 코어를 다 씀, top·ps 의 100% 와 같다). 첫 표본처럼 모르면 null.
//                  rss: 바이트 합. count: 트리의 프로세스 수. top: CPU 를 가장 많이 쓰는 하위 프로세스(에이전트 자신 제외) 2개,
//                  name 은 실행 파일 이름 + 첫 인자까지만 (명령줄 전체는 담지 않는다. 첫 인자가 경로면 마지막 이름만).
//   pid 가 없는 세션(Cowork 등)은 pids 에 넣지 않는다. 화면은 procs().get(pid) 가 없거나 null 이면 '-' 로 둔다.
//
// OS 별 출처:
//   시스템 CPU: os.cpus() 시간 차이 (모든 OS). RAM: os.totalmem()·os.freemem() (Linux 의 freemem 은 MemAvailable).
//   네트워크: Linux·WSL /proc/net/dev (lo 제외 합). macOS netstat -ib (detail 일 때만, 2초에 한 번, 뒤에서, 시간 제한). Windows 없음.
//   프로세스: procs.mjs processTable() 이 이미 받는 목록을 쓴다 (새로 훑지 않는다).
//     Linux·WSL: 목록의 pid 마다 /proc/<pid>/stat 한 번(부모 pid, utime+stime), 트리에 든 것만 /proc/<pid>/status(VmRSS).
//       클럭 틱은 100 으로 둔다: Linux 가 사용자에게 주는 USER_HZ 는 x86·arm64 등 흔한 아키텍처에서 100 으로 고정이고,
//       getconf 를 부르면 프로세스를 하나 띄워야 해서다. 다른 값이 필요하면 ticks 로 바꾼다.
//     macOS: 이미 부르는 ps 에 %cpu·rss 칸을 더했다. %cpu 는 ps 가 낸 감쇠 평균이라 차이를 내지 않는다.
//     Windows: 이미 부르는 CIM 에 CPU 시간·WorkingSet 칸을 더했다. 목록이 5초마다 바뀌므로 그 사이 차이로 낸다 (거칠다).
import * as nodeOs from 'node:os';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { exeName } from './paths.mjs';
import { processTable } from './procs.mjs';

export const WINDOW_MS = 3 * 60_000;
// 너무 자주 불러도 고리 버퍼가 커지지 않게 막는 상한 (1초 표본이면 180개).
export const MAX_POINTS = 720;
// macOS netstat: 2초에 한 번, 1.5초 안에 끝나지 않으면 버린다.
export const NET_EVERY_MS = 2000;
export const NET_TIMEOUT_MS = 1500;
// 프로세스 표본 사이가 이만큼 벌어지면(화면을 닫았다 다시 연 경우) 오래된 평균을 내지 않고 처음부터 잰다.
// Windows 목록이 5초마다 바뀌므로 그 세 배.
export const PROC_GAP_MS = 15_000;
export const LINUX_TICKS = 100;
const TOP_N = 2;
const NAME_MAX = 40;

// ---- 순수 해석 함수 (시험이 fixture 로 부른다) ----

// os.cpus() 를 { idle, total } (ms 합) 으로.
export function cpuTimes(cpus) {
  let idle = 0;
  let total = 0;
  for (const c of cpus ?? []) {
    const t = c?.times;
    if (!t) continue;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total, n: cpus?.length ?? 0 };
}

// /proc/net/dev 를 lo 를 뺀 { rx, tx } 바이트 합으로. 읽을 줄이 없으면 null.
export function parseNetDev(text) {
  let rx = 0;
  let tx = 0;
  let seen = false;
  for (const line of String(text ?? '').split('\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    const name = line.slice(0, at).trim();
    if (!name || name === 'lo' || name.includes('|')) continue;
    const f = line.slice(at + 1).trim().split(/\s+/).map(Number);
    // 받기 8칸(bytes 가 첫 칸) 다음 보내기 8칸(bytes 가 9번째 칸).
    if (f.length < 16 || !Number.isFinite(f[0]) || !Number.isFinite(f[8])) continue;
    rx += f[0];
    tx += f[8];
    seen = true;
  }
  return seen ? { rx, tx } : null;
}

// macOS netstat -ib 를 lo 를 뺀 { rx, tx } 바이트 합으로.
// 인터페이스마다 주소 줄(inet, inet6)이 더 나오므로 Network 칸이 <Link#N> 인 줄만 센다.
// Address 칸이 빈 줄이 있어 칸 수가 들쭉날쭉하므로, 머리줄에서 Ibytes·Obytes 가 오른쪽에서 몇 번째인지 보고 오른쪽부터 센다.
export function parseNetstat(text) {
  const lines = String(text ?? '').split('\n');
  const head = lines.findIndex((l) => /\bIbytes\b/.test(l) && /\bObytes\b/.test(l));
  if (head < 0) return null;
  const cols = lines[head].trim().split(/\s+/);
  const ri = cols.length - 1 - cols.indexOf('Ibytes');
  const ro = cols.length - 1 - cols.indexOf('Obytes');
  let rx = 0;
  let tx = 0;
  let seen = false;
  for (const line of lines.slice(head + 1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 3 || !/^<Link#\d+>$/.test(f[2])) continue;
    if (/^lo\d*\*?$/.test(f[0])) continue;
    const i = Number(f[f.length - 1 - ri]);
    const o = Number(f[f.length - 1 - ro]);
    if (!Number.isFinite(i) || !Number.isFinite(o)) continue;
    rx += i;
    tx += o;
    seen = true;
  }
  return seen ? { rx, tx } : null;
}

// /proc/<pid>/stat 에서 { ppid, ticks(utime+stime), start }. 명령 이름에 공백·괄호가 들 수 있어 마지막 ')' 뒤부터 센다.
// ')' 뒤 칸: 0=state 1=ppid … 11=utime 12=stime … 19=starttime.
export function parseProcStat(stat) {
  const s = String(stat ?? '');
  const end = s.lastIndexOf(')');
  if (end < 0) return null;
  const f = s.slice(end + 2).split(' ');
  const ppid = Number(f[1]);
  const ticks = Number(f[11]) + Number(f[12]);
  if (!Number.isInteger(ppid) || !Number.isFinite(ticks)) return null;
  const start = Number(f[19]);
  return { ppid, ticks, start: Number.isFinite(start) ? start : null };
}

// /proc/<pid>/status 의 VmRSS(kB) 를 바이트로. 커널 스레드처럼 칸이 없으면 0.
export function parseVmRss(text) {
  const m = /^VmRSS:\s+(\d+)\s*kB/m.exec(String(text ?? ''));
  return m ? Number(m[1]) * 1024 : 0;
}

// 첫 인자를 보여도 되는 실행 파일 (허용 목록). 이런 실행기의 첫 인자는 대개 하위 명령(npm test)이나 스크립트 이름(node build.js)이다.
// 그 밖의 실행 파일(curl, sshpass, mysql, runas …)은 첫 인자가 주소·비밀번호·계정일 수 있어 이름만 보인다.
const RUNNERS = new Set([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'deno', 'python', 'python3', 'py', 'pip', 'pip3', 'uv', 'uvx', 'pytest',
  'cargo', 'go', 'make', 'gradle', 'gradlew', 'mvn', 'dotnet', 'java', 'ruby', 'bundle', 'rake', 'php', 'composer', 'git',
  'docker', 'tsc', 'vite', 'jest', 'vitest', 'sh', 'bash', 'zsh',
]);
const WORD = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// 허용 목록 실행기의 첫 인자 중 보여도 되는 부분. 안 되면 null.
// - 로 시작(옵션), win32 에서 / 로 시작(/user:x), = · @ · :// · : 가 든 것은 보이지 않는다.
// 경로(구분자 포함)는 마지막 이름만, 그 이름도 평범한 낱말이어야 한다. 드라이브 문자(C:\)는 마지막 이름만 남겨 사라진다.
function safeArg(arg, plat) {
  if (typeof arg !== 'string' || !arg || arg.startsWith('-')) return null;
  if (plat === 'win32' && arg.startsWith('/')) return null;
  if (/[=@]|:\/\//.test(arg)) return null;
  const sep = plat === 'win32' ? /[\\/]/ : /\//;
  const word = sep.test(arg) ? arg.replace(/[\\/]+$/, '').split(sep).pop() : arg;
  return word.length <= NAME_MAX && WORD.test(word) ? word : null;
}

// 하위 프로세스 이름: 실행 파일 이름, 허용 목록 실행기면 첫 인자(safeArg)까지. 명령줄 전체는 담지 않는다.
export function procName(argv, plat = process.platform) {
  const a = Array.isArray(argv) ? argv : [];
  if (!a.length) return '?';
  let name = exeName(a[0], plat) || '?';
  const runner = name.replace(/\.[^.]*$/, '').toLowerCase();
  const arg = RUNNERS.has(runner) || RUNNERS.has(name.toLowerCase()) ? safeArg(a[1], plat) : null;
  if (arg) name += ' ' + arg;
  return name.length > NAME_MAX ? name.slice(0, NAME_MAX - 1) + '…' : name;
}

// 트리 합: roots 의 pid 마다 자신과 모든 하위 프로세스를 모아 { cpu, rss, count, top } 을 낸다.
// nodes: Map(pid → { ppid, cpu(코어 단위 또는 null), rss(바이트 또는 null), argv }).
// cpu 를 모르는 프로세스가 하나라도 있으면 합의 cpu 도 null 이다 (첫 표본).
// isChild(child, parent) 로 부모 관계를 걸러낸다 (Windows 의 pid 재사용).
export function sumTrees(nodes, roots, plat = process.platform, isChild = () => true) {
  const kids = childMap(nodes, isChild);
  const out = new Map();
  for (const root of roots) {
    if (!nodes.has(root)) {
      out.set(root, null);
      continue;
    }
    let cpu = 0;
    let rss = 0;
    const desc = [];
    const members = treeOf(kids, root);
    for (const pid of members) {
      const n = nodes.get(pid);
      cpu = cpu == null || n.cpu == null ? null : cpu + n.cpu;
      rss += n.rss ?? 0;
      if (pid !== root && n.cpu != null && n.cpu > 0) desc.push({ name: procName(n.argv, plat), cpu: n.cpu });
    }
    desc.sort((a, b) => b.cpu - a.cpu);
    out.set(root, { cpu, rss, count: members.length, top: desc.slice(0, TOP_N) });
  }
  return out;
}

// Map(부모 pid → 자식 pid 목록). 자기 자신을 부모로 둔 항목과 목록에 없는 부모는 뺀다.
function childMap(nodes, isChild = () => true) {
  const kids = new Map();
  for (const [pid, n] of nodes) {
    if (n.ppid == null || n.ppid === pid) continue;
    const parent = nodes.get(n.ppid);
    if (!parent || !isChild(n, parent)) continue;
    if (!kids.has(n.ppid)) kids.set(n.ppid, []);
    kids.get(n.ppid).push(pid);
  }
  return kids;
}

// root 와 모든 하위 프로세스의 pid.
function treeOf(kids, root) {
  const out = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    out.push(pid);
    for (const k of kids.get(pid) ?? []) stack.push(k);
  }
  return out;
}

// ---- 기본 재료 ----

const readText = (p) => readFileSync(p, 'utf8');

const netstatRunner = () =>
  new Promise((resolve, reject) => {
    execFile('netstat', ['-ib'], { timeout: NET_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });

// 명령 하나를 시간 안에. 시간 초과도 reject.
// unref 하지 않는다: 끝나지 않는 runner 를 기다리는 동안 이벤트 루프가 비어 promise 가 끝나지 않는다 (where.mjs runLimited 와 같다). finally 에서 지운다.
function limited(fn, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  return Promise.race([Promise.resolve().then(fn), late]).finally(() => clearTimeout(timer));
}

// ---- 수집기 ----

export function createSysStat({
  now = Date.now,
  os = nodeOs,
  platform = process.platform,
  readFile = readText,
  table = processTable,
  runNetstat = netstatRunner,
  ticks = LINUX_TICKS,
  windowMs = WINDOW_MS,
  netTimeoutMs = NET_TIMEOUT_MS,
} = {}) {
  const ring = { cpu: [], mem: [], rx: [], tx: [] };
  const last = { t: null, cpu: null, mem: null, rx: null, tx: null, cores: 0 };
  let prevCpu = null;
  // 네트워크: 직전 누계 { t, rx, tx }. Linux 는 /proc/net/dev 를 못 읽으면 꺼진다.
  let prevNet = null;
  let netOk = platform === 'linux' || platform === 'darwin';
  let netPending = null;
  let netAskedAt = -Infinity;
  // 프로세스: 직전 CPU 시간 (키는 pid:시작 시각, pid 재사용을 거른다), 그 시각, 마지막 결과.
  let prevProc = null;
  let lastAt = null;
  let lastNodes = new Map();
  let procOut = new Map();
  let procOk = true;

  const push = (arr, pt) => {
    arr.push(pt);
    const cut = pt.t - windowMs;
    let drop = 0;
    while (drop < arr.length && arr[drop].t < cut) drop++;
    if (arr.length - drop > MAX_POINTS) drop = arr.length - MAX_POINTS;
    if (drop) arr.splice(0, drop);
  };

  function sampleCpu(t) {
    const cur = cpuTimes(os.cpus());
    last.cores = cur.n;
    if (prevCpu && prevCpu.n === cur.n) {
      const dt = cur.total - prevCpu.total;
      // 같은 순간에 두 번 부르면 차이가 없으므로 직전 값을 두고 다음 표본과 비교한다.
      if (dt <= 0) return;
      const v = Math.min(1, Math.max(0, 1 - (cur.idle - prevCpu.idle) / dt));
      last.cpu = v;
      push(ring.cpu, { t, v });
    }
    prevCpu = cur;
  }

  function sampleMem(t) {
    const total = os.totalmem();
    const used = Math.max(0, total - os.freemem());
    last.mem = { used, total };
    push(ring.mem, { t, used, total });
  }

  function addNet(t, cur) {
    if (!cur) return;
    // 화면을 닫았다 다시 열어 사이가 벌어졌으면 긴 평균을 내지 않고 이번 누계부터 잰다.
    if (prevNet && t > prevNet.t && t - prevNet.t <= PROC_GAP_MS) {
      const s = (t - prevNet.t) / 1000;
      const drx = cur.rx - prevNet.rx;
      const dtx = cur.tx - prevNet.tx;
      // 인터페이스가 사라지거나 카운터가 처음으로 돌아가면 음수가 된다. 그 구간은 모른다.
      last.rx = drx >= 0 ? drx / s : null;
      last.tx = dtx >= 0 ? dtx / s : null;
      if (last.rx != null) push(ring.rx, { t, bps: last.rx });
      if (last.tx != null) push(ring.tx, { t, bps: last.tx });
    }
    prevNet = { t, ...cur };
  }

  function sampleNet(t) {
    if (!netOk) return;
    if (platform === 'linux') {
      let cur = null;
      try {
        cur = parseNetDev(readFile('/proc/net/dev'));
      } catch {}
      if (!cur) {
        netOk = false;
        last.rx = last.tx = null;
        return;
      }
      addNet(t, cur);
      return;
    }
    // macOS: 뒤에서 부르고, 끝나면 그 시각으로 점을 넣는다. 부르는 중이거나 2초가 안 지났으면 건너뛴다.
    if (netPending || t - netAskedAt < NET_EVERY_MS) return;
    netAskedAt = t;
    netPending = limited(runNetstat, netTimeoutMs)
      .then(
        (text) => addNet(now(), parseNetstat(text)),
        // 한 번 실패(시간 초과 등)는 다음 차례에 다시 해 본다. 그 사이 값은 모른다.
        () => {
          prevNet = null;
          last.rx = last.tx = null;
        },
      )
      .finally(() => (netPending = null));
  }

  // Linux·WSL: 목록의 pid 마다 stat 한 번. 트리에 든 것만 status 를 읽는다.
  function nodesProc(list) {
    const nodes = new Map();
    for (const p of list) {
      let st = null;
      try {
        st = parseProcStat(readFile(`/proc/${p.pid}/stat`));
      } catch {}
      if (st) nodes.set(p.pid, { ppid: st.ppid, raw: st.ticks / ticks, start: st.start, argv: p.argv, cpu: null, rss: null });
    }
    return nodes;
  }

  function sampleProcs(t, pids) {
    const want = [...new Set((pids ?? []).filter((p) => Number.isInteger(p) && p > 0))];
    let tab = null;
    try {
      tab = table();
    } catch {}
    if (!tab?.kind) {
      procOk = false;
      procOut = new Map(want.map((p) => [p, null]));
      return;
    }
    procOk = true;
    const plat = tab.kind === 'cim' ? 'win32' : platform;

    if (tab.kind === 'ps') {
      // macOS: ps 의 %cpu 가 이미 평균이라 차이를 내지 않는다.
      const nodes = new Map(tab.list.map((p) => [p.pid, { ppid: p.ppid, cpu: Number.isFinite(p.cpu) ? p.cpu / 100 : null, rss: p.rss ?? null, argv: p.argv }]));
      procOut = sumTrees(nodes, want, plat);
      return;
    }

    if (tab.kind === 'cim') {
      // Windows: 목록을 새로 받았을 때(받은 시각 at 이 바뀌었을 때)만 CPU 를 다시 낸다 (5초마다).
      // scanAll 은 부를 때마다 새 배열을 주므로 배열이 같은지로는 가리지 못한다. 받은 시각을 모르면 매번 새 목록으로 본다.
      // 그 사이(와 목록기가 실패해 직전 목록을 그대로 둘 때)는 직전 숫자로 트리만 다시 묶는다.
      // at 은 PowerShell 이 끝난 시각이라 실제 질의 시각과 조금 어긋난다 (두 목록 모두 같은 식이라 차이에는 영향이 작다).
      const at = Number.isFinite(tab.at) ? tab.at : t;
      if (!Number.isFinite(tab.at) || at !== lastAt) {
        lastAt = at;
        lastNodes = new Map(tab.list.map((p) => [p.pid, { ppid: p.ppid, raw: Number.isFinite(p.cpuMs) ? p.cpuMs / 1000 : null, start: p.start, argv: p.argv, rss: p.rss ?? null, cpu: null }]));
        prevProc = rate(lastNodes, at, prevProc);
      }
      // 부모가 자식보다 늦게 떴으면 pid 를 다시 쓴 다른 프로세스다 (procs.mjs 와 같은 규칙).
      procOut = sumTrees(lastNodes, want, plat, (c, q) => q.start == null || c.start == null || q.start <= c.start);
      return;
    }

    // Linux·WSL. RSS 는 트리에 든 프로세스만 읽는다.
    const nodes = nodesProc(tab.list);
    prevProc = rate(nodes, t, prevProc);
    const kids = childMap(nodes);
    for (const root of want) {
      if (!nodes.has(root)) continue;
      for (const pid of treeOf(kids, root)) {
        const n = nodes.get(pid);
        if (n.rss != null) continue;
        try {
          n.rss = parseVmRss(readFile(`/proc/${pid}/status`));
        } catch {
          n.rss = 0;
        }
      }
    }
    procOut = sumTrees(nodes, want, plat);
  }

  // 누계 CPU 시간(초, raw)을 직전 표본과 빼서 코어 단위 사용률(cpu)을 채운다. 다음 비교용 { at, prevOf } 를 돌려준다.
  // 직전 표본 뒤에 새로 뜬 프로세스는 누계 전체가 그 구간의 것이다.
  function rate(nodes, at, prev) {
    const usable = prev && at > prev.at && at - prev.at <= PROC_GAP_MS;
    const s = usable ? (at - prev.at) / 1000 : 0;
    const prevOf = new Map();
    for (const [pid, n] of nodes) {
      if (n.raw == null) continue;
      const key = `${pid}:${n.start ?? ''}`;
      prevOf.set(key, n.raw);
      if (!usable) continue;
      const before = prev.prevOf.get(key) ?? 0;
      const d = n.raw - before;
      // 직전 목록에 늦게 잡힌 오래된 프로세스는 누계 전체가 한 구간에 들어가므로 코어 수로 자른다.
      n.cpu = d >= 0 ? Math.min(d / s, last.cores || 1) : null;
    }
    return { at, prevOf };
  }

  return {
    // 1초마다 부른다. detail 이 꺼져 있으면 os.cpus() 한 번과 totalmem·freemem 만 부른다.
    sample({ detail = false, pids = [] } = {}) {
      const t = now();
      last.t = t;
      sampleCpu(t);
      sampleMem(t);
      if (!detail) return;
      sampleNet(t);
      sampleProcs(t, pids);
    },
    series: () => ({ cpu: ring.cpu.slice(), mem: ring.mem.slice(), rx: ring.rx.slice(), tx: ring.tx.slice() }),
    latest: () => ({ t: last.t, cpu: last.cpu, mem: last.mem, rx: last.rx, tx: last.tx, cores: last.cores, caps: { net: netOk, procs: procOk } }),
    procs: () => new Map(procOut),
    // 시험용: 뒤에서 부르는 netstat 을 기다린다.
    settle: () => netPending ?? Promise.resolve(),
  };
}
