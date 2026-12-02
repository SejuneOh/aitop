import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, statSync, symlinkSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadSqlite } from '../src/sqlite.mjs';
import { canListProcesses } from '../src/procs.mjs';
import { phaseText } from '../src/i18n.mjs';

// macOS 의 임시 폴더는 /private/var 로 가는 심볼릭 링크라, 실제 경로로 바뀌는 AGY_ROOT 와 맞추려고 처음부터 실제 경로를 쓴다.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'aitop-agy-')));
process.env.AITOP_AGY_HOME = root;
process.env.XDG_CACHE_HOME = join(root, 'cache');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude-empty');
process.env.CODEX_HOME = join(root, 'codex-missing');
mkdirSync(join(root, 'conversations'));
mkdirSync(join(root, 'presence'));

const { pbFields, readGeneration, readConversation, readStep, describeAgyTool, phaseOf, waitingFor, subWait, STEP, idFromPath, matchLive, agyRoot, parseTime, cwdOf, collectAgy } = await import('../src/sources/antigravity.mjs');
const { createBudget } = await import('../src/tail.mjs');
const { stepTime } = await import('../src/sources/antigravity.mjs');
const { collectAgyLedger, _test: agyLedger } = await import('../src/sources/agy-ledger.mjs');
const { collectLedger, _test: ledgerTest } = await import('../src/sources/claude-ledger.mjs');
const { dayKey, lastHourOf } = await import('../src/sources/common.mjs');
const { flushCache } = await import('../src/cache.mjs');

const sqlite = loadSqlite();
const noSqlite = !sqlite && 'agy 기록을 immutable 로 열 수 없는 Node (22.15 미만)';

import * as fx from './agy-fixture.mjs';

// ---- 기록 만들기 (agy-fixture.mjs, 이 파일의 root 에) ----
const { num, bytes, generation, T0, step, prompt, reply, toolStep, kinds, ts } = fx;
const makeConversation = (id, gens) => fx.makeConversation(root, id, gens);
const makeSteps = (id, steps) => fx.makeSteps(root, id, steps);
const setStep = (id, idx, s) => fx.setStep(root, id, idx, s);
const makeSummaries = (rows) => fx.makeSummaries(root, rows);

// 단계가 없는 대화는 기록 파일의 수정 시각 가격으로 센다. 실행 날짜와 상관없게 그 시각을 고정한다.
function pinTime(id, ms) {
  utimesSync(join(root, 'conversations', `${id}.db`), ms / 1000, ms / 1000);
}

test('protobuf 맨 위 필드를 번호와 값으로 나눈다', () => {
  const f = pbFields(Buffer.concat([num(1, 300), bytes(2, 'hi'), Buffer.from([0x1d, 1, 2, 3, 4]), num(4, 7)]));
  assert.deepEqual(f.map(([n, v]) => [n, Buffer.isBuffer(v) ? v.toString() : v]), [[1, 300], [2, 'hi'], [4, 7]]);
  assert.throws(() => pbFields(Buffer.from([0x0a, 5, 1])), /truncated/);
});

test('gen_metadata 한 줄에서 모델과 토큰을 꺼낸다', () => {
  assert.deepEqual(readGeneration(generation({ model: 'gemini-3.8-flash', input: 3350, output: 83, cacheRead: 4945, cacheWrite: 2 })), {
    model: 'gemini-3.8-flash',
    usage: { input: 3350, output: 83, cacheWrite: 2, cacheRead: 4945 },
    step: null,
  });
  assert.equal(readGeneration(generation({ step: 96 })).step, 96, '호출 직전 단계 번호');
  assert.equal(readGeneration(Buffer.from([0xff])), null, '깨진 기록은 건너뛴다');
  assert.deepEqual(readGeneration(bytes(1, bytes(19, 'm'))), { model: 'm', usage: null, step: null });
});

test('단계의 만든 시각은 앞부분만 있어도 읽는다', () => {
  const full = step({ type: STEP.TOOL, at: T0 + 1500, tool: ['run_command', { CommandLine: 'x'.repeat(5000) }] });
  assert.equal(stepTime(full), T0 + 1500);
  assert.equal(stepTime(full.subarray(0, 40)), T0 + 1500, '도구 인자가 잘려도 시각은 앞에 있다');
  assert.equal(stepTime(full.subarray(0, 8)), null, '시각까지 잘렸으면 모른다');
  assert.equal(stepTime(Buffer.from([0xff])), null);
});

test('시각과 작업 폴더를 읽는다', () => {
  assert.equal(parseTime('2026-11-06 02:19:18.516555503+00:00'), Date.UTC(2026, 10, 6, 2, 19, 18, 516));
  assert.equal(parseTime('0001-01-01 00:00:00+00:00'), null);
  if (process.platform === 'win32') {
    assert.equal(cwdOf('["file:///C:/Users/me/my%20work"]'), 'C:\\Users\\me\\my work');
    // VS Code 꼴 (드라이브 문자 소문자, : 를 %3A 로)
    assert.equal(cwdOf('["file:///c%3A/Users/me/repo"]'), 'C:\\Users\\me\\repo');
  } else assert.equal(cwdOf('["file:///home/me/my%20work"]'), '/home/me/my work');
  assert.equal(cwdOf(''), null);
});

test('열린 파일 경로에서 대화 id 를 꺼낸다', () => {
  assert.equal(idFromPath(`${root}/presence/abc-1.lock`), 'abc-1');
  assert.equal(idFromPath(`${root}/conversations/abc-1.db-wal`), 'abc-1');
  assert.equal(idFromPath(`${root}/log/cli.log`), null);
  assert.equal(idFromPath(`/elsewhere/presence/abc-1.lock`), null);
});

test('agy 프로세스와 대화를 짝짓는다: 열린 파일, 서브에이전트는 부모로, /proc 이 없으면 작업 폴더', () => {
  const rows = [
    { id: 'top', parent: '', cwd: '/w' },
    { id: 'kid', parent: 'top', cwd: '/w' },
    { id: 'other', parent: '', cwd: '/x' },
  ];
  const files = { 1: [`${root}/presence/kid.lock`], 2: null, 3: [`${root}/log/a.log`] };
  const { live, loose } = matchLive([{ pid: 1, cwd: '/w' }, { pid: 2, cwd: '/x' }, { pid: 3, cwd: '/y' }], rows, (pid) => files[pid]);
  assert.deepEqual([...live], [['top', 1], ['other', 2]]);
  assert.deepEqual(loose.map((p) => p.pid), [3], '대화를 아직 열지 않은 프로세스');
});

test('기록 폴더를 /proc 링크와 같은 실제 절대 경로로 바꿔 짝짓는다: 끝의 /, 상대 경로, 심볼릭 링크', { skip: process.platform === 'win32' && 'Windows: 심볼릭 링크에 관리자 권한이 필요하고 /proc 짝짓기는 Linux 전용' }, () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'aitop-agy-root-')));
  const real = join(base, 'real');
  mkdirSync(join(real, 'presence'), { recursive: true });
  symlinkSync(base, join(base, 'gemini-link'));
  const opened = [`${real}/presence/top.lock`];
  const rows = [{ id: 'top', parent: '', cwd: '/w' }];
  for (const dir of [`${real}/`, relative(process.cwd(), real), join(base, 'gemini-link', 'real'), `${join(base, 'gemini-link', 'real')}/`]) {
    const r = agyRoot(dir);
    assert.equal(r, real, dir);
    assert.equal(idFromPath(opened[0], r), 'top', dir);
    const { live, loose } = matchLive([{ pid: 1, cwd: '/elsewhere' }], rows, () => opened, r);
    assert.deepEqual([...live], [['top', 1]], dir);
    assert.deepEqual(loose, [], dir);
  }
  assert.equal(agyRoot(`${base}/missing/`), join(base, 'missing'), '없는 폴더는 절대 경로까지만 바꾼다');
});

test('토큰은 호출마다 더하고, 새 줄만 이어 읽는다', { skip: noSqlite }, () => {
  makeConversation('u1', [{ input: 100, output: 10, cacheRead: 50 }, { input: 20, output: 5, cacheRead: 400, model: 'gemini-3.8-flash' }]);
  const g = readConversation('u1', createBudget());
  assert.deepEqual(g.tokens, { input: 120, output: 15, cacheRead: 450, cacheWrite: 0, total: 585 });
  assert.equal(g.model, 'gemini-3.8-flash');
  assert.equal(g.prompt, 420, '컨텍스트는 마지막 호출의 입력 + 캐시');
  makeConversation('u1', [{ input: 1, output: 1, cacheRead: 1 }]);
  const g2 = readConversation('u1', createBudget());
  assert.equal(g2.tokens.total, 588);
  // 시간별 토큰: 단계 시각이 없으면 기록 파일 수정 시각 칸에 들어가고, 칸 합계는 세션 토큰과 같다.
  assert.equal(Object.values(g2.activity).reduce((a, b) => a + b, 0), 588);
});

test('기록을 읽어도 agy 폴더에 -wal·-shm 같은 파일을 만들지 않는다', { skip: noSqlite }, () => {
  const p = join(root, 'conversations', 'wal-1.db');
  const w = new sqlite.DatabaseSync(p);
  w.exec('pragma journal_mode=wal; create table gen_metadata (idx integer primary key, data blob, size integer not null default 0)');
  w.prepare('insert into gen_metadata (idx, data) values (0, ?)').run(generation({ input: 7, output: 3 }));
  w.close();
  const before = readdirSync(join(root, 'conversations')).filter((f) => f.startsWith('wal-1')).sort();
  assert.deepEqual(before, ['wal-1.db'], 'agy 가 닫히면 -wal·-shm 은 지워진다');
  assert.equal(readConversation('wal-1', createBudget()).tokens.total, 10);
  assert.deepEqual(readdirSync(join(root, 'conversations')).filter((f) => f.startsWith('wal-1')).sort(), before);

  // 새 호출을 본 파일에 합쳐 두고, agy 가 남긴 것처럼 빈 -wal 만 둔다. 이때도 -shm 을 만들거나 고치지 않는다.
  const w2 = new sqlite.DatabaseSync(p);
  w2.prepare('insert into gen_metadata (idx, data) values (1, ?)').run(generation({ input: 1, output: 1 }));
  w2.close();
  writeFileSync(`${p}-wal`, '');
  const files = () => readdirSync(join(root, 'conversations')).filter((f) => f.startsWith('wal-1')).sort().map((f) => [f, statSync(join(root, 'conversations', f)).mtimeMs]);
  const ready = files();
  assert.deepEqual(ready.map(([f]) => f), ['wal-1.db', 'wal-1.db-wal']);
  assert.equal(readConversation('wal-1', createBudget()).tokens.total, 12, '본 파일에 합쳐진 새 호출을 읽는다');
  assert.deepEqual(files(), ready, '파일 목록과 수정 시각이 그대로');
});

test('마지막 줄을 해석하지 못하면 건너뛰지 않고 다음 갱신에 다시 읽는다', { skip: noSqlite }, () => {
  makeConversation('torn-1', [{ input: 5, output: 5 }]);
  const db = new sqlite.DatabaseSync(join(root, 'conversations', 'torn-1.db'));
  db.prepare('insert into gen_metadata (idx, data) values (1, ?)').run(Buffer.from([0x0a, 0x7f, 1]));
  db.close();
  assert.equal(readConversation('torn-1', createBudget()).tokens.total, 10, '쓰는 중인 줄은 아직 세지 않는다');
  const db2 = new sqlite.DatabaseSync(join(root, 'conversations', 'torn-1.db'));
  db2.prepare('update gen_metadata set data = ? where idx = 1').run(generation({ input: 1, output: 2 }));
  db2.close();
  assert.equal(readConversation('torn-1', createBudget()).tokens.total, 13, '다 쓰인 뒤에는 그 줄도 센다');
});

test('읽기 한도에 닿으면 멈췄다가 다음 갱신에 이어 읽는다', { skip: noSqlite }, () => {
  makeConversation('u2', Array.from({ length: 70 }, () => ({ input: 1, output: 1 })));
  const b = createBudget(1, Infinity);
  const g = readConversation('u2', b);
  assert.ok(b.exhausted);
  assert.ok(g.tokens.total > 0 && g.tokens.total < 140);
  assert.equal(readConversation('u2', createBudget()).tokens.total, 140);
});

test('steps 한 줄에서 종류, 시각, 사용자 입력, 답변, 도구 호출을 꺼낸다', () => {
  assert.deepEqual(readStep(step(prompt('폴더 옮기는 법', T0 + 5))), { type: STEP.PROMPT, at: T0 + 5, text: '폴더 옮기는 법', tool: null });
  const r = readStep(step(reply(null, ['read_file', { Path: '/a/b/SKILL.md' }])));
  assert.equal(r.text, null, '도구만 부른 답변에는 글이 없다');
  assert.deepEqual(r.tool, { name: 'read_file', what: 'read_file SKILL.md', detail: '/a/b/SKILL.md' });
  assert.equal(readStep(step(reply('**완료**했습니다'))).text, '**완료**했습니다');
  assert.deepEqual(readStep(step(toolStep(['call_mcp_tool', { Arguments: {}, ServerName: 'cms', ToolName: 'whoami' }]))).tool, { name: 'call_mcp_tool', what: 'mcp cms/whoami', detail: 'cms/whoami {"Arguments":{}}' });
  assert.equal(readStep(Buffer.from([0x08, 0x0e, 0x2a, 0x7f, 1])), null, '잘린 줄');
  assert.equal(readStep(null), null);
});

test('agy 도구 호출을 한 줄로 줄인다', () => {
  assert.equal(describeAgyTool('run_command', { CommandLine: 'npm test' }), '$ npm test');
  assert.equal(describeAgyTool('read_file', { Path: '/home/me/x.md', EndLine: 50 }), 'read_file x.md');
  assert.equal(describeAgyTool('search_web', { query: 'agy' }), 'search_web agy');
  assert.equal(describeAgyTool('manage_task', {}), 'manage_task');
});

test('진행 기록: 지시, 답변, 도구 호출을 이어 읽고 지시마다 턴을 만든다', { skip: noSqlite }, () => {
  makeConversation('s1', [{ input: 10, output: 1 }]);
  makeSteps('s1', [prompt('mcp 연결 확인', T0), reply(null, ['read_file', { Path: '/m/whoami.json' }], T0 + 1000), toolStep(['read_file', { Path: '/m/whoami.json' }], 3, T0 + 2000), reply('연결 **정상**', null, T0 + 3000)]);
  const g = readConversation('s1', createBudget());
  assert.equal(g.tokens.total, 11, '토큰도 같은 열기에서 읽는다');
  assert.deepEqual(kinds(g), ['prompt:mcp 연결 확인', 'tool:read_file whoami.json', 'reply:연결 정상']);
  assert.equal(g.events[0].at, T0);
  assert.deepEqual(g.turns, [{ n: 1, at: T0, text: 'mcp 연결 확인' }]);
  assert.equal(g.lastTool, 'read_file whoami.json');

  makeSteps('s1', [prompt('글 올려 줘', T0 + 9000), toolStep(['run_command', { CommandLine: 'ls' }], 3, T0 + 9500)]);
  readConversation('s1', createBudget());
  assert.deepEqual(kinds(g).slice(3), ['prompt:글 올려 줘', 'tool:$ ls'], '새 줄만 더한다');
  assert.equal(g.events.length, 5);
  assert.deepEqual(g.turns.map((t) => [t.n, t.text]), [[1, 'mcp 연결 확인'], [2, '글 올려 줘']]);
});

test('진행 기록: 마지막 단계를 해석하지 못하면 다음 갱신에 다시 읽는다', { skip: noSqlite }, () => {
  makeSteps('s2', [prompt('하나'), { type: STEP.REPLY, raw: Buffer.from([0x08, 0x0f, 0x22, 0x7f, 1]) }]);
  const g = readConversation('s2', createBudget());
  assert.deepEqual(kinds(g), ['prompt:하나'], '쓰는 중인 줄은 아직 넣지 않는다');
  setStep('s2', 1, reply('둘'));
  assert.deepEqual(kinds(readConversation('s2', createBudget())), ['prompt:하나', 'reply:둘'], '다 쓰인 뒤에 한 번만 넣는다');
});

test('진행 기록: 아직 바뀌는 중인 단계는 상태가 끝날 때 넣고, 그 뒤 단계를 두 번 넣지 않는다', { skip: noSqlite }, () => {
  const mcp = ['call_mcp_tool', { ServerName: 'cms', ToolName: 'create' }];
  makeSteps('s3', [prompt('올려'), toolStep(mcp, 9), reply('기다리는 중 다른 답')]);
  const g = readConversation('s3', createBudget());
  assert.deepEqual(kinds(g), ['prompt:올려', 'reply:기다리는 중 다른 답']);
  assert.equal(g.open.status, 9);
  assert.equal(waitingFor(g), 'mcp cms/create', '허락을 기다리는 도구 호출');
  setStep('s3', 1, toolStep(mcp, 2));
  readConversation('s3', createBudget());
  assert.equal(waitingFor(g), null, '허락한 뒤에는 실행 중');
  assert.deepEqual(phaseOf(true, { running: true, steps: 3 }, g), { kind: 'write' }, '더 뒤의 끝난 답변이 지금 하는 일');
  assert.equal(phaseText(phaseOf(true, { running: true, steps: 3 }, g)), '답변 작성 중');
  setStep('s3', 1, toolStep(mcp, 3));
  readConversation('s3', createBudget());
  assert.deepEqual(kinds(g), ['prompt:올려', 'reply:기다리는 중 다른 답', 'tool:mcp cms/create']);
  assert.equal(g.open, null);
  makeSteps('s3', [reply('끝')]);
  assert.deepEqual(kinds(readConversation('s3', createBudget())).slice(3), ['reply:끝']);
});

test('진행 기록: 앞의 명령이 도는 동안 뒤 단계가 허락을 기다리면 응답 대기다', { skip: noSqlite }, () => {
  const mcp = ['call_mcp_tool', { ServerName: 's', ToolName: 'del' }];
  makeSteps('s5', [toolStep(['run_command', { CommandLine: 'npm run dev' }], 2, T0), reply('x', null, T0 + 1000), toolStep(mcp, 9, T0 + 2000)]);
  const g = readConversation('s5', createBudget());
  assert.equal(waitingFor(g), 'mcp s/del');
  assert.equal(phaseText(phaseOf(true, { running: true, steps: 3 }, g)), '응답 대기 · mcp s/del');
  setStep('s5', 2, toolStep(mcp, 2, T0 + 2000));
  readConversation('s5', createBudget());
  assert.equal(waitingFor(g), null);
  assert.equal(phaseText(phaseOf(true, { running: true, steps: 3 }, g)), '도구 실행 · mcp s/del', '가장 뒤의 바뀌는 중인 단계');
});

test('진행 기록: 내용이 아직 빈 채로 바뀌는 중인 단계도 다 쓰인 뒤에 넣고, 시각 순서로 둔다', { skip: noSqlite }, () => {
  makeSteps('s6', [{ type: STEP.TOOL, status: 1, raw: Buffer.alloc(0) }, reply('나중 답', null, T0 + 5000)]);
  const g = readConversation('s6', createBudget());
  assert.deepEqual(kinds(g), ['reply:나중 답']);
  setStep('s6', 0, toolStep(['run_command', { CommandLine: 'echo hi' }], 3, T0));
  readConversation('s6', createBudget());
  assert.deepEqual(kinds(g), ['tool:$ echo hi', 'reply:나중 답']);
});

test('허락 대기를 본 뒤 -wal 이 바뀌면 agy 가 다시 쓰는 것이라 대기로 치지 않는다', { skip: noSqlite }, () => {
  const p = join(root, 'conversations', 's7.db');
  makeSteps('s7', [prompt('지워'), toolStep(['run_command', { CommandLine: 'rm x' }], 9)]);
  const g = readConversation('s7', createBudget());
  assert.equal(waitingFor(g), '$ rm x');
  assert.equal(g.wait.detail, 'rm x', '요청 내용은 $ 없는 실제 명령');
  writeFileSync(`${p}-wal`, '');
  readConversation('s7', createBudget());
  assert.equal(waitingFor(g), null, '-wal 이 생겼다');
  rmSync(`${p}-wal`);

  // 본 파일이 바뀌었는데 여전히 9 면 그때의 -wal 을 다시 기준으로 삼는다.
  makeSteps('s7', [reply('뒤 답')]);
  readConversation('s7', createBudget());
  assert.equal(waitingFor(g), '$ rm x', '본 파일이 아직 대기를 보인다');
  readConversation('s7', createBudget());
  assert.equal(waitingFor(g), '$ rm x', '-wal 이 그대로면 계속 대기');
  writeFileSync(`${p}-wal`, 'x'.repeat(100));
  readConversation('s7', createBudget());
  assert.equal(waitingFor(g), null, '-wal 이 커졌다');
  assert.equal(phaseOf(true, { running: true, steps: 3 }, g).kind, 'write', '바쁜 것으로 보인다');
  rmSync(`${p}-wal`);
});

test('토큰 마지막 줄이 쓰는 중이고 진행 기록이 읽기 한도에 닿아도 한도에 닿았다고 알린다', { skip: noSqlite }, () => {
  makeConversation('s8', [{ input: 1, output: 1 }]);
  const db = new sqlite.DatabaseSync(join(root, 'conversations', 's8.db'));
  db.prepare('insert into gen_metadata (idx, data) values (1, ?)').run(Buffer.from([0x0a, 0x7f, 1]));
  db.close();
  makeSteps('s8', Array.from({ length: 70 }, () => prompt('p')));
  const b = createBudget(1, Infinity);
  readConversation('s8', b);
  assert.ok(b.exhausted);
});

test('진행 기록: 읽기 한도에 닿으면 멈췄다가 빠짐없이 이어 읽는다', { skip: noSqlite }, () => {
  makeSteps('s4', Array.from({ length: 70 }, (_, i) => toolStep(['run_command', { CommandLine: `echo ${i}` }])));
  const b = createBudget(1, Infinity);
  const g = readConversation('s4', b);
  assert.ok(b.exhausted);
  assert.ok(g.events.length < 40);
  readConversation('s4', createBudget());
  assert.deepEqual(g.events.map((e) => e.text), Array.from({ length: 40 }, (_, i) => `$ echo ${i + 30}`), '최근 40개만 남긴다');
});

test('실행 중 단계: 마지막 단계로 지금 할 일을 보인다', () => {
  const r = { running: true, steps: 7 };
  const ph = (g) => phaseText(phaseOf(true, r, { open: null, last: null, ...g }));
  assert.equal(ph({}), '작업 중 · 7단계', '단계를 읽지 못했으면 단계 수');
  assert.equal(ph({ last: { type: STEP.PROMPT } }), '생각 중');
  assert.equal(ph({ last: { type: STEP.TOOL, tool: { what: 'read_file a' } } }), '생각 중', '끝난 도구 호출 뒤에는 결과를 읽는다');
  assert.equal(ph({ last: { type: STEP.REPLY, tool: { what: '$ ls' } } }), '도구 실행 · $ ls', '답변이 낸 도구를 실행할 차례');
  assert.equal(ph({ last: { type: STEP.REPLY, tool: null } }), '답변 작성 중');
  assert.equal(ph({ open: { type: STEP.REPLY, status: 8 } }), '답변 작성 중');
  assert.equal(phaseText(phaseOf(true, r, { open: null, last: { type: STEP.PROMPT } }, 2)), '생각 중 · 에이전트 2개 실행 중');
  assert.deepEqual(phaseOf(true, { running: false }, { open: null, last: null }), { kind: 'idle' });
  assert.deepEqual(phaseOf(true, r, { open: { type: STEP.TOOL, status: 9 }, wait: { what: '$ rm x' } }), { kind: 'waiting', args: { what: '$ rm x' } });
  assert.equal(phaseText(phaseOf(true, r, { open: { type: STEP.TOOL, status: 9 }, wait: { what: '$ rm x' } })), '응답 대기 · $ rm x');
  assert.equal(phaseText(phaseOf(false, r, { open: { type: STEP.TOOL, status: 9 }, wait: { what: '$ rm x' } })), '종료');
  assert.equal(ph({ open: { type: STEP.TOOL, idx: 1, tool: { what: 'npm run dev' } }, last: { type: STEP.REPLY, idx: 2, tool: { what: '$ ls' } } }), '도구 실행 · $ ls', '더 뒤의 단계가 지금 하는 일');
});

test('실행 중인 agy 를 대화와 짝지어 Gemini 세션으로 보인다', { skip: noSqlite || (!canListProcesses() && '프로세스 목록 미지원') || (process.platform !== 'linux' && '/proc 필요') }, async () => {
  const now = Date.now();
  makeConversation('live-1', [{ input: 500, output: 50, cacheRead: 1000 }]);
  makeConversation('kid-1', [{ input: 10, output: 5 }]);
  makeConversation('old-1', [{ input: 1, output: 1 }]);
  makeSteps('old-1', [prompt('지난 지시'), reply('지난 답')]);
  // 11월 가격(2026-12-01 전)으로 고정한다.
  pinTime('live-1', T0);
  pinTime('kid-1', T0);
  makeSummaries([
    { id: 'live-1', title: 'agy 작업', steps: 12, modified: ts(now - 1000), ws: ['file:///work/demo'], status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'kid-1', title: '하위 작업', modified: ts(now - 500), ws: ['file:///work/demo'], agent: 'article_writer', parent: 'live-1', status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'old-1', title: '지난 대화', modified: ts(now - 3600_000), ws: ['file:///work/old'] },
    { id: 'orphan-1', title: '부모 없는 하위', modified: ts(now - 7200_000), ws: ['file:///work/old'], agent: 'article_writer', parent: 'gone' },
  ]);
  const lock = join(root, 'presence', 'live-1.lock');
  writeFileSync(lock, '');
  // 이름이 agy 인 프로세스가 presence lock 을 열어 둔다.
  const script = `require('fs').openSync(${JSON.stringify(lock)}, 'r'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', script], { argv0: 'agy', stdio: 'ignore' });
  try {
    let s;
    for (let i = 0; i < 40 && !s; i++) {
      await sleep(100);
      s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'live-1');
    }
    assert.ok(s, 'agy 세션을 찾는다');
    assert.equal(s.tool, 'gemini');
    assert.equal(s.pid, child.pid);
    assert.equal(s.name, 'agy 작업');
    assert.equal(s.cwd, '/work/demo');
    assert.equal(s.status, 'busy');
    assert.equal(phaseText(s.phase), '작업 중 · 12단계 · 에이전트 1개 실행 중');
    assert.equal(s.model, 'gemini-4-argon');
    assert.equal(s.tokens.total, 1550 + 15);
    assert.equal(s.tokens.sub, 15);
    // 단계가 없어 기록 파일의 수정 시각(T0, 11월) 가격으로 센다. gemini-4-argon 은 2026-12-01 부터 두 배다.
    const k = 1;
    assert.equal(Math.round(s.cost * 1e8), Math.round((500 * 2 + 50 * 10 + 1000 * 0.1 + 10 * 2 + 5 * 10) * k * 100), '메인 + 서브에이전트');
    assert.equal(Math.round(s.costNoCache * 1e8), Math.round((500 * 2 + 50 * 10 + 10 * 2 + 5 * 10) * k * 100));
    assert.equal(s.costUnknown, false);
    assert.equal(Math.round(s.members[0].cost * 1e8), (10 * 2 + 5 * 10) * k * 100, '서브에이전트도 자기 비용');
    assert.equal(s.context.window, 1_048_576);
    assert.deepEqual(s.members.map((m) => [m.name, m.task, m.status, m.tokens]), [['article_writer', '하위 작업', 'busy', 15]]);

    assert.deepEqual(s.events, [], '진행 기록(steps)이 없는 대화');
    // 허락을 기다리는 도구 호출이 생기면 응답 대기로 보인다.
    makeSteps('live-1', [prompt('글 올려 줘', now - 900), toolStep(['call_mcp_tool', { ServerName: 'cms', ToolName: 'create' }], 9, now - 800)]);
    const w = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'live-1');
    assert.equal(w.status, 'waiting');
    assert.equal(w.waitingFor, 'mcp cms/create');
    assert.equal(phaseText(w.phase), '응답 대기 · mcp cms/create · 에이전트 1개 실행 중');
    assert.deepEqual(kinds(w), ['prompt:글 올려 줘']);
    assert.deepEqual(w.turns.map((t) => t.text), ['글 올려 줘']);

    const all = collectAgy({ showEnded: true, budget: createBudget() });
    const old = all.find((x) => x.id === 'old-1');
    assert.equal(old?.status, 'ended', '--all 이면 24시간 안의 지난 대화도 보인다');
    assert.deepEqual(kinds(old), ['prompt:지난 지시', 'reply:지난 답']);
    assert.equal(old.now, '지난 답');
    assert.equal(all.filter((x) => x.id === 'kid-1').length, 0, '서브에이전트는 따로 세지 않는다');
    assert.equal(all.find((x) => x.id === 'orphan-1')?.status, 'ended', '부모가 목록에 없는 서브에이전트는 혼자 보인다');
  } finally {
    child.kill();
  }
});

test('끝난 서브에이전트는 6초 동안만 행으로 보이고, 합계에는 모두 남는다', { skip: noSqlite || (!canListProcesses() && '프로세스 목록 미지원') || (process.platform !== 'linux' && '/proc 필요') }, async () => {
  const now = Date.now();
  makeConversation('fade-1', [{ input: 100, output: 10 }]);
  makeConversation('fade-run', [{ input: 1, output: 1 }]);
  makeConversation('fade-new', [{ input: 2, output: 2 }]);
  makeConversation('fade-old', [{ input: 4, output: 4 }]);
  // 12월 가격(2026-12-01 부터 두 배)으로 고정한다.
  for (const id of ['fade-1', 'fade-run', 'fade-new', 'fade-old']) pinTime(id, Date.UTC(2026, 11, 2));
  makeSummaries([
    { id: 'fade-1', title: '부모', modified: ts(now - 2000), ws: ['file:///work/fade'], status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'fade-run', title: '실행 중', modified: ts(now - 90_000), agent: 'writer', parent: 'fade-1', status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'fade-new', title: '방금 끝남', modified: ts(now - 1000), agent: 'writer', parent: 'fade-1' },
    { id: 'fade-old', title: '오래전 끝남', modified: ts(now - 60_000), agent: 'writer', parent: 'fade-1' },
  ]);
  const lock = join(root, 'presence', 'fade-1.lock');
  writeFileSync(lock, '');
  const script = `require('fs').openSync(${JSON.stringify(lock)}, 'r'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', script], { argv0: 'agy', stdio: 'ignore' });
  try {
    let s;
    for (let i = 0; i < 40 && !s; i++) {
      await sleep(100);
      s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'fade-1');
    }
    assert.ok(s, 'agy 세션을 찾는다');
    assert.deepEqual(s.members.map((m) => [m.task, m.status]), [['실행 중', 'busy'], ['방금 끝남', 'done']], '실행 중 + 6초 안에 끝난 것만, 시각 순서');
    assert.equal(s.tokens.subCount, 3);
    assert.equal(s.tokens.sub, 2 + 4 + 8);
    assert.equal(s.tokens.total, 110 + 2 + 4 + 8);
    const k = 2;
    assert.equal(Math.round(s.cost * 1e8), Math.round((100 * 2 + 10 * 10 + 7 * (2 + 10)) * k * 100), '숨긴 서브에이전트 비용도 더한다');
    assert.equal(phaseText(s.phase), '작업 중 · 1단계 · 에이전트 1개 실행 중');
  } finally {
    child.kill();
  }
});

test('서브에이전트 허락 대기: 끝난 서브·죽은 부모는 무시하고, 부모와 같은 -wal 규칙을 쓴다', { skip: noSqlite }, () => {
  const p = join(root, 'conversations', 'sw-1.db');
  makeSteps('sw-1', [prompt('지워'), toolStep(['run_command', { CommandLine: 'rm y' }], 9)]);
  const g = readConversation('sw-1', createBudget());
  assert.equal(subWait(true, { running: true }, g), '$ rm y');
  assert.equal(subWait(true, { running: false }, g), null, '끝난 서브에이전트의 9 는 무시');
  assert.equal(subWait(false, { running: true }, g), null, '부모가 끝났으면 무시');
  writeFileSync(`${p}-wal`, 'x');
  readConversation('sw-1', createBudget());
  assert.equal(subWait(true, { running: true }, g), null, '-wal 이 바뀌면 이미 답한 것');
  rmSync(`${p}-wal`);
  // 부모가 기다리지 않을 때 서브 대기 문구로 응답 대기가 된다.
  assert.equal(phaseText(phaseOf(true, { running: true, steps: 2 }, { wait: null, open: null, last: null }, 1, 'writer: $ rm y')), '응답 대기 · writer: $ rm y · 에이전트 1개 실행 중');
});

test('서브에이전트가 허락을 기다리면 부모 행도 응답 대기가 되고, 부모 대기가 먼저다', { skip: noSqlite || (!canListProcesses() && '프로세스 목록 미지원') || (process.platform !== 'linux' && '/proc 필요') }, async () => {
  const now = Date.now();
  makeConversation('pw-1', [{ input: 10, output: 1 }]);
  makeSteps('pw-1', [prompt('글 써 줘', now - 5000)]);
  makeSteps('pw-a', [prompt('하위', now - 4000), toolStep(['call_mcp_tool', { ServerName: 'cms', ToolName: 'create' }], 9, now - 3000)]);
  makeSteps('pw-b', [prompt('하위 2', now - 4000), toolStep(['run_command', { CommandLine: 'rm z' }], 9, now - 2000)]);
  makeSteps('pw-done', [prompt('끝난 하위', now - 4000), toolStep(['run_command', { CommandLine: 'rm old' }], 9, now - 3500)]);
  makeSummaries([
    { id: 'pw-1', title: '부모', modified: ts(now - 1000), ws: ['file:///work/pw'], status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'pw-a', title: '먼저 기다림', modified: ts(now - 3000), agent: 'writer', parent: 'pw-1', status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'pw-b', title: '나중 기다림', modified: ts(now - 2000), agent: 'checker', parent: 'pw-1', busy: true },
    { id: 'pw-done', title: '끝남', modified: ts(now - 500), agent: 'old', parent: 'pw-1' },
  ]);
  const lock = join(root, 'presence', 'pw-1.lock');
  writeFileSync(lock, '');
  const script = `require('fs').openSync(${JSON.stringify(lock)}, 'r'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', script], { argv0: 'agy', stdio: 'ignore' });
  try {
    let s;
    for (let i = 0; i < 40 && !s; i++) {
      await sleep(100);
      s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'pw-1');
    }
    assert.ok(s, 'agy 세션을 찾는다');
    assert.equal(s.status, 'waiting');
    assert.equal(s.waitingFor, 'writer: mcp cms/create', '가장 오래 기다린 서브에이전트');
    assert.equal(s.waitDetail, 'cms/create');
    assert.equal(s.waitSince, Date.parse(ts(now - 3000)));
    assert.equal(phaseText(s.phase), '응답 대기 · writer: mcp cms/create · 에이전트 2개 실행 중');
    assert.deepEqual(s.members.map((m) => [m.task, m.status, m.phase.args?.what ?? null]), [
      ['먼저 기다림', 'waiting', 'mcp cms/create'],
      ['나중 기다림', 'waiting', '$ rm z'],
      ['끝남', 'done', null],
    ], '끝난 서브에이전트의 9 는 대기가 아니다');

    // -wal 이 바뀐 서브에이전트는 이미 답한 것이라 다음 서브에이전트로 넘어간다.
    const pa = join(root, 'conversations', 'pw-a.db');
    writeFileSync(`${pa}-wal`, 'x');
    s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'pw-1');
    assert.equal(s.waitingFor, 'checker: $ rm z');
    assert.equal(s.members[0].status, 'busy');
    rmSync(`${pa}-wal`);

    // 부모와 서브가 함께 기다리면 부모 것을 보인다.
    makeSteps('pw-1', [toolStep(['run_command', { CommandLine: 'ls' }], 9, now - 100)]);
    s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'pw-1');
    assert.equal(s.waitingFor, '$ ls');
    assert.equal(s.waitDetail, 'ls');
    assert.equal(s.waitSince, Date.parse(ts(now - 1000)));
    assert.equal(s.members.find((m) => m.task === '나중 기다림').status, 'waiting', '서브 행은 자기 대기를 그대로 보인다');
  } finally {
    child.kill();
  }
});

test('허락을 기다리는 서브에이전트와 그 부모 아래 팀원은 오래 조용해도 멈춘 듯이 아니다 (#233)', { skip: noSqlite || (!canListProcesses() && '프로세스 목록 미지원') || (process.platform !== 'linux' && '/proc 필요') }, async () => {
  const { toJson } = await import('../src/json.mjs');
  const now = Date.now();
  const old = now - 5 * 60_000;
  makeConversation('st-1', [{ input: 10, output: 1 }]);
  makeSteps('st-1', [prompt('글 써 줘', old - 5000)]);
  makeSteps('st-a', [prompt('하위', old - 4000), toolStep(['call_mcp_tool', { ServerName: 'cms', ToolName: 'create' }], 9, old)]);
  makeSteps('st-b', [prompt('하위 2', old - 4000), reply('생각 중', null, old)]);
  makeSummaries([
    { id: 'st-1', title: '부모', modified: ts(old), ws: ['file:///work/st'], status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'st-a', title: '허락 대기', modified: ts(old), agent: 'writer', parent: 'st-1', status: 'CASCADE_RUN_STATUS_RUNNING' },
    { id: 'st-b', title: '조용함', modified: ts(old), agent: 'checker', parent: 'st-1', status: 'CASCADE_RUN_STATUS_RUNNING' },
  ]);
  const lock = join(root, 'presence', 'st-1.lock');
  writeFileSync(lock, '');
  const script = `require('fs').openSync(${JSON.stringify(lock)}, 'r'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', script], { argv0: 'agy', stdio: 'ignore' });
  const stalledOf = (s) => Object.fromEntries(toJson({ at: Date.now(), sessions: [s], errors: [] }).sessions[0].members.map((m) => [m.task, m.stalled]));
  try {
    let s;
    for (let i = 0; i < 40 && !s; i++) {
      await sleep(100);
      s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'st-1');
    }
    assert.ok(s, 'agy 세션을 찾는다');
    assert.equal(s.status, 'waiting');
    assert.equal(s.members.find((m) => m.task === '허락 대기').status, 'waiting');
    assert.deepEqual(stalledOf(s), { '허락 대기': false, '조용함': false }, '부모가 응답 대기면 둘 다 멈춘 듯이 아니다');

    // 허락에 답하면(-wal 이 바뀌면) 부모는 다시 작업 중: 조용한 팀원은 3분 기준으로 멈춘 듯,
    // MCP 도구가 도는 팀원은 오래 걸리는 단계라 10분 기준이므로 아직 아니다.
    const pa = join(root, 'conversations', 'st-a.db');
    writeFileSync(`${pa}-wal`, 'x');
    s = collectAgy({ showEnded: false, budget: createBudget() }).find((x) => x.id === 'st-1');
    assert.equal(s.status, 'busy');
    assert.equal(s.members.find((m) => m.task === '허락 대기').longStep, true);
    assert.deepEqual(stalledOf(s), { '허락 대기': false, '조용함': true });
    rmSync(`${pa}-wal`);
  } finally {
    child.kill();
  }
});

test('비용은 호출 직전 단계의 시각에 쓰던 가격으로 센다', { skip: noSqlite }, () => {
  const dec = Date.UTC(2026, 11, 1, 0, 0, 5);
  makeSteps('cost-1', [prompt('a', T0), reply('b', null, T0 + 1000), prompt('c', dec)]);
  makeConversation('cost-1', [
    { model: 'gemini-4-argon', input: 1_000_000, output: 100_000, cacheRead: 2_000_000, step: 0 },
    { model: 'gemini-4-argon', input: 1_000_000, output: 100_000, cacheRead: 2_000_000, step: 2 },
  ]);
  const g = readConversation('cost-1', createBudget());
  assert.equal(Math.round(g.cost * 1e4) / 1e4, 9.6, '11월 가격(3.2) + 12월 가격(6.4)');
  assert.equal(Math.round(g.costNoCache * 1e4) / 1e4, 3 + 6);
  assert.equal(g.costUnknown, false);
});

test('가격표에 없는 모델이 섞이면 아는 모델만 더하고 costUnknown 으로 알린다', { skip: noSqlite }, () => {
  makeSteps('cost-2', [prompt('a', T0)]);
  makeConversation('cost-2', [
    { model: 'gemini-3.8-flash', input: 1_000_000, step: 0 },
    { model: 'gemini-3.5-flash', input: 1_000_000, output: 5, step: 0 },
  ]);
  const g = readConversation('cost-2', createBudget());
  assert.equal(g.cost, 0.75, '아는 모델만 더한다');
  assert.equal(g.costUnknown, true);
  makeConversation('cost-3', [{ model: 'gemini-3-flash-preview', input: 10 }]);
  const u = readConversation('cost-3', createBudget());
  assert.deepEqual([u.cost, u.costUnknown], [0, true]);
});

test('날짜별 사용량 장부에 agy 호출을 호출 날짜로 더한다 (Claude 와 함께)', { skip: noSqlite }, () => {
  agyLedger.reset();
  const base = collectLedger({ budget: createBudget() });
  const now = Date.now();
  const yesterday = now - 86400_000;
  makeSteps('book-1', [prompt('a', yesterday), reply('b', null, now)]);
  makeConversation('book-1', [
    { model: 'gemini-3.5-flash-lite', input: 1_000_000, output: 0, cacheRead: 1_000_000, step: 0 },
    { model: 'gemini-3.5-flash-lite', input: 0, output: 1_000_000, step: 1 },
    { model: 'gemini-3-flash-preview', input: 7, step: 1 },
  ]);
  agyLedger.reset();
  const r = collectLedger({ budget: createBudget(), now });
  assert.equal(r.today.tokens - base.today.tokens, 1_000_007);
  assert.equal(Math.round((r.today.cost - base.today.cost) * 1e4) / 1e4, 2.5);
  assert.equal(r.today.unknown, true, '가격표에 없는 모델이 섞인 날');
  assert.equal(Math.round((r.week.cost - base.week.cost) * 1e4) / 1e4, 0.3 + 0.03 + 2.5);
  assert.equal(Math.round((r.week.costNoCache - base.week.costNoCache) * 1e4) / 1e4, 0.3 + 2.5);
  assert.equal(r.loading, null);
  assert.equal(Math.round((r.lastHour.cost - base.lastHour.cost) * 1e4) / 1e4, 2.5, '최근 1시간에는 오늘 호출만');
  assert.equal(r.lastHour.unknown, true);

  // 캐시에서 이어 읽어 같은 호출을 두 번 세지 않는다.
  flushCache();
  agyLedger.reset();
  makeConversation('book-1', [{ model: 'gemini-3.5-flash-lite', input: 1_000_000, step: 1 }]);
  const again = collectAgyLedger({ budget: createBudget() });
  const day = again.days.map((d) => d[dayKey(now)]?.tokens ?? 0);
  assert.ok(day.includes(2_000_007), '새 호출만 더한다');
  // 그날 첫·마지막 호출 시각 (세션 리포트의 시작·끝, #215).
  const book = again.days.find((d) => d[dayKey(now)]?.tokens === 2_000_007)[dayKey(now)];
  assert.ok(Number.isFinite(book.a) && Number.isFinite(book.z) && book.a <= book.z, JSON.stringify(book));
  assert.equal(dayKey(book.a), dayKey(now));
  // 다시 시작해도 5분 칸이 캐시에서 돌아와, 새 호출(입력 1M, $0.30)만 더해진다.
  const costs = again.slots.map((s) => Math.round(lastHourOf([s], now).cost * 1e4) / 1e4);
  assert.ok(costs.includes(2.8), `대화별 최근 1시간 ${costs}`);
});

test('장부: 2026-12-01 UTC 0시 양쪽의 agy 호출은 각자 그 시각의 가격으로 더한다', { skip: noSqlite }, () => {
  const now = Date.UTC(2026, 11, 1, 12);
  const edge = Date.UTC(2026, 11, 1);
  agyLedger.reset();
  const base = collectLedger({ budget: createBudget(), now });
  makeSteps('edge-1', [prompt('a', edge - 1000), reply('b', null, edge + 1000)]);
  makeConversation('edge-1', [
    { model: 'gemini-4-argon', input: 1_000_000, cacheRead: 1_000_000, step: 0 },
    { model: 'gemini-4-argon', input: 1_000_000, cacheRead: 1_000_000, step: 1 },
  ]);
  agyLedger.reset();
  const r = collectLedger({ budget: createBudget(), now });
  // 11월 단가(입력 2, 캐시 0.1) + 12월 단가(입력 4, 캐시 0.2).
  assert.equal(Math.round((r.week.cost - base.week.cost) * 1e4) / 1e4, 6.3);
  assert.equal(Math.round((r.week.costNoCache - base.week.costNoCache) * 1e4) / 1e4, 2 + 4);
  assert.equal(r.week.tokens - base.week.tokens, 4_000_000);
});

// #164: 캐시에서 불러온 agy 장부의 갱신이 실패하면(열지 못함, 읽는 중 바뀜) 마지막으로 다 읽은 날부터를 '빠졌을 수 있음' 으로 알린다.
// 같은 파일이 그대로면 다시 열지 않고, 바뀌면 다시 시도한다. 그 범위 밖 날(그제까지)은 그대로 보관함에 접힌다.
test('agy 기록 갱신이 영구히 실패해도: 실패 sig 는 다시 열지 않고, 실패 범위 밖의 날은 접는다', { skip: noSqlite }, () => {
  makeConversation('stale-1', [{ model: 'gemini-3.5-flash-lite', input: 1000, step: 0 }]);
  agyLedger.reset();
  collectAgyLedger({ budget: createBudget() });
  flushCache();
  agyLedger.reset();
  // 캐시에서 다 읽었다고 불러온 뒤, 기록을 sqlite 가 아닌 내용으로 바꿔 다음 갱신이 실패하게 한다.
  const path = join(root, 'conversations', 'stale-1.db');
  writeFileSync(path, 'not a database '.repeat(100));
  const r = collectAgyLedger({ budget: createBudget() });
  const i = r.paths.indexOf(path);
  assert.equal(r.stale[i], dayKey(Date.now()), '마지막으로 다 읽은 날(오늘)부터 빠졌을 수 있다');
  assert.equal(r.pending, 0, '처음 읽기는 끝난 기록이라 집계 중 진행률에는 들어가지 않는다');
  // 파일이 그대로면 다시 열지 않는다.
  const opened = agyLedger.opens();
  collectAgyLedger({ budget: createBudget() });
  collectAgyLedger({ budget: createBudget() });
  assert.equal(agyLedger.opens(), opened);
  // 실패 범위(오늘~)는 접는 범위(~그제) 밖이라 접기는 막히지 않는다.
  const archive = join(root, 'cache', 'aitop', 'monthly.json');
  rmSync(archive, { force: true });
  ledgerTest.resetFold();
  collectLedger({ budget: createBudget() });
  assert.ok(existsSync(archive), '접는다');
  // 파일이 바뀌면 다시 시도한다.
  writeFileSync(path, 'still not a database '.repeat(100));
  collectAgyLedger({ budget: createBudget() });
  assert.equal(agyLedger.opens(), opened + 1);
  rmSync(path);
  agyLedger.reset();
});

test('agy 장부의 시작(a): 예전 캐시에서 온 날(a 없음)에는 채우지 않고, 끝(z)은 갱신한다. 새 날은 둘 다 (#215)', { skip: noSqlite }, async () => {
  const { AgyBook } = await import('../src/sources/agy-ledger.mjs');
  const now = Date.now();
  const t1 = now - 60 * 60_000;
  const t2 = now - 30 * 60_000;
  const t3 = now - 10 * 60_000;
  const k = dayKey(now);
  makeSteps('az-old', [prompt('a', t1), reply('b', null, t2), reply('c', null, t3)]);
  makeConversation('az-old', [{ model: 'gemini-3.5-flash-lite', input: 100, step: 0 }]);
  const path = join(root, 'conversations', 'az-old.db');
  const book = new AgyBook(path);
  book.update(createBudget());
  assert.deepEqual([book.days[k].a, book.days[k].z], [t1, t1], '새 날은 시작·끝을 채운다');
  // 예전 캐시(agy-ledger2, a·z 없음)에서 불러온 날을 흉내 낸다.
  delete book.days[k].a;
  delete book.days[k].z;
  makeConversation('az-old', [{ model: 'gemini-3.5-flash-lite', input: 100, step: 2 }]);
  book.update(createBudget());
  assert.equal(book.days[k].tokens, 200);
  assert.equal(book.days[k].a, undefined, '첫 호출을 모르는 날의 시작은 비워 둔다');
  assert.equal(book.days[k].z, t3, '끝은 마지막 호출');
  rmSync(path);
  agyLedger.reset();
});

test('서브에이전트 경과 시간의 기준: 읽은 단계 가운데 가장 이른 만든 시각 (#233)', { skip: noSqlite }, () => {
  makeSteps('first-at', [prompt('나중 단계', T0 + 5000), reply('먼저 만든 단계', null, T0 + 1000), toolStep(['run_command', { CommandLine: 'ls' }], 3, T0 + 7000)]);
  assert.equal(readConversation('first-at', createBudget()).firstAt, T0 + 1000);
});

// ---- swarm 워커 묶기 (#334) ----
// 워커가 실제로 어느 열을 채우는지는 확인하지 못했다. 부모 id 가 있으면 부모를, 없으면 group_id 를 따른다.
const swarmTops = () => collectAgy({ showEnded: true, budget: createBudget() }).filter((s) => s.id.startsWith('sw'));
const swarmCase = (rows) => {
  for (const r of rows) makeConversation(r.id, [{ input: r.tokens ?? 1, output: 0 }]);
  makeSummaries(rows.map(({ tokens, ...r }) => ({ ws: ['file:///work/swarm'], ...r })));
};

test('swarm: 부모 id 가 있는 워커는 지금처럼 부모 아래 붙는다 (#334)', { skip: noSqlite }, () => {
  const now = Date.now();
  swarmCase([
    { id: 'swp-coord', title: '조정자', modified: ts(now - 5000), tokens: 100, group: 'swp-g' },
    { id: 'swp-fix-1', modified: ts(now - 4000), agent: 'fix-1', parent: 'swp-coord', tokens: 10, group: 'swp-g' },
    { id: 'swp-fix-2', modified: ts(now - 3000), agent: 'fix-2', parent: 'swp-coord', tokens: 20, group: 'swp-g' },
  ]);
  const out = swarmTops();
  assert.deepEqual(out.map((s) => s.id), ['swp-coord']);
  assert.equal(out[0].tokens.subCount, 2);
  assert.equal(out[0].tokens.sub, 30);
  assert.equal(out[0].tokens.total, 130);
});

test('swarm: 부모 id 없이 group_id 가 조정자 id 와 같은 줄은 조정자 아래로 모이고, 합계는 한 번씩만 센다 (#334)', { skip: noSqlite }, () => {
  const now = Date.now();
  // 조정자 대화의 id 가 group_id 다. 워커가 더 일찍 끝나도 조정자가 대표다.
  swarmCase([
    { id: 'swg-coord', title: '조정자', modified: ts(now - 1000), tokens: 100, group: 'swg-coord' },
    { id: 'swg-fix-1', modified: ts(now - 9000), agent: 'fix-1', tokens: 1, group: 'swg-coord' },
    { id: 'swg-fix-2', modified: ts(now - 8000), agent: 'fix-2', tokens: 2, group: 'swg-coord' },
    { id: 'swg-verifier', modified: ts(now - 7000), agent: 'verifier', tokens: 4, group: 'swg-coord' },
    { id: 'swg-other', title: '다른 대화', modified: ts(now - 6000), tokens: 1000 },
  ]);
  let out = swarmTops();
  assert.deepEqual(out.map((s) => s.id).sort(), ['swg-coord', 'swg-other']);
  const c = out.find((s) => s.id === 'swg-coord');
  assert.equal(c.tokens.subCount, 3);
  assert.equal(c.tokens.sub, 7);
  assert.equal(c.tokens.total, 107);
  assert.equal(out.find((s) => s.id === 'swg-other').tokens.subCount, 0);

  // 조정자 줄의 group_id 가 비어 있어도, 이름·시각과 상관없이 id 가 group_id 와 같은 줄이 대표다.
  swarmCase([
    { id: 'swg-a', modified: ts(now - 9000), tokens: 1, group: 'swg-b' },
    { id: 'swg-b', modified: ts(now - 1000), agent: 'monitor', tokens: 2, group: '' },
  ]);
  out = swarmTops();
  assert.deepEqual(out.map((s) => s.id), ['swg-b']);
  assert.equal(out[0].tokens.subCount, 1);
  assert.equal(out[0].tokens.total, 3);
});

test('swarm: id 가 group_id 와 같은 줄이 없으면 group_id 를 같이 써도 모두 최상위로 남는다 (#334)', { skip: noSqlite }, () => {
  const now = Date.now();
  // group_id 의 뜻이 확인되지 않았으므로(작업 폴더 같은 다른 뜻일 수 있다) 조정자 없이는 접지 않는다.
  swarmCase([
    { id: 'swn-1', title: '대화 1', modified: ts(now - 3000), tokens: 1, group: 'swn-g' },
    { id: 'swn-2', title: '대화 2', modified: ts(now - 2000), agent: 'fix-1', tokens: 2, group: 'swn-g' },
    { id: 'swn-3', title: '대화 3', modified: ts(now - 1000), agent: 'fix-2', tokens: 4, group: 'swn-g' },
  ]);
  const out = swarmTops();
  assert.deepEqual(out.map((s) => s.id).sort(), ['swn-1', 'swn-2', 'swn-3']);
  assert.ok(out.every((s) => s.tokens.subCount === 0));
});

test('swarm: group_id 열이 없는 예전 기록도 목록을 읽는다 (#334)', { skip: noSqlite }, () => {
  const now = Date.now();
  // group 이 없는 줄만 주면 fixture 가 group_id 열 없이 만든다.
  swarmCase([
    { id: 'swo-1', title: '예전 1', modified: ts(now - 2000) },
    { id: 'swo-kid', modified: ts(now - 1500), agent: 'writer', parent: 'swo-1' },
    { id: 'swo-2', title: '예전 2', modified: ts(now - 1000) },
  ]);
  const out = swarmTops();
  assert.deepEqual(out.map((s) => s.id).sort(), ['swo-1', 'swo-2']);
  assert.equal(out.find((s) => s.id === 'swo-1').tokens.subCount, 1);
});

test('swarm: 부모 id 와 group_id 가 어긋나면 부모가 이긴다 (#334)', { skip: noSqlite }, () => {
  const now = Date.now();
  swarmCase([
    { id: 'swd-coord', title: '조정자', modified: ts(now - 5000), tokens: 100, group: 'swd-coord' },
    { id: 'swd-fix-1', modified: ts(now - 4000), agent: 'fix-1', tokens: 1, group: 'swd-coord' },
    { id: 'swd-other', title: '다른 부모', modified: ts(now - 3000), tokens: 1000 },
    // group 은 swd-coord 지만 부모는 swd-other 다.
    { id: 'swd-stray', modified: ts(now - 2000), agent: 'fix-2', parent: 'swd-other', tokens: 10, group: 'swd-coord' },
  ]);
  const out = swarmTops();
  assert.deepEqual(out.map((s) => s.id).sort(), ['swd-coord', 'swd-other']);
  assert.equal(out.find((s) => s.id === 'swd-coord').tokens.subCount, 1);
  assert.equal(out.find((s) => s.id === 'swd-coord').tokens.total, 101);
  assert.equal(out.find((s) => s.id === 'swd-other').tokens.subCount, 1);
  assert.equal(out.find((s) => s.id === 'swd-other').tokens.total, 1010);
});

test('swarm: group_id 를 같이 쓰는 줄이 없으면 혼자 최상위로 남는다 (#334)', { skip: noSqlite }, () => {
  const now = Date.now();
  swarmCase([
    { id: 'swl-1', title: '혼자', modified: ts(now - 2000), agent: 'fix-1', tokens: 5, group: 'swl-nobody' },
    { id: 'swl-2', title: '그냥 대화', modified: ts(now - 1000), tokens: 7 },
  ]);
  const out = swarmTops();
  assert.deepEqual(out.map((s) => s.id).sort(), ['swl-1', 'swl-2']);
  assert.ok(out.every((s) => s.tokens.subCount === 0));
});

test('swarm: 대표의 부모 사슬에 든 워커는 고리를 만들지 않게 그대로 둔다 (#334)', async () => {
  const { groupRows } = await import('../src/sources/antigravity.mjs');
  const rows = [
    { id: 'g', parent: 'w', grp: 'g', updatedAt: 2 },
    { id: 'w', parent: '', grp: 'g', updatedAt: 1 },
    { id: 'x', parent: '', grp: 'g', updatedAt: 3 },
  ];
  groupRows(rows);
  assert.deepEqual(rows.map((r) => [r.id, r.parent]), [['g', 'w'], ['w', ''], ['x', 'g']]);
});

// ---- swarm 남은 두 경우 (#353) ----
test('swarm: /proc 이 없을 때 워커 프로세스는 이미 짝지은 조정자 묶음에 들고, 끝난 다른 대화를 잡지 않는다 (#353)', () => {
  const rows = [
    { id: 'w1', parent: 'c', grp: 'c', cwd: '/s', running: true },
    { id: 'c', parent: '', grp: 'c', cwd: '/s', running: true },
    { id: 'old', parent: '', cwd: '/s' },
  ];
  // 어느 프로세스가 먼저 와도 조정자 묶음 하나와 짝지어지고, 끝난 대화 old 는 살아 있는 것으로 보이지 않는다.
  for (const procs of [[{ pid: 1, cwd: '/s' }, { pid: 2, cwd: '/s' }], [{ pid: 2, cwd: '/s' }, { pid: 1, cwd: '/s' }]]) {
    const { live, loose } = matchLive(procs, rows, () => null);
    assert.deepEqual([...live.keys()], ['c']);
    assert.deepEqual(loose, []);
  }
  // 실행 중인 워커 수보다 많은 프로세스는 다음 최상위 대화로 간다.
  const { live } = matchLive([1, 2, 3].map((pid) => ({ pid, cwd: '/s' })), rows, () => null);
  assert.deepEqual([...live], [['c', 1], ['old', 3]]);
});

test('swarm: /proc 이 없을 때 끝난 워커는 같은 폴더의 다른 세션 프로세스를 흡수하지 않는다 (#353)', () => {
  const rows = [
    { id: 'w1', parent: 'c', grp: 'c', cwd: '/s', running: false },
    { id: 'c', parent: '', grp: 'c', cwd: '/s' },
    { id: 'y', parent: '', cwd: '/s' },
  ];
  const { live, loose } = matchLive([{ pid: 1, cwd: '/s' }, { pid: 2, cwd: '/s' }], rows, () => null);
  assert.deepEqual([...live], [['c', 1], ['y', 2]]);
  assert.deepEqual(loose, []);
});

test('swarm: 조정자 줄이 최근 500줄 밖으로 밀려도 id 로 따로 읽어 워커를 묶는다 (#353)', { skip: noSqlite }, () => {
  const now = Date.now();
  const swarm = [
    { id: 'swf-coord', title: '조정자', modified: ts(now - 60_000), tokens: 100, group: 'swf-coord' },
    { id: 'swf-fix-1', modified: ts(now - 1000), agent: 'fix-1', tokens: 1, group: 'swf-coord' },
    { id: 'swf-fix-2', modified: ts(now - 2000), agent: 'fix-2', tokens: 2, group: 'swf-coord' },
  ];
  // 조정자보다 최근에 바뀐 다른 대화 500줄. 기록 파일은 만들지 않고, 결과는 sw 로 시작하는 id 만 본다.
  const pad = Array.from({ length: 500 }, (_, i) => ({ id: `pad-${i}`, modified: ts(now - 50_000 + i), ws: ['file:///work/pad'] }));
  for (const r of swarm) makeConversation(r.id, [{ input: r.tokens, output: 0 }]);
  makeSummaries([...swarm.map(({ tokens, ...r }) => ({ ws: ['file:///work/swarm'], ...r })), ...pad]);
  const out = swarmTops();
  assert.deepEqual(out.map((s) => s.id), ['swf-coord']);
  assert.equal(out[0].tokens.subCount, 2);
  assert.equal(out[0].tokens.total, 103);
});

test('swarm: 조정자가 이틀 전에 바뀌었어도 워커가 방금 바뀌었으면 묶음째 보인다 (#353)', { skip: noSqlite }, () => {
  const now = Date.now();
  // 조정자가 500줄 밖이라 따로 읽는 경우와, 목록 안에 있는 경우를 함께 본다.
  const pad = Array.from({ length: 500 }, (_, i) => ({ id: `pad-${i}`, modified: ts(now - 2 * 86400_000 + 60_000 + i), ws: ['file:///work/pad'] }));
  for (const extra of [pad, []]) {
    const swarm = [
      { id: 'swr-coord', title: '오래된 조정자', modified: ts(now - 2 * 86400_000), tokens: 100, group: 'swr-coord' },
      { id: 'swr-fix-1', modified: ts(now - 5000), agent: 'fix-1', tokens: 1, group: 'swr-coord' },
    ];
    for (const r of swarm) makeConversation(r.id, [{ input: r.tokens, output: 0 }]);
    makeSummaries([...swarm.map(({ tokens, ...r }) => ({ ws: ['file:///work/swarm'], ...r })), ...extra]);
    const out = swarmTops();
    assert.deepEqual(out.map((s) => s.id), ['swr-coord']);
    assert.equal(out[0].tokens.subCount, 1);
  }
});
