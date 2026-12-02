// Codex 앱(ChatGPT Desktop)·VS Code 확장의 `codex app-server` 세션 (#306).
// app-server 하나가 여러 세션을 돌리므로 작업 폴더로 짝짓지 않고, 살아 있는 동안 그 뒤에 쓰인 최근 앱·IDE 세션을 실행 중으로 본다.
// procsOf·startOf·filesOf 를 바꿔 끼워 실제 프로세스 없이 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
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

const MIN = 60_000;

function rollout(name, ageMs, meta) {
  const d = new Date(Date.now() - ageMs);
  const dir = join(process.env.CODEX_HOME, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `rollout-${name}.jsonl`);
  const rows = [
    { type: 'session_meta', payload: { id: name, timestamp: d.toISOString(), cwd: '/work/same', ...meta } },
    { timestamp: d.toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 50, total_tokens: 1050 }, last_token_usage: { total_tokens: 900 }, model_context_window: 258400 } } },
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
};

const SERVER = { pid: 9001, argv: ['/opt/codex/codex', 'app-server', '--listen', 'stdio://'], cwd: '/' };
const run = ({ serverAgo = 3 * MIN, filesOf = () => null } = {}) => {
  const since = Date.now() - serverAgo;
  const rows = collectCodex({ showEnded: true, canList: () => true, procsOf: () => [SERVER], startOf: (pid) => (pid === SERVER.pid ? since : null), filesOf });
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

test('app-server 가 열어 둔 rollout 을 알면(Linux) 그 파일들만 짝짓는다', () => {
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
