// AITOP_PROF (#372): 실시간 화면의 갱신마다 수집원별 시간·읽은 바이트·이벤트 루프 지연을 JSON 한 줄씩 남긴다.
// 꺼져 있으면 timed 는 fn() 만 부르고, 파일도 감시 타이머도 만들지 않는다.
// 세션 이름·경로·기록 내용은 쓰지 않는다. 숫자와 고정 이름만 쓴다.
import { closeSync, constants, fstatSync, openSync, statSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createHistogram, monitorEventLoopDelay } from 'node:perf_hooks';
import { expandHome } from './sources/dirs.mjs';

// 기록 형식 판. 필드가 바뀌면 올린다.
const V = 1;
// 루프 지연 감시 간격(ms). 잰 값에 이 간격이 들어 있어 빼고 쓴다 (10ms 아래 지연은 보이지 않는다).
export const ELD_RES_MS = 10;
// 기획 기준: 준비 완료 뒤 갱신 한 번의 동기 시간 p95 나 루프 지연 max 가 이 값을 넘으면 worker 이전을 검토한다.
export const LIMIT = { syncP95: 100, lagMax: 300 };
// 직접 재는 루프 지연 타이머 간격(ms). monitorEventLoopDelay 는 reset()·enable() 직후 첫 표본을 버려
// 갱신 직후에 비우면 그 갱신의 막힘을 놓친다. 그래서 준비 완료 뒤 지연은 이 타이머가 늦게 깬 만큼으로 잰다.
export const LAG_MS = 10;
// 읽기 한도가 있는 단위(src)와 시간만 있는 단위(ms).
export const SRC_NAMES = ['claude', 'cowork', 'codex', 'gemini', 'agy', 'usage'];
// sysstat: 모니터 수집 (#441, bin 의 갱신에서 잰다). resources: 세션별 CPU·메모리 표본 (#459, 보이는 화면이 있을 때만).
// series: 세션별 사건 시계열 붙이기 (#461).
export const MS_NAMES = ['agyApp', 'procs', 'limits', 'tools', 'remote', 'sysstat', 'resources', 'series'];

export const prof = { on: false };
// 꺼 둔 상태에서 timed 를 부를 때마다 함수를 만들지 않게 모듈 상수로 둔다.
// 시계는 시험에서 _setClock 으로 바꿔 끼운다 (collect.mjs 의 collectMs 도 같은 시계를 쓴다).
const realClock = () => performance.now();
let clock = realClock;
export const perfNow = () => clock();

// 시험용: 측정 시계를 바꾸고 이전 시계를 돌려준다. 인자가 없으면 실제 시계로 되돌린다.
export function _setClock(fn) {
  const prev = clock;
  clock = fn ?? realClock;
  return prev;
}

// 이름별 자기 시간(ms)과 부른 횟수. 기록 한 줄을 만들 때 비운다.
let acc = new Map();
const stack = [];

// 겹친 구간은 자기 시간으로 나눈다 (codex 안에서 도는 프로세스 목록이 codex 시간을 부풀리지 않게). 합이 전체와 맞는다.
// now 는 시험에서 바꿔 끼운다.
export function timed(name, fn, now = perfNow) {
  if (!prof.on) return fn();
  const f = { t0: now(), child: 0 };
  stack.push(f);
  try {
    return fn();
  } finally {
    stack.pop();
    const total = now() - f.t0;
    acc.set(name, (acc.get(name) ?? 0) + total - f.child);
    if (stack.length) stack.at(-1).child += total;
  }
}

// 이름별 횟수 (#385: 앱 기록의 전체 확인·싼 확인 수). 기록 한 줄을 만들 때 비운다. 꺼져 있으면 아무것도 하지 않는다.
let counts = new Map();
export function bump(name, n = 1) {
  if (prof.on) counts.set(name, (counts.get(name) ?? 0) + n);
}

// 쌓인 횟수를 꺼내고 비운다.
export function takeCounts() {
  const out = Object.fromEntries(counts);
  counts = new Map();
  return out;
}

// 시험용: 쌓인 자기 시간을 꺼내고 비운다.
export function takeTimes() {
  const out = Object.fromEntries(acc);
  acc = new Map();
  return out;
}

const r2 = (x) => Math.round(x * 100) / 100;
// 루프 지연(ns)을 ms 로. 감시 간격을 빼고 0 아래는 0.
export const eldMs = (ns) => r2(Math.max(0, ns / 1e6 - ELD_RES_MS));

// 루프 지연 히스토그램 하나를 { n, p50, p95, max } 로. 표본이 없으면 null.
export function eldStats(h) {
  if (!h || !h.count) return null;
  return { n: h.count, p50: eldMs(h.percentile(50)), p95: eldMs(h.percentile(95)), max: eldMs(h.max) };
}

const finite = (x) => (Number.isFinite(x) ? r2(x) : null);

// 한 줄 기록을 만든다. 시각·히스토그램을 받지 않는 순수 함수라 시험에서 줄 모양을 본다.
// budgets: collect 의 data.prof.budgets ({ 이름: { read, left, deadline, exhausted, endedAt } }).
// syncMs: 이 갱신이 루프를 막은 동기 시간 (주기 갱신은 수집부터 그리기까지, 키 갱신은 refresh 까지).
// counts: 이름별 횟수 (bump). 비어 있으면 줄에 넣지 않는다.
export function tickLine({ n, t, gapMs, cause, ready, more, shown, sessions, syncMs, refreshMs, collectMs, budgets = {}, times = {}, draw, profWriteMs, counts = {} }) {
  const src = {};
  for (const name of SRC_NAMES) {
    const b = budgets[name];
    src[name] = {
      ms: r2(times[name] ?? 0),
      bytes: b?.read ?? 0,
      leftBytes: b ? finite(b.left) : null,
      leftMs: b ? finite(b.deadline - b.endedAt) : null,
      exhausted: Boolean(b?.exhausted),
    };
  }
  const ms = Object.fromEntries(MS_NAMES.map((name) => [name, r2(times[name] ?? 0)]));
  const line = {
    type: 'tick',
    n,
    t: r2(t),
    gapMs: gapMs == null ? null : r2(gapMs),
    cause,
    ready: Boolean(ready),
    more: Boolean(more),
    shown: Boolean(shown),
    sessions,
    syncMs: r2(syncMs ?? refreshMs),
    refreshMs: r2(refreshMs),
    collectMs: r2(collectMs),
    src,
    ms,
    draw: { n: draw?.n ?? 0, renderMs: r2(draw?.renderMs ?? 0), writeMs: r2(draw?.writeMs ?? 0), bytes: draw?.bytes ?? 0 },
    profWriteMs: r2(profWriteMs ?? 0),
    ...(Object.keys(counts).length ? { counts } : {}),
  };
  return JSON.stringify(line) + '\n';
}

// 요약용 분포. 8시간을 돌아도 크기가 같도록 µs 정수 히스토그램에 담는다.
function dist() {
  const h = createHistogram();
  return {
    any: false,
    add(ms) {
      if (ms > 0) this.any = true;
      h.record(Math.max(1, Math.round(ms * 1000)));
    },
    stats() {
      if (!h.count) return null;
      const v = (us) => r2(us <= 1 ? 0 : us / 1000);
      return { p50: v(h.percentile(50)), p95: v(h.percentile(95)), max: v(h.max) };
    },
  };
}

// AITOP_PROF 값을 파일 경로로. 셸이 풀지 않은 앞의 ~ (따옴표 안 "~/x") 는 홈 폴더로 풀고, 상대 경로는 실행한 폴더 기준이다.
export const profPath = (raw, home = homedir(), cwd = process.cwd()) => resolve(cwd, expandHome(String(raw), home));

const fresh = () => ({ n: 0, renderMs: 0, writeMs: 0, bytes: 0 });
const lagTimer = (fn) => setInterval(fn, LAG_MS).unref();
let state = null;

const errCode = (err) => err?.code ?? err?.name ?? 'Error';

// 보통 파일이 아니면(FIFO·장치 등) 열지 않는다. FIFO 를 쓰기로 열면 읽는 쪽이 없을 때 멈춘다.
const NOT_FILE = 'ENOTFILE';

// 보통 파일만 연다. 새로 만들 때만 0600 이고, 이미 있는 파일의 권한은 바꾸지 않는다. 링크는 따라간다. 폴더는 만들지 않는다.
function openFile(path) {
  try {
    return openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  if (!statSync(path).isFile()) throw Object.assign(new Error('not a regular file'), { code: NOT_FILE });
  // 확인과 열기 사이에 바뀌어도 멈추지 않게 O_NONBLOCK 으로 열고 다시 본다.
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | (constants.O_NONBLOCK ?? 0));
  if (!fstatSync(fd).isFile()) {
    closeSync(fd);
    throw Object.assign(new Error('not a regular file'), { code: NOT_FILE });
  }
  return fd;
}

// 파일을 열고 시작 줄을 쓴 뒤 루프 지연 감시를 켠다. { ok, error }. error 가 'ENOTFILE' 이면 보통 파일이 아니다.
// open·write·now·monitor·timer 는 시험에서 바꿔 끼운다.
export function startProf(path, meta = {}, { open = openFile, write = writeSync, now = perfNow, monitor = monitorEventLoopDelay, timer = lagTimer } = {}) {
  stopProf();
  let fd;
  try {
    fd = open(path);
  } catch (err) {
    return { ok: false, error: errCode(err) };
  }
  // 실행 전체의 루프 지연 분포 (비우지 않는다). 판정에는 준비 완료 뒤 직접 잰 lag 를 쓴다.
  const whole = monitor({ resolution: ELD_RES_MS });
  state = {
    path,
    fd,
    write,
    now,
    t0: now(),
    whole,
    lagTimer: null,
    lastLag: 0,
    ready: false,
    lag: dist(),
    startup: { ticks: 0, maxSyncMs: 0, maxLagMs: 0 },
    ticks: 0,
    lastStart: null,
    lastWriteMs: 0,
    draw: fresh(),
    writeError: null,
    finished: false,
    dists: Object.fromEntries([...SRC_NAMES, ...MS_NAMES, 'collect', 'render', 'sync'].map((k) => [k, dist()])),
  };
  const start = { type: 'start', v: V, at: new Date().toISOString(), pid: process.pid, ...meta, eldResolutionMs: ELD_RES_MS, lagMs: LAG_MS };
  if (!writeLine(JSON.stringify(start) + '\n')) {
    const error = state.writeError;
    state = null;
    return { ok: false, error };
  }
  whole.enable();
  state.lastLag = now();
  state.lagTimer = timer(noteLag);
  acc = new Map();
  counts = new Map();
  prof.on = true;
  return { ok: true };
}

// 타이머가 늦게 깬 만큼이 그 사이 루프가 막힌 시간이다. 준비 완료 전은 시작 구간으로 따로 둔다.
function noteLag() {
  const s = state;
  if (!s || !prof.on) return;
  const t = s.now();
  const lag = Math.max(0, t - s.lastLag - LAG_MS);
  s.lastLag = t;
  if (s.ready) s.lag.add(lag);
  else s.startup.maxLagMs = Math.max(s.startup.maxLagMs, lag);
}

// 한 줄을 다 쓴다. 일부만 쓰이면 남은 것을 한 번 더 쓰고, 그래도 모자라거나 실패하면 측정을 끄고 오류를 기억한다.
function writeLine(text) {
  const buf = Buffer.from(text);
  try {
    let n = state.write(state.fd, buf, 0, buf.length);
    if (n < buf.length) n += state.write(state.fd, buf, n, buf.length - n);
    if (n < buf.length) throw Object.assign(new Error('short write'), { code: 'EIO' });
    return true;
  } catch (err) {
    state.writeError = errCode(err);
    stopProf();
    return false;
  }
}

// 측정만 끈다 (감시 타이머·파일). 요약에 쓸 값은 남긴다.
function stopProf() {
  prof.on = false;
  if (!state) return;
  state.whole?.disable();
  if (state.lagTimer) clearInterval(state.lagTimer);
  state.lagTimer = null;
  if (state.fd != null) {
    try {
      closeSync(state.fd);
    } catch {}
    state.fd = null;
  }
}

// 그리기 한 번. renderMs·writeMs 는 그 시간, bytes 는 쓴 글자 수 (같은 화면이라 건너뛰면 0).
export function noteDraw(renderMs, writeMs, bytes) {
  if (!prof.on) return;
  const d = state.draw;
  d.n++;
  d.renderMs += renderMs;
  d.writeMs += writeMs;
  d.bytes += bytes;
}

// 갱신 한 번을 한 줄로 쓰고, 쌓인 시간·그리기를 비운다. start 는 그 갱신을 시작한 performance.now().
// 준비 완료(ready) 전 갱신은 시작 구간으로 따로 모아 정상 상태 판정에 섞지 않는다.
export function recordTick({ start, cause, ready, more, shown, sessions, syncMs, refreshMs, collectMs, budgets }) {
  if (!prof.on) return;
  const s = state;
  const times = takeTimes();
  const counts = takeCounts();
  const draw = s.draw;
  const sync = syncMs ?? refreshMs ?? 0;
  s.draw = fresh();
  s.ticks++;
  const text = tickLine({ n: s.ticks, t: start - s.t0, gapMs: s.lastStart == null ? null : start - s.lastStart, cause, ready, more, shown, sessions, syncMs: sync, refreshMs, collectMs, budgets, times, draw, profWriteMs: s.lastWriteMs, counts });
  s.lastStart = start;
  if (ready) {
    s.dists.sync.add(sync);
  } else {
    s.startup.ticks++;
    s.startup.maxSyncMs = Math.max(s.startup.maxSyncMs, sync);
  }
  s.ready = Boolean(ready);
  for (const name of [...SRC_NAMES, ...MS_NAMES]) s.dists[name].add(times[name] ?? 0);
  s.dists.collect.add(collectMs ?? 0);
  s.dists.render.add(draw.renderMs);
  const w0 = s.now();
  if (writeLine(text)) s.lastWriteMs = s.now() - w0;
}

// 화면에 보이는 이름 (첫 칸은 p50·p95 를 풀어 쓰고 나머지는 p50/p95). 늘 0 인 것은 뺀다.
const SHOW = ['claude', 'codex', 'agy', 'agyApp', 'cowork', 'gemini', 'usage', 'procs', 'limits', 'tools', 'remote', 'render'];
const LABEL_KEY = { agyApp: 'prof.agyApp', usage: 'prof.usage', procs: 'prof.procs', limits: 'prof.limits', tools: 'prof.tools', remote: 'prof.remote', render: 'prof.draw' };

export function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? `${m % 60}m` : ''}`;
}

// 요약 줄을 파일에 쓰고 stderr 에 낼 한 줄을 돌려준다. 시작하지 않았거나 두 번째부터는 빈 문자열.
// t 는 i18n 의 t, clean 은 경로의 제어 문자를 지우는 함수.
export function finishProf({ t, clean = (s) => s } = {}) {
  const s = state;
  if (!s || s.finished) return '';
  s.finished = true;
  const durationMs = s.now() - s.t0;
  // 끝내기 직전까지의 막힘도 넣는다.
  noteLag();
  s.whole.disable();
  const eld = eldStats(s.whole);
  const stats = Object.fromEntries(Object.entries(s.dists).map(([k, d]) => [k, d.stats()]));
  const lag = s.lag.stats();
  const { collect, render, sync, ...src } = stats;
  const over = Boolean((sync && sync.p95 > LIMIT.syncP95) || (lag && lag.max > LIMIT.lagMax));
  const startup = { ticks: s.startup.ticks, maxSyncMs: r2(s.startup.maxSyncMs), maxLagMs: r2(s.startup.maxLagMs) };
  if (prof.on) {
    const line = { type: 'summary', ticks: s.ticks, durationMs: r2(durationMs), src, collect, render, sync, lag, startup, eld, over, writeError: s.writeError };
    writeLine(JSON.stringify(line) + '\n');
  }
  stopProf();
  if (!t) return '';
  const label = (k) => (LABEL_KEY[k] ? t(LABEL_KEY[k]) : k);
  const shown = SHOW.filter((k) => s.dists[k].any && stats[k]);
  const parts = shown.map((k, i) => (i === 0 ? `${label(k)} p50 ${stats[k].p50} p95 ${stats[k].p95}` : `${label(k)} ${stats[k].p50}/${stats[k].p95}`)).join(' · ');
  const startupMs = r2(Math.max(s.startup.maxSyncMs, s.startup.maxLagMs));
  let text = t('cli.profSummary', { ticks: s.ticks, dur: fmtDuration(durationMs), parts: parts || '-', p95: sync?.p95 ?? '-', max: sync?.max ?? '-', lag: lag?.max ?? '-', startup: startupMs, path: clean(s.path) });
  if (over) text += ` · ${t('cli.profOver', { p95: LIMIT.syncP95, max: LIMIT.lagMax })}`;
  if (s.writeError) text += ` · ${t('cli.profStopped', { code: s.writeError })}`;
  return text;
}

// 시험용: 상태를 처음으로 돌린다.
export function resetProf() {
  stopProf();
  state = null;
  acc = new Map();
  counts = new Map();
  stack.length = 0;
}
