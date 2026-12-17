// 도구별 연결 점검: 기록 폴더를 찾았는지, 기록이 몇 개이고 언제 마지막으로 쓰였는지, 지금 몇 개가 실행 중인지,
// 가장 최근 기록을 읽을 수 있는지. aitop --doctor, 빈 화면, --json 의 tools 가 같은 결과를 쓴다.
// 기록 내용은 읽어 내보내지 않는다 (Gemini 는 형식 확인용으로 JSON 키 이름만 보인다).
import { readdirSync, readFileSync, statSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { homedir, platform } from 'node:os';
import { findProcesses, isCodex, isGemini, isAgy, canListProcesses, isAlive, isSessionAlive, processMethod } from './procs.mjs';
import { agyRoots, parseTime } from './sources/antigravity.mjs';
import { coworkCheck } from './sources/cowork.mjs';
import { loadSqlite, openReadOnly } from './sqlite.mjs';
import { fmtAgo, pad, stripControl, width } from './text.mjs';
import { BRAND } from './brand.mjs';
import { tildeIn } from './paths.mjs';
import { busProblem, findNotifier, isWsl } from './notify.mjs';
import { getLang, t as tr } from './i18n.mjs';
import { candidateDirs, claudeDirs, codexHomes } from './sources/dirs.mjs';
import { inflateZst, isRolloutName, isZst, plainName, zstdAvailable } from './zstd.mjs';
import { lightBackground, pickColorDepth, pickTheme } from './ui/theme.mjs';

const UNIT = { s: '초', m: '분', h: '시간', d: '일' };
const ago = (ms) => fmtAgo(ms).replace(/[smhd]$/, (u) => UNIT[u]);

const HOME = homedir();
const GEMINI = join(process.env.GEMINI_HOME ?? join(HOME, '.gemini'), 'tmp');

// Windows 는 \ 와 대소문자를 무시하고 줄인다 (paths.mjs).
const tilde = (p) => tildeIn(p, HOME);
const ls = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

// 폴더 아래 depth 단계까지 내려가며 조건에 맞는 파일을 모은다.
function walk(dir, depth, match, out = []) {
  for (const e of ls(dir)) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, match, out);
    else if (e.isFile() && match(e.name)) out.push(p);
  }
  return out;
}

function newest(files) {
  let best = null;
  for (const path of files) {
    try {
      const m = statSync(path).mtimeMs;
      if (!best || m > best.mtime) best = { path, mtime: m };
    } catch {}
  }
  return best;
}

// 파일 첫 줄이 JSON 으로 읽히면 true, 아니면 false. 비어 있거나 첫 줄이 64KB 를 넘으면 판정하지 않는다(null).
function firstLineIsJson(path) {
  // Codex 압축 기록(.jsonl.zst)은 풀어서 본다. zstd 가 없거나 상한을 넘으면 판정하지 않는다.
  if (isZst(path)) {
    const got = inflateZst(path);
    if (!got.data) return got.skip === 'error' ? false : null;
    const text = got.data.subarray(0, 65536).toString('utf8');
    const end = text.indexOf('\n');
    if (!got.data.length || (end < 0 && got.data.length > 65536)) return null;
    try {
      JSON.parse(end < 0 ? text : text.slice(0, end));
      return true;
    } catch {
      return false;
    }
  }
  let fd;
  try {
    fd = openSync(path, 'r');
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('utf8');
    const end = text.indexOf('\n');
    if (!n || (end < 0 && n === buf.length)) return null;
    JSON.parse(end < 0 ? text : text.slice(0, end));
    return true;
  } catch {
    return false;
  } finally {
    if (fd != null) closeSync(fd);
  }
}

// 키 이름도 사용자 글이나 경로일 수 있으므로 식별자처럼 생긴 것만 보인다.
const KEY_NAME = /^[A-Za-z_][\w.-]{0,40}$/;

// JSON 파일 맨 위 키 이름만 (값은 보지 않는다). 앞 64KB 로 읽지 못하면(큰 파일) 맨 위 수준 들여쓰기의 "키": 줄에서 찾는다.
function topKeys(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('utf8');
    let keys;
    try {
      let obj = JSON.parse(text);
      if (Array.isArray(obj)) obj = obj[0];
      keys = obj && typeof obj === 'object' ? Object.keys(obj) : [];
    } catch {
      try {
        keys = Object.keys(JSON.parse(text.split('\n')[0]));
      } catch {
        keys = [...text.matchAll(/^ {0,2}\t?"([^"\n]{1,60})"\s*:/gm)].map((m) => m[1]);
      }
    }
    return [...new Set(keys)].filter((k) => KEY_NAME.test(k)).slice(0, 12);
  } catch {
    return [];
  } finally {
    if (fd != null) closeSync(fd);
  }
}

// 살아 있는 pid 의 세션 파일만 연다. 대기 프로세스(spare)와 pid 재사용은 세지 않는다.
function liveSessionFile(path) {
  try {
    const e = JSON.parse(readFileSync(path, 'utf8'));
    return !e.spare && isSessionAlive(e.pid, e.procStart, e.updatedAt ?? e.startedAt);
  } catch {
    return false;
  }
}

// 기록 폴더 여러 개(#212)를 한 도구 결과로 모은다. 같은 기록(key 가 같은 파일)은 한 번만 센다.
// path 는 첫 폴더(예전 모양), dirs 는 읽는 폴더마다 { path, found, records }.
function gatherDirs(roots, list) {
  const dirs = [];
  const byKey = new Map();
  for (const root of roots) {
    const files = existsSync(root) ? list(root) : null;
    dirs.push({ path: tilde(root), found: Boolean(files), records: files?.length ?? 0 });
    for (const f of files ?? []) if (!byKey.has(f.key)) byKey.set(f.key, f.path);
  }
  const found = dirs.some((d) => d.found);
  const files = [...byKey.values()];
  const last = found ? newest(files) : null;
  return { found, path: dirs[0]?.path ?? '', dirs, files, records: files.length, lastAt: last?.mtime ?? null, readable: last ? firstLineIsJson(last.path) : null };
}

const claudeFiles = (dir) => walk(dir, 1, (n) => n.endsWith('.jsonl')).map((p) => ({ key: p.slice(dir.length), path: p }));
// Codex 는 압축 기록(rollout-*.jsonl.zst, zstd.mjs)도 기록으로 센다. 같은 이름의 .jsonl 이 있으면 .jsonl 하나만.
const codexFiles = (dir) => {
  const paths = walk(dir, 3, isRolloutName);
  const set = new Set(paths);
  return paths.filter((p) => !(isZst(p) && set.has(plainName(p)))).map((p) => ({ key: plainName(basename(p)), path: p }));
};

// 읽지 않는 폴더 중 기록이 있는 것 (dirs.mjs candidateDirs). 기록 수만 센다.
function candidatesOf(paths, sub, list) {
  return paths.map((p) => ({ path: tilde(p), records: list(join(p, sub)).length })).filter((c) => c.records > 0);
}

function claude(cand) {
  const homes = claudeDirs();
  const g = gatherDirs(homes.map((h) => join(h, 'projects')), claudeFiles);
  let running = null;
  if (canListProcesses()) {
    running = 0;
    for (const h of homes) running += ls(join(h, 'sessions')).filter((e) => /^\d+\.json$/.test(e.name) && isAlive(Number(e.name.split('.')[0])) && liveSessionFile(join(h, 'sessions', e.name))).length;
  }
  const candidates = candidatesOf(cand, 'projects', claudeFiles);
  if (!g.found) return { tool: 'claude', state: 'missing', path: g.path, dirs: g.dirs, candidates, records: 0, lastAt: null, running, readable: null, hint: null };
  return { tool: 'claude', state: 'ok', path: g.path, dirs: g.dirs, candidates, records: g.records, lastAt: g.lastAt, running, readable: g.readable, hint: null };
}

// zstd 가 없는 Node(22.15 미만)에서는 압축 기록을 읽지 못하므로 그 수(zstUnread)를 남기고 안내한다.
function codex(cand) {
  const g = gatherDirs(codexHomes().map((h) => join(h, 'sessions')), codexFiles);
  const running = canListProcesses() ? findProcesses(isCodex).length : null;
  const candidates = candidatesOf(cand, 'sessions', codexFiles);
  if (!g.found) return { tool: 'codex', state: 'missing', path: g.path, dirs: g.dirs, candidates, records: 0, lastAt: null, running, readable: null, hint: null };
  const zstUnread = zstdAvailable() ? 0 : g.files.filter(isZst).length;
  return { tool: 'codex', state: 'ok', path: g.path, dirs: g.dirs, candidates, records: g.records, lastAt: g.lastAt, running, readable: g.readable, ...(zstUnread ? { zstUnread } : {}), hint: null };
}

// Gemini 는 세션 기록 형식을 아직 모른다. 프로세스만 세고, 기록 폴더가 있으면 형식 확인용 키 이름을 남긴다.
function gemini() {
  const files = existsSync(GEMINI) ? walk(GEMINI, 3, (n) => n.endsWith('.json') || n.endsWith('.jsonl')) : null;
  const last = files && newest(files);
  return {
    tool: 'gemini',
    state: 'limited',
    path: tilde(GEMINI),
    found: Boolean(files),
    records: files?.length ?? 0,
    lastAt: last?.mtime ?? null,
    running: canListProcesses() ? findProcesses(isGemini).length : null,
    readable: null,
    keys: last ? topKeys(last.path) : [],
    hint: null,
  };
}

// Antigravity CLI 와 데스크톱 앱(#303): 요약 DB 를 열어 대화 목록을 읽을 수 있는지 본다. node:sqlite 가 없으면 프로세스만 센다.
// path 는 CLI 폴더(예전 모양). 앱 폴더가 있으면 dirs 에 폴더마다 { path, found, records, source } 를 두고 둘째 줄부터 보인다.
// 앱 폴더는 있는 것만 목록에 들어오므로(findAgyRoots) 없으면 줄이 생기지 않는다. 앱 폴더에서도 conversations/ 와 요약 DB 만 본다.
// 마지막 사용 시각(lastAt)은 대화 기록(.db)과 -wal 가운데 가장 늦은 수정 시각이다. -wal 이 있는지는 폴더 목록으로 알아
// 따로 존재 확인을 하지 않는다. 앱 폴더(WSL 에서는 /mnt/c, stat 이 느리다)는 기록마다 stat 하지 않고, 요약 DB 의
// 가장 늦은 대화 수정 시각(last_modified_time)과 있는 -wal 의 수정 시각만 본다 (#326). 그래서 앱 폴더의 lastAt 은
// 앱이 요약에 적은 시각이라 기록 파일의 수정 시각과 조금 다를 수 있다. 요약 DB 를 읽지 못하면 예전처럼 기록마다 stat 한다.
function agy(roots = agyRoots()) {
  const running = canListProcesses() ? findProcesses(isAgy).length : null;
  const dirs = [];
  for (const r of roots) {
    const dir = join(r.dir, 'conversations');
    const names = existsSync(dir) ? ls(dir).filter((e) => e.isFile()).map((e) => e.name) : null;
    const dbs = names?.filter((n) => n.endsWith('.db')).map((n) => join(dir, n)) ?? [];
    const wals = names?.filter((n) => n.endsWith('.db-wal')).map((n) => join(dir, n)) ?? [];
    dirs.push({ path: tilde(r.dir), found: Boolean(names), records: dbs.length, source: r.source, root: r.dir, dbs, wals });
  }
  const path = dirs[0].path;
  // 앱 폴더가 없으면 예전과 같은 모양 (dirs 없음).
  const more = dirs.length > 1 ? { dirs: dirs.map(({ root, dbs, wals, ...d }) => d) } : {};
  const records = dirs.reduce((a, d) => a + d.records, 0);
  if (!dirs.some((d) => d.found)) return { tool: 'agy', state: 'missing', path, ...more, records: 0, lastAt: null, running, readable: null, hint: null };
  const sqlite = Boolean(loadSqlite());
  // 기록이 있는 폴더의 요약 DB 를 모두 읽을 수 있어야 읽을 수 있다고 본다.
  let readable = true;
  let lastAt = null;
  const later = (t) => {
    if (t != null && !(lastAt >= t)) lastAt = t;
  };
  for (const d of dirs.filter((x) => x.found)) {
    let summaryAt;
    if (sqlite) {
      let db;
      try {
        db = openReadOnly(join(d.root, 'conversation_summaries.db'));
        summaryAt = parseTime(db.prepare('select count(*) n, max(last_modified_time) m from conversation_summaries').get()?.m);
      } catch {
        readable = false;
      } finally {
        db?.close();
      }
    }
    const app = d.source === 'app' && summaryAt != null;
    if (app) later(summaryAt);
    later(newest(app ? d.wals : [...d.dbs, ...d.wals])?.mtime ?? null);
  }
  if (!sqlite) return { tool: 'agy', state: 'limited', path, ...more, records, lastAt, running, readable: null, hint: null };
  return { tool: 'agy', state: 'ok', path, ...more, records, lastAt, running, readable, hint: null };
}

// Claude Desktop Cowork(#304): 앱 폴더마다 세션 목록(메타)만 본다. 기록 내용·audit.jsonl 은 읽지 않는다.
// 앱 폴더를 하나도 찾지 못했으면(앱을 쓰지 않거나 끔) null 이고, --doctor 와 도구 줄에 cowork 가 보이지 않는다.
// path 는 첫 앱 폴더, 둘째부터는 dirs 로 한 줄씩. 세션 목록을 읽지 못한 폴더가 있으면 readable 이 false 다.
function cowork(roots) {
  const list = roots ? coworkCheck(roots) : coworkCheck();
  if (!list.length) return null;
  const dirs = list.map((r) => ({ path: tilde(r.dir), found: r.ok, records: r.sessions, source: 'cowork' }));
  const lastAt = Math.max(0, ...list.map((r) => r.lastAt ?? 0)) || null;
  const records = list.reduce((a, r) => a + r.sessions, 0);
  return { tool: 'cowork', state: 'ok', path: dirs[0].path, ...(dirs.length > 1 ? { dirs } : {}), records, lastAt, running: null, readable: list.every((r) => r.ok), hint: null };
}

// 도구별 안내 한 줄. 없으면 null. 점검 결과(--json 의 tools.*.hint)에는 예전처럼 한국어로 넣고, --doctor 글은 지금 언어로 다시 만든다.
export function hintOf(r, lang = 'ko') {
  const o = { lang };
  if (r.tool === 'gemini') return tr('doctor.hint.gemini', null, o);
  if (r.tool === 'cowork') return r.readable === false ? tr('doctor.hint.coworkUnread', null, o) : null;
  if (r.state === 'missing') return r.tool === 'agy' ? tr('doctor.hint.agyMissing', null, o) : tr('doctor.hint.missing', { tool: r.tool }, o);
  if (r.tool === 'agy' && r.state === 'limited') return tr('doctor.hint.agyNode', { node: process.versions.node }, o);
  if (r.tool === 'codex' && r.zstUnread) return tr('doctor.hint.codexZst', { n: r.zstUnread, node: process.versions.node }, o);
  return null;
}

// home: 후보 폴더를 찾을 홈 폴더 (테스트에서 바꿔 끼운다). coworkRoots: Cowork 앱 폴더 목록 (테스트용, 주지 않으면 찾은 것).
export function checkTools({ home = HOME, coworkRoots } = {}) {
  const cand = candidateDirs({ home });
  const tools = {};
  for (const fn of [claude, cowork, codex, gemini, agy]) {
    const r = fn === claude ? claude(cand.claude) : fn === codex ? codex(cand.codex) : fn === cowork ? cowork(coworkRoots) : fn();
    if (!r) continue;
    r.hint = hintOf(r, 'ko');
    tools[r.tool] = r;
  }
  const con = consoleCheck();
  const theme = themeCheck();
  // Windows 는 프로세스 목록 방식(PowerShell CIM)과 걸린 시간을 함께 보인다 (#195). 그 밖의 OS 는 예전 모양 그대로.
  const how = processMethod();
  return { platform: platform(), processes: canListProcesses(), ...(how ? { processMethod: how } : {}), tools, notifier: notifierCheck(), ...(con ? { console: con } : {}), ...(theme ? { theme } : {}) };
}

// Windows 의 터미널이 구형 콘솔(conhost)로 보이는지. Windows Terminal(WT_SESSION), VS Code·WezTerm(TERM_PROGRAM),
// ConEmu(ConEmuANSI), mintty 같은 TERM 을 넣는 터미널이면 아니라고 본다. win32 가 아니면 null.
// 구형 콘솔의 기본 글꼴에는 ▕█░ 막대와 점자(⠋, 로고 ⣠⣴⣾)가 없어 네모로 보일 수 있다 (#198).
export function consoleCheck({ platform: plat = platform(), env = process.env } = {}) {
  if (plat !== 'win32') return null;
  const modern = Boolean(env.WT_SESSION || env.TERM_PROGRAM || env.ConEmuANSI || env.TERM);
  return { legacy: !modern };
}

// 고대비 테마(contrast)는 검은 배경을 가정한다. COLORFGBG 가 밝은 배경을 알리면 글자가 안 보일 수 있다 (#368).
// 문제가 있을 때만 { contrastOnLight: true }, 아니면 null.
export function themeCheck(env = process.env) {
  return pickTheme(env) === 'contrast' && lightBackground(env) ? { contrastOnLight: true } : null;
}

// 색 깊이 (#456): 쓸 깊이와 근거. why 는 option(--color·AITOP_COLOR·설정 파일 color), STY, COLORTERM, TERM_PROGRAM, TERM, default(감지 단서 없음).
// noColor 면(NO_COLOR, --color none) 색을 쓰지 않으므로 depth 는 none 이다. --doctor --json 의 color 필드다.
export function colorCheck({ env = process.env, noColor = Boolean(env.NO_COLOR) } = {}) {
  if (noColor) return { depth: 'none', why: 'NO_COLOR' };
  const { depth, why } = pickColorDepth(env);
  const value = { STY: env.STY, COLORTERM: env.COLORTERM, TERM_PROGRAM: env.TERM_PROGRAM, TERM: env.TERM, option: env.AITOP_COLOR }[why];
  return value == null ? { depth, why } : { depth, why, value };
}

// 알림 도구와, notify-send 면 D-Bus 세션 버스를 찾을 수 있는지 (#250). 알림을 실제로 보내 보지는 않는다.
// bus: 문제가 있을 때만 { reason, path? }. 테스트에서 platform·env·wsl·exists 를 바꿔 끼운다.
export function notifierCheck({ platform: plat = platform(), env = process.env, wsl = plat === 'linux' && isWsl(env), exists } = {}) {
  const n = findNotifier({ platform: plat, env, wsl });
  if (!n) return null;
  const bus = n.kind === 'notify-send' ? busProblem(env, exists) : null;
  return { kind: n.kind, path: tilde(n.path), ...(bus ? { bus: bus.path ? { ...bus, path: tilde(bus.path) } : bus } : {}) };
}

// --notify 에 쓸 데스크톱 알림 도구. 알림이 뜨지 않을 것이 확실하면 ! 와 안내 줄(→)을 붙인다.
export function notifierText(n, plat = platform(), lang = getLang(), wsl = plat === 'linux' && isWsl()) {
  const o = { lang };
  const hint = (k) => `         → ${tr(k, null, o)}`;
  if (n?.bus) {
    const why = n.bus.reason === 'socket' ? tr('doctor.busSocket', { path: n.bus.path }, o) : tr('doctor.busMissing', null, o);
    const out = [tr('doctor.busBad', { kind: n.kind, path: n.path, why }, o), hint('doctor.busHint')];
    if (wsl) out.push(hint('doctor.wslHint'));
    return out.join('\n');
  }
  if (n) return tr('doctor.notifier', { kind: n.kind, path: n.path }, o);
  if (wsl) return [tr('doctor.noNotifierWsl', null, o), hint('doctor.wslHint')].join('\n');
  const want = plat === 'darwin' ? 'osascript' : plat === 'win32' ? 'powershell.exe' : 'notify-send';
  return tr('doctor.noNotifier', { want }, o);
}

// JSON 용: 시각은 ISO 문자열로.
export function toolsJson(tools) {
  if (!tools) return null;
  return Object.fromEntries(Object.entries(tools).map(([k, t]) => [k, { ...t, lastAt: t.lastAt ? new Date(t.lastAt).toISOString() : null }]));
}

// 점검 결과를 사람이 읽는 조각으로 바꾼다. 빈 화면과 --doctor 가 같은 문구를 쓴다.
export const MARK = { ok: '✓', missing: '✗', limited: '○' };
export const STATE_TEXT = { ok: '찾음', missing: '없음', limited: '일부 지원' };

// lang: 빈 화면(세션 없을 때의 점검 줄)과 --doctor 모두 지금 언어가 기본이다.
export function describe(t, now = Date.now(), lang = getLang()) {
  const o = { lang };
  const parts = [];
  if (t.found === false && t.state === 'limited') parts.push(tr('doctor.noFolder', null, o));
  else if (t.state !== 'missing') parts.push(tr('doctor.records', { n: t.records.toLocaleString('en-US') }, o));
  if (t.lastAt) parts.push(tr('doctor.last', { ago: lang === 'ko' ? ago(now - t.lastAt) : fmtAgo(now - t.lastAt) }, o));
  parts.push(t.running == null ? tr('doctor.runningUnknown', null, o) : tr('doctor.running', { n: t.running }, o));
  if (t.readable === false) parts.push(tr('doctor.unreadable', null, o));
  if (t.keys?.length) parts.push(tr('doctor.keys', { keys: t.keys.join(', ') }, o));
  // 한국어 안내는 점검 결과에 든 그대로, 다른 언어는 같은 조건으로 다시 만든다.
  const hint = lang === 'ko' || !t.hint ? t.hint : (hintOf(t, lang) ?? t.hint);
  // Cowork 는 기록 수 대신 세션 수를 보이고, 실행 중 수는 뺀다 (프로세스가 VM 안이라 보이지 않는다).
  const detail = t.tool === 'cowork' ? coworkDetail(t, now, lang) : parts.join(' · ');
  return { mark: MARK[t.state], state: lang === 'ko' ? STATE_TEXT[t.state] : tr(`doctor.state.${t.state}`, null, { lang, short: true }), path: t.path, detail, hint };
}

// Cowork 줄의 설명: 'Claude 앱 · 세션 N개 · 마지막 …'.
function coworkDetail(t, now, lang) {
  const o = { lang };
  const parts = [tr('doctor.coworkApp', null, o), tr('doctor.coworkSessions', { n: t.records.toLocaleString('en-US') }, o)];
  if (t.lastAt) parts.push(tr('doctor.last', { ago: lang === 'ko' ? ago(now - t.lastAt) : fmtAgo(now - t.lastAt) }, o));
  if (t.readable === false) parts.push(tr('doctor.unreadable', null, o));
  return parts.join(' · ');
}

// aitop --doctor 의 사람용 출력.
export function doctorText(result, version, now = Date.now(), lang = getLang()) {
  const o = { lang };
  const pm = result.processMethod;
  const why = pm?.error ? tr(pm.error === 'timeout' ? 'doctor.procsTimeout' : 'doctor.procsFailed', null, o) : '';
  const how = pm?.kind === 'cim' ? tr('doctor.procsCim', { s: pm.ms == null ? '?' : (pm.ms / 1000).toFixed(1) }, o) + why : '';
  const os = tr('doctor.os', { platform: result.platform, state: tr(result.processes ? 'doctor.procsOk' : 'doctor.procsNo', null, o) + how }, o);
  const out = [tr('doctor.title', { logo: BRAND.logo, version, os }, o), ''];
  for (const t of Object.values(result.tools)) {
    const d = describe(t, now, lang);
    out.push(`${d.mark} ${pad(t.tool, 7)}${pad(d.state, 10)}${d.path}`);
    // 기록 폴더가 여럿이면 둘째부터 한 줄씩, 읽지 않는 후보 폴더는 넣는 방법과 함께 (#212).
    // Antigravity 앱 폴더(source 'app', #303)는 기록 수 앞에 '앱' 을 붙인다.
    const count = (x) => tr(x.source === 'cowork' ? 'doctor.coworkSessions' : 'doctor.records', { n: x.records.toLocaleString('en-US') }, o);
    const tag = (x) => (x.source === 'app' ? `${tr('doctor.agyApp', null, o)} · ` : x.source === 'cowork' ? `${tr('doctor.coworkApp', null, o)} · ` : '');
    for (const x of t.dirs?.slice(1) ?? []) out.push(`  + ${pad('', 15)}${x.path}  ${tag(x)}${x.found ? count(x) : tr('doctor.dirMissing', null, o)}`);
    out.push(`         ${d.detail}`);
    if (d.hint) out.push(`         → ${d.hint}`);
    if (t.candidates?.length) {
      for (const c of t.candidates) out.push(`         ? ${tr('doctor.candidate', { path: c.path, n: c.records.toLocaleString('en-US') }, o)}`);
      out.push(`         → ${tr(t.tool === 'claude' ? 'doctor.candidateHintClaude' : 'doctor.candidateHintCodex', null, o)}`);
    }
  }
  if ('notifier' in result) out.push('', notifierText(result.notifier, result.platform, lang));
  // 색 깊이 (#456). 감지 결과와 근거, 다르게 보이면 --color 로 바꾸는 방법.
  if (result.color) {
    const c = result.color;
    const why = c.why === 'default' ? tr('doctor.colorDefault', null, o) : c.why === 'option' ? tr('doctor.colorOption', null, o) : `${c.why}${c.value != null ? `=${c.value}` : ''}`;
    out.push('', tr('doctor.color', { mark: c.depth === 'truecolor' ? '✓' : '○', depth: tr(`doctor.depth.${c.depth}`, null, o), why }, o));
    // 안내는 확실한 단서(COLORTERM, 옵션)로 24비트를 고르지 않았을 때만.
    if (c.depth !== 'none' && (c.depth !== 'truecolor' || c.why === 'default')) out.push(`         → ${tr('doctor.colorHint', null, o)}`);
  }
  if (result.theme?.contrastOnLight) out.push('', tr('doctor.contrastLight', null, o), `         → ${tr('doctor.contrastLightHint', null, o)}`);
  if (result.console?.legacy) out.push('', tr('doctor.legacyConsole', null, o), `         → ${tr('doctor.legacyConsoleHint', null, o)}`);
  // 설정 파일: 무시한 키와 값, 받지 않은 onWaiting 을 알린다.
  const cfg = result.config;
  // 설정·디버그 줄의 상태 칸 폭. 10칸보다 긴 상태 글("not found (defaults)")은 자르지 않고, 두 줄의 경로 열을 맞춘다.
  const cfgWord = cfg && tr(cfg.exists ? 'doctor.configExists' : 'doctor.configMissing', null, o);
  const logWord = result.log && tr(result.log.on ? 'doctor.debugOn' : 'doctor.debugOff', null, o);
  const stateW = Math.max(10, ...[cfgWord, logWord].filter(Boolean).map((w) => width(w) + 1));
  if (cfg) {
    out.push('', tr('doctor.config', { mark: cfg.problems.length ? '!' : '✓', state: pad(cfgWord, stateW), path: tilde(cfg.path) }, o));
    for (const p of cfg.problems) out.push(`         ! ${p}`);
  }
  if (result.log) {
    const on = result.log.on;
    out.push('', tr('doctor.debug', { mark: on ? '✓' : '○', state: pad(logWord, stateW), path: tilde(result.log.path), tail: on ? '' : tr('doctor.debugTail', null, o) }, o));
  }
  // --remote(#308)로 정한 원격 목록. 점검은 접속하지 않는다 (네트워크를 쓰지 않음).
  if (result.remotes?.length) out.push('', tr('doctor.remotes', { mark: '○', list: result.remotes.join(', ') }, o));
  // Claude 한도 (#332): aitop --statusline 이 저장한 파일이 있는지와 마지막 갱신. 없으면 넣는 방법을 알린다.
  const lim = result.limits;
  if (lim) {
    const at = Date.parse(lim.at);
    const pctOr = (p) => (p == null ? '-' : `${Math.round(p)}%`);
    const tail = lim.fiveHour != null || lim.sevenDay != null ? tr('doctor.limitsNow', { five: pctOr(lim.fiveHour), week: pctOr(lim.sevenDay) }, o) : '';
    if (lim.connected && Number.isFinite(at)) out.push('', tr('doctor.limitsOn', { ago: lang === 'ko' ? ago(now - at) : fmtAgo(now - at), tail }, o));
    else out.push('', tr('doctor.limitsOff', null, o), `         → ${tr('doctor.limitsHint', null, o)}`);
  }
  return stripControl(out.join('\n'));
}
