// 7일 장부를 화면 갱신 밖에서 나눠 읽는다 (#462). 갱신 한 번이 장부 따라잡기(기록 수천 개의 stat·읽기)로
// 수백 ms 막히던 것을, 시간 한도가 있는 작은 조각(stepLedger)으로 나눠 갱신 사이 빈 때에 돈다.
// 화면은 마지막으로 계산된 값(usage)을 쓴다. '집계 중' 은 그 값의 loading 으로 예전과 같은 규칙이다.
// 한 바퀴를 마치면 idleMs 쉬고 다음 바퀴를 시작한다. 바퀴 중간이면 gapMs 만 쉬어 그 사이 키 입력·그리기가 돈다.
import { stepLedger } from './sources/claude-ledger.mjs';
import { createBudget } from './tail.mjs';
import { timed } from './prof.mjs';

export const SLICE_MS = 20;
export const IDLE_MS = 1000;
export const GAP_MS = 15;

// step: 조각 하나 (시험에서 바꿔 끼운다). bytes·sliceMs: 조각 하나의 읽기 한도.
// onStep(r, prev): 조각마다 부른다 (r.usage 는 새 값, prev 는 이전 값). timer·clear 는 시험에서 바꿔 끼운다.
export function createLedgerRunner({ step = stepLedger, bytes = Infinity, sliceMs = SLICE_MS, idleMs = IDLE_MS, gapMs = GAP_MS, onStep = null, onError = null, timer = setTimeout, clear = clearTimeout } = {}) {
  const r = {
    usage: null,
    // 이번 바퀴를 아직 마치지 못했는지 (처음 바퀴 전에도 참). 캐시 저장 간격을 정할 때 쓴다.
    busy: true,
    // 마지막 조각의 읽기 한도 (AITOP_PROF 의 usage 바이트·남은 한도).
    budget: null,
    steps: 0,
    error: null,
    handle: null,
    stopped: true,
    // 조각 하나를 지금 돈다. 다음 조각은 부르지 않는다 (시험과 첫 화면용).
    runOnce() {
      const budget = createBudget(bytes, sliceMs);
      const prev = r.usage;
      let res = null;
      try {
        res = timed('usage', () => step({ budget, now: Date.now() }));
        r.error = null;
      } catch (err) {
        // 예전처럼 data.errors 에 'usage: …' 로 보인다 (부르는 쪽이 붙인다). 값은 지난 것을 그대로 둔다.
        r.error = err;
        onError?.(err);
      }
      budget.endedAt = Date.now();
      r.budget = budget;
      r.steps++;
      if (res) {
        r.usage = res.usage;
        r.busy = !res.done;
      }
      onStep?.(res, prev);
      return res;
    },
    start(delay = 0) {
      r.stopped = false;
      r.handle = timer(run, delay);
      r.handle?.unref?.();
    },
    stop() {
      r.stopped = true;
      if (r.handle) clear(r.handle);
      r.handle = null;
    },
  };
  function run() {
    r.handle = null;
    if (r.stopped) return;
    const res = r.runOnce();
    if (r.stopped) return;
    // 실패하면 바로 되풀이하지 않고 한 바퀴 쉰다.
    r.handle = timer(run, !res || res.done ? idleMs : gapMs);
    r.handle?.unref?.();
  }
  return r;
}
