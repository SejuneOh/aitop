// Antigravity CLI (agy): ~/.gemini/antigravity-cli 의 SQLite 기록을 읽기 전용으로 읽는다.
// - conversation_summaries.db: 대화마다 제목, 작업 폴더, 실행 상태, 부모 대화(서브에이전트)
// - conversations/<id>.db 의 gen_metadata: 모델 호출 한 번에 한 줄. protobuf 안에 모델 이름과 토큰 사용량이 있다.
// 실행 중인 agy 와 대화는 /proc/<pid>/fd 에 열린 presence/<id>.lock 으로 짝짓는다. /proc 이 없으면 작업 폴더로 짝짓는다.
// 세션은 Gemini 탭에 보인다 (agy 는 Gemini CLI 의 후속 도구다).
import { statSync, openSync, readSync, closeSync, existsSync, realpathSync, readdirSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openReadOnly, loadSqlite } from '../sqlite.mjs';
import { findProcesses, isAgy, openFiles } from '../procs.mjs';
import { addActivity, emptyTokens, mergeActivity, pushEvent, describeTool, toolDetail, isNoisePrompt, isLongTool, MEMBER_FADE_MS } from './common.mjs';
import { contextWindow, geminiCost } from '../pricing.mjs';
import { debug, debugIo } from '../log.mjs';
import { isWsl } from '../notify.mjs';
import { timed } from '../prof.mjs';
import { agyAppEnv, agyAppSetting, expandHome, wslPathOf, wslWindowsHomes } from './dirs.mjs';

const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// /proc/<pid>/fd 의 링크는 늘 심볼릭 링크를 푼 절대 경로라서, 기록 폴더도 같은 모양으로 바꿔 둔다
// (끝의 /, 상대 경로, 심볼릭 링크로 걸린 ~/.gemini). 폴더가 없으면 절대 경로까지만 바꾼다.
export function agyRoot(dir) {
  const abs = resolve(dir);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

// 기록 폴더 목록 (#303): agy CLI 폴더와 Antigravity 데스크톱 앱 폴더. 앱의 대화 db 도 표 구성이 CLI 와 같다.
// - AITOP_AGY_APP_HOME: 앱 폴더 (여럿이면 path.delimiter 로 잇는다). off·0·none·false 면 앱 폴더를 읽지 않는다. 가장 높다.
// - AITOP_AGY_HOME: CLI 폴더 하나를 바꾼다. 이것을 주면 앱 폴더는 AITOP_AGY_APP_HOME 을 줄 때만 읽는다 (테스트를 실제 기록과 떼어 놓는다).
// - app: 설정 파일의 agyApp (false 면 끔, 경로 배열이면 그 폴더들, true·undefined 면 저절로 찾는다).
// - 저절로: ~/.gemini/antigravity, WSL 이면 Windows 홈의 .gemini/antigravity 도 (dirs.mjs wslWindowsHomes).
// CLI 폴더는 없어도 목록에 둔다 (--doctor 가 '없음' 으로 보인다). 앱 폴더는 conversations/ 가 있는 것만 넣는다.
// 앱 폴더에는 로그인 토큰 같은 다른 파일도 있으므로 conversations/, conversation_summaries.db 만 연다 (presence/ 는 CLI 의 /proc 짝짓기에서 경로만 본다).
// 같은 실제 폴더는 한 번만. 순서는 CLI 먼저, 대화 id 가 겹치면 앞 폴더 것을 쓴다.
export function findAgyRoots({ env = process.env, home = homedir(), app, wsl = null, winHomes = null, has = isDir } = {}) {
  const roots = [{ dir: agyRoot(env.AITOP_AGY_HOME ?? join(home, '.gemini', 'antigravity-cli')), source: 'cli' }];
  const own = agyAppEnv(env.AITOP_AGY_APP_HOME);
  const choice = own !== undefined ? own : env.AITOP_AGY_HOME != null ? false : app;
  let apps = [];
  if (Array.isArray(choice)) apps = choice.map((p) => expandHome(p, home));
  else if (choice !== false) {
    apps = [join(home, '.gemini', 'antigravity')];
    const onWsl = wsl ?? (process.platform === 'linux' && isWsl(env));
    if (onWsl) for (const h of (winHomes ?? (() => wslWindowsHomes({ env })))()) apps.push(join(h, '.gemini', 'antigravity'));
  }
  const seen = new Set([roots[0].dir]);
  for (const a of apps) {
    const dir = agyRoot(a);
    if (seen.has(dir) || !has(join(dir, 'conversations'))) continue;
    seen.add(dir);
    roots.push({ dir, source: 'app' });
  }
  return roots;
}

// 처음 쓸 때 정한다. bin/aitop.mjs 가 설정 파일의 agyApp 을 setDataDirs 로 넘긴 뒤에 불려야 해서 모듈을 불러올 때 정하지 않는다.
let rootsCache = null;
export const agyRoots = () => (rootsCache ??= findAgyRoots({ app: agyAppSetting() }));
// CLI 폴더 (예전 이름 그대로, 기본값으로 쓰는 곳이 많다). 앱 설정과 상관없다.
export const AGY_ROOT = agyRoot(process.env.AITOP_AGY_HOME ?? join(homedir(), '.gemini', 'antigravity-cli'));

const RECENT_MS = 24 * 3600 * 1000;
const BATCH = 32;
const RUNNING = 'CASCADE_RUN_STATUS_RUNNING';

// ---- protobuf: 필요한 필드만 꺼내는 최소 해석기 ----

function varint(b, i) {
  let x = 0;
  let s = 1;
  for (;;) {
    if (i >= b.length) throw new Error('truncated');
    const c = b[i++];
    x += (c & 127) * s;
    s *= 128;
    if (c < 128) return [x, i];
  }
}

// 메시지의 맨 위 필드를 [번호, 값] 목록으로. 정수는 number, 길이 있는 값은 Buffer 조각이다.
export function pbFields(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    let key;
    [key, i] = varint(buf, i);
    const f = Math.floor(key / 8);
    const w = key % 8;
    if (w === 0) {
      let v;
      [v, i] = varint(buf, i);
      out.push([f, v]);
    } else if (w === 2) {
      let n;
      [n, i] = varint(buf, i);
      if (i + n > buf.length) throw new Error('truncated');
      out.push([f, buf.subarray(i, i + n)]);
      i += n;
    } else if (w === 1) i += 8;
    else if (w === 5) i += 4;
    else throw new Error(`wire type ${w}`);
  }
  return out;
}

const msg = (fields, n) => fields.find(([f, v]) => f === n && Buffer.isBuffer(v))?.[1] ?? null;
const int = (fields, n) => fields.find(([f, v]) => f === n && typeof v === 'number')?.[1] ?? 0;

// gen_metadata 한 줄 → { model, usage, step }. 필드 번호는 기록에서 확인한 값이다:
// 1 → 19 모델 이름, 1 → 17 → 2 사용량 (2 입력, 3 출력, 4 캐시 쓰기, 5 캐시 읽기). 출력(3) 은 생각(9) + 답변(10) 이다.
// 입력(2) 에는 캐시 읽기가 들어 있지 않다. 1 → 20 은 {1 이름, 2 값} 목록이고, 그 가운데 last_step_index 가
// 이 호출 직전 단계(steps.idx)다. 호출 기록에는 시각이 없어 그 단계의 만든 시각을 호출 시각으로 쓴다.
export function readGeneration(data) {
  try {
    const gen = msg(pbFields(Buffer.from(data)), 1);
    if (!gen) return null;
    const f = pbFields(gen);
    const model = msg(f, 19)?.toString('utf8') || null;
    let step = null;
    for (const [n, v] of f) {
      if (n !== 20 || !Buffer.isBuffer(v)) continue;
      let kv;
      try {
        kv = pbFields(v);
      } catch (e) {
        debug('agy', 'gen_metadata field decode failed', e);
        continue;
      }
      if (msg(kv, 1)?.toString('utf8') !== 'last_step_index') continue;
      const x = Number(msg(kv, 2)?.toString('utf8'));
      if (Number.isInteger(x) && x >= 0) step = x;
    }
    const stats = msg(f, 17);
    const usage = stats && msg(pbFields(stats), 2);
    if (!usage) return { model, usage: null, step };
    const u = pbFields(usage);
    return { model, usage: { input: int(u, 2), output: int(u, 3), cacheWrite: int(u, 4), cacheRead: int(u, 5) }, step };
  } catch (e) {
    debug('agy', 'gen_metadata decode failed', e);
    return null;
  }
}

// step_payload 의 앞부분만으로 만든 시각(5 → 1)을 읽는다. 뒤가 잘려 있어도 그 필드까지만 온전하면 된다.
export function stepTime(data) {
  const b = Buffer.from(data ?? EMPTY);
  let i = 0;
  try {
    while (i < b.length) {
      let key;
      [key, i] = varint(b, i);
      const w = key % 8;
      if (w === 0) [, i] = varint(b, i);
      else if (w === 2) {
        let n;
        [n, i] = varint(b, i);
        if (Math.floor(key / 8) === 5) {
          const meta = b.subarray(i, Math.min(b.length, i + n));
          let j = 0;
          while (j < meta.length) {
            let k, len;
            [k, j] = varint(meta, j);
            if (k % 8 === 0) [, j] = varint(meta, j);
            else if (k % 8 !== 2) return null;
            else {
              [len, j] = varint(meta, j);
              if (k === 10) {
                if (j + len > meta.length) return null;
                const t = pbFields(meta.subarray(j, j + len));
                return int(t, 1) ? int(t, 1) * 1000 + Math.floor(int(t, 2) / 1e6) : null;
              }
              j += len;
            }
          }
          return null;
        }
        i += n;
      } else if (w === 1) i += 8;
      else if (w === 5) i += 4;
      else return null;
    }
  } catch (e) {
    debug('agy', 'step time decode failed', e);
  }
  return null;
}

// ---- 진행 기록: steps 한 줄이 단계 하나다 ----

// step_payload 의 필드 번호는 기록에서 확인한 값이다: 1 단계 종류, 5 메타 (1 만든 시각 {1 초, 2 나노초},
// 4 도구 호출 {1 호출 id, 2 이름, 3 인자 JSON}), 19 → 2 사용자 입력, 20 → 1 답변 글, 20 → 7 답변이 낸 도구 호출 (5 → 4 와 같은 모양).
export const STEP = { PROMPT: 14, REPLY: 15, TOOL: 132 };
// steps.status: 1 대기, 2 실행 중, 8 답변 생성 중, 9 사용자 허락 대기, 3 끝. 3 이 아닌 넷은 아직 바뀌는 중이다.
// 9 는 도구 호출이 사용자의 허락을 기다리는 동안이다 (MCP 호출, run_command 에서 보았다). 허락하면 2 로 바뀐다.
const OPEN = new Set([1, 2, 8, 9]);
const APPROVAL = 9;
const MAX_TURNS = 50;
const EMPTY = Buffer.alloc(0);

// 도구 호출을 한 줄로. agy 도구 인자는 PascalCase 다 (read_file {Path}, run_command {CommandLine}, call_mcp_tool {ServerName, ToolName}).
export function describeAgyTool(name, args = {}) {
  if (name === 'call_mcp_tool') return describeTool(`mcp ${args.ServerName ?? ''}/${args.ToolName ?? ''}`, {});
  if (name === 'run_command') return describeTool('Bash', { command: args.CommandLine ?? '' });
  const path = args.Path ?? args.AbsolutePath ?? args.TargetFile;
  if (typeof path === 'string') return describeTool(`${name} ${basename(path)}`, {});
  return describeTool(name, args);
}

function toolOf(call) {
  if (!call) return null;
  const f = pbFields(call);
  const name = msg(f, 2)?.toString('utf8');
  if (!name) return null;
  let args = {};
  try {
    args = JSON.parse(msg(f, 3)?.toString('utf8') ?? '{}');
  } catch (e) {
    debug('agy', 'tool arguments parse failed', e);
  }
  const a = args && typeof args === 'object' ? args : {};
  return { name, what: describeAgyTool(name, a), detail: agyToolDetail(name, a) };
}

// 허락을 기다리는 도구 호출의 전체 내용: 명령은 $ 없이 그대로, 파일은 전체 경로, MCP 는 서버/도구 이름과 인자.
export function agyToolDetail(name, args = {}) {
  if (name === 'call_mcp_tool') {
    const { ServerName, ToolName, ...rest } = args;
    const head = `${ServerName ?? ''}/${ToolName ?? ''}`;
    const body = Object.keys(rest).length ? toolDetail('mcp', rest) : null;
    return toolDetail('mcp', `${head}${body ? ' ' + body : ''}`);
  }
  if (name === 'run_command') return toolDetail('Bash', { command: args.CommandLine ?? '' });
  const path = args.Path ?? args.AbsolutePath ?? args.TargetFile;
  if (typeof path === 'string') return toolDetail('Read', { file_path: path });
  return toolDetail(name, args);
}

// step_payload 한 줄 → { type, at, text, tool }. 해석하지 못하면 null.
export function readStep(data) {
  try {
    const f = pbFields(Buffer.from(data ?? EMPTY));
    const type = int(f, 1);
    if (!type) return null;
    const meta = pbFields(msg(f, 5) ?? EMPTY);
    const t = msg(meta, 1) && pbFields(msg(meta, 1));
    const step = { type, at: t ? int(t, 1) * 1000 + Math.floor(int(t, 2) / 1e6) : null, text: null, tool: null };
    if (type === STEP.PROMPT) step.text = msg(pbFields(msg(f, 19) ?? EMPTY), 2)?.toString('utf8') || null;
    else if (type === STEP.REPLY) {
      const b = pbFields(msg(f, 20) ?? EMPTY);
      step.text = msg(b, 1)?.toString('utf8') || null;
      step.tool = toolOf(msg(b, 7));
    } else if (type === STEP.TOOL) step.tool = toolOf(msg(meta, 4));
    return step;
  } catch (e) {
    debug('agy', 'step decode failed', e);
    return null;
  }
}

// ---- 대화별 기록 (gen_metadata 와 steps 를 새 줄만 이어 읽는다) ----

const convs = new Map();

const fresh = () => ({
  sig: null,
  idx: -1,
  tokens: emptyTokens(),
  model: null,
  prompt: 0,
  cost: 0,
  costNoCache: 0,
  costUnknown: false,
  // 시간별 토큰 (common.mjs addActivity). 호출 시각은 호출 직전 단계의 만든 시각이다.
  activity: {},
  // steps 는 step 번까지 다 넣었고, 그 뒤로는 seen 에 적힌 줄만 넣었다.
  step: -1,
  seen: [],
  events: [],
  // 사건 시계열 (#461, series.mjs)
  series: [],
  turns: [],
  turnCount: 0,
  // 읽은 단계 가운데 가장 이른 만든 시각 (서브에이전트 경과 시간의 기준).
  firstAt: null,
  lastTool: null,
  last: null,
  // 아직 바뀌는 중인 단계 가운데 가장 뒤의 것 (지금 무엇을 하는지 보이는 데 쓴다).
  open: null,
  // 허락을 기다리는 단계 가운데 가장 뒤의 것. main·wal 은 그 상태를 본 파일에서 읽었을 때의 본 파일·-wal 서명이다.
  wait: null,
  path: null,
});

// SQLite 파일 머리 24번째 바이트의 변경 카운터. 쓰기마다 1 씩 늘어서, 수정 시각·크기가 그대로인 쓰기도 알아챈다.
function changeCounter(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const b = Buffer.alloc(4);
    return readSync(fd, b, 0, 4, 24) === 4 ? b.readUInt32BE(0) : '';
  } catch {
    return '';
  } finally {
    if (fd != null) closeSync(fd);
  }
}

// 파일 서명. 커널의 수정 시각은 몇 ms 단위로 거칠고 WAL 모드에서는 변경 카운터가 늘지 않아,
// 다시 읽을지는 -wal 의 상태까지 함께 본다 (agy 가 쓰면 -wal 이 생기거나 바뀌고, 합치면 지워지거나 비워진다).
// 읽은 결과를 버릴지는 본 파일만 본다 (immutable 은 본 파일만 읽는다).
export function sigOf(path, withWal = true) {
  return sigStat(path, withWal)?.sig ?? null;
}

// sigOf 와 같은 서명에 본 파일 서명(main)과 그때 본 stat(st)을 함께 돌려준다. 없으면 null.
// 크기·수정 시각이 필요한 곳은 이 stat 을 나눠 써서 같은 파일을 다시 stat 하지 않는다 (/mnt/c 는 stat 이 느리다, #326).
// st0: 방금 본 본 파일 stat 이 있으면 넘긴다 (장부의 싼 확인이 이미 stat 했다, #385). 다시 stat 하지 않는다.
export function sigStat(path, withWal = true, st0 = null) {
  let st;
  let main;
  try {
    st = st0 ?? statSync(path);
    main = `${changeCounter(path)};${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
  if (!withWal) return { sig: main, main, st };
  try {
    const w = statSync(`${path}-wal`);
    return { sig: `${main};${w.mtimeMs}:${w.size}`, main, st };
  } catch {
    return { sig: `${main};-`, main, st };
  }
}

const outOf = (budget) => budget.left <= 0 || (budget.read > 0 && Date.now() >= (budget.deadline ?? Infinity));

const STEP_HEAD = 16384;

// 호출 직전 단계들의 만든 시각. 단계 내용은 클 수 있어 앞부분만 읽고, 거기서 못 찾은 것만 통째로 읽는다.
function stepTimes(db, idxs, budget) {
  const out = new Map();
  if (!idxs.length) return out;
  const head = db.prepare('select substr(step_payload, 1, ?) d from steps where idx = ?');
  const full = db.prepare('select step_payload d from steps where idx = ?');
  for (const i of new Set(idxs)) {
    const r = head.get(STEP_HEAD, i);
    spend(budget, r?.d);
    let at = r?.d ? stepTime(r.d) : null;
    if (at == null && r?.d?.length === STEP_HEAD) {
      const f = full.get(i);
      spend(budget, f?.d);
      at = stepTime(f?.d);
    }
    if (at != null) out.set(i, at);
  }
  return out;
}

// gen_metadata 를 s.idx 다음부터 이어 읽어 사용량이 있는 호출마다 onCall({ model, usage, at, cost }) 을 부른다.
// at 은 호출 직전 단계의 만든 시각이고, 단계를 찾지 못하면 fallbackAt(대화 기록 파일의 수정 시각)이다.
// cost 는 at 시각의 가격으로 환산한 값이고, 가격표에 없는 모델이면 null.
// 돌려주는 값: 'done' 끝까지, 'torn' 마지막 줄이 쓰는 중, 'exhausted' 읽기 한도.
export function readCalls(db, s, last, budget, fallbackAt, onCall) {
  const q = db.prepare('select idx, data from gen_metadata where idx > ? order by idx limit ?');
  const hasSteps = Boolean(db.prepare("select 1 from sqlite_master where type = 'table' and name = 'steps'").get());
  for (;;) {
    const rows = q.all(s.idx, BATCH);
    const calls = [];
    let torn = false;
    for (const r of rows) {
      spend(budget, r.data);
      const x = readGeneration(r.data);
      // 마지막 줄을 해석하지 못하면 아직 쓰는 중일 수 있으니 그 앞에서 멈추고 다음 갱신에 다시 읽는다.
      // 뒤에 줄이 더 있는데도 못 읽는 줄은 형식이 다른 것이라 건너뛴다.
      if (!x && r.idx === last) {
        torn = true;
        break;
      }
      calls.push({ idx: r.idx, x });
    }
    const times = hasSteps ? stepTimes(db, calls.map((c) => c.x?.usage && c.x.step).filter((i) => i != null), budget) : new Map();
    for (const { idx, x } of calls) {
      s.idx = idx;
      if (x?.model) s.model = x.model;
      if (!x?.usage) continue;
      const at = times.get(x.step) ?? fallbackAt;
      onCall({ model: s.model, usage: x.usage, at, cost: geminiCost(s.model, x.usage, at) });
    }
    if (torn) return 'torn';
    if (rows.length < BATCH) return 'done';
    if (outOf(budget)) return 'exhausted';
  }
}

const callTokens = (u) => u.input + u.output + u.cacheRead + u.cacheWrite;

// gen_metadata 를 이어 읽어 n 의 토큰과 비용에 더한다. 돌려주는 값은 readCalls 와 같다.
function readGenerations(db, n, last, budget, fallbackAt) {
  return readCalls(db, n, last, budget, fallbackAt, ({ usage: u, cost, at }) => {
    const t = n.tokens;
    t.input += u.input;
    t.output += u.output;
    t.cacheRead += u.cacheRead;
    t.cacheWrite += u.cacheWrite;
    t.total += callTokens(u);
    n.prompt = u.input + u.cacheRead + u.cacheWrite;
    addActivity(n.activity, at, callTokens(u));
    n.cost += cost?.total ?? 0;
    n.costNoCache += cost?.noCache ?? 0;
    if (!cost && callTokens(u) > 0) n.costUnknown = true;
  });
}

// steps 를 이어 읽어 n 의 진행 기록에 넣는다. 돌려주는 값은 readGenerations 와 같다.
// agy 는 단계 한 줄을 만든 뒤 상태와 내용을 그 자리에서 고쳐 쓰므로, 아직 바뀌는 중인 단계는 넣지 않고 다음에 다시 읽는다.
// 그 뒤의 단계를 먼저 넣었으면 n.seen 에 적어 두어 두 번 넣지 않는다. 바뀌는 중인 단계는 매번 다시 훑으므로 open·wait 도 매번 새로 정한다.
function readSteps(db, n, last, budget) {
  const q = db.prepare('select idx, status, step_payload data from steps where idx > ? order by idx limit ?');
  const seen = new Set(n.seen);
  let cur = n.step;
  let hold = null;
  let result = 'done';
  n.open = null;
  n.wait = null;
  scan: for (;;) {
    const rows = q.all(cur, BATCH);
    for (const r of rows) {
      spend(budget, r.data);
      if (seen.has(r.idx)) {
        cur = r.idx;
        continue;
      }
      const s = readStep(r.data);
      // 바뀌는 중인 단계는 내용이 아직 비어 있어도 나중에 다시 읽는다.
      if (OPEN.has(r.status)) {
        cur = r.idx;
        hold ??= r.idx;
        if (s) n.open = { ...s, idx: r.idx, status: r.status };
        if (r.status === APPROVAL) n.wait = { idx: r.idx, what: s?.tool?.what || '도구 허락', detail: s?.tool?.detail ?? null };
        continue;
      }
      if (!s && r.idx === last) {
        hold ??= r.idx;
        result = 'torn';
        break scan;
      }
      cur = r.idx;
      applyStep(n, s, r.idx);
      seen.add(r.idx);
    }
    if (rows.length < BATCH) break;
    if (outOf(budget)) {
      result = 'exhausted';
      break;
    }
  }
  n.step = hold === null ? cur : hold - 1;
  n.seen = [...seen].filter((i) => i > n.step);
  return result;
}

// 늦게 끝난 단계는 뒤 단계보다 나중에 들어오므로 시각 순서 자리로 옮긴다.
function addEvent(n, at, kind, text) {
  const e = pushEvent(n, at, kind, text);
  if (!e) return null;
  const ev = n.events;
  for (let i = ev.length - 1; i > 0 && ev[i - 1].at > e.at; i--) [ev[i - 1], ev[i]] = [ev[i], ev[i - 1]];
  return e;
}

function applyStep(n, s, idx) {
  if (!s) return;
  if (s.at && (n.firstAt == null || s.at < n.firstAt)) n.firstAt = s.at;
  const at = s.at ? new Date(s.at).toISOString() : null;
  if (s.type === STEP.PROMPT) {
    if (s.text && !isNoisePrompt(s.text)) {
      const e = addEvent(n, at, 'prompt', s.text);
      if (e) {
        n.turns.push({ n: ++n.turnCount, at: e.at, text: e.text.slice(0, 120) });
        if (n.turns.length > MAX_TURNS) n.turns.shift();
      }
    }
  } else if (s.type === STEP.REPLY) {
    if (s.text) addEvent(n, at, 'reply', s.text);
  } else if (s.type === STEP.TOOL) {
    if (s.tool) {
      addEvent(n, at, 'tool', s.tool.what);
      n.lastTool = s.tool.what;
    }
  } else return;
  if (idx > (n.last?.idx ?? -1)) n.last = { type: s.type, tool: s.tool, idx };
}

const spend = (budget, data) => {
  const size = data?.length ?? 0;
  budget.left -= size;
  budget.read = (budget.read ?? 0) + size;
};

const mtimeOf = (path) => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return Date.now();
  }
};

export const maxIdx = (db, table) => db.prepare(`select max(idx) m from ${table}`).get()?.m ?? -1;

// 대화 기록 하나를 한 번 열어 토큰(gen_metadata)과 진행 기록(steps)을 함께 읽는다.
// root: 기록 폴더 (CLI 또는 앱). 읽은 상태는 파일 경로로 두어 폴더끼리 섞이지 않는다.
// ttl: 끝까지 읽은 뒤 이 시간(ms) 안에는 파일 서명도 다시 보지 않는다 (앱 폴더가 /mnt/c 처럼 느린 곳일 때, APP_TTL_MS).
export function readConversation(id, budget, root = AGY_ROOT, ttl = 0) {
  const path = join(root, 'conversations', `${id}.db`);
  let g = convs.get(path);
  if (!g) convs.set(path, (g = fresh()));
  if (ttl && g.checkedAt != null && Date.now() - g.checkedAt < ttl) return g;
  const sig = sigOf(path);
  if (sig === null || sig === g.sig) {
    if (ttl && sig !== null) g.checkedAt = settledAt(g.checkedAt, path);
    return g;
  }
  const mainSig = sigOf(path, false);
  if (outOf(budget)) {
    budget.exhausted = true;
    return g;
  }
  const mtime = mtimeOf(path);
  // 복사본에 더하고, 끝까지 탈 없이 읽었을 때만 반영한다.
  let n = { ...g, tokens: { ...g.tokens }, activity: { ...g.activity }, events: [...g.events], series: [...(g.series ?? [])], turns: [...g.turns], seen: [...g.seen] };
  let db;
  let ok = false;
  try {
    db = openReadOnly(path);
    if (!db) return g;
    const tables = new Set(db.prepare("select name from sqlite_master where type = 'table'").all().map((r) => r.name));
    const lastGen = tables.has('gen_metadata') ? maxIdx(db, 'gen_metadata') : -1;
    const lastStep = tables.has('steps') ? maxIdx(db, 'steps') : -1;
    // 마지막 줄 번호가 줄었으면 기록이 새로 쓰인 것이니 처음부터 다시 읽는다.
    if (lastGen < n.idx || lastStep < n.step) n = fresh();
    const gen = tables.has('gen_metadata') ? readGenerations(db, n, lastGen, budget, mtime) : 'done';
    const steps = gen !== 'exhausted' && tables.has('steps') ? readSteps(db, n, lastStep, budget) : 'done';
    if (gen === 'done' && steps === 'done') n.sig = sig;
    if (gen === 'exhausted' || steps === 'exhausted') budget.exhausted = true;
    n.path = path;
    // 허락 대기를 본 파일에서 처음 읽은 때의 -wal 서명을 남긴다. 본 파일이 그대로인 채 -wal 만 바뀌면 같은 대기로 보고 남긴 값을 둔다.
    if (n.wait) {
      const prev = g.wait;
      const same = prev?.idx === n.wait.idx && prev.main === mainSig;
      n.wait = { ...n.wait, main: mainSig, wal: same ? prev.wal : walSig(path) };
    }
    // 읽는 동안 agy 가 본 파일에 썼으면 읽은 내용을 믿을 수 없으니 버리고 다음 갱신에 다시 읽는다.
    ok = sigOf(path, false) === mainSig;
  } catch (e) {
    debugIo('agy', 'conversation read failed', e, path);
    // agy 가 쓰는 중이라 잠겨 있으면 다음 갱신에 다시 읽는다.
  } finally {
    db?.close();
  }
  if (ok) Object.assign(g, n);
  // 끝까지 읽었을 때만 TTL 을 시작한다 (읽기 한도에 걸렸으면 다음 갱신에 이어 읽는다).
  // 처음 마친 기록은 확인 시각을 흩어 TTL 이 한꺼번에 끝나지 않게 한다 (#326).
  if (ttl) g.checkedAt = ok && g.sig === sig ? settledAt(g.checkedAt, path) : null;
  return g;
}

// ---- 대화 목록 ----

// '2026-11-06 02:19:18.516555503+00:00' 형식. 값이 없으면 0001-01-01 이 들어 있는데, Date.parse 는 이것을 2001 년으로 읽으므로 연도를 먼저 본다.
export function parseTime(s) {
  if (!(Number(String(s ?? '').slice(0, 4)) >= 2000)) return null;
  return Date.parse(s) || null;
}

// WSL 인지는 한 번만 본다 (/proc/version 읽기).
let onWsl = null;
const wslNow = () => (onWsl ??= process.platform === 'linux' && isWsl());

// wsl: WSL 인지 (테스트에서 바꿔 끼운다). WSL 에서 읽은 Windows 앱 대화의 작업 폴더(file:///c%3A/Users/…)는 /c:/Users/… 로 풀리므로
// /mnt/c/Users/… 로 바꿔 같은 폴더의 Claude·Codex 세션과 한 프로젝트로 묶이게 한다.
export function cwdOf(workspaceUris, { wsl = null } = {}) {
  try {
    const first = JSON.parse(workspaceUris || '[]')[0];
    if (!first) return null;
    const p = first.startsWith('file:') ? fileURLToPath(first) : first;
    // Windows 의 file:///c%3A/… 는 c:\… 가 되므로 드라이브 문자를 대문자로 맞춘다 (Claude·Codex 의 C:\ 와 같은 프로젝트로 묶이게).
    if (process.platform === 'win32') return p.replace(/^[a-z](?=:)/, (d) => d.toUpperCase());
    const drive = /^\/?([A-Za-z]):(?:[\\/](.*))?$/.exec(p);
    if (drive && (wsl ?? wslNow())) return wslPathOf(p);
    return p;
  } catch (e) {
    debug('agy', 'workspace_uris parse failed', e);
    return null;
  }
}

// 읽는 동안 agy 가 쓰면 결과를 버리고 지난번 목록을 쓴다 (한 번 갱신 동안 세션이 사라져 보이지 않게).
// 기록 폴더마다 따로 둔다. 줄마다 root(기록 폴더)와 source('cli'|'app')를 붙인다.
const summaryCache = new Map();
// 대화 목록을 읽는 최대 줄 수, 그리고 그 밖으로 밀린 조정자 줄을 따로 읽는 최대 수 (#353).
const SUMMARY_LIMIT = 500;
const MISSING_COORD_LIMIT = 50;

function readSummaries(root = AGY_ROOT, source = 'cli') {
  const path = join(root, 'conversation_summaries.db');
  const sig = sigOf(path);
  if (sig === null) return [];
  let summaries = summaryCache.get(root) ?? { sig: null, rows: [] };
  if (sig === summaries.sig) return summaries.rows;
  const mainSig = sigOf(path, false);
  let db;
  try {
    db = openReadOnly(path);
    if (!db) return [];
    // group_id 는 새 기록에만 있는 열이다. 없는 열을 고르면 select 전체가 실패해 목록이 통째로 비므로, 있을 때만 고른다.
    // 열 확인은 서명이 바뀌어 다시 읽을 때만 한다 (서명이 같으면 위에서 지난 목록을 쓴다).
    const cols = new Set(db.prepare('pragma table_info(conversation_summaries)').all().map((c) => c.name));
    const group = cols.has('group_id') ? 'group_id' : "''";
    const select = `select conversation_id id, title, step_count steps, last_modified_time modified, workspace_uris ws, status,
                  agent_name agent, parent_conversation_id parent, not_fully_idle busy, killed, ${group} grp
             from conversation_summaries`;
    const raw = db.prepare(`${select} order by last_modified_time desc limit ${SUMMARY_LIMIT}`).all();
    // 목록 안 워커의 group_id 가 가리키는 조정자 줄이 500줄 밖으로 밀렸으면 그 줄만 id 로 따로 읽는다 (#353).
    // 읽지 않으면 워커가 묶이지 않고 최상위로 흩어진다. 읽는 수는 MISSING_COORD_LIMIT 개로 막는다.
    // 더한 줄은 목록 안의 어느 줄보다 오래됐으므로 뒤에 붙여 최근 순서를 지킨다.
    // 목록이 최근 순이라, 상한에 걸리면 가장 최근 줄이 가리키는 조정자부터 남는다.
    if (cols.has('group_id')) {
      const have = new Set(raw.map((r) => r.id));
      const missing = [...new Set(raw.filter((r) => !r.parent && r.grp && !have.has(r.grp)).map((r) => r.grp))].slice(0, MISSING_COORD_LIMIT);
      if (missing.length) {
        raw.push(...db.prepare(`${select} where conversation_id in (${missing.map(() => '?').join(', ')}) order by last_modified_time desc`).all(...missing));
      }
    }
    const rows = groupRows(raw.map((r) => ({ ...r, cwd: cwdOf(r.ws), updatedAt: parseTime(r.modified), running: r.status === RUNNING || Boolean(r.busy), root, source })));
    if (sigOf(path, false) === mainSig) summaryCache.set(root, (summaries = { sig, rows }));
  } catch (e) {
    debugIo('agy', 'conversation_summaries read failed', e, path);
    // 다음 갱신에 다시 읽는다.
  } finally {
    db?.close();
  }
  return summaries.rows;
}

// swarm 워커 묶기 (#334, 미리 보기). 공식 문서는 `/swarm` 이 지금 대화를 조정자로 바꾸고 워커마다 대화를 따로 만든다고만 한다.
// 워커가 어느 열을 채우는지는 실제 기록으로 확인하지 못했다. 그래서 부모 id 가 있으면 지금처럼 부모를 따르고(부모가 이긴다),
// 부모 id 가 비었는데 group_id 가 있는 줄은 id 가 그 group_id 와 같은 줄(조정자 대화)이 목록에 있을 때만 그 아래 서브에이전트로 붙인다.
// 그런 줄이 없으면 묶음의 줄을 모두 지금처럼 최상위로 둔다. group_id 가 swarm 말고 다른 뜻(작업 폴더 등)으로 채워져도
// 상관없는 대화를 한 줄 아래 접어 숨기지 않기 위해서다. 조정자 자신의 부모 사슬은 그대로 따른다.
// 묶인 줄은 parent 에 조정자 id 를 넣어 rootOf·matchLive·appLive·collectAgy 가 기존 서브에이전트와 똑같이 다룬다.
// 조정자의 부모 사슬에 그 줄이 들어 있으면 고리가 생기므로 그 줄은 그대로 둔다. battle·winner 는 다루지 않는다.
export function groupRows(rows) {
  const groups = new Map();
  for (const r of rows) if (!r.parent && r.grp) groups.set(r.grp, [...(groups.get(r.grp) ?? []), r]);
  if (!groups.size) return rows;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const [gid, members] of groups) {
    const rep = byId.get(gid);
    if (!rep) continue;
    // 조정자의 부모 사슬 (고리 막기용). 원래 부모 id 와 앞선 묶음이 이 함수에서 바꿔 넣은 부모를 함께 따라간다.
    // 바꿔 넣은 부모까지 따라가야 묶음이 서로 엇갈려도 고리가 생기지 않는다.
    const chain = new Set();
    for (let cur = rep, i = 0; cur && i < 10; i++, cur = byId.get(cur.parent)) chain.add(cur.id);
    for (const r of members) if (r !== rep && !chain.has(r.id)) r.parent = rep.id;
  }
  return rows;
}

// 열린 파일 경로에서 대화 id 를 꺼낸다 (presence/<id>.lock, conversations/<id>.db[-wal|-shm]).
// root 는 agyRoot() 로 바꾼 경로여야 한다.
export function idFromPath(p, root = AGY_ROOT) {
  if (!p.startsWith(root + '/')) return null;
  const m = /^(?:presence\/([\w-]+)\.lock|conversations\/([\w-]+)\.db(?:-wal|-shm)?)(?: \(deleted\))?$/.exec(p.slice(root.length + 1));
  return m ? m[1] ?? m[2] : null;
}

const rootOf = (id, byId) => {
  let cur = byId.get(id);
  for (let i = 0; cur?.parent && byId.has(cur.parent) && i < 10; i++) cur = byId.get(cur.parent);
  return cur?.id ?? id;
};

// 실행 중인 agy 프로세스와 최상위 대화를 짝짓는다. 짝을 못 찾은 프로세스는 따로 돌려준다.
// dir: CLI 기록 폴더 하나 또는 목록. 앱 대화(source 'app')는 agy 프로세스가 열지 않으므로 작업 폴더 짐작에서 뺀다.
export function matchLive(procs, rows, filesOf = openFiles, dir = AGY_ROOT) {
  const dirs = [dir].flat();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const live = new Map();
  const loose = [];
  // 묶음마다 워커 프로세스로 더 흡수할 수 있는 남은 수 (guessByCwd).
  const spare = new Map();
  for (const p of procs) {
    const files = filesOf(p.pid);
    const ids = (files ?? []).flatMap((f) => dirs.map((d) => idFromPath(f, d))).filter((id) => id && byId.has(id));
    if (ids.length) {
      for (const id of ids) {
        const root = rootOf(id, byId);
        if (!live.has(root)) live.set(root, p.pid);
      }
      continue;
    }
    // /proc 이 없으면 같은 작업 폴더에서 가장 최근에 바뀐 대화를 고른다.
    if (files === null) {
      const guess = guessByCwd(p, rows, byId, live, spare);
      if (guess === ABSORBED) continue;
      if (guess) {
        live.set(guess, p.pid);
        continue;
      }
    }
    loose.push(p);
  }
  return { live, loose };
}

// swarm 워커가 agy 프로세스를 따로 띄우는지는 공개 문서로 확인하지 못했다 (#353). 문서는 `/swarm` 이 워커마다 대화를
// 따로 만든다고만 한다. 따로 띄운다면 그 프로세스는 /proc 없는 OS 에서 작업 폴더로만 짐작되는데, 묶인 워커(group_id 로
// parent 가 채워진 줄)를 후보에서 빼면 이미 끝난 다른 최상위 대화를 잡는다. 그래서 짐작은 다음 규칙을 따른다.
// 1. 같은 작업 폴더의 줄을 최근 순서로 본다. 최상위 줄은 그 자신, 묶인 워커는 그 조정자 묶음(rootOf)이 후보다.
//    group_id 없이 부모 id 만 있는 서브에이전트는 지금처럼 건너뛴다.
// 2. 후보 묶음이 아직 짝이 없으면 그 묶음에 프로세스를 준다.
// 3. 이미 짝이 있으면, 그 묶음에 실행 중인 묶인 워커 수만큼만 프로세스를 더 흡수한다 (워커 프로세스로 본다, 행은 늘지 않는다).
//    다 차면 다음 줄로 넘어간다. 워커가 실행 중이 아니면 흡수하지 않으므로 워커가 프로세스를 따로 띄우지 않는 경우에도
//    같은 폴더의 다른 세션을 끝난 워커 묶음에 빼앗기지 않는다.
const ABSORBED = Symbol('absorbed');
const isGroupedWorker = (r) => Boolean(r.parent && r.grp && r.parent === r.grp && r.id !== r.grp);

function guessByCwd(p, rows, byId, live, spare) {
  for (const r of rows) {
    if (r.source === 'app' || r.cwd !== p.cwd) continue;
    const worker = isGroupedWorker(r);
    if (r.parent && !worker) continue;
    const key = worker ? rootOf(r.id, byId) : r.id;
    if (!live.has(key)) return key;
    if (!spare.has(key)) spare.set(key, rows.filter((w) => w.source !== 'app' && w.running && isGroupedWorker(w) && rootOf(w.id, byId) === key).length);
    if (spare.get(key) > 0) {
      spare.set(key, spare.get(key) - 1);
      return ABSORBED;
    }
  }
  return null;
}

// wait: 이 서브에이전트가 허락을 기다리는 도구 (subWait 가 정한다). 기다리면 상태를 'waiting' 으로 두고 무엇을 기다리는지 보인다.
function member(r, g, wait = null) {
  return {
    id: r.id,
    name: r.agent || 'agent',
    model: g.model,
    task: r.title ?? '',
    status: wait ? 'waiting' : r.running ? 'busy' : 'done',
    started: g.tokens.total > 0,
    phase: wait ? { kind: 'waiting', args: { what: wait } } : r.running ? { kind: 'think', msg: 'steps', args: { n: r.steps } } : { kind: 'done' },
    now: '',
    tokens: g.tokens.total,
    cost: g.cost,
    costNoCache: g.costNoCache,
    costUnknown: g.costUnknown,
    // 대화 목록에는 시작 시각이 없어 마지막으로 바뀐 시각을 둔다 (정렬용).
    updatedAt: r.updatedAt,
    // 경과 시간의 기준은 읽은 단계 가운데 가장 이른 만든 시각, 멈춘 듯 판단은 대화 목록의 마지막 수정 시각이다.
    startedAt: g.firstAt ?? null,
    lastActivityAt: r.updatedAt ?? null,
    // 실행 중인 단계가 run_command 처럼 오래 걸릴 수 있는 도구면 멈춘 듯 기준을 길게 잡는다 (common.mjs).
    longStep: Boolean(r.running && g.open?.type === STEP.TOOL && isLongTool(g.open.tool?.name)),
  };
}

// -wal 의 크기·수정 시각. 열지 않고 stat 만 한다.
function walSig(path) {
  try {
    const w = statSync(`${path}-wal`);
    return `${w.mtimeMs}:${w.size}`;
  } catch {
    return '-';
  }
}

// 허락을 기다리는 도구 호출이 있으면 그 도구를 한 줄로 돌려준다.
// immutable 로는 -wal 을 읽지 못해 본 파일에 합쳐진 뒤에야 대기가 보이고, 허락한 뒤에도 다시 합쳐질 때까지 대기로 남는다.
// 그래서 대기를 본 뒤 -wal 이 바뀌었으면 agy 가 다시 쓰고 있는 것(사용자가 이미 답한 것)으로 보고 대기로 치지 않는다.
export function waitingFor(g) {
  const w = g.wait;
  if (!w) return null;
  if (g.path && w.wal !== undefined && walSig(g.path) !== w.wal) return null;
  return w.what;
}

// 서브에이전트가 허락을 기다리는지. 부모와 같은 규칙(waitingFor: steps status 9, 본 뒤 -wal 이 바뀌면 대기 아님)을 쓴다.
// 부모 세션이 살아 있고 서브에이전트 자신도 아직 실행 중(r.running)일 때만 센다. 끝난 서브에이전트에 남은 9 는
// 허락 없이 끝난 흔적이라 무시한다.
export function subWait(parentLive, r, g) {
  if (!parentLive || !r.running) return null;
  return waitingFor(g);
}

// 실행 중일 때는 아직 바뀌는 중인 단계, 없으면 마지막으로 끝난 단계로 지금 할 일을 짐작한다.
// 끝난 답변이 도구 호출을 냈으면 그 도구를 실행할 차례이고, 끝난 도구 호출 뒤에는 모델이 결과를 읽고 생각한다.
// kidWait: 부모가 기다리지 않을 때 대신 보일 서브에이전트의 허락 대기 문구 (collectAgy 가 정한다).
export function phaseOf(live, r, g, runningMembers = 0, kidWait = null) {
  if (!live) return { kind: 'ended' };
  // 같이 도는 에이전트 수는 args.agents 로 보내고, 화면이 문구 뒤에 붙인다.
  const extra = runningMembers ? { agents: runningMembers } : {};
  const wait = waitingFor(g) ?? kidWait;
  if (wait) return { kind: 'waiting', args: { what: wait, ...extra } };
  if (!r.running) return { kind: 'idle' };
  // 바뀌는 중인 단계와 끝난 단계 가운데 더 뒤의 것이 지금 하는 일이다 (앞의 명령이 오래 도는 동안 뒤 단계가 이어질 수 있다).
  const open = g.open && (!g.last || (g.open.idx ?? Infinity) > (g.last.idx ?? -1));
  const s = open ? g.open : (g.last ?? g.open);
  let p;
  if (!s) p = { kind: 'think', msg: 'steps', args: { n: r.steps } };
  else if (s.type === STEP.TOOL && open) p = s.tool?.what ? { kind: 'tool', args: { what: s.tool.what } } : { kind: 'tool', msg: 'toolUnknown' };
  else if (s.type === STEP.REPLY && !open && s.tool) p = { kind: 'tool', args: { what: s.tool.what } };
  else if (s.type === STEP.REPLY) p = { kind: 'write' };
  else p = { kind: 'think' };
  return runningMembers ? { ...p, args: { ...p.args, ...extra } } : p;
}

// phaseOf 가 '도구 실행' 으로 보이는 단계가 아직 바뀌는 중인 도구 단계(steps status 2)면 그 단계를 만든 시각(ms), 아니면 null.
// 답변이 낸 도구 호출만 있고 도구 단계가 아직 없을 때(실행할 차례)는 시작 시각을 모르므로 null.
// 허락 대기(status 9)를 본 단계면(g.resume, collectAgy 가 적는다) 대기를 마지막으로 본 시각부터 잰다.
export function toolStartOf(phase, g) {
  if (phase?.kind !== 'tool') return null;
  const s = g.open;
  const open = s && (!g.last || (s.idx ?? Infinity) > (g.last.idx ?? -1));
  if (!open || s.type !== STEP.TOOL || !Number.isFinite(s.at)) return null;
  const resumed = g.resume?.idx === s.idx ? g.resume.at : null;
  return Number.isFinite(resumed) ? Math.max(s.at, resumed) : s.at;
}

function placeholder(p, msg, now = Date.now()) {
  return {
    tool: 'gemini',
    id: `agy-${p.pid}`,
    pid: p.pid,
    kind: 'interactive',
    source: 'cli',
    name: basename(p.cwd ?? '') || 'agy',
    cwd: p.cwd,
    project: basename(p.cwd ?? ''),
    model: null,
    live: true,
    status: 'idle',
    phase: { kind: 'idle', msg },
    cost: null,
    now: '',
    updatedAt: now,
    tokens: emptyTokens(),
    context: { used: 0, window: 0 },
    events: [],
    members: [],
  };
}

// 앱 대화의 실행 중 판정 (#303). 앱 프로세스는 WSL 에서 /proc 에 보이지 않고 열린 파일로 짝지을 수도 없어,
// APP_LIVE_MS 안에 바뀐 기록을 실행 중으로 본다 (codex 의 NO_PROC_LIVE_MS 와 따로 둔다).
export const APP_LIVE_MS = 2 * 60_000;
// conversations/ 목록을 한 번 읽고 -wal 만 stat 한다 (앱이 쓰고 있는 대화에만 -wal 이 있다). 대화 목록의 마지막 수정 시각도 본다.
// 서브에이전트 대화가 바뀌었으면 그 부모(최상위) 대화를 실행 중으로 본다.
// 앱 폴더의 -wal 수정 시각 (대화 id → ms). 폴더 목록을 한 번 읽고 -wal 만 stat 한다.
export function appWal(root) {
  const out = new Map();
  const dir = join(root, 'conversations');
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (e) {
    debugIo('agy', 'app conversations list failed', e, dir);
  }
  for (const n of names) {
    const m = /^([\w-]+)\.db-wal$/.exec(n);
    if (!m) continue;
    try {
      out.set(m[1], statSync(join(dir, n)).mtimeMs);
    } catch {}
  }
  return out;
}

// wal: appWal 결과 (TTL 동안은 지난 값을 쓴다). 2분 판정은 늘 지금 시각으로 한다.
export function appLive(root, rows, now = Date.now(), wal = appWal(root)) {
  const ids = new Set();
  for (const [id, at] of wal) if (now - at <= APP_LIVE_MS) ids.add(id);
  for (const r of rows) if (r.updatedAt != null && now - r.updatedAt <= APP_LIVE_MS) ids.add(r.id);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return new Set([...ids].filter((id) => byId.has(id)).map((id) => rootOf(id, byId)));
}

// 앱 폴더는 WSL 에서 /mnt/c(9P, stat 한 번에 약 0.6ms)에 있을 수 있어, 폴더가 있는지·대화 목록·-wal 목록·대화 기록 서명을
// APP_TTL_MS 마다 한 번만 본다. 실행 중 판정(APP_LIVE_MS)은 매 갱신 지금 시각으로 다시 한다.
export const APP_TTL_MS = 10_000;

// 처음 다 읽은 앱 기록의 확인 시각(checkedAt)을 기록마다 0~0.9*APP_TTL_MS 만큼 앞당길 값 (#326).
// 처음 읽을 때 거의 같은 시각에 다 읽어 TTL 이 한꺼번에 끝나는 것을 막는다. 경로로 정해 테스트가 결정적이다.
// 0.9 까지만 앞당겨, 다 읽은 바로 뒤의 갱신은 늘 TTL 안이다.
export function ttlJitter(path) {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619);
  return Math.floor(((h >>> 0) / 2 ** 32) * APP_TTL_MS * 0.9);
}

// 확인을 마친 시각. 처음 마친 것(prev 가 없음)이면 기록마다 흩는다.
// ttl: 그 기록에 쓸 TTL (장부는 기록 나이에 따라 늘린다, #385). 흩는 값도 같은 비율로 늘려 긴 TTL 에서도 고루 퍼지게 한다.
export const settledAt = (prev, path, now = Date.now(), ttl = APP_TTL_MS) => (prev == null ? now - Math.floor((ttlJitter(path) * ttl) / APP_TTL_MS) : now);
const appCache = new Map();

// 앱 폴더 하나의 { exists, rows, wal }. TTL 안이면 지난 값을 쓴다.
function appSnapshot(root) {
  const c = appCache.get(root);
  if (c && Date.now() - c.at < APP_TTL_MS) return c;
  // AITOP_PROF (#372): 앱 폴더 쪽 시간은 agy 와 따로 'agyApp' 으로 잰다.
  return timed('agyApp', () => {
    const exists = existsSync(root);
    const snap = { at: Date.now(), exists, rows: exists ? readSummaries(root, 'app') : [], wal: exists ? appWal(root) : new Map() };
    appCache.set(root, snap);
    return snap;
  });
}

// 앱 폴더의 -wal 목록 가운데 이미 읽어 둔 것 (대화 id → 수정 시각). 새로 읽지 않는다 (장부가 쓰는 중인 기록을 먼저 보는 데 쓴다, #326).
export const cachedAppWal = (root) => appCache.get(root)?.wal ?? new Map();

// 테스트용: 앱 폴더 캐시를 ms 만큼 오래된 것으로 만든다 (TTL 이 지난 것을 흉내 낸다).
export const _test = {
  age(ms) {
    for (const c of appCache.values()) c.at -= ms;
    for (const g of convs.values()) if (g.checkedAt != null) g.checkedAt -= ms;
  },
};

// 폴더마다 대화 목록을 읽어 합친다. 같은 대화 id 가 여러 폴더에 있으면 앞 폴더(CLI) 것만 둔다.
function readAllSummaries(roots) {
  const seen = new Set();
  const out = [];
  for (const r of roots) {
    for (const row of r.source === 'app' ? appSnapshot(r.dir).rows : readSummaries(r.dir, r.source)) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(row);
    }
  }
  return out;
}

// now: 수집 시각 (collect.mjs). 실행 중·최근 판정과 팀원 지우기, 허락 뒤 경과 시간의 기준이 된다.
export function collectAgy({ showEnded, budget, roots = agyRoots(), now = Date.now() }) {
  // 기록 폴더가 없으면 그 쪽은 실행한 적이 없는 것이다 (테스트에서 AITOP_AGY_HOME 으로 실제 기록과 떼어 놓을 때도 쓴다).
  // CLI 폴더가 없으면 agy 프로세스도 보지 않는다 (예전과 같다).
  const have = roots.filter((r) => (r.source === 'app' ? appSnapshot(r.dir).exists : existsSync(r.dir)));
  const cli = have.filter((r) => r.source !== 'app');
  const apps = have.filter((r) => r.source === 'app');
  const procs = cli.length ? findProcesses(isAgy) : [];
  // 앱 대화는 프로세스 없이 수정 시각으로 판정하므로, agy 프로세스가 없어도 앱 폴더가 있으면 읽는다.
  if (!have.length || (!procs.length && !apps.length && !showEnded)) return [];
  if (!loadSqlite()) return procs.map((p) => placeholder(p, 'agyOldNode', now));

  const rows = readAllSummaries(have);
  const { live, loose } = matchLive(procs, rows, openFiles, cli.map((r) => r.dir));
  for (const a of apps) {
    for (const id of appLive(a.dir, rows.filter((r) => r.root === a.dir), now, appSnapshot(a.dir).wal)) if (!live.has(id)) live.set(id, null);
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const children = new Map();
  for (const r of rows) if (r.parent) {
    const root = rootOf(r.id, byId);
    children.set(root, [...(children.get(root) ?? []), r]);
  }

  const out = [];
  // 살아 있는 대화부터 읽어 읽기 한도가 오래된 기록에 먼저 쓰이지 않게 한다.
  // 부모가 목록에 없는 서브에이전트(목록 상한 밖)는 혼자 최상위로 본다.
  // 최근에 바뀌었는지는 묶음 전체(대표와 그 아래 서브에이전트·워커) 가운데 가장 늦은 시각으로 본다 (#353).
  // 오래된 조정자 아래 워커가 방금 바뀌었으면 묶음째 보인다 (조정자 시각만 보면 묶음 전체가 숨는다).
  const latestOf = (r) => Math.max(r.updatedAt ?? 0, ...(children.get(r.id) ?? []).map((c) => c.updatedAt ?? 0));
  const tops = rows.filter((r) => rootOf(r.id, byId) === r.id && (live.has(r.id) || (showEnded && now - latestOf(r) < RECENT_MS)));
  tops.sort((a, b) => Number(live.has(b.id)) - Number(live.has(a.id)));
  for (const r of tops) {
    const isLive = live.has(r.id);
    const ttlOf = (x) => (x.source === 'app' ? APP_TTL_MS : 0);
    // 앱 대화 읽기는 'agyApp' 으로 잰다. 바이트는 CLI 와 같은 한도를 써서 agy 한 칸에 합쳐 보인다.
    const read = (x) => (ttlOf(x) > 0 ? timed('agyApp', () => readConversation(x.id, budget, x.root, ttlOf(x))) : readConversation(x.id, budget, x.root, 0));
    const g = read(r);
    const kids = children.get(r.id) ?? [];
    // 서브에이전트 기록은 한 번만 읽어 행과 합계가 같은 값을 쓰게 한다.
    const kidUsage = kids.map(read);
    const kidWaits = kids.map((c, i) => subWait(isLive, c, kidUsage[i]));
    // 끝난 서브에이전트는 Claude 팀원처럼 잠시 "완료"로 보였다가 행에서 빠진다. 합계에는 그대로 남는다.
    const members = kids
      .map((c, i) => member(c, kidUsage[i], kidWaits[i]))
      .filter((m) => m.status !== 'done' || (m.updatedAt != null && now - m.updatedAt <= MEMBER_FADE_MS))
      .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
    // 메인과 서브에이전트를 항목별로 더한다 (Claude 세션과 같은 방식).
    const tokens = { ...g.tokens, main: g.tokens.total, sub: 0, subCount: kids.length };
    let cost = g.cost;
    let costNoCache = g.costNoCache;
    let costUnknown = g.costUnknown;
    for (const u of kidUsage) {
      const t = u.tokens;
      for (const k of Object.keys(emptyTokens())) tokens[k] += t[k];
      tokens.sub += t.total;
      cost += u.cost;
      costNoCache += u.costNoCache;
      costUnknown ||= u.costUnknown;
    }
    // 허락을 기다리는 서브에이전트도 아직 끝나지 않았으니 같이 도는 에이전트로 센다.
    const running = members.filter((m) => m.status !== 'done').length;
    // 부모 행의 대기 규칙:
    // 1. 부모 대화가 허락을 기다리면 그것을 보인다. 부모와 서브가 함께 기다려도 부모 것이 먼저다.
    // 2. 아니면 기다리는 서브에이전트 가운데 가장 오래 기다린 것(마지막으로 바뀐 시각이 가장 이른 것)을 '이름: 도구' 로 보인다.
    //    나머지 서브에이전트의 대기는 각자의 팀원 행에 보인다.
    // 대기 정렬·--notify·--line·summary.json 은 세션의 status·waitingFor·waitSince 를 쓰므로 이것으로 함께 바뀐다.
    const own = isLive ? waitingFor(g) : null;
    // 허락 대기를 본 도구 단계와 그 시각. 허락한 뒤의 실행 경과 시간은 여기서부터 잰다 (toolStartOf).
    if (own) g.resume = { idx: g.wait.idx, at: now };
    let kidIdx = -1;
    if (!own) {
      for (let i = 0; i < kids.length; i++) {
        if (kidWaits[i] && (kidIdx < 0 || (kids[i].updatedAt ?? Infinity) < (kids[kidIdx].updatedAt ?? Infinity))) kidIdx = i;
      }
    }
    const kidWait = kidIdx >= 0 ? `${kids[kidIdx].agent || 'agent'}: ${kidWaits[kidIdx]}` : null;
    const wait = own ?? kidWait;
    const phase = phaseOf(isLive, r, g, running, kidWait);
    const waitDetail = own ? (g.wait.detail ?? own) : kidWait ? (kidUsage[kidIdx].wait?.detail ?? kidWaits[kidIdx]) : null;
    out.push({
      tool: 'gemini',
      id: r.id,
      pid: live.get(r.id) ?? null,
      kind: 'interactive',
      // 기록이 온 곳: 'cli'(agy CLI 폴더) 또는 'app'(Antigravity 데스크톱 앱 폴더). 상세 패널과 --json 에 보인다.
      source: r.source ?? 'cli',
      name: r.title || basename(r.cwd ?? '') || 'agy',
      cwd: r.cwd,
      project: basename(r.cwd ?? ''),
      branch: null,
      model: g.model,
      live: isLive,
      status: !isLive ? 'ended' : wait ? 'waiting' : r.running ? 'busy' : 'idle',
      phase,
      // 지금 도는 도구 단계가 시작된 시각(ms) 또는 null (toolStartOf).
      toolStartedAt: wait ? null : toolStartOf(phase, g),
      cost,
      costNoCache,
      costUnknown,
      waitingFor: wait,
      waitDetail,
      now: g.lastTool ?? g.events.at(-1)?.text ?? '',
      startedAt: null,
      updatedAt: r.updatedAt ?? now,
      // 대기 시작 시각 (--line 요약용). 기록에 시각이 없으면 지금 시각으로 메우지 않고 null.
      waitSince: own ? (r.updatedAt ?? null) : kidWait ? (kids[kidIdx].updatedAt ?? null) : null,
      tokens,
      context: { used: g.prompt, window: contextWindow(g.model, g.prompt) },
      events: g.events,
      series: g.series ?? [],
      files: [],
      turns: g.turns,
      activity: mergeActivity([g.activity, ...kidUsage.map((u) => u.activity)]),
      members: isLive ? members : [],
    });
  }
  for (const p of loose) out.push(placeholder(p, 'firstInput', now));

  const keep = new Set(rows.map((r) => join(r.root, 'conversations', `${r.id}.db`)));
  for (const path of convs.keys()) if (!keep.has(path)) convs.delete(path);
  return out;
}
