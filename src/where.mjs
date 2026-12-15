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
// zellij --version 이 실패하면 이만큼 뒤에 다시 묻고, VERSION_TRIES 번 실패하면 이번 실행에는 그만둔다.
export const VERSION_RETRY_MS = 60_000;
const VERSION_TRIES = 3;
// list-panes 가 세션을 가리지 않고 연달아 이만큼 실패하면 이번 실행에는 부르지 않는다 (탭 이름은 모르는 채로).
const PANES_FAILS = 3;

export const validSession = (v) => typeof v === 'string' && SESSION_RE.test(v) && !v.startsWith('-');

// 화면에 보일 이름·탭: C0·C1 제어 문자(탭·줄바꿈 포함), 줄·문단 구분(U+2028·2029), 폭 없는 글자, 방향 표시·제어 문자,
// 소프트 하이픈, 변형 선택자, 태그 문자, 짝 없는 서로게이트를 지우고 줄인다. 한 줄 글이 된다. 공백뿐이면 빈 글.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufe00-\ufe0f\ufeff\u{e0000}-\u{e007f}\ud800-\udfff]/gu;
export function displayName(v, max = 64) {
  const s = String(v ?? '').replace(UNSAFE, '');
  return s.trim() ? truncate(s, max) : '';
}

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
    // pane 이 이상하거나 이름이 없으면 버린다 (반쪽 위치로 엉뚱한 곳을 가리키지 않게).
    // 복사(attachCmd)·탭 이름 조회 여부(attachable)는 지우거나 줄이기 전 원래 값으로 정한다. 'prod\x1b' 를 지운 'prod' 는 다른 세션이다.
    // 검사를 통과하지 못한 이름(공백·한글 등)은 화면용으로 다듬어 보이기만 한다.
    // 화면 이름이 비면(공백·지운 글자뿐) 모르는 이름으로 '?' 를 보인다 (whereText).
    const attachable = validSession(zs);
    if (zs && PANE_RE.test(zp ?? '')) return { mux: 'zellij', session: attachable ? zs : displayName(zs), pane: zp, tab: null, attachable };
    return null;
  }
  if (env.HERDR_PANE_ID !== undefined) return PANE_RE.test(env.HERDR_PANE_ID) ? { mux: 'herdr', session: null, pane: env.HERDR_PANE_ID, tab: null } : null;
  if (env.TMUX !== undefined && env.TMUX_PANE !== undefined) return TMUX_PANE_RE.test(env.TMUX_PANE) ? { mux: 'tmux', session: null, pane: env.TMUX_PANE, tab: null } : null;
  return null;
}

// 시험 seam: environ 읽기와 시작 틱. 실제는 /proc 와 procs.mjs startTicks.
let readEnviron = (pid) => readFileSync(`/proc/${pid}/environ`, 'utf8');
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

// 수집 결과의 세션마다 s.where 를 붙인다. tabs 가 참이면(실시간 화면) Zellij 탭 이름을 뒤에서 갱신한다. now 는 시험용.
export function attachWhere(sessions, { tabs = false, now = Date.now() } = {}) {
  const seen = new Set();
  const zellij = new Set();
  for (const s of sessions) {
    // 수집원이 행 객체를 다시 쓸 수 있어, 이번에 모르는 위치는 지운다 (옛 위치를 보이지 않게).
    const w = local(s) ? (seen.add(s.pid), readWhere(s.pid)) : null;
    if (!w) {
      if ('where' in s) delete s.where;
      continue;
    }
    // 탭 이름은 원래 값이 검사를 통과한 세션(attachable)만 묻고 붙인다.
    const named = w.mux === 'zellij' && w.attachable === true;
    const tab = named ? tabCache.get(w.session)?.panes.get(w.pane) ?? null : null;
    s.where = tab ? { ...w, tab } : w;
    if (named) zellij.add(w.session);
  }
  // 사라진 pid 는 잊는다.
  for (const pid of pidCache.keys()) if (!seen.has(pid)) pidCache.delete(pid);
  if (tabs) refreshTabs([...zellij], now);
  return sessions;
}

// 화면 글. 전체: 'zellij sincere-magpie · pane 18 · 탭', 짧게: 'zellij sincere-magpie/18'.
export function whereText(w, short = false) {
  if (!w) return '';
  if (w.mux === 'zellij') {
    // 원격 값도 거치므로 그릴 때 한 번 더 다듬는다 (한 줄 글).
    // 원래 이름이 검사를 못 넘은 세션은 뒤에 '?' 를 붙여 같은 모양의 진짜 세션과 구별한다 ('prod' 와 'prod\x1b').
    const mark = w.attachable === false ? '?' : '';
    const raw = displayName(w.session);
    const name = raw ? raw + mark : '?';
    const tab = displayName(w.tab ?? '', TAB_MAX);
    if (short) return `zellij ${raw ? truncate(raw, 14) + mark : '?'}/${displayName(w.pane)}`;
    return `zellij ${name} · pane ${displayName(w.pane)}${tab ? ` · ${tab}` : ''}`;
  }
  return `${w.mux} ${displayName(w.pane)}`;
}

// o 키가 복사할 명령. 원래 세션 이름이 검사를 통과한(attachable) 이 기기의 Zellij 세션만.
export const attachCmd = (w) => (w?.mux === 'zellij' && w.attachable === true && validSession(w.session) ? `zellij attach ${w.session}` : null);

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
  zver = undefined;
  helpOk = undefined;
  helpTries = 0;
  helpRetryAt = 0;
  focusBusy = false;
  versionAsked = false;
  versionTries = 0;
  versionRetryAt = 0;
  panesFails = 0;
  tabCache.clear();
  inflight.clear();
  clientsInflight.clear();
  return prev;
}

// zellij --version 출력 → { maj, min, patch }. 모르는 모양이면 null.
export function parseVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ''));
  return m ? { maj: Number(m[1]), min: Number(m[2]), patch: Number(m[3]) } : null;
}

// pane id 로 포커스(focus-pane-id)는 0.44.1 부터 (#427).
export function focusSupported(text) {
  const v = parseVersion(text);
  if (!v) return false;
  return v.maj > 0 || v.min > 44 || (v.min === 44 && v.patch >= 1);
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
    const name = displayName(tab, TAB_MAX).trim();
    if (name) out.set(id, name);
  }
  return out;
}

let zellijBin; // undefined: 아직 안 찾음, null: 없음
let versionOk; // undefined: 모름(확인 중), true/false
let zver; // undefined: 모름, 아니면 --version 원문 (focusSupported 로 본다)
let versionAsked = false;
let versionTries = 0;
let versionRetryAt = 0;
let panesFails = 0;
const tabCache = new Map(); // 세션 → { at, panes }
const inflight = new Set();

function refreshTabs(names, now = Date.now()) {
  if (zellijBin === undefined) zellijBin = find() ?? null;
  if (!zellijBin) return;
  if (!names.length) return tabCache.clear();
  if (versionOk === undefined) {
    if (versionAsked || now < versionRetryAt) return;
    versionAsked = true;
    versionTries++;
    runner(zellijBin, ['--version'])
      .then((v) => {
        zver = String(v);
        versionOk = tabsSupported(v);
      })
      .catch(() => {
        // 실패·시간 초과는 잠깐의 일일 수 있어 조금 뒤에 다시 묻는다. 여러 번 실패하면 그만둔다.
        if (versionTries >= VERSION_TRIES) versionOk = false;
        else versionRetryAt = now + VERSION_RETRY_MS;
      })
      .finally(() => (versionAsked = false));
    return;
  }
  if (!versionOk || panesFails >= PANES_FAILS) return;
  // 에이전트가 없어진 세션의 탭 이름은 잊는다.
  for (const name of tabCache.keys()) if (!names.includes(name)) tabCache.delete(name);
  for (const name of names) {
    if (!validSession(name) || inflight.has(name)) continue;
    const hit = tabCache.get(name);
    if (hit && now - hit.at < TAB_TTL_MS) continue;
    inflight.add(name);
    runner(zellijBin, ['--session', name, 'action', 'list-panes', '--json', '--tab'])
      .then((text) => {
        panesFails = 0;
        tabCache.set(name, { at: Date.now(), panes: parsePanes(text) });
      })
      .catch(() => {
        panesFails++;
        tabCache.set(name, { at: Date.now(), panes: new Map() });
      })
      .finally(() => inflight.delete(name));
  }
}

// --- 보고 있는 pane (#428, #427 도 쓴다) ---

// list-clients 출력 → 붙은 클라이언트가 포커스한 pane 번호 Set ('18'). 머리가 다르면 null (모르는 모양), 머리만 있으면 빈 Set.
// 셋째 열(RUNNING_COMMAND)은 공백이 섞일 수 있어 보지 않는다. terminal_ 이 아닌 pane(plugin_N)은 뺀다.
export function parseClients(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length || !/^CLIENT_ID\s+ZELLIJ_PANE_ID\b/.test(lines[0])) return null;
  const out = new Set();
  for (const line of lines.slice(1)) {
    const m = /^terminal_(\d+)$/.exec(line.split(/\s+/)[1] ?? '');
    if (m) out.add(m[1]);
  }
  return out;
}

// 같은 세션을 동시에 물으면 하나의 promise 를 나눠 쓴다.
const clientsInflight = new Map();

// 세션에 붙은 클라이언트들이 포커스한 pane 번호. 모르면(이름 무효, zellij 없음, 실패, 시간 초과, 모르는 출력) null. reject 하지 않는다.
// 끝남 알림을 낼 때만 부른다 (매 틱 아님). 버전 조건은 없다 (0.43.1 에서 확인).
export function focusedPanes(session, { timeoutMs = RUN_TIMEOUT_MS } = {}) {
  if (!validSession(session)) return Promise.resolve(null);
  if (zellijBin === undefined) zellijBin = find() ?? null;
  if (!zellijBin) return Promise.resolve(null);
  const hit = clientsInflight.get(session);
  if (hit) return hit;
  let timer;
  // execFile 의 timeout 과 별개로 한 번 더 막는다 (runner 가 끝나지 않아도 알림이 늦지 않게).
  // unref 하지 않는다: 다른 일이 없으면 이벤트 루프가 먼저 비어 promise 가 끝나지 않는다. 끝나면 finally 에서 지운다.
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const ask = runner(zellijBin, ['--session', session, 'action', 'list-clients']).then(parseClients, () => null);
  const p = Promise.race([ask, late]).finally(() => {
    clearTimeout(timer);
    clientsInflight.delete(session);
  });
  clientsInflight.set(session, p);
  return p;
}

// 끝남 알림을 낼 세션 중 지금 보고 있는 pane 의 세션을 뺀다 (#428). lookup(session) → Promise<Set|null>.
// 이 기기(host 없음)의 attachable Zellij 세션이고, 그 pane 이 붙은 클라이언트의 포커스일 때만 뺀다. 나머지는 모두 남긴다.
// Zellij 세션마다 lookup 은 한 번. null·reject 는 모르는 것으로 보고 알린다.
export async function keepAlerts(list, lookup = focusedPanes) {
  const target = (s) => {
    const w = s?.where;
    return !s?.host && w?.mux === 'zellij' && w.attachable === true && validSession(w.session) && PANE_RE.test(String(w.pane ?? '')) ? w : null;
  };
  const names = [...new Set(list.map(target).filter(Boolean).map((w) => w.session))];
  if (!names.length) return list;
  const seen = new Map(
    await Promise.all(
      names.map(async (name) => {
        try {
          return [name, await lookup(name)];
        } catch {
          return [name, null];
        }
      }),
    ),
  );
  return list.filter((s) => {
    const w = target(s);
    const set = w ? seen.get(w.session) : null;
    return !(set instanceof Set && set.has(String(w.pane)));
  });
}

// --- o 키로 pane 포커스 (#427, Zellij 0.44.1 이상) ---

let helpOk; // undefined: 아직 모름, true/false: focus-pane-id --help 결과
// --help 가 실패·시간 초과면 VERSION_RETRY_MS 뒤에 다시 묻고, VERSION_TRIES 번 실패하면 이번 실행에는 그만둔다 (#420 버전 확인과 같게).
let helpTries = 0;
let helpRetryAt = 0;
// 하위 명령을 모른다는 뜻이 분명한 실패는 바로 그만둔다.
const UNKNOWN_SUB = /unrecognized subcommand|invalid subcommand|unexpected argument|Found argument .* which wasn't expected/i;
let focusBusy = false;

// list-panes --json 출력 → 플러그인이 아닌 pane 번호 Set. 모르는 모양이면 null.
// 필드 이름(id, is_plugin)은 실제 0.44.1 출력으로 확인하지 못했다 (docs.rs cli.rs·zellij.dev 문서 기준).
export function parsePaneIds(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(json) ? json : Array.isArray(json?.panes) ? json.panes : null;
  if (!list) return null;
  const out = new Set();
  for (const p of list) {
    if (!p || typeof p !== 'object' || p.is_plugin === true) continue;
    const id = String(p.id ?? p.pane_id ?? '');
    if (PANE_RE.test(id)) out.add(id);
  }
  return out;
}

// 명령 하나를 1초 안에. 시간 초과도 reject (runner 가 끝나지 않아도 o 가 막히지 않게).
function runLimited(args, timeoutMs) {
  let timer;
  const late = new Promise((_, reject) => {
    // unref 하지 않는다: 끝나지 않는 runner 를 기다리는 동안 이벤트 루프가 비어 promise 가 끝나지 않는다 (#428 과 같다). finally 에서 지운다.
    timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
  });
  return Promise.race([runner(zellijBin, args), late]).finally(() => clearTimeout(timer));
}

// 포커스를 시도할 위치: 이 기기(host 없음)의 attachable Zellij 세션, 이름·pane 검사 통과.
function focusTarget(s) {
  const w = s?.where;
  if (s?.host || w?.mux !== 'zellij' || w.attachable !== true) return null;
  return validSession(w.session) && PANE_RE.test(String(w.pane ?? '')) ? w : null;
}

// o 키 (#427): Zellij 0.44.1 이상이면 고른 세션의 pane 으로 포커스한다. 에이전트에 키·글은 보내지 않는다.
// 반환: null 이면 해당 없음(기존 whereAction), 'busy' 면 앞의 누름이 아직 진행 중(무시),
// 아니면 Promise<{ key, vars, copy }>. 0.44.1 미만·--help 실패면 whereAction 결과로 끝난다. reject 하지 않는다.
export function focusAction(s, { tty = true, timeoutMs = RUN_TIMEOUT_MS, now = Date.now() } = {}) {
  const w = focusTarget(s);
  if (!w) return null;
  if (focusBusy) return 'busy';
  if (zellijBin === undefined) zellijBin = find() ?? null;
  if (!zellijBin) return null;
  // 이미 안 되는 것을 알면 바로 기존 동작.
  // 다시 물을 때가 아니면 누를 때마다 묻지 않는다.
  if ((zver !== undefined && !focusSupported(zver)) || helpOk === false || (helpOk === undefined && now < helpRetryAt)) return null;
  // 버전을 아직 모르면 #420 버전 확인과 같은 간격·횟수를 따른다 (그만뒀거나 기다리는 중이면 묻지 않는다).
  if (zver === undefined && (versionOk === false || now < versionRetryAt)) return null;
  focusBusy = true;
  return runFocus(s, w, tty, timeoutMs, now)
    .catch(() => whereAction(s, { tty }))
    .finally(() => (focusBusy = false));
}

async function runFocus(s, w, tty, timeoutMs, now) {
  const vars = { where: whereText(w) };
  const copy = tty ? attachCmd(w) : null;
  const fail = (key) => ({ key, vars, copy });
  if (zver === undefined) {
    try {
      const v = String(await runLimited(['--version'], timeoutMs));
      zver = v;
      if (versionOk === undefined) versionOk = tabsSupported(v);
    } catch {
      // 버전을 모르면 이번에는 기존 동작. 60초 뒤 다시 묻고, 여러 번 실패하면 이번 실행에는 그만둔다.
      versionTries++;
      if (versionTries >= VERSION_TRIES) versionOk = false;
      else versionRetryAt = now + VERSION_RETRY_MS;
      return whereAction(s, { tty });
    }
  }
  if (!focusSupported(zver)) return whereAction(s, { tty });
  if (helpOk === undefined) {
    try {
      await runLimited(['action', 'focus-pane-id', '--help'], timeoutMs);
      helpOk = true;
    } catch (err) {
      helpTries++;
      const text = `${err?.message ?? ''}\n${err?.stderr ?? ''}`;
      if (UNKNOWN_SUB.test(text) || helpTries >= VERSION_TRIES) helpOk = false;
      else helpRetryAt = now + VERSION_RETRY_MS;
    }
  }
  if (!helpOk) return whereAction(s, { tty });
  // 누르기 직전에 pane 이 아직 있는지 다시 본다.
  let ids;
  try {
    ids = parsePaneIds(await runLimited(['--session', w.session, 'action', 'list-panes', '--json'], timeoutMs));
  } catch {
    return fail('foot.focusFail');
  }
  if (!ids) return fail('foot.focusFail');
  if (!ids.has(String(w.pane))) return { key: 'foot.focusGone', vars, copy: null };
  // 붙은 화면이 없으면 포커스해도 보이지 않으므로 attach 명령을 복사한다.
  const seen = await focusedPanes(w.session, { timeoutMs });
  if (!(seen instanceof Set)) return fail('foot.focusFail');
  if (!seen.size) return fail('foot.focusDetached');
  try {
    await runLimited(['--session', w.session, 'action', 'focus-pane-id', `terminal_${w.pane}`], timeoutMs);
  } catch {
    return fail('foot.focusFail');
  }
  return { key: 'foot.focused', vars, copy: null };
}

// 시험용: 뒤에서 돈 명령이 끝나기를 기다린다.
export const _settle = () => new Promise((r) => setImmediate(r));
