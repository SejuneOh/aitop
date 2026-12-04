// Claude 남은 사용 한도 (#332): --statusline 입력 검증·저장, 기본 줄, 사용자 명령 넘기기, 헤더·--json·--line·--doctor·도움말 표시.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';

// 저장 파일 기본 위치가 빈 임시 캐시를 가리키게, 모듈을 불러오기 전에 정한다.
const root = mkdtempSync(join(tmpdir(), 'aitop-limits-'));
process.env.XDG_CACHE_HOME = join(root, 'cache');
after(() => rmSync(root, { recursive: true, force: true }));

const { LIMITS_FILE, SAMPLE_MAX, accountKeyOf, freshLimits, limitsCheck, limitsFileFor, limitsFiles, loadLimits, parseLimits, saveLimits, statusText, fmtLeft } = await import('../src/limits.mjs');
const { statusline, commandPlan, runCommand } = await import('../src/statusline.mjs');
const { toJson, limitsJson } = await import('../src/json.mjs');
const { formatLine } = await import('../src/line.mjs');
const { toolStrip } = await import('../src/ui/table.mjs');
const { doctorText } = await import('../src/doctor.mjs');
const { settingsLine } = await import('../src/help.mjs');
const { getLang, setLang } = await import('../src/i18n.mjs');

const lang0 = getLang();
afterEach(() => setLang(lang0));
const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');

const NOW = Date.parse('2026-11-27T03:00:00Z');
const sec = (ms) => Math.floor(ms / 1000);
// 문서 예시 모양의 상태줄 입력. 저장하면 안 되는 필드를 함께 넣는다.
const sample = (over = {}) => ({
  hook_event_name: 'Status',
  session_id: 'secret-session-id-123',
  transcript_path: '/home/someone/.claude/projects/secret-project/abc.jsonl',
  cwd: '/home/someone/secret-project',
  model: { id: 'claude-opus-4-1', display_name: 'Opus' },
  workspace: { current_dir: '/home/someone/secret-project', project_dir: '/home/someone/secret-project' },
  version: '2.1.300',
  cost: { total_cost_usd: 0.01234, total_duration_ms: 45000 },
  rate_limits: {
    five_hour: { used_percentage: 23.5, resets_at: sec(NOW + 2 * 3600_000 + 10 * 60_000) },
    seven_day: { used_percentage: 41.2, resets_at: sec(NOW + 3 * 86_400_000) },
    spend_limit: { used_percentage: 62.8, resets_at: sec(NOW + 20 * 86_400_000), used_usd: 314.12, limit_usd: 500, period: 'monthly' },
  },
  ...over,
});
const fileIn = (name) => join(root, `${name}-${Math.random().toString(36).slice(2)}.json`);

test('parseLimits: 5시간·7일·지출 한도의 % 와 초기화 시각(ms)만 꺼낸다', () => {
  const l = parseLimits(sample(), NOW);
  assert.deepEqual(Object.keys(l).sort(), ['fiveHour', 'sevenDay', 'spend']);
  assert.deepEqual(l.fiveHour, { pct: 23.5, resetsAt: sec(NOW + 2 * 3600_000 + 10 * 60_000) * 1000 });
  assert.equal(l.spend.pct, 62.8);
  assert.equal('used_usd' in l.spend, false);
});

test('parseLimits: 문자열·음수·100 넘는 %·이상한 시각은 받지 않는다. 맞는 창이 없으면 null', () => {
  const bad = (w) => parseLimits({ rate_limits: { five_hour: w } }, NOW);
  const reset = sec(NOW + 3600_000);
  assert.equal(bad({ used_percentage: '23', resets_at: reset }), null);
  assert.equal(bad({ used_percentage: -1, resets_at: reset }), null);
  assert.equal(bad({ used_percentage: 200, resets_at: reset }), null);
  assert.equal(bad({ used_percentage: Number.NaN, resets_at: reset }), null);
  assert.equal(bad({ used_percentage: 20, resets_at: String(reset) }), null);
  assert.equal(bad({ used_percentage: 20, resets_at: reset * 1000 }), null, 'ms 로 온 시각은 단위가 틀렸다');
  assert.equal(bad({ used_percentage: 20 }), null);
  assert.equal(parseLimits({ model: { display_name: 'Opus' } }, NOW), null, '첫 응답 전에는 rate_limits 가 없다');
  assert.equal(parseLimits(null), null);
  assert.equal(parseLimits({ rate_limits: 'x' }), null);
  // 창 하나만 맞으면 그것만.
  assert.deepEqual(Object.keys(parseLimits({ rate_limits: { five_hour: { used_percentage: 200, resets_at: reset }, seven_day: { used_percentage: 0, resets_at: reset } } }, NOW)), ['sevenDay']);
  // 지출 한도는 한도를 넘으면 100 을 넘을 수 있다 (문서).
  assert.equal(parseLimits({ rate_limits: { spend_limit: { used_percentage: 120, resets_at: reset } } }, NOW).spend.pct, 120);
  // 초기화 시각 상한: 5시간 창은 6시간, 7일 창은 8일 넘게 먼 미래면 버린다. 지출 한도는 한 달 뒤도 받는다.
  const far = (k, ms) => parseLimits({ rate_limits: { [k]: { used_percentage: 10, resets_at: sec(NOW + ms) } } }, NOW);
  assert.equal(far('five_hour', 6 * 3600_000 + 60_000), null);
  assert.ok(far('five_hour', 5 * 3600_000));
  assert.equal(far('seven_day', 8 * 86_400_000 + 60_000), null);
  assert.ok(far('seven_day', 7 * 86_400_000));
  assert.ok(far('spend_limit', 30 * 86_400_000));
});

test('saveLimits: 숫자·시각만 0600 파일에 원자적으로 저장하고, 다른 필드는 파일에 없다', () => {
  const file = fileIn('save');
  assert.equal(saveLimits(parseLimits(sample(), NOW), { file, now: NOW }), true);
  const raw = readFileSync(file, 'utf8');
  const got = JSON.parse(raw);
  assert.deepEqual(Object.keys(got).sort(), ['at', 'fiveHour', 'samples', 'sevenDay', 'spend', 'v']);
  assert.equal(got.at, NOW);
  for (const s of ['secret', 'Opus', 'session', 'transcript', 'cost', '314', '500', 'monthly', 'cwd']) assert.equal(raw.includes(s), false, `${s} 는 저장하지 않는다`);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(existsSync(`${file}.${process.pid}.tmp`), false, '임시 파일이 남지 않는다');
  // 같은 값이 30초 안에 다시 오면 쓰지 않고, 값이 바뀌면 쓴다.
  assert.equal(saveLimits(parseLimits(sample(), NOW), { file, now: NOW + 5_000 }), false);
  assert.equal(saveLimits({ ...parseLimits(sample(), NOW), fiveHour: { pct: 30, resetsAt: NOW + 3600_000 } }, { file, now: NOW + 6_000 }), true);
  assert.equal(loadLimits({ file }).fiveHour.pct, 30);
});

test('freshLimits: 초기화 시각이 지난 창은 빼고, 7일보다 오래된 저장값은 숨긴다', () => {
  const rec = { at: NOW, fiveHour: { pct: 10, resetsAt: NOW + 1000 }, sevenDay: { pct: 20, resetsAt: NOW + 86_400_000 } };
  assert.deepEqual(Object.keys(freshLimits(rec, NOW)), ['at', 'fiveHour', 'sevenDay']);
  assert.deepEqual(Object.keys(freshLimits(rec, NOW + 2000)), ['at', 'sevenDay']);
  assert.equal(freshLimits(rec, NOW + 86_400_000 + 1), null, '모든 창이 지났다');
  assert.equal(freshLimits({ ...rec, sevenDay: { pct: 20, resetsAt: NOW + 30 * 86_400_000 } }, NOW + 8 * 86_400_000), null, '7일 넘게 갱신이 없다');
  assert.equal(freshLimits({ ...rec, at: NOW + 60_000 }, NOW), null, '미래 시각');
  assert.equal(freshLimits(null, NOW), null);
});

test('loadLimits: 깨진 파일·손으로 고친 이상한 값은 버린다', () => {
  const file = fileIn('broken');
  writeFileSync(file, '{not json');
  assert.equal(loadLimits({ file }), null);
  writeFileSync(file, JSON.stringify({ at: NOW, fiveHour: { pct: '50', resetsAt: NOW + 1000 }, sevenDay: { pct: 20, resetsAt: NOW + 1000 } }));
  assert.deepEqual(Object.keys(loadLimits({ file })), ['at', 'sevenDay']);
  writeFileSync(file, JSON.stringify({ at: 'yesterday' }));
  assert.equal(loadLimits({ file }), null);
});

test('statusText: ASCII 기본 줄, 값이 없으면 빈 글', () => {
  assert.equal(statusText(parseLimits(sample(), NOW), NOW), '5h 24% (2h10m) | 7d 41% | spend 63%');
  assert.equal(statusText(null, NOW), '');
  assert.match(statusText(parseLimits(sample(), NOW), NOW), /^[\x20-\x7e]*$/);
  assert.equal(fmtLeft(45 * 60_000), '45m');
  assert.equal(fmtLeft(3 * 86_400_000 + 4 * 3600_000), '3d4h');
});

// statusline() 을 프로세스 안에서 돌린다. stdin 은 PassThrough, stdout·stderr 는 모아 둔다.
function sink() {
  const chunks = [];
  const w = new Writable({ write: (c, _e, cb) => (chunks.push(Buffer.from(c)), cb()) });
  w.text = () => Buffer.concat(chunks).toString('utf8');
  return w;
}
async function runStatus(argv, input, { end = true, file = fileIn('sl') } = {}) {
  const stdin = new PassThrough();
  const stdout = sink();
  const stderr = sink();
  const p = statusline(argv, { stdin, stdout, stderr, file, now: () => NOW });
  if (input != null) stdin.write(input);
  if (end) stdin.end();
  const code = await p;
  return { code, out: stdout.text(), err: stderr.text(), file };
}

test('--statusline: 입력을 저장하고 기본 줄을 낸다. rate_limits 가 없으면 빈 줄이고 파일은 그대로 둔다', async () => {
  const r = await runStatus([], JSON.stringify(sample()));
  assert.equal(r.code, 0);
  assert.equal(r.out, '5h 24% (2h10m) | 7d 41% | spend 63%\n');
  assert.equal(loadLimits({ file: r.file }).sevenDay.pct, 41.2);
  const before = readFileSync(r.file, 'utf8');
  const none = await runStatus([], JSON.stringify({ model: { display_name: 'Opus' } }), { file: r.file });
  assert.equal(none.out, '\n');
  assert.equal(readFileSync(r.file, 'utf8'), before, '값이 없으면 지우지 않는다');
  const junk = await runStatus([], 'not json', { file: r.file });
  assert.equal(junk.code, 0);
  assert.equal(readFileSync(r.file, 'utf8'), before);
});

test('--statusline: stdin 이 1초 안에 끝나지 않으면 있는 만큼으로 진행한다', async () => {
  const t0 = Date.now();
  const r = await runStatus([], JSON.stringify(sample()), { end: false });
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(r.out, '5h 24% (2h10m) | 7d 41% | spend 63%\n');
});

test('--statusline: -- 앞에 다른 인자가 있거나 -- 뒤가 비면 사용법 오류(2)', async () => {
  assert.equal((await runStatus(['--json'], '{}')).code, 2);
  assert.equal((await runStatus(['--'], '{}')).code, 2);
});

// 가짜 사용자 상태줄 명령: stdin 을 받아 바이트 수와 모델 이름을 내고, 인자로 받은 코드로 끝난다.
const script = join(root, 'fake-status.mjs');
writeFileSync(script, `let b='';process.stdin.on('data',c=>b+=c).on('end',()=>{const j=JSON.parse(b);process.stdout.write('['+j.model.display_name+'] '+b.length+' '+process.argv.slice(2).join(',')+'\\n');process.exit(Number(process.env.FAKE_CODE||0))});`);
const slow = join(root, 'slow-status.mjs');
writeFileSync(slow, `process.stdout.write('partial');setTimeout(()=>{},10000);`);

test('--statusline -- 명령: 같은 stdin 을 넘겨 그 출력을 그대로 내고, 저장은 이미 했다', async () => {
  const input = JSON.stringify(sample());
  const r = await runStatus(['--', process.execPath, script, 'a b', 'c'], input);
  assert.equal(r.code, 0);
  assert.equal(r.out, `[Opus] ${input.length} a b,c\n`, '인자 배열은 셸 없이 그대로 넘어간다');
  assert.equal(loadLimits({ file: r.file }).fiveHour.pct, 23.5);
});

test('--statusline -- 명령: 종료 코드를 따른다', async () => {
  process.env.FAKE_CODE = '3';
  try {
    const r = await runStatus(['--', process.execPath, script], JSON.stringify(sample()));
    assert.equal(r.code, 3);
    assert.match(r.out, /^\[Opus\]/);
  } finally {
    delete process.env.FAKE_CODE;
  }
});

test('--statusline -- 공백 있는 인자 하나는 플랫폼 셸로 실행한다', async () => {
  assert.deepEqual(commandPlan(['npx ccstatusline']), { file: 'npx ccstatusline', args: [], shell: true });
  assert.deepEqual(commandPlan(['npx', 'ccstatusline']), { file: 'npx', args: ['ccstatusline'], shell: false });
  assert.deepEqual(commandPlan(['/usr/bin/status']), { file: '/usr/bin/status', args: [], shell: false });
  const input = JSON.stringify(sample());
  const r = await runStatus(['--', `"${process.execPath}" "${script}" x`], input);
  assert.equal(r.code, 0);
  assert.equal(r.out, `[Opus] ${input.length} x\n`);
});

test('--statusline -- 명령: 2초를 넘기면 끄고 그때까지의 출력과 124 로 끝난다. 없는 명령은 127', async () => {
  const t0 = Date.now();
  const r = await runStatus(['--', process.execPath, slow], JSON.stringify(sample()));
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(r.code, 124);
  assert.equal(r.out, 'partial');
  assert.equal(loadLimits({ file: r.file }).fiveHour.pct, 23.5, '시간을 넘겨도 저장은 됐다');
  const miss = await runStatus(['--', join(root, 'no-such-command')], '{}');
  assert.equal(miss.code, 127);
});

// pid 가 아직 살아 있는지. 끈 직후에는 잠깐 남을 수 있어 1초까지 기다려 본다.
async function goneSoon(pid) {
  for (let i = 0; i < 20; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
const posix = process.platform !== 'win32';

test('POSIX: 시간 초과 때 셸 문자열의 손자(sleep)까지 그룹째 끈다', { skip: !posix && 'POSIX 전용' }, async () => {
  const pidFile = join(root, 'grand.pid');
  const r = await runStatus(['--', `sleep 30 & echo $! > '${pidFile}'; wait`], '{}');
  assert.equal(r.code, 124);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  assert.ok(pid > 0);
  assert.ok(await goneSoon(pid), '손자 sleep 이 남지 않는다');
});

test('POSIX: SIGTERM 을 무시하는 자식도 잠시 뒤 SIGKILL 로 끈다', { skip: !posix && 'POSIX 전용' }, async () => {
  const pidFile = join(root, 'stubborn.pid');
  const stubborn = join(root, 'stubborn.mjs');
  writeFileSync(stubborn, `import { writeFileSync } from 'node:fs';process.on('SIGTERM',()=>{});writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));setInterval(()=>{},1000);`);
  const r = await runStatus(['--', process.execPath, stubborn], '{}');
  assert.equal(r.code, 124);
  assert.ok(await goneSoon(Number(readFileSync(pidFile, 'utf8'))), 'TERM 무시 자식이 남지 않는다');
});

test('자식 stdout 은 64KB 에서 자른다', async () => {
  const big = join(root, 'big.mjs');
  writeFileSync(big, `process.stdin.resume();process.stdin.on('end',()=>process.stdout.write('x'.repeat(200000)));`);
  const r = await runStatus(['--', process.execPath, big], '{}');
  assert.equal(r.code, 0);
  assert.equal(r.out.length, 64 * 1024);
});

test('기본 줄은 초기화 시각이 지난 창을 뺀다', async () => {
  const input = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 50, resets_at: sec(NOW - 60_000) }, seven_day: { used_percentage: 41.2, resets_at: sec(NOW + 86_400_000) } } });
  assert.equal((await runStatus([], input)).out, '7d 41%\n');
});

// Windows 흉내: 가짜 spawn 이 부른 내용을 적고, 셸 없이 부르면 ENOENT, 셸로 부르면 code 로 끝난다.
const { EventEmitter } = await import('node:events');
function fakeSpawn({ shellCode = 9009, calls = [] } = {}) {
  const fn = (file, a, b) => {
    const opts = Array.isArray(a) ? b : a;
    calls.push({ file, shell: Boolean(opts?.shell) });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => {};
    child.pid = 4242;
    setImmediate(() => {
      if (!opts?.shell) return child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
      child.stdout.end(shellCode === 0 ? 'from cmd\n' : '');
      child.emit('close', shellCode, null);
    });
    return child;
  };
  fn.calls = calls;
  return fn;
}

test('win32: 경로로 적은 없는 명령은 cmd 로 다시 해 보지 않고 ENOENT(127)', async () => {
  const spawnFn = fakeSpawn();
  const r = await runCommand(['C:\\nope\\status.exe'], Buffer.from('{}'), { platform: 'win32', spawnFn, exists: () => false });
  assert.equal(r.error?.code, 'ENOENT');
  assert.deepEqual(spawnFn.calls.map((c) => c.shell), [false]);
  const st = await runStatus(['--', join(root, 'no-such-command')], '{}');
  assert.equal(st.code, 127, '이 플랫폼에서도 127');
});

test('win32: 이름만 적은 명령은 cmd 로 다시 해 보고, cmd 가 9009(못 찾음)면 ENOENT(127), 찾으면 그 결과', async () => {
  const miss = fakeSpawn({ shellCode: 9009 });
  const r = await runCommand(['no-such-status'], Buffer.from('{}'), { platform: 'win32', spawnFn: miss, exists: () => false });
  assert.equal(r.error?.code, 'ENOENT');
  assert.deepEqual(miss.calls, [{ file: 'no-such-status', shell: false }, { file: 'no-such-status', shell: true }]);
  const ok = fakeSpawn({ shellCode: 0 });
  const r2 = await runCommand(['npx', 'ccstatusline', 'a b'], Buffer.from('{}'), { platform: 'win32', spawnFn: ok, exists: () => false });
  assert.equal(r2.code, 0);
  assert.equal(r2.stdout.toString(), 'from cmd\n');
  assert.equal(ok.calls[1].file, 'npx ccstatusline "a b"');
});

test('win32: 시간을 넘기면 taskkill /T /F 로 손자까지 끈다', async () => {
  const calls = [];
  const spawnFn = (file, a, b) => {
    calls.push([file, Array.isArray(a) ? a : []]);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.pid = 777;
    child.kill = () => calls.push(['kill']);
    return child;
  };
  const r = await runCommand(['"slow status"'.slice(1, -1)], Buffer.from('{}'), { platform: 'win32', spawnFn, ms: 50 });
  assert.equal(r.timedOut, true);
  assert.match(calls[1][0], /taskkill\.exe$/i);
  assert.deepEqual(calls[1][1], ['/pid', '777', '/T', '/F']);
});

// 화면·--json·--line 에 넘기는 저장값 (collect 의 limits 와 같은 모양).
const rec = (five, week, at = NOW) => ({ at, fiveHour: { pct: five, resetsAt: NOW + 2 * 3600_000 }, sevenDay: { pct: week, resetsAt: NOW + 3 * 86_400_000 } });

test('--json: limits.claude 에 사용 % 와 ISO 초기화 시각, 만료되면 null', () => {
  const data = { sessions: [], usage: null, errors: [], at: NOW, limits: rec(23.5, 41.2) };
  const j = toJson(data, '0.0.0');
  assert.deepEqual(j.limits, { claude: { fiveHour: { usedPercent: 23.5, resetsAt: new Date(NOW + 2 * 3600_000).toISOString() }, sevenDay: { usedPercent: 41.2, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() }, at: new Date(NOW).toISOString() } });
  assert.deepEqual(toJson({ ...data, limits: null }).limits, { claude: null });
  assert.equal(limitsJson(rec(1, 2, NOW - 8 * 86_400_000), NOW), null, '7일 넘게 갱신 없음');
  assert.equal(limitsJson(rec(1, 2), NOW + 4 * 86_400_000), null, '두 창 모두 초기화 시각이 지났다');
  assert.equal(limitsJson({ ...rec(1, 2), spend: { pct: 120, resetsAt: NOW + 1000 } }, NOW).spend.usedPercent, 120);
});

test('--line: 한도가 있으면 끝에 5h23% 7d41%, 폭이 모자라면 5h 만, 더 모자라면 뺀다. 80%·95% 는 tmux 주의·경고색', () => {
  const f = (limits, o = {}) => formatLine({ today: 1.5, limits: freshLimits(limits, NOW) }, { now: NOW, ...o });
  assert.equal(f(rec(23.4, 41.2)), '$1.50 5h23% 7d41%');
  assert.equal(f(rec(23.4, 41.2), { width: 12 }), '$1.50 5h23%');
  assert.equal(f(rec(23.4, 41.2), { width: 6 }), '$1.50');
  assert.equal(f(null), '$1.50');
  assert.equal(formatLine({ limits: freshLimits(rec(5, 6), NOW) }, { now: NOW }), 'aitop idle 5h5% 7d6%', '한도만 있어도 쉬는 중은 그대로 보인다');
  assert.equal(f(rec(23, 41, NOW - 8 * 86_400_000)), '$1.50', '오래된 값은 숨긴다');
  assert.match(f(rec(85, 10), { mode: 'tmux' }), /#\[fg=colour214\]5h85% 7d10%#\[default\]$/);
  assert.match(f(rec(10, 96), { mode: 'tmux' }), /#\[fg=colour203\]5h10% 7d96%#\[default\]$/);
  assert.match(f(rec(10, 20), { mode: 'tmux' }), /#\[fg=colour250\]5h10% 7d20%#\[default\]$/);
});

const check = (tool, state, lastAt, running = 0) => ({ tool, state, path: `~/.${tool}`, records: lastAt ? 3 : 0, lastAt, running, readable: null, hint: null });
const checks = { claude: check('claude', 'ok', NOW), codex: check('codex', 'ok', NOW), gemini: check('gemini', 'ok', NOW) };
const S = (tool) => ({ tool, id: tool, live: true, updatedAt: NOW, tokens: { total: 1000 } });
const stripView = (limits, W = 100) => strip(toolStrip({ data: { sessions: [S('claude'), S('codex')], usage: null, errors: [], at: NOW, tools: { tools: checks }, limits } }, W));

test('헤더 도구 줄: Claude 옆에 5h·7d 사용 %, 좁으면 토큰 수 다음에 한도를 접는다, 만료되면 숨긴다', () => {
  setLang('ko');
  assert.match(stripView(rec(23, 41)), /^ ▍claude 1 · 1\.0k · 5h 23% · 7d 41%  ▍codex 1 · 1\.0k  gemini\s*$/);
  const mid = stripView(rec(23, 41), 48);
  assert.match(mid, /^ ▍claude 1 · 5h 23% · 7d 41%  ▍codex 1  gemini\s*$/, mid);
  const narrow = stripView(rec(23, 41), 30);
  assert.doesNotMatch(narrow, /5h/);
  assert.match(narrow, /claude 1/);
  assert.doesNotMatch(stripView(rec(23, 41, NOW - 8 * 86_400_000)), /5h/);
  // 한도가 없으면 예전과 같다.
  assert.match(stripView(null), /^ ▍claude 1 · 1\.0k  ▍codex 1 · 1\.0k  gemini\s*$/);
});

test('헤더 도구 줄: 80% 이상은 주의색, 95% 이상은 경고색 (예산 색과 같다)', async () => {
  const { BUDGET_COLOR } = await import('../src/ui/theme.mjs');
  const { line } = await import('../src/ui/draw.mjs');
  // 같은 글을 그 색으로 그린 조각이 도구 줄 안에 그대로 들어 있는지 본다 (색 코드 모양은 draw.mjs 를 따른다).
  const painted = (text, fg) => line([{ t: text, fg, bold: true }], text.length).replace(/\x1b\[0m$/, '').replace(/^\x1b\[0m/, '');
  const raw = toolStrip({ data: { sessions: [S('claude')], usage: null, errors: [], at: NOW, tools: { tools: checks }, limits: rec(85, 97) } }, 100);
  assert.ok(raw.includes(painted('85%', BUDGET_COLOR.caution)), '85% 는 주의색');
  assert.ok(raw.includes(painted('97%', BUDGET_COLOR.warn)), '97% 는 경고색');
  assert.match(strip(raw), /5h 85% · 7d 97%/);
});

test('--doctor: 상태줄 연결됨과 마지막 갱신, 없으면 넣는 방법 (ko·en)', () => {
  const base = { platform: 'linux', processes: true, tools: {} };
  const file = fileIn('doctor');
  assert.match(doctorText({ ...base, limits: limitsCheck({ file, now: NOW }) }, '0', NOW, 'ko'), /○ Claude 한도  상태줄 연결 안 됨\n.*statusLine\.command.*aitop --statusline/);
  saveLimits(parseLimits(sample(), NOW), { file, now: NOW - 3 * 60_000 });
  const c = limitsCheck({ file, now: NOW });
  assert.deepEqual({ connected: c.connected, at: c.at, fiveHour: c.fiveHour, sevenDay: c.sevenDay }, { connected: true, at: new Date(NOW - 3 * 60_000).toISOString(), fiveHour: 23.5, sevenDay: 41.2 });
  assert.match(doctorText({ ...base, limits: c }, '0', NOW, 'ko'), /✓ Claude 한도  상태줄 연결됨 · 마지막 갱신 3분 전 · 5시간 24% · 7일 41%/);
  assert.match(doctorText({ ...base, limits: c }, '0', NOW, 'en'), /✓ Claude limits  status line connected · last update 3m ago · 5h 24% · 7d 41%/);
  assert.doesNotMatch(doctorText(base, '0', NOW, 'ko'), /Claude 한도/, 'limits 를 주지 않으면 줄이 없다');
});

test('? 도움말 지금 설정: Claude 한도 연결됨/안 됨', () => {
  const s = { budgetDay: null, notify: false, debug: false };
  assert.match(settingsLine({ ...s, limitsAt: NOW - 120_000, now: NOW }, 'ko'), /Claude 한도 상태줄 연결됨 \(2분 전 갱신\)$/);
  assert.match(settingsLine({ ...s, limitsAt: null }, 'en'), /Claude limits status line not connected$/);
  assert.doesNotMatch(settingsLine(s, 'ko'), /Claude/, 'limitsAt 을 주지 않으면 예전과 같다');
});

test('저장 파일은 캐시 루트(summary.json 옆)의 claude-limits.json 이다', async () => {
  const { CACHE_ROOT } = await import('../src/cache.mjs');
  assert.equal(LIMITS_FILE, join(CACHE_ROOT, 'claude-limits.json'));
  assert.ok(LIMITS_FILE.startsWith(process.env.XDG_CACHE_HOME));
});

// 계정별 파일과 표본 (#387).
const tp = (dir) => `${dir}/projects/-home-someone-secret-project/secret-session-id-123.jsonl`;
const inputOf = (dir, five, over = {}) => sample({ transcript_path: tp(dir), rate_limits: { ...sample().rate_limits, five_hour: { used_percentage: five, resets_at: sec(NOW + 2 * 3600_000) } }, ...over });
const freshDir = (name) => mkdirSync(join(root, `${name}-${Math.random().toString(36).slice(2)}`), { recursive: true });

test('limitsFileFor: 기본 ~/.claude·경로 없음·다른 꼴은 예전 이름, 다른 설정 폴더는 claude-limits-<12자>.json', () => {
  assert.equal(limitsFileFor({ transcript_path: tp(join(homedir(), '.claude')) }), LIMITS_FILE);
  assert.equal(limitsFileFor({ transcript_path: tp(join(homedir(), '.claude') + '/') }), LIMITS_FILE);
  assert.equal(limitsFileFor({}), LIMITS_FILE);
  assert.equal(limitsFileFor(null), LIMITS_FILE);
  assert.equal(limitsFileFor({ transcript_path: '/somewhere/else/abc.jsonl' }), LIMITS_FILE);
  assert.equal(limitsFileFor({ transcript_path: 42 }), LIMITS_FILE);
  const a = limitsFileFor({ transcript_path: tp('/home/someone/.claude-work') });
  assert.equal(dirname(a), dirname(LIMITS_FILE));
  assert.match(a, /claude-limits-[0-9a-f]{12}\.json$/);
  assert.doesNotMatch(a, /work|someone/, '경로는 이름에 남기지 않는다');
  assert.notEqual(a, limitsFileFor({ transcript_path: tp('/home/someone/.claude-home') }));
  assert.equal(accountKeyOf({ transcript_path: tp('/a/b') }), accountKeyOf({ transcript_path: tp('/a/b') }));
  // Windows 는 대소문자·구분자를 가리지 않는다.
  const win = (p) => limitsFileFor({ transcript_path: p }, { plat: 'win32', home: 'C:\\Users\\me' });
  assert.equal(win('c:\\users\\ME\\.claude\\projects\\x\\s.jsonl'), LIMITS_FILE);
  assert.equal(win('D:\\cfg\\work\\projects\\x\\s.jsonl'), win('d:/CFG/work/projects/x/s.jsonl'));
});

test('--statusline: 계정 A·B 를 번갈아 주면 파일이 둘이고 값이 섞이지 않는다. 파일에 경로·세션 id 가 없다', async (t) => {
  // 다른 시험과 캐시 폴더를 나눠 쓰지 않도록 이 시험만의 폴더에 저장한다 (기본 이름 자리만 바꾸고 계정별 이름 규칙은 그대로).
  const dir = mkdtempSync(join(root, 'accounts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = join(dir, 'claude-limits.json');
  const fileOf = (input) => limitsFileFor(input, { file: base });
  const A = '/home/someone/.claude-a';
  const B = '/home/someone/.claude-b';
  for (const [i, [cfg, five]] of [[A, 10], [B, 70], [A, 11], [B, 71]].entries()) {
    const input = inputOf(cfg, five);
    const stdin = new PassThrough();
    const p = statusline([], { stdin, stdout: sink(), stderr: sink(), file: fileOf(input), now: () => NOW + i * 1000 });
    stdin.end(JSON.stringify(input));
    assert.equal(await p, 0);
  }
  const fa = fileOf(inputOf(A, 0));
  const fb = fileOf(inputOf(B, 0));
  assert.notEqual(fa, fb);
  assert.ok([fa, fb].every((f) => /claude-limits-[0-9a-f]{12}\.json$/.test(f)));
  assert.deepEqual(limitsFiles(dir).sort(), [fa, fb].sort());
  assert.equal(loadLimits({ file: fa }).fiveHour.pct, 11);
  assert.equal(loadLimits({ file: fb }).fiveHour.pct, 71);
  assert.deepEqual(loadLimits({ file: fa }).samples.fiveHour.points.map((x) => x[1]), [10, 11]);
  assert.deepEqual(loadLimits({ file: fb }).samples.fiveHour.points.map((x) => x[1]), [70, 71]);
  // 파일을 정하지 않고 폴더로 읽으면 가장 최근(B) 값.
  assert.equal(loadLimits({ dir, now: NOW + 5000 }).fiveHour.pct, 71);
  const c = limitsCheck({ dir, now: NOW + 5000 });
  assert.equal(c.accounts, 2);
  assert.equal(c.file, fb);
  assert.equal(c.fiveHour, 71);
  for (const f of [fa, fb]) {
    const raw = readFileSync(f, 'utf8');
    for (const s of ['secret', 'someone', 'claude-a', 'claude-b', 'projects', 'session', 'jsonl', 'Opus', '314']) assert.equal(raw.includes(s), false, `${s} 는 저장하지 않는다`);
  }
});

test('표본: 같은 pct 는 늘지 않고, 바뀔 때만 더한다. 60초 안 흔들림은 같은 창, 그보다 크면 새로 시작', () => {
  const file = fileIn('samples');
  const R5 = NOW + 2 * 3600_000;
  const R7 = NOW + 3 * 86_400_000;
  const lim = (five, resetsAt = R5, seven = 41.2) => ({ fiveHour: { pct: five, resetsAt }, sevenDay: { pct: seven, resetsAt: R7 } });
  const samp = () => JSON.parse(readFileSync(file, 'utf8')).samples;
  assert.equal(saveLimits(lim(10), { file, now: NOW }), true);
  assert.deepEqual(samp(), { fiveHour: { resetsAt: R5, seenAt: NOW, points: [[NOW, 10]] }, sevenDay: { resetsAt: R7, seenAt: NOW, points: [[NOW, 41.2]] } });
  // 같은 값: 30초 안은 쓰지 않고, 지나면 at·seenAt 만 다시 쓴다.
  assert.equal(saveLimits(lim(10), { file, now: NOW + 1000 }), false);
  assert.equal(saveLimits(lim(10), { file, now: NOW + 40_000 }), true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).at, NOW + 40_000);
  assert.deepEqual(samp().fiveHour, { resetsAt: R5, seenAt: NOW + 40_000, points: [[NOW, 10]] });
  // pct 가 바뀌면 그 창만 더한다. 초기화 시각이 30초 흔들려도 같은 창 (resetsAt 은 새 값).
  assert.equal(saveLimits(lim(12.5, R5 + 30_000), { file, now: NOW + 50_000 }), true);
  assert.deepEqual(samp().fiveHour, { resetsAt: R5 + 30_000, seenAt: NOW + 50_000, points: [[NOW, 10], [NOW + 50_000, 12.5]] });
  assert.deepEqual(samp().sevenDay.points, [[NOW, 41.2]]);
  // 초기화 시각이 60초 넘게 바뀌면 새 창: 표본을 새로 시작한다. 7일 창은 그대로 이어 간다.
  assert.equal(saveLimits(lim(1, NOW + 7 * 3600_000), { file, now: NOW + 60_000 }), true);
  assert.deepEqual(samp().fiveHour.points, [[NOW + 60_000, 1]]);
  assert.deepEqual(samp().sevenDay.points, [[NOW, 41.2]]);
  // 지출 한도는 표본을 남기지 않는다.
  assert.equal(saveLimits({ ...lim(2, NOW + 7 * 3600_000), spend: { pct: 5, resetsAt: NOW + 86_400_000 } }, { file, now: NOW + 70_000 }), true);
  assert.deepEqual(Object.keys(samp()).sort(), ['fiveHour', 'sevenDay']);
});

test('표본: 상한을 넘으면 오래된 것부터 버린다', () => {
  const file = fileIn('cap');
  const n = SAMPLE_MAX.fiveHour + 10;
  for (let i = 0; i < n; i++) saveLimits({ fiveHour: { pct: i % 2 ? 50 : 51, resetsAt: NOW + 3600_000 } }, { file, now: NOW + i * 1000 });
  const s = loadLimits({ file }).samples.fiveHour.points;
  assert.equal(s.length, SAMPLE_MAX.fiveHour);
  assert.equal(s[0][0], NOW + 10 * 1000, '앞의 10개가 빠졌다');
  assert.equal(s.at(-1)[0], NOW + (n - 1) * 1000);
  assert.equal(SAMPLE_MAX.sevenDay, 240);
});

test('저장 파일이 5초 안쪽 미래 시각이면 쓰지 않는다 (다른 상태줄이 방금 씀)', () => {
  const file = fileIn('future');
  assert.equal(saveLimits({ fiveHour: { pct: 10, resetsAt: NOW + 3600_000 } }, { file, now: NOW + 3_000 }), true);
  assert.equal(saveLimits({ fiveHour: { pct: 20, resetsAt: NOW + 3600_000 } }, { file, now: NOW }), false);
  assert.equal(loadLimits({ file }).fiveHour.pct, 10);
});

test('시계가 뒤로 가서 파일이 1시간 미래 시각이면 덮어쓰고, 미래 표본은 버린다. 화면·--json 에 보인다', () => {
  const file = fileIn('clockback');
  const lim = (pct) => ({ fiveHour: { pct, resetsAt: NOW + 3 * 3600_000 }, sevenDay: { pct: 40, resetsAt: NOW + 86_400_000 } });
  assert.equal(saveLimits(lim(10), { file, now: NOW - 60_000 }), true);
  assert.equal(saveLimits(lim(11), { file, now: NOW + 3600_000 }), true);
  // NTP 가 1시간 되돌린 뒤.
  assert.equal(saveLimits(lim(12), { file, now: NOW }), true);
  const rec = loadLimits({ file });
  assert.equal(rec.at, NOW);
  assert.deepEqual(rec.samples.fiveHour.points, [[NOW - 60_000, 10], [NOW, 12]], '미래 시각 점(11)은 버렸다');
  assert.deepEqual(rec.samples.sevenDay, { resetsAt: NOW + 86_400_000, seenAt: NOW, points: [[NOW - 60_000, 40]] });
  assert.equal(freshLimits(rec, NOW).fiveHour.pct, 12);
  assert.equal(limitsJson(rec, NOW).fiveHour.usedPercent, 12);
});

test('여러 계정 중 하나가 먼 미래 시각이면 고르지 않고 다른 계정 값을 보인다. 먼 미래 파일만 있어도 연결로 본다', () => {
  const dir = freshDir('futurepick');
  const w = (name, at, pct) => writeFileSync(join(dir, name), JSON.stringify({ at, fiveHour: { pct, resetsAt: NOW + 3600_000 } }));
  w('claude-limits-0123456789ab.json', NOW + 3600_000, 99);
  // 먼 미래 파일만 있을 때: 연결됨, at 은 그 파일, 값은 숨김.
  const lone = limitsCheck({ dir, now: NOW });
  assert.deepEqual({ connected: lone.connected, at: lone.at, file: lone.file, accounts: lone.accounts, fiveHour: lone.fiveHour }, { connected: true, at: new Date(NOW + 3600_000).toISOString(), file: join(dir, 'claude-limits-0123456789ab.json'), accounts: 1, fiveHour: null });
  assert.equal(loadLimits({ dir, now: NOW }), null);
  w('claude-limits.json', NOW - 2000, 33);
  assert.equal(loadLimits({ dir, now: NOW }).fiveHour.pct, 33);
  const c = limitsCheck({ dir, now: NOW });
  assert.deepEqual({ connected: c.connected, accounts: c.accounts, file: c.file, fiveHour: c.fiveHour }, { connected: true, accounts: 2, file: join(dir, 'claude-limits.json'), fiveHour: 33 });
  // 5초 안쪽 미래는 시계 어긋남으로 보고 고른다.
  w('claude-limits-ba9876543210.json', NOW + 3000, 44);
  assert.equal(loadLimits({ dir, now: NOW }).fiveHour.pct, 44);
  // 파일이 없으면 본 폴더 기준의 예전 이름을 알려 준다.
  const empty = freshDir('nofile');
  const none = limitsCheck({ dir: empty, now: NOW });
  assert.deepEqual({ connected: none.connected, file: none.file }, { connected: false, file: join(empty, 'claude-limits.json') });
});

test('이번 입력에 없는 창은 표시하지 않고 표본만 남긴다. 다시 오면 이어 가고, 초기화가 지나면 버린다', () => {
  const file = fileIn('keep');
  const R5 = NOW + 3 * 3600_000;
  const R7 = NOW + 86_400_000;
  const five = (pct) => ({ pct, resetsAt: R5 });
  const seven = (pct) => ({ pct, resetsAt: R7 });
  assert.equal(saveLimits({ fiveHour: five(10), sevenDay: seven(40) }, { file, now: NOW }), true);
  assert.equal(saveLimits({ fiveHour: five(11), sevenDay: seven(41) }, { file, now: NOW + 1000 }), true);
  // 7일 창이 빠진 입력 (예: /login 으로 바꾼 계정이 five_hour 만 보냄).
  const t2 = NOW + 2 * 3600_000;
  assert.equal(saveLimits({ fiveHour: five(12) }, { file, now: t2 }), true);
  let rec = loadLimits({ file });
  assert.equal(rec.at, t2);
  assert.equal(rec.sevenDay, undefined, '윗단에 지난 7일 값을 채우지 않는다');
  assert.deepEqual(rec.samples.sevenDay, { resetsAt: R7, seenAt: NOW + 1000, points: [[NOW, 40], [NOW + 1000, 41]] }, '표본·seenAt 은 그대로');
  assert.deepEqual(rec.samples.fiveHour.points.map((x) => x[1]), [10, 11, 12]);
  // 화면·--json·--line 에는 이번 입력의 창만 보인다.
  assert.deepEqual(Object.keys(freshLimits(rec, t2)), ['at', 'fiveHour']);
  const j = limitsJson(rec, t2);
  assert.equal(j.sevenDay, null);
  assert.equal(j.at, new Date(t2).toISOString());
  assert.doesNotMatch(strip(formatLine({ limits: freshLimits(rec, t2) }, { now: t2 })), /7d/);
  // 다시 7일 창이 오면 표본을 이어 가고 seenAt 을 갱신한다.
  const t3 = t2 + 60_000;
  assert.equal(saveLimits({ fiveHour: five(12), sevenDay: seven(43) }, { file, now: t3 }), true);
  rec = loadLimits({ file });
  assert.equal(rec.sevenDay.pct, 43);
  assert.deepEqual(rec.samples.sevenDay, { resetsAt: R7, seenAt: t3, points: [[NOW, 40], [NOW + 1000, 41], [t3, 43]] });
  // 5시간 창 초기화가 지난 뒤 7일만 오면, 지난 5시간 표본은 버린다.
  const later = R5 + 1000;
  assert.equal(saveLimits({ sevenDay: seven(44) }, { file, now: later }), true);
  rec = loadLimits({ file });
  assert.equal(rec.fiveHour, undefined);
  assert.equal(rec.samples.fiveHour, undefined);
  assert.deepEqual(rec.samples.sevenDay.points.map((x) => x[1]), [40, 41, 43, 44]);
});

test('읽을 때 표본의 꼴·범위·시각 순서·파일 시각보다 먼 미래를 걸러낸다', () => {
  const file = fileIn('samplecheck');
  const top = { v: 2, at: NOW, fiveHour: { pct: 30, resetsAt: NOW + 3600_000 }, sevenDay: { pct: 40, resetsAt: NOW + 86_400_000 } };
  const win = (points, over = {}) => ({ resetsAt: NOW + 3600_000, seenAt: NOW, points, ...over });
  const pts = [[NOW - 5000, 10], 'x', [NOW - 4000], [NOW - 3000, 20, 1], ['1', 5], [NOW - 3000, -1], [NOW - 3000, 101], [NOW - 3000, '5'], [5, 5], [NOW - 3000, 21], [NOW - 4000, 22], [NOW - 3000, 23], [NOW + 4000, 24], [NOW + 60_000, 25], [NOW + 70_000, 26]];
  writeFileSync(file, JSON.stringify({ ...top, samples: { fiveHour: win(pts), sevenDay: [[NOW, 1]] } }));
  // 미래 상한은 파일 at 기준이다 (읽는 쪽 시계와 상관없다).
  assert.deepEqual(loadLimits({ file }).samples, { fiveHour: win([[NOW - 5000, 10], [NOW - 3000, 21], [NOW + 4000, 24]]) });
  const bad = (w) => {
    writeFileSync(file, JSON.stringify({ ...top, samples: { fiveHour: w } }));
    return loadLimits({ file }).samples;
  };
  assert.equal(bad(win([[NOW, 1]], { resetsAt: 'x' })), undefined);
  assert.equal(bad(win([[NOW, 1]], { seenAt: NOW + 60_000 })), undefined, 'seenAt 이 파일 at 보다 먼 미래');
  assert.equal(bad(win([[NOW, 1]], { seenAt: undefined })), undefined);
  assert.equal(bad(win('x')), undefined);
  assert.equal(bad(win([])), undefined);
  assert.equal(bad(win([[NOW, 500]])), undefined);
});

test('0.45 형식(표본 없음)을 읽고 이어 쓴다. v2 파일은 윗단만 보는 옛 방식으로도 읽힌다', () => {
  const file = fileIn('old');
  const old = { at: NOW, fiveHour: { pct: 30, resetsAt: NOW + 3600_000 }, sevenDay: { pct: 40, resetsAt: NOW + 86_400_000 } };
  writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(loadLimits({ file }), old);
  assert.equal(saveLimits({ fiveHour: { pct: 31, resetsAt: NOW + 3600_000 }, sevenDay: old.sevenDay }, { file, now: NOW + 1000 }), true);
  const v2 = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(v2.v, 2);
  assert.deepEqual(v2.samples, { fiveHour: { resetsAt: NOW + 3600_000, seenAt: NOW + 1000, points: [[NOW + 1000, 31]] }, sevenDay: { resetsAt: NOW + 86_400_000, seenAt: NOW + 1000, points: [[NOW + 1000, 40]] } });
  // 0.45 loadLimits 가 보는 필드(at, 창마다 pct·resetsAt)는 예전 모양 그대로다.
  assert.equal(v2.at, NOW + 1000);
  assert.deepEqual(v2.fiveHour, { pct: 31, resetsAt: NOW + 3600_000 });
  assert.deepEqual(v2.sevenDay, old.sevenDay);
  // 깨진 표본은 버리고 창 값은 읽는다.
  writeFileSync(file, JSON.stringify({ ...v2, samples: { fiveHour: { ...v2.samples.fiveHour, points: [[1, 'x'], [NOW, 500], [NOW, 20]] }, sevenDay: 'bad' } }));
  const r = loadLimits({ file });
  assert.deepEqual(r.samples, { fiveHour: { resetsAt: NOW + 3600_000, seenAt: NOW + 1000, points: [[NOW, 20]] } });
  assert.equal(r.sevenDay.pct, 40);
});

test('loadLimits·limitsCheck: 폴더의 여러 계정 파일 중 at 이 가장 최근인 것, 임시·다른 이름 파일은 보지 않는다', () => {
  const dir = freshDir('multi');
  const w = (name, at, pct) => writeFileSync(join(dir, name), JSON.stringify({ at, fiveHour: { pct, resetsAt: NOW + 3600_000 } }));
  assert.equal(loadLimits({ dir }), null);
  assert.equal(limitsCheck({ dir, now: NOW }).accounts, 0);
  w('claude-limits.json', NOW - 5000, 10);
  w('claude-limits-0123456789ab.json', NOW - 1000, 20);
  w('claude-limits-ba9876543210.json', NOW - 3000, 30);
  w('claude-limits-0123456789ab.json.123.tmp', NOW, 90);
  w('claude-limits-zz.json', NOW, 91);
  writeFileSync(join(dir, 'claude-limits-aaaaaaaaaaaa.json'), '{broken');
  assert.equal(loadLimits({ dir }).fiveHour.pct, 20);
  const c = limitsCheck({ dir, now: NOW });
  assert.deepEqual({ accounts: c.accounts, file: c.file, fiveHour: c.fiveHour }, { accounts: 3, file: join(dir, 'claude-limits-0123456789ab.json'), fiveHour: 20 });
  // 예전 파일만 있으면 그것을 읽는다.
  const only = freshDir('only');
  writeFileSync(join(only, 'claude-limits.json'), JSON.stringify({ at: NOW, sevenDay: { pct: 41.2, resetsAt: NOW + 86_400_000 } }));
  assert.equal(loadLimits({ dir: only }).sevenDay.pct, 41.2);
  assert.equal(limitsCheck({ dir: only, now: NOW }).accounts, 1);
});
