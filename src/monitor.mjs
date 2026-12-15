// 모니터 화면(#441)의 수집 방식과 빠른 다시 그리기. 화면 그리기는 ui/monitor.mjs, 숫자 수집은 sysstat.mjs 가 한다.
// 모니터가 닫혀 있으면 갱신마다 시스템 CPU·RAM 만 쌓는다 (열자마자 최근 값이 그려지게, os.cpus() 한 번 수준).
// 열려 있을 때만 detail(네트워크, 세션 프로세스 트리)을 2초마다 켜고 초당 4번 다시 그린다. 닫으면 빠른 타이머를 멈춘다.
import { monitorSessions } from './ui/monitor.mjs';

// 다시 그리는 간격 (초당 4번).
export const MONITOR_FRAME_MS = 250;
// 표본 사이 최소 간격. 처음 읽기를 따라잡는 동안 갱신이 15ms 마다 돌아도 표본은 1초 가까이에 한 번만.
export const SAMPLE_GAP_MS = 900;
// 열려 있을 때 프로세스·네트워크(detail)를 재는 간격. Linux 는 detail 한 번에 모든 프로세스의 /proc/<pid>/stat 를 읽어
// (WSL 437개에서 약 6ms) 2초에 한 번으로 줄인다. 그 사이 표본은 시스템 CPU·RAM 만 (그래프는 1초 간격 그대로).
export const DETAIL_GAP_MS = 2000;

// stat: createSysStat() 결과. 시험은 가짜를 넣는다.
export function createMonitorSampler({ stat, now = Date.now, gapMs = SAMPLE_GAP_MS, detailGapMs = DETAIL_GAP_MS } = {}) {
  let last = -Infinity;
  let lastDetail = -Infinity;
  let wasOpen = false;
  return {
    // 갱신마다 부른다. force: 모니터를 연 순간처럼 간격과 상관없이 한 번 잰다. 잰 경우 true.
    tick(view, { force = false } = {}) {
      const t = now();
      const open = Boolean(view.monitor);
      // 열린 순간은 간격을 기다리지 않는다 (프로세스 숫자가 빨리 차게).
      if (!force && !(open && !wasOpen) && t - last < gapMs) return false;
      const opened = open && !wasOpen;
      wasOpen = open;
      last = t;
      if (!open || (!opened && t - lastDetail < detailGapMs)) {
        stat.sample({ detail: false });
        return true;
      }
      lastDetail = t;
      const pids = monitorSessions(view.data?.sessions).map((s) => s.pid).filter((p) => Number.isInteger(p) && p > 0);
      stat.sample({ detail: true, pids });
      return true;
    },
    // 그릴 때 view.sys 에 넣을 값.
    view: () => ({ latest: stat.latest(), series: stat.series(), procs: stat.procs() }),
  };
}

// 모니터가 열려 있는 동안만 도는 다시 그리기 타이머. sync(open) 을 그릴 때마다 부른다.
// 타이머는 unref 하지 않는다 (시험이 기다리는 타이머를 unref 하면 macOS·Windows CI 에서 먼저 끝난다).
export function monitorTimer({ ms = MONITOR_FRAME_MS, onFrame, setTimer = setInterval, clearTimer = clearInterval } = {}) {
  let id = null;
  return {
    sync(open) {
      if (open && id == null) id = setTimer(onFrame, ms);
      else if (!open && id != null) {
        clearTimer(id);
        id = null;
      }
    },
    running: () => id != null,
  };
}
