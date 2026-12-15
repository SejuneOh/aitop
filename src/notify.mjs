// 알림: --notify[=종류] (데스크톱 알림), --on-waiting <명령> (사용자 명령 실행). 종류는 waiting(기본)·done·context.
// 세션 정보는 명령 문자열에 넣지 않는다. 알림 도구에는 인자로, 사용자 명령에는 AITOP_* 환경변수로만 넘긴다.
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { join, delimiter, posix, win32 } from 'node:path';
import { mask, stripControl } from './text.mjs';
import { getLang, phaseText, t } from './i18n.mjs';
import { callsYou } from './attention.mjs';
import { whereText } from './where.mjs';
import { filesForTab, turnCosts, turnTabs } from './turns.mjs';
import { money } from './line.mjs';

export const HOOK_TIMEOUT_MS = 10_000;
const LABEL_MAX = 120;

// 옵션 해석은 여기 한 곳에서 한다. config 에는 설정 파일 값(notify, onWaiting)을 넘기고, 명령줄 옵션이 그 위를 덮는다.
// argv 에서 --notify, --no-notify, --on-waiting <cmd>, --on-waiting=<cmd>, --no-on-waiting 을 꺼내고 나머지는 rest 로 돌려준다.
// 값을 따로 받는 다른 옵션(valueOpts)의 값은 건드리지 않고 그대로 넘긴다 (그 옵션의 해석과 같게 - 로 시작하지 않는 다음 인자).
export const VALUE_OPTS = ['--theme'];
// 알림 종류. --notify 만 주면 예전처럼 waiting 만 알린다 (#204).
export const EVENT_KINDS = ['waiting', 'done', 'context'];
export const DEFAULT_EVENTS = ['waiting'];

// 'waiting,done' 같은 글이나 배열을 종류 목록으로. 모르는 종류나 빈 목록이면 null.
export function parseEvents(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!list) return null;
  const out = [...new Set(list.map((x) => (typeof x === 'string' ? x.trim() : x)).filter((x) => x !== ''))];
  return out.length && out.every((x) => EVENT_KINDS.includes(x)) ? out : null;
}

// events: 알릴 종류 (데스크톱 알림과 --on-waiting 명령에 함께 쓴다). eventsSet: 명령줄 --notify=<종류> 로 정했는지.
// config.notify 는 true/false 또는 종류 배열(켜고 종류를 정함)이다.
export function notifyOptions(argv, config = {}, valueOpts = VALUE_OPTS) {
  const cfgEvents = Array.isArray(config.notify) ? parseEvents(config.notify) : null;
  let notify = config.notify === true || cfgEvents != null;
  let events = cfgEvents ?? DEFAULT_EVENTS;
  let eventsSet = false;
  let onWaiting = typeof config.onWaiting === 'string' && config.onWaiting.trim() ? config.onWaiting : null;
  let error = null;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valueOpts.includes(a)) {
      rest.push(a);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) rest.push(argv[++i]);
      continue;
    }
    if (a === '--notify') {
      notify = true;
      continue;
    }
    if (a.startsWith('--notify=')) {
      const v = parseEvents(a.slice('--notify='.length));
      if (!v) error = t('opt.notifyBad', { value: a.slice('--notify='.length), kinds: EVENT_KINDS.join(',') });
      else {
        notify = true;
        events = v;
        eventsSet = true;
      }
      continue;
    }
    if (a === '--no-notify') {
      notify = false;
      continue;
    }
    if (a === '--no-on-waiting') {
      onWaiting = null;
      continue;
    }
    const m = /^--on-waiting(?:=([\s\S]*))?$/.exec(a);
    if (!m) {
      rest.push(a);
      continue;
    }
    const v = m[1] ?? (i + 1 < argv.length ? argv[++i] : '');
    if (!v.trim()) error = t('opt.onWaitingMissing');
    else if (m[1] == null && v.startsWith('-')) error = t('opt.onWaitingDash', { value: v });
    else onWaiting = v;
  }
  return { notify, events, eventsSet, onWaiting, rest, error };
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function which(name, envPath = process.env.PATH ?? '') {
  for (const dir of envPath.split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, name);
    if (executable(p)) return p;
  }
  return null;
}

// WSL 인지. 알림 수단 고르기와 --doctor 의 알림 안내에 쓴다. readVersion 은 테스트에서 /proc/version 대신 넣는다.
export function isWsl(env = process.env, readVersion = () => readFileSync('/proc/version', 'utf8')) {
  if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) return true;
  try {
    return /microsoft/i.test(readVersion());
  } catch {
    return false;
  }
}

// Windows 의 powershell.exe. SystemRoot 아래 Windows PowerShell 을 먼저 보고(PATH 앞의 다른 것을 부르지 않게), 없으면 PATH 에서 찾는다.
// exists 는 테스트에서 바꿔 끼운다 (Linux 에서도 Windows 경로로 돌려 보게).
export function windowsPowerShell(env = process.env, exists = executable) {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
  const list = root ? [win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')] : [];
  for (const dir of String(env.PATH ?? env.Path ?? '').split(';')) if (dir) list.push(win32.join(dir, 'powershell.exe'));
  return list.find((p) => exists(p)) ?? null;
}

// 쓸 수 있는 데스크톱 알림 도구. 없으면 null (조용히 건너뛴다).
// WSL 은 powershell.exe 로 Windows 토스트를 먼저 띄운다 (WSL 에는 D-Bus 세션 버스가 없는 일이 흔하다, #250).
// powershell.exe 가 없으면 notify-send 를 쓴다. 일반 Linux 는 notify-send 만 쓴다.
// Windows 네이티브도 WSL 과 같은 PowerShell 토스트를 쓴다 (#197).
// wsl·exists 는 테스트에서 바꿔 끼운다.
export function findNotifier({ platform = process.platform, env = process.env, wsl = platform === 'linux' && isWsl(env), exists } = {}) {
  if (platform === 'win32') {
    const path = windowsPowerShell(env, exists);
    return path ? { kind: 'powershell', path } : null;
  }
  if (platform === 'darwin') {
    const path = which('osascript', env.PATH);
    return path ? { kind: 'osascript', path } : null;
  }
  if (platform === 'linux') {
    if (wsl) {
      const ps = which('powershell.exe', env.PATH);
      if (ps) return { kind: 'powershell', path: ps };
    }
    const path = which('notify-send', env.PATH);
    return path ? { kind: 'notify-send', path } : null;
  }
  return null;
}

// notify-send 가 기대는 D-Bus 세션 버스를 찾을 수 있는지. 알림을 실제로 보내 보지는 않는다 (--doctor 가 알림을 띄우면 안 된다).
// 문제가 없거나 확인할 수 없으면 null, 주소가 없으면 { reason: 'missing' }, unix:path= 소켓이 모두 없으면 { reason: 'socket', path }.
// 주소가 없을 때 GLib 처럼 $XDG_RUNTIME_DIR/bus 를 먼저 본다. abstract 소켓·tcp 등은 파일로 확인할 수 없으니 문제로 보지 않는다. 버스 경로는 늘 POSIX 경로라 posix.join 으로 잇는다 (Windows 에서 돌려도 같은 결과).
export function busProblem(env = process.env, exists = existsSync) {
  const addr = env.DBUS_SESSION_BUS_ADDRESS;
  if (!addr) {
    if (env.XDG_RUNTIME_DIR && exists(posix.join(env.XDG_RUNTIME_DIR, 'bus'))) return null;
    return { reason: 'missing' };
  }
  let firstPath = null;
  for (const entry of addr.split(';')) {
    const m = /^unix:(.*)$/.exec(entry.trim());
    if (!m) return null;
    const keys = Object.fromEntries(m[1].split(',').map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));
    if (keys.path == null) return null;
    let path;
    try {
      path = decodeURIComponent(keys.path);
    } catch {
      path = keys.path;
    }
    if (exists(path)) return null;
    firstPath ??= path;
  }
  return firstPath ? { reason: 'socket', path: firstPath } : null;
}

// Windows PowerShell 의 AUMID. 시작 메뉴에 등록되어 있어 따로 등록하지 않아도 토스트가 뜬다 (Get-StartApps 로 확인).
export const PS_APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';
const TOAST_MAX = 250;

// Windows 토스트를 띄우는 PowerShell 스크립트. WSL 과 Windows 네이티브(#197)가 함께 쓴다.
// 제목·본문은 UTF-8 base64 로만 스크립트에 들어가고(글자는 A-Z a-z 0-9 + / = 뿐), 스크립트 안에서 풀어
// XML 글 노드(CreateTextNode)로 넣는다. 그래서 따옴표·$()·XML 특수문자가 명령이나 XML 구조를 바꾸지 못한다.
export function toastScript(title, body, appId = PS_APP_ID) {
  const b64 = (v) => Buffer.from(String(v).slice(0, TOAST_MAX), 'utf8').toString('base64');
  const id = b64(appId);
  return [
    "$ErrorActionPreference = 'Stop'",
    '$d = { param($s) [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($s)) }',
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
    '$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
    "$n = $x.GetElementsByTagName('text')",
    `$n.Item(0).AppendChild($x.CreateTextNode((& $d '${b64(title)}'))) > $null`,
    `$n.Item(1).AppendChild($x.CreateTextNode((& $d '${b64(body)}'))) > $null`,
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier((& $d '${id}')).Show([Windows.UI.Notifications.ToastNotification]::new($x))`,
  ].join('\n');
}

// powershell.exe -EncodedCommand 의 값: 스크립트를 UTF-16LE 로 바꿔 base64.
export const encodePowerShell = (script) => Buffer.from(script, 'utf16le').toString('base64');

// 알림 도구 실행 인자. 제목·본문은 인자로만 넘긴다 (셸·AppleScript 문자열에 넣지 않는다).
export function notifierCommand(notifier, title, body) {
  if (notifier.kind === 'osascript') {
    return [notifier.path, ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, body]];
  }
  if (notifier.kind === 'powershell') {
    return [notifier.path, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(toastScript(title, body))]];
  }
  // notify-send 는 본문을 마크업으로 읽으므로 <, >, & 를 바꿔 넣는다.
  return [notifier.path, ['--app-name=aitop', '--', escapeMarkup(title), escapeMarkup(body)]];
}

const escapeMarkup = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// 세션에서 짧은 대기 사유. "응답 대기 · Bash" → "Bash". 비밀값처럼 보이는 것은 가린다.
// AITOP_WAITING_FOR 로도 넘기는 값이라 기본은 화면 언어와 상관없이 예전과 같은 한국어 문구다. 알림 본문은 lang 으로 화면 언어를 준다.
// 요청도 에이전트도 없으면 빈 글.
export function waitingLabel(s, lang = 'ko') {
  const a = s.phase?.args ?? {};
  const text = s.phase?.kind === 'waiting' && (a.what || a.agents) ? phaseText(s.phase, { lang, short: true }) : '';
  const one = stripControl(text).replace(/\s+/g, ' ').trim();
  return mask(one.length > LABEL_MAX ? one.slice(0, LABEL_MAX - 1) + '…' : one);
}

// --on-waiting 명령에 넘기는 환경변수.
export function waitingEnv(s) {
  return {
    AITOP_TOOL: String(s.tool ?? ''),
    AITOP_PROJECT: String(s.project ?? ''),
    AITOP_SESSION_ID: String(s.id ?? ''),
    AITOP_CWD: String(s.cwd ?? ''),
    AITOP_WAITING_FOR: waitingLabel(s),
    // --remote 로 본 원격 세션이면 그 호스트 이름 (#308). 로컬 세션은 빈 값.
    AITOP_HOST: String(s.host ?? ''),
    // 터미널 위치 (#420): 'zellij sincere-magpie · pane 18' 처럼. 모르면 빈 값.
    AITOP_WHERE: whereText(s.where),
  };
}

// 알림 본문의 세션 이름: 사용자가 붙인 이름(/rename, thread_name)이 있으면 그것, 없으면 예전처럼 프로젝트.
// 원격 세션(#308)은 앞에 호스트를 붙인다 (dev · aitop).
// 터미널 위치(#420)를 알면 짧게 붙인다 (aitop · zellij sincere-magpie/18).
const nameOf = (s) => (s.host ? `${s.host} · ` : '') + (s.customName || s.project || s.id || '');
const whereOf = (s) => (s.where ? ` · ${whereText(s.where, true)}` : '');
const whoOf = (s) => nameOf(s) + whereOf(s);

// 끝남 알림 본문 (#421): 이름 · 시간 · 파일 수 · 비용 · 위치. 숫자는 모두 이번(마지막) 지시 기준이다. 파일 이름·답변 글은 넣지 않는다.
// 시간은 기록의 마지막 지시 시각부터 지금까지 (aitop 을 늦게 켜도 짧아지지 않는다). 지시 기록이 없거나 시각이 앞날이면 뺀다.
// 0 이거나 모르는 부분은 뺀다. 비용은 덜 읽었거나(loading) 가격을 모르는 모델이 섞였으면(costUnknown) 뺀다.
// 파일 수에서 lock·빌드 결과 같은 노이즈 파일은 뺀다.
export function doneParts(s, lang = getLang(), now = Date.now()) {
  const o = { lang };
  const out = [];
  const at = s.turns?.at(-1)?.at;
  const min = Number.isFinite(at) && at <= now ? Math.round((now - at) / 60_000) : 0;
  // 반올림한 분으로 나눠, 59.5분은 '1시간' 이 되고 '1시간 0분' 은 나오지 않는다.
  if (min > 0) out.push(min < 60 ? t('notify.min', { n: min }, o) : min % 60 ? t('notify.hm', { h: Math.floor(min / 60), m: min % 60 }, o) : t('notify.h', { h: min / 60 }, o));
  const files = s.turns?.length ? filesForTab(s, turnTabs(s)[0]).filter((f) => !f.noise).length : 0;
  if (files > 0) out.push(t('notify.files', { n: files }, o));
  const cost = s.loading || s.costUnknown ? null : turnCosts(s)?.turns.at(-1)?.cost;
  // 0.005 아래는 $0.00 으로 보이므로 뺀다.
  if (Number.isFinite(cost) && cost >= 0.005) out.push(money(cost));
  return out;
}

// 알림 제목·본문은 화면 언어를 따른다 (AITOP_WAITING_FOR 와 달리 사람이 읽는 글이라).
// kind 가 done·context 면 그 종류의 문구를 쓴다. context 본문에는 사용률(%)을 붙인다.
export function notifyText(sessions, lang = getLang(), kind = 'waiting', now = Date.now()) {
  const o = { lang };
  if (kind !== 'waiting') {
    if (sessions.length !== 1) return { title: t(`notify.${kind}.title`, null, o), body: t(`notify.${kind}.many`, { n: sessions.length }, o) };
    const s = sessions[0];
    const pct = s.context?.window > 0 ? ` · ${Math.round(((s.context.used ?? 0) / s.context.window) * 100)}%` : '';
    if (kind === 'done') return { title: t('notify.done.one', { tool: s.tool ?? '?' }, o), body: stripControl([nameOf(s), ...doneParts(s, lang, now)].join(' · ') + whereOf(s)) };
    return { title: t(`notify.${kind}.one`, { tool: s.tool ?? '?' }, o), body: stripControl(`${whoOf(s)}${kind === 'context' ? pct : ''}`) };
  }
  if (sessions.length === 1) {
    const s = sessions[0];
    const label = waitingLabel(s, lang);
    return { title: t('notify.one', { tool: s.tool ?? '?' }, o), body: stripControl(`${whoOf(s)}${label ? ' · ' + label : ''}`) };
  }
  return { title: t('notify.title', null, o), body: t('notify.many', { n: sessions.length }, o) };
}

// 한 번에 하나만 실행하는 자식 프로세스 실행기.
// 실행 중에 새 일이 오면 하나만 대기열에 두고(가장 최근 것으로 덮어씀), 끝나면 그것을 실행한다.
// 출력은 버리고, timeoutMs 가 지나면 프로세스 그룹째(셸과 그 자식) SIGKILL 한다.
// 자식은 'exit' 를 받아 거두므로 좀비가 남지 않는다. UI 루프는 기다리지 않는다.
// WSL 의 powershell.exe 는 Windows 쪽 프로세스지만, Linux 쪽 중계 프로세스를 SIGKILL 하면 Windows 프로세스도 함께 끝난다 (#250 에서 확인).
// Windows 는 프로세스 그룹이 없어 kill(-pid) 가 실패하므로 taskkill /T /F 로 자식까지 끝낸다 (#196).
function killGroup(c, sig) {
  try {
    process.kill(-c.pid, sig);
  } catch {
    try {
      c.kill(sig);
    } catch {}
  }
}

// taskkill.exe 경로. SystemRoot 가 있으면 그 아래 것을 쓴다 (PATH 앞의 다른 taskkill 을 부르지 않게).
export function taskkillPath(env = process.env) {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
  return root ? win32.join(root, 'System32', 'taskkill.exe') : 'taskkill.exe';
}

// Windows: pid 와 그 자식 프로세스 트리를 강제로 끝낸다. sync 는 process 'exit' 안에서 부를 때 (동기 호출만 된다).
// taskkill 을 부르지 못하면(바로 던지거나 뒤에서 'error') 자식 하나라도 끝낸다. 끝날 때의 동기 호출은 2초까지만 기다린다.
const killOne = (c) => {
  try {
    c.kill();
  } catch {}
};

export function killTree(c, { sync = false, spawnFn = spawn, spawnSyncFn = spawnSync, env = process.env } = {}) {
  const args = ['/T', '/F', '/PID', String(c.pid)];
  const opts = { stdio: 'ignore', windowsHide: true };
  try {
    if (sync) spawnSyncFn(taskkillPath(env), args, { ...opts, timeout: 2000 });
    else spawnFn(taskkillPath(env), args, opts).on?.('error', () => killOne(c));
    return;
  } catch {}
  killOne(c);
}

// 실행 중인 모든 자식(이 모듈이 띄운 것)과 그 자식을 끝내는 함수. 자식은 따로 프로세스 그룹이라 aitop 이 끝나도 같이 죽지 않으므로,
// 끝날 때(process 'exit') 그룹째 SIGKILL 한다. 'exit' 안에서는 동기 호출만 되므로 process.kill·spawnSync 만 쓴다.
const liveChildren = new Map();
let exitHooked = false;

export function killAllChildren() {
  for (const [c, kill] of liveChildren) kill(c, true);
  liveChildren.clear();
}

function track(c, kill) {
  liveChildren.set(c, kill);
  if (!exitHooked) {
    exitHooked = true;
    process.on('exit', killAllChildren);
  }
}

// --on-waiting 명령을 셸로 부르는 [파일, 인자, spawn 옵션]. Linux·macOS 는 /bin/sh -c.
// Windows 는 COMSPEC(보통 cmd.exe) /d /v:on /s /c "명령". Node 의 shell: true 와 같은 꼴로, 인자를 그대로 넘겨야 cmd 가 따옴표를 바르게 읽는다.
// cmd 는 %변수% 를 펼친 뒤에 & | > 를 읽어서 세션 값이 명령이 될 수 있다. /v:on 이면 !변수! 는 그 뒤에 펼쳐져 글로만 들어가므로
// 명령 안에서는 !AITOP_PROJECT! 처럼 쓰라고 안내한다 (실제 cmd 로 확인, test/win-hook.test.mjs).
export function hookCommand(cmd, { platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32') return ['/bin/sh', ['-c', cmd], {}];
  const shell = env.ComSpec ?? env.COMSPEC ?? 'cmd.exe';
  return [shell, ['/d', '/v:on', '/s', '/c', `"${cmd}"`], { windowsVerbatimArguments: true }];
}

// platform: win32 이면 detached 대신 windowsHide 로 띄우고(detached 는 콘솔 창을 새로 연다) taskkill 로 끝낸다.
export function createRunner({ timeoutMs = HOOK_TIMEOUT_MS, spawnFn = spawn, platform = process.platform, spawnSyncFn = spawnSync } = {}) {
  const win = platform === 'win32';
  const kill = win ? (c, sync = false) => killTree(c, { sync, spawnFn, spawnSyncFn }) : (c) => killGroup(c, 'SIGKILL');
  let child = null;
  let pending = null;
  const stats = { started: 0, dropped: 0, timedOut: 0 };

  function start(job) {
    let c;
    try {
      c = spawnFn(job.file, job.args, { env: job.env, stdio: 'ignore', ...(win ? { windowsHide: true } : { detached: true }), ...job.opts });
    } catch {
      return next();
    }
    child = c;
    if (c.pid) track(c, kill);
    stats.started++;
    // 셸이 아직 살아 있을 때만 그룹을 죽이므로 그룹 id 가 다른 프로세스 것으로 바뀌어 있을 일이 없다.
    const timer = setTimeout(() => {
      stats.timedOut++;
      kill(c);
    }, timeoutMs);
    timer.unref?.();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      liveChildren.delete(c);
      if (child === c) child = null;
      next();
    };
    c.once('exit', finish);
    c.once('error', finish);
  }

  function next() {
    if (!pending) return;
    const job = pending;
    pending = null;
    start(job);
  }

  return {
    run(job) {
      if (child) {
        // 우선순위(prio)가 낮은 일은 기다리는 높은 일을 밀어내지 않고 버려진다 (늦은 끝남 알림이 대기 알림을 지우지 않게, #428).
        if (pending && (job.prio ?? 0) < (pending.prio ?? 0)) {
          stats.dropped++;
          return false;
        }
        if (pending) stats.dropped++;
        pending = job;
        return false;
      }
      start(job);
      return true;
    },
    get busy() {
      return child != null;
    },
    // 대기열을 비우고 실행 중인 자식을 그룹째 SIGKILL 한다 (aitop 이 끝날 때).
    killAll() {
      pending = null;
      if (child) {
        kill(child);
        liveChildren.delete(child);
        child = null;
      }
    },
    stats,
  };
}

// --notify, --on-waiting 을 묶은 알리미. 알릴 세션 목록과 종류(waiting·done·context)를 받는다.
// --on-waiting 명령에는 AITOP_EVENT 로 종류를 넘긴다 (예전 명령은 waiting 만 받으므로 그대로 동작한다).
// setNotify(on): 실행 중 a 키로 데스크톱 알림을 켜고 끈다 (#294). 처음 켤 때 알림 도구를 찾고(find), 없으면 false 를 돌려준다.
export function createNotifier({ notify = false, onWaiting = null, platform = process.platform, find = findNotifier, notifier = notify ? find({ platform }) : null, env = process.env, timeoutMs = HOOK_TIMEOUT_MS, spawnFn = spawn, spawnSyncFn = spawnSync } = {}) {
  const hook = onWaiting ? createRunner({ timeoutMs, spawnFn, platform, spawnSyncFn }) : null;
  let desk = notify && notifier ? createRunner({ timeoutMs, spawnFn, platform, spawnSyncFn }) : null;
  let deskOn = notify;
  let searched = notify;
  const [shell, shellArgs, shellOpts] = onWaiting ? hookCommand(onWaiting, { platform, env }) : [];
  // 데스크톱 알림의 우선순위: 응답 대기 > 컨텍스트 > 끝남. 실행 중일 때 기다리는 자리 하나를 두고 다툰다.
  const DESK_PRIO = { waiting: 2, context: 1, done: 0 };
  // 데스크톱 알림만. 보고 있는 pane 의 끝남 알림은 이것만 거른다 (#428).
  const fireDesk = (fresh, kind = 'waiting') => {
    if (!fresh.length || !desk || !deskOn) return;
    const { title, body } = notifyText(fresh, getLang(), kind);
    const [file, args] = notifierCommand(notifier, title, body);
    desk.run({ file, args, env, prio: DESK_PRIO[kind] ?? 0 });
  };
  // --on-waiting 명령만. 거르지 않는다.
  const fireHook = (fresh, kind = 'waiting') => {
    if (hook) for (const s of fresh) hook.run({ file: shell, args: shellArgs, opts: shellOpts, env: { ...env, ...waitingEnv(s), AITOP_EVENT: kind } });
  };
  return {
    hook,
    get desk() {
      return desk;
    },
    setNotify(on) {
      deskOn = Boolean(on);
      if (deskOn && !desk && !searched) {
        searched = true;
        notifier = find({ platform });
        if (notifier) desk = createRunner({ timeoutMs, spawnFn, platform, spawnSyncFn });
      }
      // 끌 때는 대기열만 비운다. 이미 뜬 알림 도구는 HOOK_TIMEOUT_MS 안에 끝난다.
      if (!deskOn) desk?.killAll();
      return Boolean(deskOn && desk);
    },
    killAll() {
      hook?.killAll();
      desk?.killAll();
    },
    // 데스크톱 알림이 지금 뜰 수 있는지 (도구가 있고 켜져 있음). 끝남 알림 앞 pane 확인을 건너뛸 때 쓴다 (#428).
    get deskLive() {
      return Boolean(desk && deskOn);
    },
    fire(fresh, kind = 'waiting') {
      fireDesk(fresh, kind);
      fireHook(fresh, kind);
    },
    fireDesk,
    fireHook,
  };
}

// 종류 하나의 알림을 낸다. 끝남(done)이고 skipFocused 이고 데스크톱 알림이 뜰 수 있을 때만 keep(list) 로 보고 있는 pane 을 거른다 (#428).
// 훅은 거르지 않고 바로 돈다. 데스크톱 알림은 keep 이 끝난 뒤 그때의 켜짐 상태로 낸다. keep 이 실패하면 모두 알린다.
// 돌려주는 promise 는 시험용 (데스크톱 알림까지 끝남).
export function fireKind(notifier, list, kind, { skipFocused = false, keep = null } = {}) {
  if (!notifier || !list.length) return Promise.resolve();
  if (kind !== 'done' || !skipFocused || !keep || !notifier.deskLive) return (notifier.fire(list, kind), Promise.resolve());
  notifier.fireHook(list, kind);
  return Promise.resolve()
    .then(() => keep(list))
    .then(
      (kept) => notifier.fireDesk(kept, kind),
      () => notifier.fireDesk(list, kind),
    );
}

// 실행 중 알림 켜기·끄기 상태 (#294). 이번 실행에만 쓰고 설정 파일은 바꾸지 않는다.
// explicitOff: 설정 파일이나 --no-notify 로 직접 끈 경우. 그때는 켜기 힌트를 띄우지 않는다.
// hinted: 힌트를 이미 띄웠거나 사용자가 a 를 눌러 본 적이 있는지 (실행당 한 번).
// available: 알림 도구를 찾았는지. --notify 로 켰어도 도구가 없으면 꺼짐으로 보인다 (설정은 건드리지 않는다).
//   이때는 사용자가 직접 켠 것이라 켜기 힌트도 띄우지 않는다.
export function createNotifyToggle({ on = false, explicitOff = false, available = true } = {}) {
  const missing = Boolean(on) && !available;
  return { on: Boolean(on) && !missing, explicitOff: Boolean(explicitOff), hinted: missing };
}

// 설정 값(resolveConfig 의 values.notify)으로 직접 껐는지 본다. 기본값(source: 'default')으로 꺼진 것만 직접 끄지 않은 것이다.
export const notifyExplicitOff = (entry, on) => !on && entry != null && entry.source !== 'default';

export function toggleNotify(state) {
  state.on = !state.on;
  state.hinted = true;
  return state.on;
}

// a 키: 상태를 뒤집고 알리미(setNotify)에 반영한다. 켜려 했는데 알림 도구가 없으면 꺼짐으로 되돌린다.
// 돌려주는 값은 키 줄에 잠깐 보일 문구의 i18n 키.
export function applyNotifyToggle(state, notifier) {
  const want = toggleNotify(state);
  const ok = notifier.setNotify(want);
  if (want && !ok) {
    state.on = false;
    notifier.setNotify(false);
    return 'foot.notifyNone';
  }
  return want ? 'foot.notifyOn' : 'foot.notifyOff';
}

// 알림이 꺼져 있고 직접 끄지 않았을 때, 실행 중인 응답 대기 세션이 처음 보이면 한 번만 true (시작 때 이미 대기 중인 세션 포함).
// visible: 키 줄에 힌트를 그릴 수 있는지 (도움말·검색 중에는 키 줄이 힌트를 그리지 않는다). false 면 소비하지 않고 다음 갱신에 다시 본다.
export function notifyHintDue(state, sessions = [], { visible = true } = {}) {
  if (state.on || state.explicitOff || state.hinted || !visible) return false;
  if (!sessions.some((s) => s.live && callsYou(s))) return false;
  state.hinted = true;
  return true;
}
