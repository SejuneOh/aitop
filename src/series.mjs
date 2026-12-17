// 세션별 사건 시계열 (#461). 진행 상황 섹션의 시간축 레인(M3, 물길)이 쓸 데이터다. 화면에는 아직 그리지 않는다.
//
// 모양: 세션 행의 series = [{ at, kind, err? }] (시각 순, 오래된 것 → 최근). 글은 담지 않는다 (글은 events 가 최근 40개만 갖는다).
// kind 와 근거:
//   prompt  지시(사용자 입력)        common.mjs pushEvent 'prompt' (claude-tracker·codex·antigravity)
//   tool    도구 호출 시작            pushEvent 'tool' (Claude tool_use, Codex function_call 등, agy 도구 단계)
//   toolEnd 도구 호출 끝 (err: 1 은 오류 결과) Claude tool_result(is_error), Codex function_call_output
//   reply   응답                     pushEvent 'reply'
//   error   API 오류로 멈춤           claude-tracker stopReasonOf (isApiErrorMessage 줄)
//   end     작업 끝                  Codex task_complete · turn_aborted
//   wait    응답 대기 시작            수집 때 행 status 가 'waiting' 이 된 것을 본 시각 (attachSeries)
//   waitEnd 응답 대기 끝              수집 때 'waiting' 에서 벗어난 것을 본 시각
//
// 원 사건 목록을 두고 칸 요약은 그릴 때 만든다 (seriesBins). 레인은 '+ -' 로 시간 폭을 바꾸므로(기획 M3-3) 칸 크기가 고정된
// 요약을 저장하면 다시 나눌 수 없다. 원 사건은 {at, kind} 뿐이라 상한(MAX_SERIES)까지 쌓여도 세션당 수십 KB 이하다.
// 기록은 수집원이 이미 읽는 줄에서만 만든다 (파일을 따로 다시 읽지 않는다).

// 보관 창(ms). 레인은 지난 40분을 그린다.
export const SERIES_WINDOW_MS = 40 * 60_000;
// 세션당 사건 수 상한. 바쁜 세션(도구 시작·끝·응답이 5초마다)도 40분이 대략 들어가는 크기. 넘치면 오래된 것부터 버린다.
export const MAX_SERIES = 600;
// 칸 요약의 기본 칸 크기(ms). 40분이면 80칸 (80x24 화면 한 줄에 들어가는 폭).
export const SERIES_BIN_MS = 30_000;

export const SERIES_KINDS = ['prompt', 'tool', 'toolEnd', 'reply', 'error', 'end', 'wait', 'waitEnd'];
const COUNTED = new Set(SERIES_KINDS);

// 수집원 상태(state.series)에 사건 하나를 더한다. 시각 순 자리에 넣고(agy 처럼 늦게 끝난 단계가 뒤에 올 수 있다),
// 가장 최근 사건보다 창보다 오래된 것과 상한을 넘는 것을 앞에서 버린다. at 이 숫자가 아니면 버린다.
export function noteSeries(state, at, kind, err = false) {
  if (!state || !Number.isFinite(at)) return null;
  const list = (state.series ??= []);
  const e = err ? { at, kind, err: 1 } : { at, kind };
  let i = list.length;
  while (i > 0 && list[i - 1].at > at) i--;
  list.splice(i, 0, e);
  const newest = list[list.length - 1].at;
  let drop = 0;
  while (drop < list.length && list[drop].at < newest - SERIES_WINDOW_MS) drop++;
  drop = Math.max(drop, list.length - MAX_SERIES);
  if (drop > 0) list.splice(0, drop);
  return list.includes(e) ? e : null;
}

// 지금(now) 기준 창 안의 사건만. 원 배열을 바꾸지 않는다.
// 창 앞에서 시작해 창 안까지 이어진 대기는 그 'wait' 하나를 창 밖 시각 그대로 남긴다 (seriesBins 가 첫 칸부터 대기로 칠한다).
export function seriesWindow(list, now, windowMs = SERIES_WINDOW_MS) {
  if (!Array.isArray(list) || !list.length) return [];
  const from = now - windowMs;
  let i = 0;
  while (i < list.length && list[i].at < from) i++;
  if (i > 0 && list[i - 1].kind === 'wait') i--;
  let j = list.length;
  while (j > i && list[j - 1].at > now) j--;
  return i === 0 && j === list.length ? list.slice() : list.slice(i, j);
}

// 응답 대기 표본 (도구:세션 id → { on, series }). 기록에 대기 시작·끝이 없어 수집할 때마다 상태를 보고 바뀐 시각을 적는다.
const waits = new Map();

// 시험용: 대기 표본을 비운다.
export function _resetSeries() {
  waits.clear();
}

// 대기 시작은 행의 waitSince(Claude 세션 파일의 statusUpdatedAt)가 있으면 그 시각을 쓴다. aitop 을 다시 켜도 시작이 재시작 시각으로 밀리지 않는다.
// 대기 표본은 noteSeries 의 '가장 새 사건 기준' 자르기를 쓰지 않는다: 40분 넘게 이어진 대기의 시작이 끝을 적는 순간 버려지기 때문이다.
// 대신 다음 사건까지 창 밖인 앞 사건만 버린다 (wait·waitEnd 가 번갈아 오므로 열린 대기의 wait 는 남는다).
function noteWait(s, now) {
  const key = `${s.tool}:${s.id}`;
  let w = waits.get(key);
  if (!w) waits.set(key, (w = { on: false, series: [] }));
  const on = s.status === 'waiting';
  const list = w.series;
  if (on !== w.on) {
    const last = list.at(-1)?.at ?? -Infinity;
    const since = on && Number.isFinite(s.waitSince) && s.waitSince <= now ? s.waitSince : now;
    list.push({ at: Math.max(since, last), kind: on ? 'wait' : 'waitEnd' });
  }
  w.on = on;
  while (list.length > 1 && list[1].at < now - SERIES_WINDOW_MS) list.shift();
  if (list.length && !on && list[0].kind === 'waitEnd' && list[0].at < now - SERIES_WINDOW_MS) list.shift();
  if (list.length > MAX_SERIES) list.splice(0, list.length - MAX_SERIES);
  return w;
}

// 살아 있는 세션 행마다 series 를 붙인다: 수집원 사건 + 대기 표본을 합쳐 창 안의 것만 시각 순으로.
// 끝난 세션에서는 뺀다. 이번에 보이지 않은 세션의 대기 표본은 버린다 (메모리 상한).
export function attachSeries(sessions, now) {
  const seen = new Set();
  for (const s of sessions) {
    if (!s || s.remote) continue;
    if (s.status === 'ended') {
      delete s.series;
      continue;
    }
    const key = `${s.tool}:${s.id}`;
    seen.add(key);
    const w = noteWait(s, now);
    const own = seriesWindow(s.series, now);
    const wait = seriesWindow(w.series, now);
    s.series = wait.length ? mergeByAt(own, wait) : own;
  }
  for (const key of waits.keys()) if (!seen.has(key)) waits.delete(key);
  return sessions;
}

// 시각 순 두 목록을 합친다. 같은 시각이면 a 를 먼저.
function mergeByAt(a, b) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) out.push(j >= b.length || (i < a.length && a[i].at <= b[j].at) ? a[i++] : b[j++]);
  return out.length > MAX_SERIES ? out.slice(-MAX_SERIES) : out;
}

// 레인용 칸 요약: now 를 오른쪽 끝으로 windowMs 를 binMs 칸으로 나눈다 (오래된 칸 → 지금 칸).
// 칸마다 사건 종류별 수와 waiting(그 칸에 응답 대기가 걸쳐 있었는지). 창 앞에서 시작한 대기는 첫 칸부터, 끝나지 않은 대기는 지금까지 걸친다.
export function seriesBins(list, now, { windowMs = SERIES_WINDOW_MS, binMs = SERIES_BIN_MS } = {}) {
  const n = Math.max(1, Math.ceil(windowMs / binMs));
  const start = now - n * binMs;
  const bins = Array.from({ length: n }, (_, i) => {
    const b = { at: start + i * binMs, waiting: false };
    for (const k of SERIES_KINDS) b[k] = 0;
    return b;
  });
  const idx = (at) => Math.min(n - 1, Math.max(0, Math.floor((at - start) / binMs)));
  let waitFrom = null;
  const span = (from, to) => {
    if (to < start) return;
    for (let i = idx(Math.max(from, start)); i <= idx(to); i++) bins[i].waiting = true;
  };
  for (const e of Array.isArray(list) ? list : []) {
    if (e.kind === 'wait') waitFrom ??= e.at;
    else if (e.kind === 'waitEnd' && waitFrom != null) {
      span(waitFrom, e.at);
      waitFrom = null;
    }
    if (e.at < start || e.at > now || !COUNTED.has(e.kind)) continue;
    bins[idx(e.at)][e.kind]++;
  }
  if (waitFrom != null) span(waitFrom, now);
  return bins;
}
