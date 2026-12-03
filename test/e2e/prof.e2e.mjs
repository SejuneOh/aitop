// AITOP_PROF (#372): 가상 터미널(util-linux script)에서 실시간 화면을 띄워 측정 파일과 끝낼 때의 요약을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BIN, makeSession } from './session.mjs';

const hasScript = spawnSync('script', ['--version'], { encoding: 'utf8' }).stdout?.includes('util-linux');
const skip = !hasScript && 'util-linux script 없음';

// 실시간 화면을 띄우고 ms 기다린 뒤 q 로 끝낸다. 출력 전체와 종료 코드를 돌려준다.
async function runLive(env, { ms = 2_500, cwd } = {}) {
  const cmd = 'stty cols 140 rows 45; exec "$AITOP_NODE" "$AITOP_BIN"';
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { cwd, env: { ...process.env, AITOP_NODE: process.execPath, AITOP_BIN: BIN, ...env } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  try {
    await sleep(ms);
    child.stdin.write('q');
    const code = await Promise.race([exited, sleep(5_000).then(() => 'timeout')]);
    return { out, code };
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
  }
}

test('AITOP_PROF: 실시간 화면에서 틱마다 한 줄, q 로 끝내면 요약 줄과 stderr 요약', { skip, timeout: 60_000 }, async () => {
  const fx = makeSession();
  const dir = mkdtempSync(join(tmpdir(), 'aitop-prof-'));
  try {
    const path = join(dir, 'p.jsonl');
    const { out, code } = await runLive({ AITOP_PROF: path });
    assert.equal(code, 0);
    const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines[0].type, 'start');
    assert.equal(lines.at(-1).type, 'summary');
    const ticks = lines.filter((l) => l.type === 'tick');
    assert.ok(ticks.length >= 2, `틱 줄 ${ticks.length}개`);
    for (const l of ticks) {
      assert.ok(typeof l.src.claude.ms === 'number' && l.src.claude.ms >= 0);
      assert.ok(l.syncMs >= l.refreshMs, '주기 갱신의 동기 시간은 refresh 에 그리기까지 더한 것');
    }
    // 고정 세션의 기록을 읽은 바이트가 보인다. 세션 이름·경로는 쓰지 않는다.
    assert.ok(ticks.some((l) => l.src.claude.bytes > 0));
    assert.doesNotMatch(readFileSync(path, 'utf8'), /e2e 세션|\/work\/demo/);
    // 요약은 대체 화면에서 나온 뒤에 쓴다.
    const after = out.slice(out.lastIndexOf('\x1b[?1049l'));
    assert.match(after, /aitop: 측정 \d+틱 .*갱신 동기 p95 [\d.]+ max [\d.]+ · 루프 지연 max [\d.]+ · 시작 구간 max [\d.]+ ms/);
    const sum = lines.at(-1);
    assert.ok(sum.sync && sum.lag && sum.startup && typeof sum.over === 'boolean');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(join(fx.home, '..'), { recursive: true, force: true });
  }
});

test('AITOP_PROF 없이 실행하면 측정 파일이 생기지 않는다', { skip, timeout: 60_000 }, async () => {
  const fx = makeSession();
  const dir = mkdtempSync(join(tmpdir(), 'aitop-prof-'));
  try {
    // 빈 값은 꺼짐이다.
    const { code } = await runLive({ AITOP_PROF: '' }, { ms: 1_500, cwd: dir });
    assert.equal(code, 0);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(join(fx.home, '..'), { recursive: true, force: true });
  }
});

test('AITOP_PROF 경로의 폴더가 없으면 한 줄 알리고 화면은 그대로 뜬다', { skip, timeout: 60_000 }, async () => {
  const fx = makeSession();
  const dir = mkdtempSync(join(tmpdir(), 'aitop-prof-'));
  try {
    const path = join(dir, 'missing', 'p.jsonl');
    const { out, code } = await runLive({ AITOP_PROF: path }, { ms: 1_500 });
    assert.equal(code, 0);
    assert.match(out, /AITOP_PROF 파일을 열 수 없어 측정을 끕니다 \(.*: ENOENT\)/);
    assert.match(out, /e2e 세션/);
    assert.equal(existsSync(join(dir, 'missing')), false, '폴더를 만들지 않는다');
    assert.doesNotMatch(out, /aitop: 측정/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(join(fx.home, '..'), { recursive: true, force: true });
  }
});
