// AITOP_PROF (#372): 갱신 한 번의 시간 측정. 자기 시간 나누기, 줄 모양, 파일 열기·쓰기 실패, 요약, 꺼졌을 때.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';

const BIN = fileURLToPath(new URL('../bin/aitop.mjs', import.meta.url));
const fx = makeClaudeHome();
const SID = 'prof0000-0000-4000-8000-000000000001';
fx.session({ sessionId: SID, name: 'prof 세션', status: 'idle' });
fx.transcript(SID, [user('안녕'), assistant('m1', [{ type: 'text', text: '네' }], usage(100, 20))]);

const { prof, timed, _setClock, takeTimes, bump, takeCounts, tickLine, eldMs, eldStats, startProf, recordTick, noteDraw, finishProf, resetProf, profPath, ELD_RES_MS, SRC_NAMES, MS_NAMES } = await import('../src/prof.mjs');
const { collect } = await import('../src/collect.mjs');
const { render } = await import('../src/ui.mjs');
const { t } = await import('../src/i18n.mjs');

test.after(() => {
  resetProf();
  rmSync(dirname(fx.home), { recursive: true, force: true });
});
test.afterEach(() => resetProf());

const tmp = () => mkdtempSync(join(tmpdir(), 'aitop-prof-test-'));

// 시험용 가짜 루프 지연 감시. 값은 ns.
const fakeMonitor = (values = []) => () => {
  const v = [...values].sort((a, b) => a - b);
  return {
    enable() {},
    disable() {},
    reset() {},
    get count() {
      return v.length;
    },
    get max() {
      return v.at(-1) ?? 0;
    },
    percentile: (p) => v[Math.min(v.length - 1, Math.ceil((p / 100) * v.length) - 1)] ?? 0,
  };
};

// 직접 재는 루프 지연 타이머를 돌리지 않는다 (가짜 시계로 도는 시험용).
const noTimer = () => null;

// 파일 대신 줄을 모으는 쓰기.
function memWriter() {
  const lines = [];
  return {
    lines,
    open: () => 99,
    write: (fd, buf, off, len) => {
      lines.push(buf.subarray(off, off + len).toString());
      return len;
    },
    parsed: () => lines.join('').trim().split('\n').map((l) => JSON.parse(l)),
  };
}

test('timed: 꺼져 있으면 fn 결과만 돌려주고 아무것도 쌓지 않는다', () => {
  assert.equal(prof.on, false);
  assert.equal(timed('claude', () => 42), 42);
  assert.deepEqual(takeTimes(), {});
});

test('timed: 겹친 구간은 자기 시간으로 나뉜다', () => {
  prof.on = true;
  let clock = 0;
  const now = () => clock;
  timed('codex', () => {
    clock += 3;
    timed('procs', () => (clock += 4), now);
    clock += 3;
  }, now);
  assert.deepEqual(takeTimes(), { codex: 6, procs: 4 });
});

test('timed: fn 이 던져도 시간은 더하고 예외는 그대로 나간다', () => {
  prof.on = true;
  assert.throws(() => timed('claude', () => {
    throw new Error('boom');
  }), /boom/);
  assert.ok('claude' in takeTimes());
});

test('collect: prof 를 주면 수집원별 시간과 예산이 붙는다', () => {
  prof.on = true;
  const data = collect({ prof: true, budgetBytes: 1024 * 1024, budgetMs: 60, showEnded: true });
  assert.deepEqual(Object.keys(data.prof.budgets).sort(), ['agy', 'claude', 'codex', 'cowork', 'gemini', 'usage']);
  assert.ok(data.prof.budgets.claude.read > 0);
  assert.ok(data.prof.budgets.claude.left <= 1024 * 1024);
  assert.ok(data.prof.ms >= 0);
  const times = takeTimes();
  for (const k of ['claude', 'cowork', 'codex', 'gemini', 'agy', 'usage', 'limits']) assert.ok(k in times, k);
});

test('collect: prof 를 주지 않으면 data.prof 가 없다', () => {
  const data = collect({ showEnded: true });
  assert.equal('prof' in data, false);
});

test('측정을 켜도 같은 데이터로 그린 화면은 같다', () => {
  const view = (data) => ({ data, selectedId: SID, showDetail: 'auto', showEnded: true, frame: 0, filter: '', tab: 'now', costMode: 'api', sort: 'default', group: 'none', pins: [], ready: true, settings: {} });
  // 경과 시간 같은 시각 의존 값이 두 번 사이에 바뀌지 않게 시계를 멈춘다 (부하가 큰 전체 실행에서 흔들리지 않게).
  const realNow = Date.now;
  const fixed = realNow();
  Date.now = () => fixed;
  try {
    const off = collect({ showEnded: true });
    prof.on = true;
    const on = collect({ showEnded: true, prof: true });
    prof.on = false;
    assert.ok(on.prof);
    assert.deepEqual(render(view(on), 140, 40), render(view(off), 140, 40));
  } finally {
    Date.now = realNow;
  }
});

const KEYS = ['type', 'n', 't', 'gapMs', 'cause', 'ready', 'more', 'shown', 'sessions', 'syncMs', 'refreshMs', 'collectMs', 'src', 'ms', 'draw', 'profWriteMs'];

test('tickLine: 줄 모양', () => {
  const text = tickLine({ n: 1, t: 10, gapMs: null, cause: 'tick', ready: true, more: false, shown: true, sessions: 2, refreshMs: 5.123, collectMs: 4, budgets: { claude: { read: 10, left: Infinity, deadline: Infinity, exhausted: false, endedAt: 0 }, usage: { read: 0, left: 100, deadline: 1050, exhausted: true, endedAt: 1000 } }, times: { claude: 1.234, procs: 0.5 }, draw: { n: 2, renderMs: 3, writeMs: 1, bytes: 300 }, profWriteMs: 0.1 });
  assert.equal(text.indexOf('\n'), text.length - 1);
  const l = JSON.parse(text);
  assert.deepEqual(Object.keys(l), KEYS);
  assert.deepEqual(Object.keys(l.src), ['claude', 'cowork', 'codex', 'gemini', 'agy', 'usage']);
  assert.deepEqual(Object.keys(l.ms), ['agyApp', 'procs', 'limits', 'tools', 'remote', 'sysstat', 'resources', 'series']);
  assert.deepEqual(l.src.claude, { ms: 1.23, bytes: 10, leftBytes: null, leftMs: null, exhausted: false });
  assert.deepEqual(l.src.usage, { ms: 0, bytes: 0, leftBytes: 100, leftMs: 50, exhausted: true });
  assert.equal(l.ms.procs, 0.5);
  assert.equal(l.refreshMs, 5.12);
  assert.equal(l.syncMs, 5.12, 'syncMs 가 없으면 refreshMs');
});

test('bump: 켜져 있을 때만 이름별 횟수를 쌓고, tickLine 은 횟수가 있을 때만 counts 를 넣는다 (#385)', () => {
  const was = prof.on;
  prof.on = false;
  bump('agyAppQuick');
  assert.deepEqual(takeCounts(), {});
  prof.on = true;
  try {
    bump('agyAppQuick');
    bump('agyAppQuick', 2);
    bump('agyAppFull');
    assert.deepEqual(takeCounts(), { agyAppQuick: 3, agyAppFull: 1 });
    assert.deepEqual(takeCounts(), {}, '꺼낸 뒤에는 비어 있다');
  } finally {
    prof.on = was;
  }
  const l = JSON.parse(tickLine({ n: 1, t: 0, counts: { agyAppFull: 4 } }));
  assert.deepEqual(l.counts, { agyAppFull: 4 });
  assert.equal('counts' in JSON.parse(tickLine({ n: 1, t: 0 })), false);
});

test('eldStats: 루프 지연 표본이 없으면 null', () => {
  assert.equal(eldStats(fakeMonitor([])()), null);
  assert.deepEqual(eldStats(fakeMonitor([20e6, 30e6])()), { n: 2, p50: 10, p95: 20, max: 20 });
});

test('eldMs: 감시 간격을 빼고 0 아래는 0', () => {
  assert.equal(ELD_RES_MS, 10);
  assert.equal(eldMs(9.4e6), 0);
  assert.equal(eldMs(156.1e6), 146.1);
});

test('profPath: 앞의 ~ 는 홈 폴더로, 상대 경로는 실행 폴더 기준', () => {
  assert.equal(profPath('~/p.jsonl', '/home/u', '/w'), resolve('/home/u/p.jsonl'));
  assert.equal(profPath('~', '/home/u', '/w'), resolve('/home/u'));
  assert.equal(profPath('p.jsonl', '/home/u', '/w'), resolve('/w', 'p.jsonl'));
  assert.equal(profPath('/tmp/~x', '/home/u', '/w'), resolve('/tmp/~x'));
});

test('startProf: 폴더가 없으면 열지 않고 오류 코드를 돌려준다', () => {
  const dir = tmp();
  try {
    const res = startProf(join(dir, '없는폴더', 'p.jsonl'), {}, { monitor: fakeMonitor(), timer: noTimer });
    assert.deepEqual(res, { ok: false, error: 'ENOENT' });
    assert.equal(prof.on, false);
    assert.equal(existsSync(join(dir, '없는폴더')), false);
    assert.equal(finishProf({ t }), '', '시작하지 않았으면 요약도 없다');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('startProf: 파일은 0600 으로 덧붙여 만든다', () => {
  const dir = tmp();
  try {
    const path = join(dir, 'p.jsonl');
    assert.deepEqual(startProf(path, { version: 'x' }, { monitor: fakeMonitor(), timer: noTimer }), { ok: true });
    assert.equal(prof.on, true);
    finishProf({ t });
    startProf(path, {}, { monitor: fakeMonitor(), timer: noTimer });
    finishProf({ t });
    const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.filter((l) => l.type === 'start').length, 2);
    assert.equal(lines.filter((l) => l.type === 'summary').length, 2);
    assert.equal(lines[0].version, 'x');
    assert.equal(lines[0].v, 1);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('쓰기 실패: 측정을 끄고 요약에 오류 코드를 남긴다', () => {
  const m = memWriter();
  let fail = false;
  const write = (fd, buf, off, len) => {
    if (fail) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    return m.write(fd, buf, off, len);
  };
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write, monitor: fakeMonitor(), timer: noTimer }).ok);
  recordTick({ start: 1, cause: 'tick', sessions: 0, refreshMs: 1, collectMs: 1 });
  fail = true;
  recordTick({ start: 2, cause: 'tick', sessions: 0, refreshMs: 1, collectMs: 1 });
  assert.equal(prof.on, false);
  // 꺼진 뒤에는 timed 가 쌓지 않는다.
  timed('claude', () => 1);
  assert.deepEqual(takeTimes(), {});
  const text = finishProf({ t });
  assert.match(text, /기록 중단: ENOSPC/);
  assert.equal(m.parsed().filter((l) => l.type === 'tick').length, 1);
});

test('쓰기가 일부만 되면 남은 바이트를 한 번 더 쓴다', () => {
  const m = memWriter();
  let first = true;
  const write = (fd, buf, off, len) => {
    if (first && len > 5) {
      first = false;
      return m.write(fd, buf, off, 5);
    }
    return m.write(fd, buf, off, len);
  };
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write, monitor: fakeMonitor(), timer: noTimer }).ok);
  assert.equal(m.parsed()[0].type, 'start');
});

test('finishProf: 요약 한 줄과 p50·p95, 두 번째는 빈 문자열', () => {
  const m = memWriter();
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write: m.write, monitor: fakeMonitor([20e6]), timer: noTimer }).ok);
  for (let i = 1; i <= 100; i++) {
    // 가짜 시계: 부를 때마다 i 씩 흐르므로 claude 자기 시간은 i.
    let clock = 0;
    timed('claude', () => {}, () => (clock += i));
    noteDraw(i, 0, 0);
    recordTick({ start: i, cause: 'tick', ready: true, sessions: 1, refreshMs: i, collectMs: i });
  }
  const text = finishProf({ t, clean: (s) => s.replace('x', 'y') });
  assert.equal(text.split('\n').length, 1);
  assert.match(text, /^측정 100틱 \d+s · claude p50 [\d.]+ p95 [\d.]+ · 그리기 [\d.]+\/[\d.]+ · 갱신 동기 p95 [\d.]+ max [\d.]+ · 루프 지연 max [\d.]+ · 시작 구간 max 0 ms \(\/y\/p\.jsonl\)$/);
  assert.equal(finishProf({ t }), '');
  const sum = m.parsed().at(-1);
  assert.equal(sum.type, 'summary');
  assert.equal(sum.ticks, 100);
  assert.ok(Math.abs(sum.collect.p50 - 50) <= 1, `p50 ${sum.collect.p50}`);
  assert.ok(Math.abs(sum.collect.p95 - 95) <= 1, `p95 ${sum.collect.p95}`);
  assert.ok(Math.abs(sum.collect.max - 100) <= 1, `max ${sum.collect.max}`);
  assert.ok(Math.abs(sum.sync.p95 - 95) <= 1, `sync p95 ${sum.sync.p95}`);
  assert.equal(sum.over, false, '기준(갱신 동기 p95 100ms) 아래');
  assert.deepEqual(sum.startup, { ticks: 0, maxSyncMs: 0, maxLagMs: 0 });
  assert.equal(sum.eld.max, 10);
  assert.equal(sum.writeError, null);
  assert.deepEqual(m.parsed().filter((l) => l.type === 'tick').map((l) => l.n).slice(0, 3), [1, 2, 3]);
  assert.equal(m.parsed()[2].gapMs, 1);
});

test('finishProf: 시작 구간(준비 완료 전)의 막힘은 따로 적고 기준 판정에 넣지 않는다', () => {
  const m = memWriter();
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write: m.write, monitor: fakeMonitor(), timer: noTimer }).ok);
  recordTick({ start: 1, cause: 'tick', ready: false, sessions: 0, syncMs: 900, refreshMs: 880, collectMs: 870 });
  for (let i = 0; i < 20; i++) recordTick({ start: 2 + i, cause: 'tick', ready: true, sessions: 0, syncMs: 20, refreshMs: 20, collectMs: 15 });
  const text = finishProf({ t });
  assert.match(text, /시작 구간 max 900 ms/);
  assert.doesNotMatch(text, /기준 초과/);
  const sum = m.parsed().at(-1);
  assert.equal(sum.over, false);
  assert.deepEqual(sum.startup, { ticks: 1, maxSyncMs: 900, maxLagMs: 0 });
  assert.ok(Math.abs(sum.sync.max - 20) <= 0.1, `sync max ${sum.sync.max}`);
});

// 리드 실험: 갱신 직후 monitorEventLoopDelay 를 비우면 그 갱신의 막힘을 놓친다. 실제 시계로 갱신마다 150ms 를 막는다.
test('갱신마다 150ms 를 막으면 요약 숫자에 막힘이 드러나고 기준 초과가 된다', { timeout: 30_000 }, async () => {
  const m = memWriter();
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write: m.write }).ok);
  for (let i = 0; i < 6; i++) {
    await sleep(40);
    const start = performance.now();
    timed('claude', () => {
      while (performance.now() - start < 150);
    });
    const ms = performance.now() - start;
    recordTick({ start, cause: 'tick', ready: true, sessions: 1, refreshMs: ms, collectMs: ms });
  }
  await sleep(40);
  const text = finishProf({ t });
  const sum = m.parsed().at(-1);
  assert.equal(sum.over, true, text);
  assert.match(text, /기준 초과/);
  assert.ok(sum.sync.p95 >= 140, `sync p95 ${sum.sync.p95}`);
  assert.ok(sum.lag.max >= 130, `lag max ${sum.lag.max}`);
  assert.ok(sum.src.claude.p95 >= 140, `claude p95 ${sum.src.claude.p95}`);
  // 틱 줄의 갱신별 동기 시간도 막힘을 보인다.
  for (const l of m.parsed().filter((x) => x.type === 'tick')) assert.ok(l.syncMs >= 140, `syncMs ${l.syncMs}`);
});

// 실제 시계로 재면 부하 중에 측정 구간 밖(정렬, GC 등)의 시간이 커져 흔들렸다 (#429).
// 읽을 때마다 1ms 씩 가는 가짜 시계를 끼우면, 측정 구간 밖의 시간은 맨 위 구간 사이의 시계 읽기 횟수만 남는다.
test('collect: 수집원별 자기 시간의 합이 collectMs 와 맞는다', () => {
  prof.on = true;
  let tick = 0;
  const prev = _setClock(() => ++tick);
  try {
    for (let i = 0; i < 3; i++) {
      takeTimes();
      const data = collect({ prof: true, showEnded: true });
      const times = takeTimes();
      const sum = [...SRC_NAMES, ...MS_NAMES].reduce((a, k) => a + (times[k] ?? 0), 0);
      assert.ok(sum > 0, '수집원 시간이 잡힌다');
      // 맨 위 구간: claude cowork codex gemini agy usage series procs limits 9개. 그 앞뒤와 사이의 틈이 10번 (각 1ms).
      assert.equal(data.prof.ms - sum, 10, `합 ${sum}, collectMs ${data.prof.ms}`);
    }
  } finally {
    _setClock(prev);
  }
});

test('startProf: 이미 있는 파일의 권한은 바꾸지 않는다', { skip: process.platform === 'win32' && 'POSIX 권한 없음' }, () => {
  const dir = tmp();
  try {
    const path = join(dir, 'p.jsonl');
    writeFileSync(path, '');
    chmodSync(path, 0o644);
    assert.ok(startProf(path, {}, { monitor: fakeMonitor(), timer: noTimer }).ok);
    finishProf({ t });
    assert.equal(statSync(path).mode & 0o777, 0o644);
    assert.equal(readFileSync(path, 'utf8').split('\n').filter(Boolean).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// FIFO 를 쓰기로 열면 읽는 쪽이 없을 때 멈춘다. 다른 프로세스에서 돌려, 멈추면 제한 시간에 걸리게 한다.
const hasMkfifo = process.platform !== 'win32' && spawnSync('mkfifo', ['--version']).status === 0;
test('startProf: 보통 파일이 아니면(FIFO) 멈추지 않고 열지 않는다', { skip: !hasMkfifo && 'mkfifo 없음' }, () => {
  const dir = tmp();
  try {
    const path = join(dir, 'fifo');
    assert.equal(spawnSync('mkfifo', [path]).status, 0);
    const mod = new URL('../src/prof.mjs', import.meta.url).href;
    const code = `const { startProf } = await import(${JSON.stringify(mod)}); console.log(JSON.stringify(startProf(${JSON.stringify(path)})));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(r.error, undefined, '멈추지 않는다');
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'ENOTFILE' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const flag of ['--once', '--json']) {
  test(`AITOP_PROF 는 ${flag} 에서 파일을 만들지 않는다`, () => {
    const dir = tmp();
    try {
      const path = join(dir, 'p.jsonl');
      const r = spawnSync(process.execPath, [BIN, flag], { encoding: 'utf8', env: { ...process.env, AITOP_PROF: path } });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(existsSync(path), false);
      assert.equal(r.stderr, '', '안내 없이 조용히 무시한다');
      if (flag === '--json') JSON.parse(r.stdout);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
