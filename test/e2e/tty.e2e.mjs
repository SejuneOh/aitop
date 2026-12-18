// 가상 터미널(util-linux script)에서 aitop 을 띄우고 실제 키를 보내 화면과 종료 동작을 확인한다.
// script 가 없는 환경(macOS 기본 script 는 옵션이 다르다)에서는 건너뛴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BIN, SESSION_ID, makeSession } from './session.mjs';
import { assistant, user, usage } from '../fixture.mjs';

const hasScript = spawnSync('script', ['--version'], { encoding: 'utf8' }).stdout?.includes('util-linux');

const KEY = { right: '\x1b[C', left: '\x1b[D', enter: '\r', esc: '\x1b' };

// 화면 하나를 기다리는 최대 시간. 기다림 7번을 다 써도 테스트 제한 시간 안에 끝나야 finally 의 정리가 돈다.
const WAIT_MS = 8_000;

test('f → ←/→ → Enter → Esc 로 오가고, Esc 로는 끝나지 않고 q 로 끝난다', { skip: !hasScript && 'util-linux script 없음', timeout: 120_000 }, async () => {
  const fx = makeSession();
  // 경로는 환경 변수로 넘겨 따옴표가 든 경로에서도 명령이 깨지지 않게 한다.
  const cmd = 'stty cols 140 rows 45; exec "$AITOP_NODE" "$AITOP_BIN"';
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { env: { ...process.env, AITOP_NODE: process.execPath, AITOP_BIN: BIN } });
  let out = '';
  // 한글이 출력 조각 경계에서 잘려도 깨지지 않게 문자열 스트림으로 받는다.
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));

  // 마지막으로 그린 한 화면(커서를 맨 위로 옮긴 뒤의 내용)만 본다.
  const screen = () => out.split('\x1b[H').at(-1).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const waitFor = async (re, what) => {
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
      if (re.test(screen())) return;
      await sleep(50);
    }
    throw new Error(`${what} 화면이 나오지 않음\n${screen()}`);
  };
  const press = async (key) => {
    child.stdin.write(key);
    await sleep(200);
  };

  try {
    // 140x45 는 Overview 대시보드 크기라 시작 화면이 대시보드다 (#480). 1 로 세션 표를 연다.
    await waitFor(/Overview › 대시보드/, '대시보드');
    await press('1');
    await waitFor(/── 변경 파일 /, '첫');
    await press('f');
    await waitFor(/파일 선택/, '목록 포커스');
    await press(KEY.right);
    await waitFor(/‹전체›/, '전체 탭');
    await press(KEY.left);
    await waitFor(/‹이번 지시›/, '이번 지시 탭');
    await press(KEY.enter);
    await waitFor(/── ‹ src\/(app|footer)\.mjs/, 'diff');
    await press(KEY.esc);
    await waitFor(/파일 선택/, 'diff 에서 Esc');
    // 목록에서 Esc 는 상세(깊이 1)로, 한 번 더 누르면 표로 (#374).
    await press(KEY.esc);
    await waitFor(/Esc +표로/, '목록에서 Esc');
    await press(KEY.esc);
    await waitFor(/n +다음/, '상세에서 Esc');
    // 대시보드에서 연 세션 표의 Esc 는 대시보드로 돌아간다 (#480). 대시보드에서 Esc 를 한 번 더 눌러도 끝나지 않는다.
    await press(KEY.esc);
    await waitFor(/Overview › 대시보드/, '표에서 Esc');
    await press(KEY.esc);
    await sleep(1_500);
    assert.equal(child.exitCode, null, 'Esc 로는 끝나지 않는다');
    // 옛 키 y 는 대시보드에서도 바로 동작한다 (고른 세션의 이어 여는 명령).
    // y: 이어 여는 명령을 OSC 52 로 쓰고 키 줄에 복사 알림을 보인다 (#214).
    await press('y');
    await waitFor(/이어 여는 명령을 클립보드로 보냄/, '복사 알림');
    // 기록이 임시 CLAUDE_CONFIG_DIR 에 있으므로 명령이 그 폴더를 집는다 (#212).
    const want = Buffer.from(`cd /work/demo && CLAUDE_CONFIG_DIR=${fx.home} claude --resume ${SESSION_ID}`).toString('base64');
    assert.ok(out.includes(`\x1b]52;c;${want}\x07`), 'OSC 52 로 명령을 쓴다');
    await press('q');
    const code = await Promise.race([exited, sleep(5_000).then(() => 'timeout')]);
    assert.equal(code, 0, 'q 로 끝난다');
    assert.match(out, /\x1b\]0;\u{F06A9} (\(\d+[◆●][^)]*\) )?aitop\x07/u, '창 제목을 Nerd 아이콘과 함께 쓴다');
    assert.match(out, /\x1b\]1337;SetUserVar=aitop=MQ==\x07/, 'WezTerm user var 를 내보낸다');
    assert.ok(out.lastIndexOf('SetUserVar=aitop=\x07') > out.lastIndexOf('SetUserVar=aitop=MQ=='), '끝낼 때 user var 를 지운다');
    assert.ok(out.indexOf('\x1b[22;0t') < out.lastIndexOf('\x1b[23;0t'), '시작할 때 저장한 창 제목을 끝낼 때 되돌린다');
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
  }
});

// --on-waiting: 처음부터 응답 대기인 세션에는 실행하지 않고, 실행 중 새로 응답 대기가 된 세션에만 실행한다.
test('--on-waiting 은 새로 응답 대기가 된 세션에만 환경변수로 정보를 넘겨 명령을 실행한다', { skip: !hasScript && 'util-linux script 없음', timeout: 60_000 }, async () => {
  const fx = makeSession();
  const dir = mkdtempSync(join(tmpdir(), 'aitop-hook-'));
  const log = join(dir, 'hook.log');
  // 두 번째 세션은 다른 살아 있는 pid 가 필요하다.
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  const wait = (id, name, pid) => {
    fx.session({ sessionId: id, pid, name, status: 'waiting', waitingFor: 'approve Bash', cwd: '/work/demo' });
    fx.transcript(id, [user('해줘'), assistant(id, [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }], usage(10, 5))]);
  };
  wait('e2eold00-1', '처음부터 대기', process.pid);
  const cmd = 'stty cols 140 rows 45; exec "$AITOP_NODE" "$AITOP_BIN" --on-waiting "$AITOP_HOOK"';
  const hook = `printf '%s|%s|%s\\n' "$AITOP_TOOL" "$AITOP_SESSION_ID" "$AITOP_WAITING_FOR" >> hook.log`;
  // 훅은 aitop 의 작업 폴더(dir)에서 돈다. 세션 id 속 $(touch pwned) 가 실행되면 dir/pwned 가 생긴다.
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { cwd: dir, env: { ...process.env, AITOP_NODE: process.execPath, AITOP_BIN: BIN, AITOP_HOOK: hook } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  try {
    const end = Date.now() + WAIT_MS;
    while (!out.includes('처음부터 대기') && Date.now() < end) await sleep(50);
    await sleep(1_500);
    const evil = 'e2enew00-$(touch pwned)';
    wait(evil, '새 대기', other.pid);
    const until = Date.now() + WAIT_MS;
    while (!(existsSync(log) && readFileSync(log, 'utf8').includes('e2enew00')) && Date.now() < until) await sleep(100);
    await sleep(500);
    const lines = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
    assert.deepEqual(lines, [`claude|${evil}|approve Bash`], '새 대기 세션에만 한 번 실행된다');
    assert.equal(existsSync(join(dir, 'pwned')), false, '세션 값이 명령으로 실행되지 않는다');
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
    other.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});

// 처리되지 않은 Promise 거부: 터미널을 되돌리고, 로그(--debug)에 남기고, 0 이 아닌 코드로 끝난다.
test('unhandledRejection 이면 화면을 되돌리고 0 이 아닌 코드로 끝나며 디버그 로그에 남긴다', { skip: !hasScript && 'util-linux script 없음', timeout: 60_000 }, async () => {
  makeSession();
  const dir = mkdtempSync(join(tmpdir(), 'aitop-reject-'));
  const preload = join(dir, 'reject.mjs');
  // aitop 이 대체 화면에 들어가는 순서를 쓰면 그 다음 차례에 거부를 일으킨다 (시간에 기대지 않는다). aitop 코드는 건드리지 않는다.
  writeFileSync(
    preload,
    `const write = process.stdout.write;
let fired = false;
process.stdout.write = function (chunk, ...rest) {
  if (!fired && String(chunk).includes('\\x1b[?1049h')) {
    fired = true;
    setImmediate(() => Promise.reject(new Error('boom token=abcdef123456')));
  }
  return write.call(this, chunk, ...rest);
};
`,
  );
  const cmd = 'stty cols 140 rows 45; exec "$AITOP_NODE" --import "$AITOP_PRELOAD" "$AITOP_BIN" --debug';
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { env: { ...process.env, AITOP_NODE: process.execPath, AITOP_BIN: BIN, AITOP_PRELOAD: pathToFileURL(preload).href, XDG_STATE_HOME: dir } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  try {
    const code = await Promise.race([exited, sleep(WAIT_MS * 2).then(() => 'timeout')]);
    assert.notEqual(code, 'timeout', '스스로 끝난다');
    assert.notEqual(code, 0, '0 이 아닌 코드로 끝난다');
    assert.ok(out.indexOf('\x1b[?1049h') >= 0, '실시간 화면에 들어갔다');
    assert.ok(out.lastIndexOf('\x1b[?1049l') > out.lastIndexOf('\x1b[?1049h'), '대체 화면에서 나온다');
    assert.ok(out.lastIndexOf('\x1b[?25h') > out.lastIndexOf('\x1b[?25l'), '커서를 되돌린다');
    assert.match(out, /aitop: 처리되지 않은 오류로 끝냅니다 \(boom token=••••\)/);
    assert.doesNotMatch(out, /abcdef123456/);
    const log = readFileSync(join(dir, 'aitop', 'aitop.log'), 'utf8');
    assert.match(log, /\[aitop\] unhandledRejection: Error: boom token=••••/);
    assert.doesNotMatch(log, /abcdef123456/);
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});

// p: 고른 세션을 맨 위에 고정하고, 정렬(s)을 바꿔도 맨 위에 남으며, 다시 누르면 풀린다. 색 없이(NO_COLOR) 본다.
test('p 로 세션을 맨 위에 고정·해제하고, s 로 정렬을 바꿔도 고정은 맨 위에 남는다', { skip: !hasScript && 'util-linux script 없음', timeout: 60_000 }, async () => {
  const fx = makeSession();
  // 세션 파일은 pid 마다 하나라서 둘째 세션은 다른 살아 있는 프로세스의 pid 를 쓴다.
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  fx.session({ sessionId: 'e2epin00-1', pid: other.pid, name: '둘째 세션', status: 'idle', cwd: '/work/top' });
  fx.transcript('e2epin00-1', [user('위'), assistant('p1', [{ type: 'text', text: '네' }], usage(50_000, 10))]);
  const cmd = 'stty cols 140 rows 30; exec "$AITOP_NODE" "$AITOP_BIN"';
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { env: { ...process.env, NO_COLOR: '1', AITOP_NODE: process.execPath, AITOP_BIN: BIN } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  const screen = () => out.split('\x1b[H').at(-1).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const NAMES = ['둘째 세션', 'e2e 세션'];
  const order = () => NAMES.map((n) => screen().split(/\r?\n/).findIndex((l) => l.includes(n)));
  const waitFor = async (ok, what) => {
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
      if (ok()) return;
      await sleep(50);
    }
    throw new Error(`${what} 화면이 나오지 않음\n${screen()}`);
  };
  const press = async (key) => {
    child.stdin.write(key);
    await sleep(200);
  };
  try {
    // 140x30 은 대시보드 크기다 (#480). 1 로 세션 표를 연 뒤 표에서 고정·정렬을 본다.
    await waitFor(() => screen().includes('Overview › 대시보드') && screen().includes('e2e 세션'), '대시보드');
    await press('1');
    await waitFor(() => !screen().includes('Overview ›') && order().every((i) => i >= 0), '첫');
    // 처음에 아래에 있는 세션으로 내려가 고정한다.
    const [a, b] = order();
    const lower = a > b ? NAMES[0] : NAMES[1];
    const pinnedFirst = () => {
      const [x, y] = order();
      return lower === NAMES[0] ? x < y : y < x;
    };
    assert.ok(!pinnedFirst());
    await press('j');
    await press('p');
    await waitFor(() => screen().includes(`★ ${lower}`), '고정 표시');
    assert.ok(pinnedFirst(), '고정한 세션이 맨 위로');
    assert.match(screen(), /\[p\] 고정 해제/, '색이 없어도 키 안내에 보인다');
    await press('s');
    await waitFor(() => /\[s\] 정렬:비용/.test(screen()), '비용순');
    assert.ok(pinnedFirst(), '정렬을 바꿔도 맨 위');
    await press('p');
    await waitFor(() => !screen().includes('★'), '고정 해제');
    await press('q');
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
    other.kill('SIGKILL');
  }
});

// 모니터 m (#441, #448): 열면 머리 줄·PC 한 줄·세션별 잔디가 보이고, 키 없이도 시계를 위해 1초마다 다시 그린다. Esc 로 닫고, Enter 는 그 세션 상세로.
test('m 은 모니터를 열고 닫으며, 열려 있는 동안만 저절로 다시 그리고, Enter 는 세션 상세로 간다 (#441, #448)', { skip: !hasScript && 'util-linux script 없음', timeout: 60_000 }, async () => {
  makeSession();
  const cmd = 'stty cols 120 rows 40; exec "$AITOP_NODE" "$AITOP_BIN"';
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { env: { ...process.env, NO_COLOR: '1', AITOP_NODE: process.execPath, AITOP_BIN: BIN } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  const frames = () => out.split('\x1b[H').length;
  const screen = () => out.split('\x1b[H').at(-1).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const waitFor = async (ok, what) => {
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end) {
      if (ok()) return;
      await sleep(50);
    }
    throw new Error(`${what} 화면이 나오지 않음\n${screen()}`);
  };
  const press = async (key) => {
    child.stdin.write(key);
    await sleep(200);
  };
  try {
    await waitFor(() => screen().includes('e2e 세션'), '첫');
    await press('m');
    await waitFor(() => screen().includes('aitop · 모니터') && screen().includes('세션별 활동') && /e2e 세션 +claude/.test(screen()), '모니터');
    assert.match(screen(), /\[m\] 닫기/);
    // NO_COLOR: 잔디 24칸이 글자 모양(· ░ ▒ ▓ █)으로 보이고, 쓴 칸이 하나 있다.
    // 기록 시각이 1분 전이라 정시 직후에 돌면 토큰이 지금 칸이 아니라 바로 앞 칸에 든다. 어느 칸인지는 보지 않는다.
    await waitFor(() => /e2e 세션 +claude +(?=(?:[·░▒▓█] ){24})(?:· )*[░▒▓█] /.test(screen()), '세션 잔디');
    // 키를 누르지 않아도 다시 그린다 (머리 줄 시계가 1초마다 바뀐다).
    const before = frames();
    await sleep(2600);
    assert.ok(frames() - before >= 2, `모니터가 열린 동안 저절로 다시 그린다 (${frames() - before})`);
    await press(KEY.esc);
    await waitFor(() => !screen().includes('aitop · 모니터'), '닫힘');
    await press('m');
    await waitFor(() => screen().includes('aitop · 모니터'), '다시 열림');
    await press(KEY.enter);
    await waitFor(() => !screen().includes('aitop · 모니터') && /footer 정리해줘|정리하겠습니다/.test(screen()), '세션 상세');
    await press('q');
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
  }
});

// 캐시 없는 긴 로딩(#182): 줄마다 진행률 대신 … 를 보이고, 로딩 중에도 q 로 바로 끝난다.
// 한 번에 읽는 양을 AITOP_TICK_BYTES 로 줄여 큰 기록을 여러 초에 나눠 읽게 한다.
test('로딩 중에는 숫자 자리에 … 를 두고, q 로 바로 끝난다', { skip: !hasScript && 'util-linux script 없음', timeout: 60_000 }, async () => {
  const fx = makeSession();
  const big = 'x'.repeat(1024 * 1024);
  fx.transcript(SESSION_ID, [user('긴 기록'), ...Array.from({ length: 12 }, (_, i) => assistant(`m${i}`, [{ type: 'text', text: big }], usage(1, 1)))]);
  const cmd = 'stty cols 100 rows 30; exec "$AITOP_NODE" "$AITOP_BIN"';
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { env: { ...process.env, AITOP_TICK_BYTES: String(64 * 1024), AITOP_NODE: process.execPath, AITOP_BIN: BIN } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  const screen = () => out.split('\x1b[H').at(-1).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const row = () => screen().split(/\r?\n/).find((l) => l.includes('e2e 세션')) ?? '';
  try {
    // 100x30 은 대시보드 크기다 (#480). 1 로 세션 표를 연다 (로딩 중에도 키를 받는다).
    const ready = Date.now() + WAIT_MS;
    while (!screen().includes('Overview ›') && Date.now() < ready) await sleep(50);
    child.stdin.write('1');
    const end = Date.now() + WAIT_MS;
    while (!row().includes('…') && Date.now() < end) await sleep(50);
    assert.match(row(), /…/, `로딩 중 화면이 나오지 않음\n${screen()}`);
    assert.doesNotMatch(screen(), /기록 읽는 중/);
    const t0 = Date.now();
    child.stdin.write('q');
    const code = await Promise.race([exited, sleep(8_000).then(() => 'timeout')]);
    assert.equal(code, 0, 'q 로 끝난다');
    // 느린 CI 에서도 흔들리지 않게 넉넉히 잡는다 (로딩이 끝나기를 기다리지 않는다는 것만 본다).
    assert.ok(Date.now() - t0 < 5_000, `바로 끝난다 (${Date.now() - t0}ms)`);
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
  }
});

test('터미널에서 --once 는 지금처럼 화면 높이만큼 내고 키 안내 줄을 둔다 (#292)', { skip: !hasScript && 'util-linux script 없음', timeout: 30_000 }, () => {
  makeSession();
  const cmd = 'stty cols 120 rows 30; exec "$AITOP_NODE" "$AITOP_BIN" --once';
  const r = spawnSync('script', ['-qfec', cmd, '/dev/null'], { env: { ...process.env, AITOP_NODE: process.execPath, AITOP_BIN: BIN, AITOP_LANG: 'en', NO_COLOR: '1' }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '').replace(/\n$/, '').split('\n');
  assert.equal(lines.length, 30);
  // NO_COLOR 이면 색 없이 키를 [q] 처럼 괄호로 보인다.
  assert.match(lines.at(-1), /\[\?\] keys\s+\[q\] quit/);
});

// 첫 실행 토스트 (#375): 캐시에 본 적 있음(hints.json)이 없으면 실시간 화면 키 줄에 한 번 띄우고 파일을 쓴다.
// 다시 띄우면 안 보이고, --once 는 띄우지도 쓰지도 않는다.
test('첫 실행 토스트는 hints.json 이 없을 때 한 번만 뜨고, --once 는 파일을 만들지 않는다', { skip: !hasScript && 'util-linux script 없음', timeout: 60_000 }, async () => {
  makeSession();
  const file = join(process.env.XDG_CACHE_HOME, 'aitop', 'hints.json');
  rmSync(file, { force: true });
  const env = { ...process.env, NO_COLOR: '1', AITOP_NODE: process.execPath, AITOP_BIN: BIN };
  const once = spawnSync('script', ['-qfec', 'stty cols 120 rows 30; exec "$AITOP_NODE" "$AITOP_BIN" --once', '/dev/null'], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(once.status, 0, once.stderr);
  assert.doesNotMatch(once.stdout, /처음이면:/);
  assert.ok(!existsSync(file), '--once 는 쓰지 않는다');
  // 실시간 화면을 띄워 세션 줄이 보인 뒤 잠깐 더 보고 끝낸다. 토스트가 한 번이라도 그려졌는지 돌려준다.
  const live = async () => {
    const child = spawn('script', ['-qfec', 'stty cols 120 rows 30; exec "$AITOP_NODE" "$AITOP_BIN"', '/dev/null'], { env });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    const exited = new Promise((resolve) => child.on('exit', resolve));
    const toast = () => /처음이면: ⏎ 상세 · n 다음 볼 세션 · \? 키 목록/.test(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''));
    try {
      const end = Date.now() + WAIT_MS;
      while (!out.includes('e2e 세션') && Date.now() < end) await sleep(50);
      const more = Date.now() + 2_000;
      while (!toast() && Date.now() < more) await sleep(50);
      const seen = toast();
      child.stdin.write('q');
      await Promise.race([exited, sleep(5_000)]);
      return seen;
    } finally {
      if (child.exitCode == null) child.kill('SIGKILL');
    }
  };
  assert.equal(await live(), true, '처음에는 뜬다');
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).firstRun >= 1, '띄울 때 파일을 쓴다');
  assert.equal(await live(), false, '다시 띄우면 안 뜬다');
});

// #389: t 로 테마를 이번 실행에만 돌린다. diff 화면에서도 듣고, 설정 파일은 바꾸지 않는다. NO_COLOR 면 토스트로 안내만 한다.
test('t 는 테마를 dark → light → contrast 로 돌리고 diff 에서도 들으며 설정 파일은 그대로, NO_COLOR 는 안내만 (#389)', { skip: !hasScript && 'util-linux script 없음', timeout: 90_000 }, async () => {
  makeSession();
  const dir = join(process.env.XDG_CONFIG_HOME, 'aitop');
  mkdirSync(dir, { recursive: true });
  const cfg = join(dir, 'config.json');
  const text = '{ "theme": "dark" }\n';
  writeFileSync(cfg, text);
  const mtime = statSync(cfg).mtimeMs;
  const env = { ...process.env, AITOP_NODE: process.execPath, AITOP_BIN: BIN };
  for (const k of ['NO_COLOR', 'AITOP_THEME', 'AITOP_COLOR_BLIND', 'COLORFGBG']) delete env[k];
  const live = (extra) => {
    const child = spawn('script', ['-qfec', 'stty cols 140 rows 45; exec "$AITOP_NODE" "$AITOP_BIN"', '/dev/null'], { env: { ...env, ...extra } });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    const exited = new Promise((resolve) => child.on('exit', resolve));
    const last = () => out.split('\x1b[H').at(-1);
    const screen = () => last().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    const waitFor = async (re, what) => {
      const end = Date.now() + WAIT_MS;
      while (Date.now() < end) {
        if (re.test(screen())) return;
        await sleep(50);
      }
      throw new Error(`${what} 화면이 나오지 않음\n${screen()}`);
    };
    const press = async (key) => {
      child.stdin.write(key);
      await sleep(200);
    };
    return { child, exited, last, waitFor, press };
  };
  const { hex, PALETTES } = await import('../../src/ui/theme.mjs');
  const fg = (name) => `38;2;${hex(PALETTES[name].text)}m`;

  const a = live({});
  try {
    await a.waitFor(/e2e 세션/, '첫');
    assert.ok(a.last().includes(fg('dark')), '설정 파일의 dark 로 시작');
    await a.press('t');
    await a.waitFor(/테마: light \(이번 실행만\)/, 't 한 번');
    assert.ok(a.last().includes(fg('light')), 'light 글자색으로 다시 그린다');
    // 변경 파일 목록 → diff 로 들어가 t 를 누른다 (D11).
    await a.press('f');
    await a.waitFor(/파일 선택/, '목록 포커스');
    await a.press(KEY.enter);
    await a.waitFor(/── ‹ src\/(app|footer)\.mjs/, 'diff');
    await a.press('t');
    await a.waitFor(/테마: contrast \(이번 실행만\)/, 'diff 에서 t');
    assert.ok(a.last().includes(fg('contrast')), 'diff 화면도 contrast 로');
    await a.press('t');
    await a.waitFor(/테마: dark \(이번 실행만\)/, '한 바퀴');
    await a.press('q');
    assert.equal(await Promise.race([a.exited, sleep(5_000).then(() => 'timeout')]), 0);
  } finally {
    if (a.child.exitCode == null) a.child.kill('SIGKILL');
  }
  assert.equal(readFileSync(cfg, 'utf8'), text, '설정 파일 내용은 그대로');
  assert.equal(statSync(cfg).mtimeMs, mtime, '설정 파일을 다시 쓰지 않는다');
  assert.deepEqual(readdirSync(dir), ['config.json'], '설정 폴더에 새 파일이 없다');

  const b = live({ NO_COLOR: '1' });
  try {
    await b.waitFor(/e2e 세션/, 'NO_COLOR 첫');
    await b.press('t');
    await b.waitFor(/색이 꺼져 있어 테마를 바꾸지 않음/, 'NO_COLOR 안내');
    assert.doesNotMatch(b.last(), /38;2;/, '색은 여전히 없다');
    await b.press('q');
    await Promise.race([b.exited, sleep(5_000)]);
  } finally {
    if (b.child.exitCode == null) b.child.kill('SIGKILL');
  }
});
