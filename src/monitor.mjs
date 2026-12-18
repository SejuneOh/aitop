// 모니터 화면(#441, #448)의 수집 방식과 시계 다시 그리기. 화면 그리기는 ui/monitor.mjs, 숫자 수집은 sysstat.mjs 가 한다.
// 잔디는 세션마다 이미 있는 시간별 토큰(s.activity)을 쓰므로 따로 모으지 않는다. 여기서 재는 것은 PC 한 줄(CPU·RAM·네트워크)뿐이고,
// 모니터가 열려 있거나 Overview 대시보드가 보일 때만 잰다 (#480). 둘 다 아니면 아무것도 재지 않는다.

// 다시 그리는 간격. 잔디는 1시간에 한 칸 움직이고 머리 줄 시계는 초 단위라 1초면 된다.
// 작업 중 스피너는 표와 같이 120ms 프레임 타이머가 돌린다 (ui.mjs animating).
export const MONITOR_FRAME_MS = 1000;
// 표본 사이 최소 간격. 처음 읽기를 따라잡는 동안 갱신이 15ms 마다 돌아도 표본은 1초 가까이에 한 번만.
export const SAMPLE_GAP_MS = 900;

// stat: createSysStat() 결과. 시험은 가짜를 넣는다.
export function createMonitorSampler({ stat, now = Date.now, gapMs = SAMPLE_GAP_MS } = {}) {
  let last = -Infinity;
  return {
    // 갱신마다 부른다. force: 모니터를 연 순간처럼 간격과 상관없이 한 번 잰다. 잰 경우 true.
    // 모니터가 열려 있거나 Overview 리소스 패널이 보일 때(view.wantResources, #480)만 잰다.
    tick(view, { force = false } = {}) {
      if (!view.monitor && !view.wantResources) return false;
      const t = now();
      if (!force && t - last < gapMs) return false;
      last = t;
      stat.sample();
      return true;
    },
    // 그릴 때 view.sys 에 넣을 값.
    view: () => ({ latest: stat.latest() }),
  };
}

// 시계 다시 그리기가 필요한지: 모니터가 열려 있고 그 위에 도움말(?)이 덮이지 않았을 때만.
export const clockRedraw = (view) => Boolean(view.monitor) && !view.help;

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
