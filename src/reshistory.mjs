// Overview 리소스 패널(#478)에 넘길 값을 실시간 화면에서 모은다 (#480). 화면은 그리지 않는다.
// 메모리에만 둔다: 디스크에 쓰지 않고, 다른 프로세스에 신호를 보내지 않는다.
//
// 쓰는 법:
//   const hist = createSysHistory();       // 상한 HISTORY_CAP 개 링버퍼
//   hist.push(sysStat.latest());           // 표본을 잰 뒤마다. cpu 를 모르는 표본(첫 표본 등)은 넣지 않는다
//   hist.list()  → [{ t, cpu(0..1), mem(0..1) }] 오래된 것 → 최근
//   const me = createSelfStat();           // aitop 자신
//   me.sample()  → { pid, cpu(%, 한 코어 = 100, 첫 표본이면 null), rss(바이트) }
//                  process.cpuUsage() 차이를 그 사이 시간으로 나눈다.

// PC 표본 이력 상한: 1초 표본 4분. 리소스 패널 그래프 폭(120칸 화면에서 점 100개 남짓)보다 넉넉하다.
export const HISTORY_CAP = 240;

export function createSysHistory(cap = HISTORY_CAP) {
  const max = Math.max(1, Math.floor(cap) || 1);
  const buf = new Array(max);
  let start = 0;
  let size = 0;
  let lastT = null;
  return {
    // sysstat latest() 한 번. 같은 표본(t 가 같음)을 두 번 넣지 않는다. 넣었으면 true.
    push(s) {
      if (!s || !Number.isFinite(s.cpu) || !Number.isFinite(s.t) || s.t === lastT) return false;
      lastT = s.t;
      const mem = s.mem && s.mem.total > 0 ? Math.min(1, Math.max(0, s.mem.used / s.mem.total)) : null;
      const item = { t: s.t, cpu: Math.min(1, Math.max(0, s.cpu)), mem };
      if (size < max) buf[(start + size++) % max] = item;
      else {
        buf[start] = item;
        start = (start + 1) % max;
      }
      return true;
    },
    list: () => Array.from({ length: size }, (_, i) => buf[(start + i) % max]),
    get size() {
      return size;
    },
    cap: max,
  };
}

// proc: 시험이 { pid, cpuUsage, memoryUsage } 를 바꿔 끼운다. now: ms 시계.
export function createSelfStat({ proc = process, now = () => performance.now() } = {}) {
  let prev = null;
  let last = { pid: proc.pid, cpu: null, rss: null };
  return {
    sample() {
      const t = now();
      const u = proc.cpuUsage();
      const rss = proc.memoryUsage.rss ? proc.memoryUsage.rss() : proc.memoryUsage().rss;
      let cpu = last.cpu;
      if (prev && t > prev.t) cpu = Math.max(0, ((u.user - prev.u.user + u.system - prev.u.system) / 1000 / (t - prev.t)) * 100);
      prev = { t, u };
      last = { pid: proc.pid, cpu, rss };
      return last;
    },
    latest: () => last,
  };
}
