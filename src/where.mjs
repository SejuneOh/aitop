// 세션 위치 (#420): 에이전트가 어느 터미널 멀티플렉서의 어느 창에 있는지. 읽기만 한다 (에이전트·창에 아무것도 보내지 않는다).
// Linux·WSL(리눅스 에이전트)만. /proc/<pid>/environ 에서 필요한 키만 꺼내고, (pid, 시작 틱)마다 한 번만 읽는다.
// Zellij 0.44 이상이면 list-panes 로 탭 이름을 덧붙인다. 명령은 뒤에서 비동기로만 부르고, 그리기는 캐시만 읽는다.
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { startTicks } from './procs.mjs';
import { which } from './notify.mjs';
import { truncate } from './text.mjs';

const KEYS = ['ZELLIJ_SESSION_NAME', 'ZELLIJ_PANE_ID', 'HERDR_PANE_ID', 'TMUX', 'TMUX_PANE'];
// 세션 이름은 복사하는 셸 명령에 들어가므로 좁게 받는다. '-' 로 시작하면 옵션으로 읽히므로 받지 않는다.
const SESSION_RE = /^[A-Za-z0-9._-]{1,64}$/;
const PANE_RE = /^\d{1,6}$/;
const TMUX_PANE_RE = /^%\d{1,6}$/;
const TAB_MAX = 40;
export const TAB_TTL_MS = 10_000;
const RUN_TIMEOUT_MS = 1000;

export const validSession = (v) => typeof v === 'string' && SESSION_RE.test(v) && !v.startsWith('-');

// environ 원문(NUL 로 나뉜 KEY=VALUE)에서 위치. 모르면 null. 우선순위 zellij > herdr > tmux.
export function parseEnviron(raw) {
  const env = {};
  for (const kv of String(raw ?? '').split('\0')) {
    const i = kv.indexOf('=');
    if (i > 0 && KEYS.includes(kv.slice(0, i))) env[kv.slice(0, i)] = kv.slice(i + 1);
  }
  const zs = env.ZELLIJ_SESSION_NAME;
  const zp = env.ZELLIJ_PANE_ID;
  if (zs !== undefined || zp !== undefined) {
    // 이름이나 pane 중 하나라도 이상하면 통째로 버린다 (반쪽 위치로 엉뚱한 곳을 가리키지 않게).
    if (validSession(zs) && PANE_RE.test(zp ?? '')) return { mux: 'zellij', session: zs, pane: zp, tab: null };
    return null;
  }
  if (env.HERDR_PANE_ID !== undefined) return PANE_RE.test(env.HERDR_PANE_ID) ? { mux: 'herdr', session: null, pane: env.HERDR_PANE_ID, tab: null } : null;
  if (env.TMUX !== undefined && env.TMUX_PANE !== undefined) return TMUX_PANE_RE.test(env.TMUX_PANE) ? { mux: 'tmux', session: null, pane: env.TMUX_PANE, tab: null } : null;
  return null;
}

// 시험 seam: environ 읽기와 시작 틱. 실제는 /proc 와 procs.mjs startTicks.
let readEnviron = (pid) => readFileSync(`/proc/${pid}/environ`, 'latin1');
let ticksOf = startTicks;
let platform = process.platform;

export function _setEnvironReader(fn, ticks = ticksOf, os = platform) {
  const prev = [readEnviron, ticksOf, platform];
  readEnviron = fn;
  ticksOf = ticks;
  platform = os;
  pidCache.clear();
  return prev;
}

// pid → { ticks, where }. 같은 pid 를 다른 프로세스가 다시 쓰면 시작 틱이 달라 다시 읽는다.
const pidCache = new Map();

// pid 의 위치. 읽을 수 없으면(/proc 없음, EACCES, 시작 틱 모름) null.
export function readWhere(pid) {
  if (platform !== 'linux' || !Number.isInteger(pid) || pid <= 1) return null;
  const ticks = ticksOf(pid);
  if (ticks == null) return null;
  const hit = pidCache.get(pid);
  if (hit && hit.ticks === ticks) return hit.where;
  let where = null;
  try {
    where = parseEnviron(readEnviron(pid));
  } catch {}
  pidCache.set(pid, { ticks, where });
  return where;
}

// 위치를 볼 세션: 이 기기에서 살아 있고 pid 를 아는 것. Windows 쪽 에이전트(WSL 에서 /mnt/ 설정 폴더)는 pid 가 리눅스 것이 아니다.
const local = (s) => s.live && Number.isInteger(s.pid) && !s.host && !String(s.home ?? '').startsWith('/mnt/');

// 수집 결과의 세션마다 s.where 를 붙인다. tabs 가 참이면(실시간 화면) Zellij 탭 이름을 뒤에서 갱신한다.
export function attachWhere(sessions, { tabs = false } = {}) {
  const seen = new Set();
  const zellij = new Set();
  for (const s of sessions) {
    // 수집원이 행 객체를 다시 쓸 수 있어, 이번에 모르는 위치는 지운다 (옛 위치를 보이지 않게).
    const w = local(s) ? (seen.add(s.pid), readWhere(s.pid)) : null;
    if (!w) {
      if ('where' in s) delete s.where;
      continue;
    }
    const tab = w.mux === 'zellij' ? tabCache.get(w.session)?.panes.get(w.pane) ?? null : null;
    s.where = tab ? { ...w, tab } : w;
    if (w.mux === 'zellij') zellij.add(w.session);
  }
  // 사라진 pid 는 잊는다.
  for (const pid of pidCache.keys()) if (!seen.has(pid)) pidCache.delete(pid);
  if (tabs) refreshTabs([...zellij]);
  return sessions;
}

// 화면 글. 전체: 'zellij sincere-magpie · pane 18 · 탭', 짧게: 'zellij sincere-magpie/18'.
export function whereText(w, short = false) {
  if (!w) return '';
  if (w.mux === 'zellij') {
    if (short) return `zellij ${truncate(w.session ?? '', 14)}/${w.pane}`;
    return `zellij ${w.session} · pane ${w.pane}${w.tab ? ` · ${w.tab}` : ''}`;
  }
  return `${w.mux} ${w.pane}`;
}

// o 키가 복사할 명령. Zellij 세션 이름이 검사를 통과할 때만.
export const attachCmd = (w) => (w?.mux === 'zellij' && validSession(w.session) ? `zellij attach ${w.session}` : null);

// o 키 (#420): 토스트 키·글과 클립보드에 쓸 명령. 이 기기의 Zellij 세션이고 터미널일 때만 copy 가 있다.
// 원격 세션(host)은 토스트만. 명령을 실행하지 않는다.
export function whereAction(s, { tty = true } = {}) {
  const w = s?.where;
  if (!w) return { key: 'foot.whereNone', vars: null, copy: null };
  const copy = !s.host && tty ? attachCmd(w) : null;
  return { key: copy ? 'foot.whereCopied' : 'foot.where', vars: { where: whereText(w) }, copy };
}

// --- Zellij 탭 이름 (0.44 이상) ---

// 시험 seam: 명령 실행기와 PATH 찾기. runner(file, args) → Promise<string> (실패하면 reject).
const execRunner = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: RUN_TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
let runner = execRunner;
let find = () => which('zellij');

export function _setRunner(fn, finder = find) {
  const prev = [runner, find];
  runner = fn ?? execRunner;
  find = finder;
  zellijBin = undefined;
  versionOk = undefined;
  versionAsked = false;
  tabCache.clear();
  inflight.clear();
  return prev;
}

// zellij --version 출력 'zellij 0.44.1' → 0.44 이상인지.
export function tabsSupported(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ''));
  if (!m) return false;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  return maj > 0 || min >= 44;
}

// list-panes --json --tab 출력 → pane id → 탭 이름. 필드 이름은 실제 0.44 출력으로 확인하지 못했다 (문서 기준 fixture).
// 그래서 몇 가지 모양을 받고, 모르는 모양이면 빈 표다.
export function parsePanes(text) {
  const out = new Map();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return out;
  }
  const list = Array.isArray(json) ? json : Array.isArray(json?.panes) ? json.panes : [];
  for (const p of list) {
    if (!p || typeof p !== 'object' || p.is_plugin === true) continue;
    const id = String(p.id ?? p.pane_id ?? '');
    const tab = p.tab_name ?? p.tab?.name;
    if (!PANE_RE.test(id) || typeof tab !== 'string') continue;
    // 탭 이름은 화면에만 쓴다. 제어 문자를 지우고 줄인다.
    const name = tab.replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim().slice(0, TAB_MAX);
    if (name) out.set(id, name);
  }
  return out;
}

let zellijBin; // undefined: 아직 안 찾음, null: 없음
let versionOk; // undefined: 모름(확인 중), true/false
let versionAsked = false;
const tabCache = new Map(); // 세션 → { at, panes }
const inflight = new Set();

function refreshTabs(names, now = Date.now()) {
  if (zellijBin === undefined) zellijBin = find() ?? null;
  if (!zellijBin) return;
  if (!names.length) return tabCache.clear();
  if (versionOk === undefined) {
    if (versionAsked) return;
    versionAsked = true;
    runner(zellijBin, ['--version'])
      .then((v) => (versionOk = tabsSupported(v)))
      .catch(() => (versionOk = false))
      .finally(() => (versionAsked = false));
    return;
  }
  if (!versionOk) return;
  // 에이전트가 없어진 세션의 탭 이름은 잊는다.
  for (const name of tabCache.keys()) if (!names.includes(name)) tabCache.delete(name);
  for (const name of names) {
    if (!validSession(name) || inflight.has(name)) continue;
    const hit = tabCache.get(name);
    if (hit && now - hit.at < TAB_TTL_MS) continue;
    inflight.add(name);
    runner(zellijBin, ['--session', name, 'action', 'list-panes', '--json', '--tab'])
      .then((text) => tabCache.set(name, { at: Date.now(), panes: parsePanes(text) }))
      .catch(() => tabCache.set(name, { at: Date.now(), panes: new Map() }))
      .finally(() => inflight.delete(name));
  }
}

// 시험용: 뒤에서 돈 명령이 끝나기를 기다린다.
export const _settle = () => new Promise((r) => setImmediate(r));
