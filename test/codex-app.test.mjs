// Codex 앱(ChatGPT Desktop)·VS Code 확장의 `codex app-server` 세션 (#306).
// app-server 하나가 여러 세션을 돌리므로 작업 폴더로 짝짓지 않고, 살아 있는 동안 그 뒤에 쓰인 최근 앱·IDE 세션을 실행 중으로 본다.
// procsOf·startOf·filesOf 를 바꿔 끼워 실제 프로세스 없이 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeClaudeHome } from './fixture.mjs';
import { isCodex, isCodexAppServer } from '../src/procs.mjs';

makeClaudeHome();
const root = mkdtempSync(join(tmpdir(), 'aitop-codex-app-'));
process.env.CODEX_HOME = join(root, 'codex');
const { collectCodex, originOf, NO_PROC_LIVE_MS } = await import('../src/sources/codex.mjs');
const { toJson } = await import('../src/json.mjs');
const { detail } = await import('../src/ui/detail.mjs');
const { CACHE_DIR, flushCache } = await import('../src/cache.mjs');

const MIN = 60_000;

function rollout(name, ageMs, meta, extra = []) {
  const d = new Date(Date.now() - ageMs);
  const dir = join(process.env.CODEX_HOME, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `rollout-${name}.jsonl`);
  const rows = [
    { type: 'session_meta', payload: { id: name, timestamp: d.toISOString(), cwd: '/work/same', ...meta } },
    { timestamp: d.toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 50, total_tokens: 1050 }, last_token_usage: { total_tokens: 900 }, model_context_window: 258400 } } },
    ...extra,
  ];
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const t = (Date.now() - ageMs) / 1000;
  utimesSync(path, t, t);
  return path;
}

const APP = { source: 'vscode', originator: 'Codex Desktop' };
const paths = {
  app1: rollout('app1', 1 * MIN, APP),
  app2: rollout('app2', 2 * MIN, APP),
  ide: rollout('ide', 1 * MIN, { source: 'vscode', originator: 'codex_vscode' }),
  // app-server 가 뜨기(3분 전) 전에 마지막으로 쓰였다.
  before: rollout('before', 5 * MIN, APP),
  // NO_PROC_LIVE_MS 보다 오래 쉬었다.
  stale: rollout('stale', NO_PROC_LIVE_MS + 10 * MIN, APP),
  cli: rollout('cli', 1 * MIN, { source: 'cli', originator: 'codex_cli_rs' }),
  // 다른 폴더에서 가장 최근에 쓰인 앱 세션. CLI 프로세스가 가져가면 안 된다.
  solo: rollout('solo', MIN / 2, { ...APP, cwd: '/work/solo' }),
  // originator·source 를 담기 전 캐시가 남은 앱 세션 (캐시 옮기기).
  migr: rollout('migr', 1 * MIN, APP),
  // 첫 줄(session_meta)에 source 가 없는 예전 CLI 기록. 뒤 줄의 "source" 를 읽으면 안 된다.
  migr2: rollout('migr2', 1 * MIN, {}, [{ type: 'response_item', payload: { source: 'vscode', originator: 'Codex Desktop' } }]),
  // 서브에이전트 기록의 source 는 객체다.
  sub: rollout('sub', 1 * MIN, { source: { subagent: { thread_spawn: { parent_thread_id: 'x' } } }, originator: 'codex_cli_rs' }),
  // 어제 앱에서 연 세션을 방금 CLI 에서 `codex resume` 으로 이어 쓴 기록 (#352). 이어 써도 session_meta 는 그대로다.
  resumed: rollout('resumed', 5000, { ...APP, cwd: '/work/resumed', timestamp: new Date(Date.now() - 20 * 3600_000).toISOString() }),
  // 하루 넘게 쉰 기록 (searchByCwd 의 30일 찾기). 같은 폴더의 앱 세션이 CLI 세션보다 나중에 쓰였다.
  oldApp: rollout('oldApp', 30 * 3600_000, { ...APP, cwd: '/work/old' }),
  oldCli: rollout('oldCli', 35 * 3600_000, { source: 'cli', originator: 'codex_cli_rs', cwd: '/work/old' }),
};

// 예전 형식의 캐시: originator·source 칸이 없고 기록 끝까지 읽은 것으로 되어 있다.
const cacheFile = (path) => join(CACHE_DIR, createHash('sha1').update(`\0${path}`).digest('hex') + '.json');
mkdirSync(CACHE_DIR, { recursive: true });
for (const name of ['migr', 'migr2', 'sub']) {
  const st = statSync(paths[name]);
  writeFileSync(cacheFile(paths[name]), JSON.stringify({ path: paths[name], ino: st.ino, offset: st.size, pending: [], id: name, cwd: '/work/same', startedAt: Date.now() - MIN }));
}

const SERVER = { pid: 9001, argv: ['/opt/codex/codex', 'app-server', '--listen', 'stdio://'], cwd: '/' };
const run = ({ serverAgo = 3 * MIN, filesOf = () => null, others = [], server = true } = {}) => {
  const since = Date.now() - serverAgo;
  const starts = new Map([[SERVER.pid, since], ...others.map((p) => [p.pid, Date.now() - p.ago])]);
  const procs = server ? [SERVER, ...others] : others;
  const rows = collectCodex({ showEnded: true, canList: () => true, procsOf: () => procs, startOf: (pid) => starts.get(pid) ?? null, filesOf });
  return Object.fromEntries(rows.map((r) => [r.id, r]));
};

test('isCodex 는 보조 실행 파일(codex-linux-sandbox)을 세지 않고, isCodexAppServer 는 app-server 만 고른다', () => {
  assert.equal(isCodex(['/usr/lib/codex/codex-linux-sandbox', '--sandbox-policy-cwd', '/w']), false);
  assert.equal(isCodex(['codex-linux-sandbox']), false);
  assert.equal(isCodex(['/x/codex-x86_64-unknown-linux-musl']), true);
  assert.equal(isCodex(['codex']), true);
  assert.equal(isCodexAppServer(['codex', 'app-server']), true);
  assert.equal(isCodexAppServer(['node', '/x/bin/codex.js', 'app-server', '--listen', 'stdio://']), true);
  assert.equal(isCodexAppServer(['codex', 'resume']), false);
  assert.equal(isCodexAppServer(['python', 'app-server']), false);
});

test('originOf: vscode 출처는 originator 에 desktop 이 들면 앱, 아니면 IDE, 나머지는 CLI', () => {
  assert.equal(originOf({ source: 'vscode', originator: 'Codex Desktop' }), 'app');
  assert.equal(originOf({ source: 'vscode', originator: 'codex_desktop' }), 'app');
  assert.equal(originOf({ source: 'vscode', originator: 'codex_vscode' }), 'ide');
  assert.equal(originOf({ source: 'vscode', originator: null }), 'ide');
  assert.equal(originOf({ source: 'cli', originator: 'codex_cli_rs' }), 'cli');
  assert.equal(originOf({ source: 'exec', originator: 'Codex Desktop' }), 'cli');
  assert.equal(originOf({}), 'cli');
});

test('app-server 가 살아 있으면 같은 폴더의 앱 세션 둘이 모두 실행 중이다', () => {
  const r = run();
  for (const id of ['app1', 'app2', 'ide']) {
    assert.equal(r[id].live, true, id);
    assert.equal(r[id].pid, SERVER.pid, id);
  }
  // app-server 는 '첫 입력 전' 줄을 만들지 않는다.
  assert.equal(r[`pid-${SERVER.pid}`], undefined);
});

test('app-server 가 뜨기 전에 쓰인 세션, NO_PROC_LIVE_MS 보다 오래 쉰 세션은 실행 중이 아니다', () => {
  const r = run();
  assert.equal(r.before.live, false);
  assert.equal(r.stale.live, false);
  // 일찍 뜬 app-server 라도 오래 쉰 세션은 실행 중이 아니다.
  const early = run({ serverAgo: NO_PROC_LIVE_MS + 60 * MIN });
  assert.equal(early.before.live, true);
  assert.equal(early.stale.live, false);
});

test('CLI 세션(codex_cli_rs, source cli)은 app-server 로 실행 중이 되지 않는다', () => {
  const r = run();
  assert.equal(r.cli.live, false);
  assert.equal(r.cli.origin, 'cli');
});

test('app-server 가 열어 둔 rollout 을 알면(Linux) 그 파일들만 짝짓는다', { skip: process.platform === 'win32' && 'Windows: 열린 파일 목록(openFiles)은 /proc 전용이라 늘 null, rollout 판정도 / 경로 기준' }, () => {
  const r = run({ filesOf: (pid) => (pid === SERVER.pid ? ['/dev/null', paths.app2, paths.before] : null) });
  assert.equal(r.app2.live, true);
  assert.equal(r.app2.pid, SERVER.pid);
  assert.equal(r.before.live, true);
  assert.equal(r.app1.live, false);
  assert.equal(r.ide.live, false);
});

test('--json 과 상세 패널에 출처(origin·originator)가 보인다', () => {
  const r = run();
  const json = toJson({ at: Date.now(), sessions: [r.app1, r.ide, r.cli] });
  assert.deepEqual(
    json.sessions.map((s) => [s.id, s.origin, s.originator]),
    [
      ['app1', 'app', 'Codex Desktop'],
      ['ide', 'ide', 'codex_vscode'],
      ['cli', 'cli', 'codex_cli_rs'],
    ],
  );
  const text = (s) => detail(s, 120, 30, 0, { tab: 'now' }).join('\n').replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(text(r.app1), /interactive · 앱 \(Codex Desktop\)/);
  assert.match(text(r.ide), /interactive · IDE · pid 9001/);
  assert.match(text(r.cli), /interactive · CLI/);
});

test('isCodexAppServer 는 하위 명령 자리만 본다 (옵션 값·-- 뒤 지시 글은 아니다)', () => {
  assert.equal(isCodexAppServer(['codex', '-c', 'model=x', 'app-server']), true);
  assert.equal(isCodexAppServer(['codex', '--', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '-c', 'app-server']), false);
});

test('CLI 프로세스(작업 폴더 짝짓기)는 같은 폴더의 앱 세션을 가져가지 않고 첫 입력 전 줄로 남는다', () => {
  const CLI = { pid: 9002, argv: ['/usr/bin/codex'], cwd: '/work/solo', ago: 90_000 };
  const r = run({ others: [CLI] });
  assert.equal(r.solo.live, true);
  assert.equal(r.solo.pid, SERVER.pid);
  assert.ok(r['pid-9002'], '첫 입력 전 줄');
});

test('작업 폴더를 모르는 CLI 프로세스(Windows, 시작 시각 짝짓기)도 앱·IDE 세션을 가져가지 않는다', () => {
  const CLI = { pid: 9003, argv: ['/usr/bin/codex'], cwd: null, cwdUnknown: true, ago: 90_000 };
  const r = run({ others: [CLI] });
  for (const id of ['solo', 'app1', 'app2', 'ide']) assert.notEqual(r[id].pid, CLI.pid, id);
  assert.equal(r.solo.pid, SERVER.pid);
});

test('app-server 의 열린 파일 목록을 얻었는데 rollout 이 없으면 수정 시각으로 짐작하지 않는다', () => {
  const r = run({ filesOf: (pid) => (pid === SERVER.pid ? ['/dev/null'] : null) });
  for (const id of ['app1', 'app2', 'ide', 'solo']) assert.equal(r[id].live, false, id);
});

test('originator 가 없는 예전 캐시는 첫 줄에서 채우고 캐시에 다시 쓴다', () => {
  const r = run();
  assert.equal(r.migr.origin, 'app');
  assert.equal(r.migr.originator, 'Codex Desktop');
  // 첫 줄에 source 가 없으면 뒤 줄의 값을 쓰지 않는다.
  assert.equal(r.migr2.origin, 'cli');
  assert.equal(r.migr2.originator, null);
  flushCache();
  const saved = JSON.parse(readFileSync(cacheFile(paths.migr), 'utf8'));
  assert.equal(saved.originator, 'Codex Desktop');
  assert.equal(saved.source, 'vscode');
  assert.equal(JSON.parse(readFileSync(cacheFile(paths.sub), 'utf8')).source, 'subagent');
});

test('isCodexAppServer: 목록에 없는 옵션 뒤 인자는 값일 수 있어 app-server 를 한 칸 더 찾는다 (#352)', () => {
  assert.equal(isCodexAppServer(['codex', '--new-opt', 'x', 'app-server']), true);
  assert.equal(isCodexAppServer(['node', '/x/bin/codex.js', '-z', 'x', 'app-server', '--listen', 'stdio://']), true);
  assert.equal(isCodexAppServer(['codex', '--new-flag', 'app-server']), true);
  // 값이 = 로 붙은 옵션 뒤, 또는 값 하나를 넘긴 뒤의 인자는 하위 명령이다.
  assert.equal(isCodexAppServer(['codex', '--new-opt=x', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--new-opt', 'x', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--new-opt', '--', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--new-opt', 'x', '-c', 'app-server']), false);
});

test('isCodexAppServer: 값을 받지 않는 알려진 옵션 뒤 인자는 하위 명령이다 (#352 리뷰)', () => {
  assert.equal(isCodexAppServer(['codex', '--full-auto', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--search', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--oss', '--yolo', 'resume', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--search', 'app-server']), true);
  // 새로 아는 값 옵션의 값은 건너뛴다.
  assert.equal(isCodexAppServer(['codex', '--remote', 'app-server']), false);
});

test('isCodexAppServer: 목록에 없는 옵션 바로 뒤가 알려진 하위 명령이면 값으로 건너뛰지 않는다 (#363)', () => {
  assert.equal(isCodexAppServer(['codex', '--new-flag', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--new-flag', 'e', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '-z', 'resume', 'app-server']), false);
  assert.equal(isCodexAppServer(['node', '/x/bin/codex.js', '--new-flag', 'mcp-server', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--new-flag', 'cloud-tasks', 'app-server']), false);
  // 기존 판정은 그대로다.
  assert.equal(isCodexAppServer(['codex', 'app-server']), true);
  assert.equal(isCodexAppServer(['codex', '-c', 'x', 'app-server']), true);
  assert.equal(isCodexAppServer(['codex', '--new-opt', 'x', 'app-server']), true);
  assert.equal(isCodexAppServer(['codex', '--new-flag', 'app-server']), true);
  assert.equal(isCodexAppServer(['codex', '--search', 'app-server']), true);
  assert.equal(isCodexAppServer(['codex', '--', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', 'exec', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '-c', 'app-server']), false);
  assert.equal(isCodexAppServer(['codex', '--full-auto', 'exec', 'app-server']), false);
});

test('app-server 가 없으면 CLI 프로세스(작업 폴더 짝짓기)는 resume 한 앱 세션과 짝짓는다 (#352)', () => {
  const CLI = { pid: 9004, argv: ['/usr/bin/codex', 'resume'], cwd: '/work/resumed', ago: 20_000 };
  const r = run({ server: false, others: [CLI] });
  assert.equal(r.resumed.live, true);
  assert.equal(r.resumed.pid, CLI.pid);
  assert.equal(r.resumed.origin, 'app');
  assert.equal(r['pid-9004'], undefined, '첫 입력 전 줄이 없다');
  // app-server 가 있으면 예전처럼 app-server 의 세션이다.
  const s = run({ others: [{ ...CLI, pid: 9005 }] });
  assert.equal(s.resumed.pid, SERVER.pid);
  assert.ok(s['pid-9005']);
});

test('app-server 가 없으면 작업 폴더를 모르는 CLI 프로세스(Windows)도 resume 한 앱 세션과 짝짓는다 (#352)', () => {
  const CLI = { pid: 9006, argv: ['codex.exe'], cwd: null, cwdUnknown: true, ago: 20_000 };
  const r = run({ server: false, others: [CLI] });
  assert.equal(r.resumed.pid, CLI.pid);
});

test('app-server 가 없어도 CLI 프로세스는 같은 폴더의 CLI 세션을 앱 세션보다 먼저 받는다 (#352)', () => {
  const CLI = { pid: 9007, argv: ['/usr/bin/codex'], cwd: '/work/same', ago: 90_000 };
  const r = run({ server: false, others: [CLI] });
  const mine = Object.values(r).filter((x) => x.pid === CLI.pid);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].origin, 'cli');
  for (const id of ['app1', 'app2', 'ide']) assert.equal(r[id].live, false, id);
});

test('30일 찾기로 앱 세션을 받은 CLI 는 app-server 가 다시 뜨면 CLI 세션을 다시 찾는다 (#352 리뷰)', () => {
  const CLI = { pid: 9008, argv: ['/usr/bin/codex'], cwd: '/work/old', ago: 40 * 3600_000 };
  const before = run({ server: false, others: [CLI] });
  assert.equal(before.oldApp.pid, CLI.pid);
  const after = run({ others: [CLI] });
  assert.equal(after.oldCli?.pid, CLI.pid);
  assert.equal(after.oldApp?.pid ?? null, null);
  assert.equal(after['pid-9008'], undefined);
});
