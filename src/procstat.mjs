// 세션(에이전트 프로세스)별 CPU·메모리 표본 (#459). v2 Overview 의 컴퓨터 리소스 섹션이 쓸 데이터를 모은다. 화면은 여기서 만들지 않는다.
// 읽기만 한다: 디스크에 쓰지 않고, 프로세스에 신호를 보내지 않는다. 값은 마지막 표본만 메모리에 둔다.
//
// 쓰는 법:
//   const ps = createProcStat();      // 시험은 { platform, now, readFile, listPids, runPs, selfPid, hz, pageSize } 를 바꿔 끼운다
//   ps.prime();                       // (선택) 한 번 출력(--json) 전에. 지금 모든 프로세스의 CPU 시간을 받아 둬, 수집이 끝난 뒤 표본에서 차이를 낸다
//   ps.sample(sessions);              // 표본 한 번 (Linux 는 바로, macOS 는 뒤에서 ps). 간격(SAMPLE_GAP_MS)이 안 됐으면 건너뛴다
//   ps.attach(sessions);              // 마지막 표본을 세션의 s.resources 에 붙인다
//   await ps.settle();                // 시험·한 번 출력용: 뒤에서 도는 ps 를 기다린다
//   s.resources → { cpu, rss, procs, shared, at } | 없음
//     cpu: 에이전트와 하위 프로세스 CPU 합, % (한 코어 = 100, top·ps 와 같다). 직전 표본이 없거나 너무 멀면 null.
//     rss: 메모리(RSS) 합, 바이트. procs: 합에 든 프로세스 수. shared: 같은 pid 를 쓰는 세션 수 (Codex app-server 는 한 프로세스가 여러 세션).
//     at: 표본 시각(ms).
//   ps.method → 'proc'(Linux·WSL) · 'ps'(macOS) · null(Windows 등, 아직 지원하지 않음).
//
// 자식을 넣는 이유: Claude Code·Codex 의 실제 일(Bash 도구, 빌드·시험, MCP 서버)은 대부분 하위 프로세스에서 돈다.
// 에이전트 프로세스만 재면 `npm test` 를 돌리는 세션도 거의 0% 로 보인다. 다른 세션의 pid 를 만나면 그 아래는 그 세션 몫이라 내려가지 않는다
// (세션 안에서 띄운 세션을 두 번 세지 않는다). aitop 자신(과 그 아래)도 뺀다.
//
// 비용 (#442·#448 에서 지운 #439 구현의 문제를 되풀이하지 않게):
//   - #439 는 모니터가 열려 있으면 1초마다 Linux 의 모든 /proc/<pid>/stat(400개 넘게, 한 번 5~9ms)을 읽었고,
//     macOS·Windows 는 늘 도는 ps·CIM 질의에 칸을 더해 화면을 닫아도 비용이 남았다.
//   - 여기서는 부르는 쪽이 원할 때(화면이 이 값을 보일 때, --json)만 잰다. 늘 도는 procs.mjs 의 목록·질의는 건드리지 않는다.
//   - Linux: 모든 프로세스 stat 은 DISCOVER_MS(10초)에 한 번, 또는 처음 보는 세션 pid 가 있을 때만 읽어 부모 관계(트리)를 만든다.
//     그 사이 표본은 트리에 든 프로세스의 stat 만 읽는다 (세션 수 x 몇 개). 그 사이에 새로 뜬 하위 프로세스는 다음 훑기부터 센다.
//   - macOS: ps -axo pid=,ppid=,rss=,time= 한 번을 뒤에서(execFile) 부른다. 갱신 루프를 막지 않는다. 시간 초과면 버린다.
//   - Windows: CIM 질의(PowerShell, 1초 가까이)에 칸을 더하면 늘 도는 5초 목록이 무거워져 지금은 지원하지 않는다 (method null).
import { readdirSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';

// 표본 사이 최소 간격. 처음 읽기를 따라잡는 동안 갱신이 15ms 마다 돌아도 표본은 1초 가까이에 한 번만 (monitor.mjs 와 같다).
export const SAMPLE_GAP_MS = 900;
// Linux: 전체 프로세스를 훑어 트리를 새로 만드는 주기와, 처음 보는 세션 pid 때문에 다시 훑을 때의 최소 간격.
export const DISCOVER_MS = 10_000;
export const REDISCOVER_MS = 2_000;
// 직전 표본과 이만큼 벌어지면(화면을 닫았다 연 경우) 긴 평균을 내지 않고 cpu 를 모른다(null).
export const CPU_GAP_MS = 15_000;
// 차이가 이보다 짧으면 클럭 틱(10ms) 해상도에 비해 너무 거칠어 cpu 를 내지 않는다.
export const CPU_MIN_MS = 100;
// Linux 가 사용자에게 주는 클럭 틱(USER_HZ). x86·arm64 등 흔한 아키텍처에서 100 으로 고정이고, getconf 는 프로세스를 띄워야 해서 부르지 않는다.
export const LINUX_HZ = 100;
export const PS_TIMEOUT_MS = 1500;

// ---- 순수 해석 함수 (시험이 fixture 로 부른다) ----

// /proc/<pid>/stat 을 { ppid, ticks(utime+stime), start(starttime), rssPages } 로. 명령 이름에 공백·괄호가 들 수 있어 마지막 ')' 뒤부터 센다.
// ')' 뒤 칸: 0=state 1=ppid … 11=utime 12=stime … 19=starttime 20=vsize 21=rss(페이지).
export function parseStat(text) {
  const s = String(text ?? '');
  const end = s.lastIndexOf(')');
  if (end < 0) return null;
  const f = s.slice(end + 2).split(' ');
  const ppid = Number(f[1]);
  const ticks = Number(f[11]) + Number(f[12]);
  const start = Number(f[19]);
  const rssPages = Number(f[21]);
  if (!Number.isInteger(ppid) || !Number.isFinite(ticks) || !Number.isFinite(start)) return null;
  return { ppid, ticks, start, rssPages: Number.isFinite(rssPages) && rssPages > 0 ? rssPages : 0 };
}

// 페이지 크기: 이 프로세스의 RSS(바이트, process.memoryUsage)를 같은 순간 stat 의 rss(페이지)로 나눠 가장 가까운 2의 거듭제곱으로.
// 4KB(x86·대부분)·16KB·64KB(일부 arm64) 를 getconf 없이 맞춘다. 모르면 4096.
export function pageSizeFrom(rssBytes, rssPages) {
  if (!(rssBytes > 0) || !(rssPages > 0)) return 4096;
  const p = 2 ** Math.round(Math.log2(rssBytes / rssPages));
  return p >= 4096 && p <= 65536 ? p : 4096;
}

// ps 의 time 칸([[dd-]hh:]mm:ss[.ss])을 초로. 못 읽으면 null.
export function parseCpuTime(text) {
  const m = /^(?:(\d+)-)?([\d:.]+)$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const parts = m[2].split(':').map(Number);
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n))) return null;
  let sec = 0;
  for (const n of parts) sec = sec * 60 + n;
  return sec + (m[1] ? Number(m[1]) * 86_400 : 0);
}

// ps -axo pid=,ppid=,rss=,time= 출력을 Map(pid → { ppid, cpuSec, rss(바이트) }) 로. ps 의 rss 는 KB 다.
export function parsePsTable(text) {
  const out = new Map();
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line);
    if (!m) continue;
    const cpuSec = parseCpuTime(m[4]);
    if (cpuSec == null) continue;
    out.set(Number(m[1]), { ppid: Number(m[2]), cpuSec, rss: Number(m[3]) * 1024 });
  }
  return out;
}

// 이 기기의 살아 있는 세션을 에이전트 pid 로 묶는다: Map(pid → 세션 수). 원격(host)·끝난·pid 없는 세션(Cowork 등)은 뺀다.
export function rootsOf(sessions) {
  const out = new Map();
  for (const s of sessions ?? []) {
    if (!s || s.host || !s.live || s.status === 'ended' || !Number.isInteger(s.pid) || s.pid <= 0) continue;
    out.set(s.pid, (out.get(s.pid) ?? 0) + 1);
  }
  return out;
}

// Map(부모 pid → 자식 pid 목록). 자기 자신을 부모로 둔 항목은 뺀다.
export function childMap(ppids) {
  const kids = new Map();
  for (const [pid, ppid] of ppids) {
    if (!Number.isInteger(ppid) || ppid === pid) continue;
    if (!kids.has(ppid)) kids.set(ppid, []);
    kids.get(ppid).push(pid);
  }
  return kids;
}

// root 와 그 아래 pid. 다른 세션의 pid(roots)와 skip(aitop 자신)에서는 멈춘다 (그 아래는 넣지 않는다). 고리가 있어도 끝난다.
export function treeOf(kids, root, roots = new Set(), skip = null) {
  const out = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    if (pid !== root && (roots.has(pid) || pid === skip)) continue;
    out.push(pid);
    for (const k of kids.get(pid) ?? []) stack.push(k);
  }
  return out;
}

// CPU %: 두 표본의 CPU 시간(초) 차이를 벽시계 차이로 나눈다. 한 코어 = 100.
export function cpuPercent(cpuSecDelta, ms) {
  if (!(ms >= CPU_MIN_MS) || !Number.isFinite(cpuSecDelta) || cpuSecDelta < 0) return null;
  return Math.round((cpuSecDelta / (ms / 1000)) * 1000) / 10;
}

// 트리 합. read(pid) 는 { cpuSec, rss, key } 또는 null(없거나 다른 프로세스). prev 는 Map(key → { cpuSec, t }).
// cpu 는 root 의 직전 값이 없거나 멀면 null. 하위 프로세스 중 직전 값이 없는 것(새로 뜬 것)은 cpu 에 넣지 않는다.
export function sumTree(members, read, prev, t) {
  let rss = 0;
  let cpuSec = 0;
  let procs = 0;
  let known = false;
  for (const pid of members) {
    const n = read(pid);
    if (!n) continue;
    procs++;
    rss += n.rss;
    const p = prev.get(n.key);
    if (p && t - p.t <= CPU_GAP_MS && n.cpuSec >= p.cpuSec) {
      cpuSec += n.cpuSec - p.cpuSec;
      if (pid === members[0]) known = { dt: t - p.t };
    }
  }
  if (!procs) return null;
  return { cpu: known ? cpuPercent(cpuSec, known.dt) : null, rss, procs };
}

// ---- 기본 재료 ----

const readText = (p) => readFileSync(p, 'utf8');
const listProcPids = () => readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number);
const psRunner = () =>
  new Promise((resolve, reject) => {
    execFile('ps', ['-axo', 'pid=,ppid=,rss=,time='], { timeout: PS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });

// Linux 페이지 크기 (pageSizeFrom). 처음 한 번만 잰다.
function selfPageSize(readFile) {
  try {
    const st = parseStat(readFile('/proc/self/stat'));
    return pageSizeFrom(process.memoryUsage.rss(), st?.rssPages);
  } catch {
    return 4096;
  }
}

// ---- 수집기 ----

export function createProcStat({
  platform = process.platform,
  now = Date.now,
  readFile = readText,
  listPids = listProcPids,
  runPs = psRunner,
  selfPid = process.pid,
  hz = LINUX_HZ,
  pageSize = null,
  hasProc = null,
} = {}) {
  const linux = hasProc ?? platform === 'linux';
  const method = linux ? 'proc' : platform === 'darwin' ? 'ps' : null;
  let page = pageSize;
  let last = { at: null, byPid: new Map() };
  let lastSampleAt = -Infinity;

  // ---- Linux ----
  // prev: Map('pid:start' → { cpuSec, t }). nodes: 마지막 훑기의 Map(pid → { ppid, start }). kids: 그 부모 관계.
  let prev = new Map();
  let nodes = new Map();
  let kids = new Map();
  let discAt = -Infinity;

  const statOf = (pid) => {
    try {
      return parseStat(readFile(`/proc/${pid}/stat`));
    } catch {
      return null;
    }
  };
  const node = (pid, st) => ({ cpuSec: st.ticks / hz, rss: st.rssPages * page, key: `${pid}:${st.start}` });

  // 모든 프로세스 stat 을 읽어 트리를 만들고, 그 CPU 시간을 다음 표본의 직전 값으로 둔다.
  function discover(t) {
    discAt = t;
    const next = new Map();
    const read = new Map();
    let pids = [];
    try {
      pids = listPids();
    } catch {}
    for (const pid of pids) {
      const st = statOf(pid);
      if (!st) continue;
      next.set(pid, { ppid: st.ppid, start: st.start });
      read.set(pid, node(pid, st));
    }
    nodes = next;
    kids = childMap(new Map([...next].map(([pid, n]) => [pid, n.ppid])));
    return read;
  }

  function sampleLinux(roots, t) {
    if (page == null) page = selfPageSize(readFile);
    const unknown = [...roots.keys()].some((pid) => !nodes.has(pid));
    let read = null;
    if (t - discAt >= DISCOVER_MS || (unknown && t - discAt >= REDISCOVER_MS)) read = discover(t);
    // 훑기 사이: 트리에 든 것만 stat 을 읽는다. 시작 시각이 다르면 pid 를 다시 쓴 다른 프로세스라 뺀다.
    const fresh = read ?? new Map();
    const readOne = (pid) => {
      if (fresh.has(pid)) return fresh.get(pid);
      const st = statOf(pid);
      const known = nodes.get(pid);
      const n = st && known && st.start === known.start ? node(pid, st) : null;
      fresh.set(pid, n);
      return n;
    };
    const rootSet = new Set(roots.keys());
    const byPid = new Map();
    for (const [pid, shared] of roots) {
      const r = sumTree(treeOf(kids, pid, rootSet, selfPid), readOne, prev, t);
      byPid.set(pid, r ? { ...r, shared, at: t } : null);
    }
    // 이번에 읽은 것만 다음 직전 값으로 둔다 (훑기였으면 모든 프로세스).
    const nextPrev = read ? new Map() : prev;
    for (const n of fresh.values()) if (n) nextPrev.set(n.key, { cpuSec: n.cpuSec, t });
    if (!read) for (const [k, p] of prev) if (t - p.t > CPU_GAP_MS) prev.delete(k);
    prev = nextPrev;
    return byPid;
  }

  // ---- macOS ----
  let psPending = null;
  let psPrev = new Map();

  function fromTable(table, roots, t) {
    const ppids = new Map([...table].map(([pid, n]) => [pid, n.ppid]));
    const k = childMap(ppids);
    const rootSet = new Set(roots.keys());
    const read = (pid) => {
      const n = table.get(pid);
      return n ? { cpuSec: n.cpuSec, rss: n.rss, key: String(pid) } : null;
    };
    const byPid = new Map();
    for (const [pid, shared] of roots) {
      const r = sumTree(treeOf(k, pid, rootSet, selfPid), read, psPrev, t);
      byPid.set(pid, r ? { ...r, shared, at: t } : null);
    }
    psPrev = new Map([...table].map(([pid, n]) => [String(pid), { cpuSec: n.cpuSec, t }]));
    return byPid;
  }

  function samplePs(roots) {
    if (psPending) return;
    // ps 는 지금 바로 띄운다 (마이크로태스크로 미루면 prime 의 ps 가 동기 수집이 끝난 뒤에야 떠서 두 표본 간격이 ps 한 번 시간이 된다).
    // 표본 시각은 ps 가 끝난 때가 아니라 띄운 때로 잡는다 (표가 그 순간의 CPU 시간에 가깝다).
    const t = now();
    let run;
    try {
      run = Promise.resolve(runPs());
    } catch (err) {
      run = Promise.reject(err);
    }
    psPending = run
      .then(
        (text) => {
          last = { at: t, byPid: fromTable(parsePsTable(text), roots, t) };
        },
        // 실패(시간 초과 등)는 다음 차례에 다시 해 본다. 그 사이 cpu 는 직전 값과 멀어져 모른다.
        () => {},
      )
      .finally(() => (psPending = null));
  }

  return {
    method,
    // 한 번 출력 전에 부른다. Linux 는 전체 훑기(직전 CPU 시간), macOS 는 ps 한 번을 뒤에서.
    prime() {
      if (!method) return;
      lastSampleAt = -Infinity;
      if (method === 'proc') {
        if (page == null) page = selfPageSize(readFile);
        const read = discover(now());
        prev = new Map([...read.values()].map((n) => [n.key, { cpuSec: n.cpuSec, t: discAt }]));
      } else samplePs(new Map());
    },
    // 표본 한 번. 잰 경우 true. force 면 간격과 상관없이 잰다.
    sample(sessions, { force = false } = {}) {
      if (!method) return false;
      const t = now();
      if (!force && t - lastSampleAt < SAMPLE_GAP_MS) return false;
      lastSampleAt = t;
      const roots = rootsOf(sessions);
      if (method === 'proc') last = { at: t, byPid: sampleLinux(roots, t) };
      else samplePs(roots);
      return true;
    },
    // 마지막 표본을 세션에 붙인다. 표본에 없는 세션은 건드리지 않는다 (수집원이 새 객체를 만들므로 붙이지 않으면 없다).
    attach(sessions) {
      for (const s of sessions ?? []) {
        if (!s || s.host || !s.live || !Number.isInteger(s.pid)) continue;
        const r = last.byPid.get(s.pid);
        if (r) s.resources = r;
      }
    },
    settle: () => psPending ?? Promise.resolve(),
  };
}

// 화면이 세션별 리소스를 보여 주는지. Overview 대시보드(리소스 패널)가 보일 때 bin 이 view.wantResources 를 켠다 (#480).
// 거짓이면 실시간 화면은 아무것도 재지 않는다 (--json 은 따로 잰다).
export const wantsResources = (view) => Boolean(view?.wantResources);
