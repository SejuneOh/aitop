// 모니터 화면(#441, #448)의 PC 한 줄에 쓸 시스템 CPU·RAM·네트워크를 잰다 (#439). 화면은 여기서 만들지 않는다.
// 읽기만 한다: 디스크에 쓰지 않고, 프로세스에 신호를 보내지 않고, 네트워크 요청을 하지 않는다. 값은 마지막 한 번만 메모리에 둔다.
//
// 쓰는 법:
//   const st = createSysStat();   // 시험은 { now, os, platform, readFile, runNetstat, netTimeoutMs } 를 바꿔 끼운다
//   st.sample();                  // 모니터가 열려 있는 동안 1초마다 부른다 (os.cpus() 한 번 + totalmem·freemem + 네트워크)
//   st.latest()  → { t, cpu, mem: { used, total }, rx, tx, cores, caps: { net } }
//                  cpu: PC 전체 사용률 0..1. rx·tx: 초당 바이트. 첫 표본처럼 차이를 낼 수 없거나 모르면 null.
//                  caps.net: 네트워크를 읽을 수 있는 OS 인지 (Windows 는 늘 false).
//
// OS 별 출처:
//   CPU: os.cpus() 시간 차이 (모든 OS). RAM: os.totalmem()·os.freemem() (Linux 의 freemem 은 MemAvailable).
//   네트워크: Linux·WSL /proc/net/dev (lo 제외 합). macOS netstat -ib (2초에 한 번, 뒤에서, 시간 제한). Windows 없음.
//   세션별 프로세스 CPU·RAM 은 #448 에서 화면과 함께 뺐고, #459 부터 procstat.mjs 가 따로 잰다 (여기서는 프로세스 목록을 읽지 않는다).
import * as nodeOs from 'node:os';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';

// macOS netstat: 2초에 한 번, 1.5초 안에 끝나지 않으면 버린다.
export const NET_EVERY_MS = 2000;
export const NET_TIMEOUT_MS = 1500;
// 네트워크 표본 사이가 이만큼 벌어지면(화면을 닫았다 다시 연 경우) 오래된 평균을 내지 않고 처음부터 잰다.
export const NET_GAP_MS = 15_000;
// CPU 표본 사이가 이만큼 벌어지면(모니터를 닫았다 다시 연 경우) 닫혀 있던 동안의 평균을 내지 않고 다음 표본까지 모른다(-).
export const CPU_GAP_MS = 5_000;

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
  runNetstat = netstatRunner,
  netTimeoutMs = NET_TIMEOUT_MS,
} = {}) {
  const last = { t: null, cpu: null, mem: null, rx: null, tx: null, cores: 0 };
  let prevCpu = null;
  // 네트워크: 직전 누계 { t, rx, tx }. Linux 는 /proc/net/dev 를 못 읽으면 꺼진다.
  let prevNet = null;
  let netOk = platform === 'linux' || platform === 'darwin';
  let netPending = null;
  let netAskedAt = -Infinity;

  function sampleCpu(t) {
    const cur = { ...cpuTimes(os.cpus()), t };
    last.cores = cur.n;
    if (prevCpu && t - prevCpu.t > CPU_GAP_MS) last.cpu = null;
    else if (prevCpu && prevCpu.n === cur.n) {
      const dt = cur.total - prevCpu.total;
      // 같은 순간에 두 번 부르면 차이가 없으므로 직전 값을 두고 다음 표본과 비교한다.
      if (dt <= 0) return;
      last.cpu = Math.min(1, Math.max(0, 1 - (cur.idle - prevCpu.idle) / dt));
    }
    prevCpu = cur;
  }

  function sampleMem() {
    const total = os.totalmem();
    last.mem = { used: Math.max(0, total - os.freemem()), total };
  }

  function addNet(t, cur) {
    if (!cur) return;
    // 화면을 닫았다 다시 열어 사이가 벌어졌으면 긴 평균을 내지 않고 이번 누계부터 잰다.
    if (prevNet && t > prevNet.t && t - prevNet.t <= NET_GAP_MS) {
      const s = (t - prevNet.t) / 1000;
      const drx = cur.rx - prevNet.rx;
      const dtx = cur.tx - prevNet.tx;
      // 인터페이스가 사라지거나 카운터가 처음으로 돌아가면 음수가 된다. 그 구간은 모른다.
      last.rx = drx >= 0 ? drx / s : null;
      last.tx = dtx >= 0 ? dtx / s : null;
    } else {
      last.rx = last.tx = null;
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
    // macOS: 뒤에서 부르고, 끝나면 그 시각으로 값을 넣는다. 부르는 중이거나 2초가 안 지났으면 건너뛴다.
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

  return {
    // 모니터가 열려 있는 동안 1초마다 부른다.
    sample() {
      const t = now();
      last.t = t;
      sampleCpu(t);
      sampleMem();
      sampleNet(t);
    },
    latest: () => ({ t: last.t, cpu: last.cpu, mem: last.mem, rx: last.rx, tx: last.tx, cores: last.cores, caps: { net: netOk } }),
    // 시험용: 뒤에서 부르는 netstat 을 기다린다.
    settle: () => netPending ?? Promise.resolve(),
  };
}
