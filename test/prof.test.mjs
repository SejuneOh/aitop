// AITOP_PROF (#372): 갱신 한 번의 시간 측정. 자기 시간 나누기, 줄 모양, 파일 열기·쓰기 실패, 요약, 꺼졌을 때.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';

const BIN = fileURLToPath(new URL('../bin/aitop.mjs', import.meta.url));
const fx = makeClaudeHome();
const SID = 'prof0000-0000-4000-8000-000000000001';
fx.session({ sessionId: SID, name: 'prof 세션', status: 'idle' });
fx.transcript(SID, [user('안녕'), assistant('m1', [{ type: 'text', text: '네' }], usage(100, 20))]);

const { prof, timed, takeTimes, tickLine, eldMs, eldStats, startProf, recordTick, noteDraw, finishProf, resetProf, profPath, ELD_RES_MS } = await import('../src/prof.mjs');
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
  const off = collect({ showEnded: true });
  prof.on = true;
  const on = collect({ showEnded: true, prof: true });
  prof.on = false;
  assert.ok(on.prof);
  on.at = off.at;
  assert.deepEqual(render(view(on), 140, 40), render(view(off), 140, 40));
});

const KEYS = ['type', 'n', 't', 'gapMs', 'cause', 'ready', 'more', 'shown', 'sessions', 'refreshMs', 'collectMs', 'src', 'ms', 'draw', 'eld', 'profWriteMs'];

test('tickLine: 줄 모양', () => {
  const text = tickLine({ n: 1, t: 10, gapMs: null, cause: 'tick', ready: true, more: false, shown: true, sessions: 2, refreshMs: 5.123, collectMs: 4, budgets: { claude: { read: 10, left: Infinity, deadline: Infinity, exhausted: false, endedAt: 0 }, usage: { read: 0, left: 100, deadline: 1050, exhausted: true, endedAt: 1000 } }, times: { claude: 1.234, procs: 0.5 }, draw: { n: 2, renderMs: 3, writeMs: 1, bytes: 300 }, eld: null, profWriteMs: 0.1 });
  assert.equal(text.indexOf('\n'), text.length - 1);
  const l = JSON.parse(text);
  assert.deepEqual(Object.keys(l), KEYS);
  assert.deepEqual(Object.keys(l.src), ['claude', 'cowork', 'codex', 'gemini', 'agy', 'usage']);
  assert.deepEqual(Object.keys(l.ms), ['agyApp', 'procs', 'limits', 'tools', 'remote']);
  assert.deepEqual(l.src.claude, { ms: 1.23, bytes: 10, leftBytes: null, leftMs: null, exhausted: false });
  assert.deepEqual(l.src.usage, { ms: 0, bytes: 0, leftBytes: 100, leftMs: 50, exhausted: true });
  assert.equal(l.ms.procs, 0.5);
  assert.equal(l.refreshMs, 5.12);
  assert.equal(l.eld, null);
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
  assert.equal(profPath('~/p.jsonl', '/home/u', '/w'), '/home/u/p.jsonl');
  assert.equal(profPath('~', '/home/u', '/w'), '/home/u');
  assert.equal(profPath('p.jsonl', '/home/u', '/w'), '/w/p.jsonl');
  assert.equal(profPath('/tmp/~x', '/home/u', '/w'), '/tmp/~x');
});

test('startProf: 폴더가 없으면 열지 않고 오류 코드를 돌려준다', () => {
  const dir = tmp();
  try {
    const res = startProf(join(dir, '없는폴더', 'p.jsonl'), {}, { monitor: fakeMonitor() });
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
    assert.deepEqual(startProf(path, { version: 'x' }, { monitor: fakeMonitor() }), { ok: true });
    assert.equal(prof.on, true);
    finishProf({ t });
    startProf(path, {}, { monitor: fakeMonitor() });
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
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write, monitor: fakeMonitor() }).ok);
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
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write, monitor: fakeMonitor() }).ok);
  assert.equal(m.parsed()[0].type, 'start');
});

test('finishProf: 요약 한 줄과 p50·p95, 두 번째는 빈 문자열', () => {
  const m = memWriter();
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write: m.write, monitor: fakeMonitor([20e6]) }).ok);
  for (let i = 1; i <= 100; i++) {
    // 가짜 시계: 부를 때마다 i 씩 흐르므로 claude 자기 시간은 i.
    let clock = 0;
    timed('claude', () => {}, () => (clock += i));
    noteDraw(i, 0, 0);
    recordTick({ start: i, cause: 'tick', sessions: 1, refreshMs: i, collectMs: i });
  }
  const text = finishProf({ t, clean: (s) => s.replace('x', 'y') });
  assert.equal(text.split('\n').length, 1);
  assert.match(text, /^측정 100틱 \d+s · claude p50 [\d.]+ p95 [\d.]+ · 그리기 [\d.]+\/[\d.]+ · 루프 지연 p95 10 max 10 ms \(\/y\/p\.jsonl\)$/);
  assert.equal(finishProf({ t }), '');
  const sum = m.parsed().at(-1);
  assert.equal(sum.type, 'summary');
  assert.equal(sum.ticks, 100);
  assert.ok(Math.abs(sum.collect.p50 - 50) <= 1, `p50 ${sum.collect.p50}`);
  assert.ok(Math.abs(sum.collect.p95 - 95) <= 1, `p95 ${sum.collect.p95}`);
  assert.ok(Math.abs(sum.collect.max - 100) <= 1, `max ${sum.collect.max}`);
  assert.equal(sum.over, false);
  assert.equal(sum.writeError, null);
  assert.deepEqual(m.parsed().filter((l) => l.type === 'tick').map((l) => l.n).slice(0, 3), [1, 2, 3]);
  assert.equal(m.parsed()[2].gapMs, 1);
});

test('finishProf: 루프 지연이 기준(p95 100ms 또는 max 300ms)을 넘으면 표시한다', () => {
  const m = memWriter();
  assert.ok(startProf('/x/p.jsonl', {}, { open: m.open, write: m.write, monitor: fakeMonitor([5e6, 5e6, 400e6]) }).ok);
  recordTick({ start: 1, cause: 'tick', sessions: 0, refreshMs: 1, collectMs: 1 });
  assert.match(finishProf({ t }), /루프 지연 p95 390 max 390 ms .* · 기준 초과 \(루프 지연 p95 100ms 또는 max 300ms\)$/);
  assert.equal(m.parsed().at(-1).over, true);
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
