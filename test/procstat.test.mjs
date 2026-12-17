// 세션별 CPU·메모리 표본 (#459). 실제 /proc·ps 를 읽지 않는다. 모두 가짜 stat·ps 출력과 바꿔 끼운 시계로 준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProcStat, parseStat, parseCpuTime, parsePsTable, pageSizeFrom, rootsOf, childMap, treeOf, cpuPercent, sumTree, wantsResources,
  DISCOVER_MS, CPU_GAP_MS, SAMPLE_GAP_MS,
} from '../src/procstat.mjs';
import { toJson } from '../src/json.mjs';

function clock(t = 1_000_000) {
  const c = () => c.t;
  c.t = t;
  c.tick = (ms) => (c.t += ms);
  return c;
}

// /proc/<pid>/stat 한 줄. ticks 는 utime 에, stime 은 0. rss 는 페이지.
const STAT = (pid, { comm = 'node', ppid = 1, ticks = 0, start = 1000, rss = 100 } = {}) => {
  const f = ['S', ppid, pid, pid, 0, -1, 4194304, 0, 0, 0, 0, ticks, 0, 0, 0, 20, 0, 1, 0, start, 123456, rss];
  return `${pid} (${comm}) ${f.join(' ')} 0 0 0`;
};

// 가짜 /proc. procs: Map(pid → { ppid, ticks, start, rss }). 읽은 파일 수를 센다.
function fakeProc(entries) {
  const procs = new Map(entries);
  const st = { reads: 0, lists: 0 };
  return {
    procs,
    st,
    listPids: () => (st.lists++, [...procs.keys()]),
    readFile: (path) => {
      st.reads++;
      const pid = Number(/^\/proc\/(\d+)\/stat$/.exec(path)?.[1]);
      const p = procs.get(pid);
      if (!p) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return STAT(pid, p);
    },
  };
}

const live = (pid, extra = {}) => ({ tool: 'claude', id: `s${pid}`, pid, live: true, status: 'idle', ...extra });

test('parseStat: 괄호·공백이 든 명령 이름, ppid·utime+stime·starttime·rss', () => {
  const s = '42 (my (odd) cmd) S 7 42 42 0 -1 0 0 0 0 0 150 50 0 0 20 0 3 0 9999 1234 77 0';
  assert.deepEqual(parseStat(s), { ppid: 7, ticks: 200, start: 9999, rssPages: 77 });
  assert.equal(parseStat('garbage'), null);
  assert.equal(parseStat(''), null);
  // 커널 스레드처럼 rss 가 0 이면 0.
  assert.equal(parseStat(STAT(3, { rss: 0 })).rssPages, 0);
});

test('pageSizeFrom: 4KB·16KB·64KB 를 맞추고, 모르면 4096', () => {
  assert.equal(pageSizeFrom(4096 * 1000 + 300, 1000), 4096);
  assert.equal(pageSizeFrom(16384 * 500, 500), 16384);
  assert.equal(pageSizeFrom(65536 * 10, 10), 65536);
  assert.equal(pageSizeFrom(0, 10), 4096);
  assert.equal(pageSizeFrom(1000, 0), 4096);
  assert.equal(pageSizeFrom(100, 10), 4096);
});

test('parseCpuTime: macOS ps time 칸 모양들', () => {
  assert.equal(parseCpuTime('0:01.50'), 1.5);
  assert.equal(parseCpuTime('12:34.56'), 754.56);
  assert.equal(parseCpuTime('1:02:03.5'), 3723.5);
  assert.equal(parseCpuTime('2-01:00:00'), 2 * 86400 + 3600);
  assert.equal(parseCpuTime('00:00:07'), 7);
  assert.equal(parseCpuTime('x'), null);
  assert.equal(parseCpuTime(''), null);
});

test('parsePsTable: pid·ppid·rss(KB→바이트)·time, 못 읽는 줄은 건너뛴다', () => {
  const t = parsePsTable('  100     1  2048   0:01.00\n  101   100   512   1:00.00\nbad line\n  102   100   10   ??\n');
  assert.deepEqual([...t.keys()], [100, 101]);
  assert.deepEqual(t.get(100), { ppid: 1, cpuSec: 1, rss: 2048 * 1024 });
  assert.equal(t.get(101).cpuSec, 60);
});

test('rootsOf: 이 기기의 살아 있는 세션 pid 만, 같은 pid 를 쓰는 세션 수', () => {
  const r = rootsOf([
    live(10),
    live(20, { tool: 'codex', id: 'a' }),
    live(20, { tool: 'codex', id: 'b' }),
    live(30, { host: 'box' }),
    live(40, { live: false }),
    live(50, { status: 'ended' }),
    { tool: 'cowork', id: 'c', pid: null, live: true },
  ]);
  assert.deepEqual([...r], [[10, 1], [20, 2]]);
});

test('treeOf: 하위 프로세스를 모으고, 다른 세션 pid·aitop 자신 아래로는 내려가지 않는다', () => {
  // 10 → 11 → 12, 10 → 20(다른 세션) → 21, 10 → 99(aitop) → 98, 고리 5 ↔ 6
  const kids = childMap(new Map([[10, 1], [11, 10], [12, 11], [20, 10], [21, 20], [99, 10], [98, 99], [5, 6], [6, 5]]));
  assert.deepEqual(treeOf(kids, 10, new Set([10, 20]), 99).sort(), [10, 11, 12]);
  assert.deepEqual(treeOf(kids, 20, new Set([10, 20])).sort(), [20, 21]);
  assert.deepEqual(treeOf(kids, 5).sort(), [5, 6]);
});

test('cpuPercent: 한 코어 = 100, 너무 짧은 간격·음수는 모른다', () => {
  assert.equal(cpuPercent(0.5, 1000), 50);
  assert.equal(cpuPercent(3, 1000), 300);
  assert.equal(cpuPercent(0.01, 50), null);
  assert.equal(cpuPercent(-1, 1000), null);
});

test('sumTree: root 의 직전 값이 없으면 cpu null, 새로 뜬 자식은 cpu 에서 빠지고 rss 에는 든다', () => {
  const now = { 1: { cpuSec: 2, rss: 100, key: '1' }, 2: { cpuSec: 5, rss: 50, key: '2' } };
  const read = (pid) => now[pid] ?? null;
  assert.deepEqual(sumTree([1, 2], read, new Map(), 1000), { cpu: null, rss: 150, procs: 2 });
  const prev = new Map([['1', { cpuSec: 1, t: 0 }]]);
  assert.deepEqual(sumTree([1, 2, 3], read, prev, 1000), { cpu: 100, rss: 150, procs: 2 });
  assert.equal(sumTree([7], read, prev, 1000), null);
});

test('Linux: 트리 합 CPU%·RSS, 훑기 사이에는 트리에 든 stat 만 읽는다', () => {
  const c = clock();
  // 10(세션) → 11 → 12, 20(무관), 30(다른 세션)
  const fx = fakeProc([
    [10, { ppid: 1, ticks: 100, rss: 1000 }],
    [11, { ppid: 10, ticks: 50, rss: 500 }],
    [12, { ppid: 11, ticks: 0, rss: 100 }],
    [20, { ppid: 1, ticks: 999, rss: 9 }],
    [30, { ppid: 1, ticks: 0, rss: 10 }],
  ]);
  const ps = createProcStat({ platform: 'linux', now: c, readFile: fx.readFile, listPids: fx.listPids, pageSize: 4096, selfPid: 4242 });
  assert.equal(ps.method, 'proc');
  const sessions = [live(10), live(30)];
  assert.equal(ps.sample(sessions), true);
  ps.attach(sessions);
  // 첫 표본: 직전 값이 없어 cpu 는 모르고, 메모리는 안다.
  assert.deepEqual(sessions[0].resources, { cpu: null, rss: 1600 * 4096, procs: 3, shared: 1, at: c.t });
  assert.equal(fx.st.lists, 1);

  // 1초 뒤: 10 이 0.5초, 12 가 0.25초 썼다 (틱 100/초). 20 은 세지 않는다.
  c.tick(1000);
  fx.procs.get(10).ticks += 50;
  fx.procs.get(12).ticks += 25;
  fx.procs.get(20).ticks += 100;
  fx.st.reads = 0;
  ps.sample(sessions);
  const next = [live(10), live(30)];
  ps.attach(next);
  assert.equal(next[0].resources.cpu, 75);
  assert.equal(next[1].resources.cpu, 0);
  assert.equal(fx.st.lists, 1, '훑기 사이에는 목록을 다시 읽지 않는다');
  assert.equal(fx.st.reads, 4, '트리에 든 프로세스(10·11·12·30)의 stat 만');

  // 간격이 안 되면 재지 않는다.
  c.tick(SAMPLE_GAP_MS - 1);
  assert.equal(ps.sample(sessions), false);

  // DISCOVER_MS 가 지나면 다시 훑어 새 자식(13)을 센다.
  c.tick(DISCOVER_MS);
  fx.procs.set(13, { ppid: 10, ticks: 0, rss: 400 });
  ps.sample(sessions);
  ps.attach(next);
  assert.equal(fx.st.lists, 2);
  assert.equal(next[0].resources.procs, 4);
});

test('Linux: pid 를 다시 쓴 프로세스(시작 시각이 다름)는 빼고, 죽은 자식은 사라진다', () => {
  const c = clock();
  const fx = fakeProc([
    [10, { ppid: 1, ticks: 0, rss: 100 }],
    [11, { ppid: 10, ticks: 0, rss: 100, start: 1000 }],
    [12, { ppid: 10, ticks: 0, rss: 100 }],
  ]);
  const ps = createProcStat({ platform: 'linux', now: c, readFile: fx.readFile, listPids: fx.listPids, pageSize: 1, selfPid: 1 });
  const s = [live(10)];
  ps.sample(s);
  c.tick(1000);
  fx.procs.set(11, { ppid: 10, ticks: 5000, rss: 7777, start: 5000 });
  fx.procs.delete(12);
  ps.sample(s);
  ps.attach(s);
  assert.deepEqual({ cpu: s[0].resources.cpu, rss: s[0].resources.rss, procs: s[0].resources.procs }, { cpu: 0, rss: 100, procs: 1 });
});

test('Linux: 처음 보는 세션 pid 는 다음 정기 훑기를 기다리지 않고 다시 훑는다', () => {
  const c = clock();
  const fx = fakeProc([[10, { ppid: 1 }]]);
  const ps = createProcStat({ platform: 'linux', now: c, readFile: fx.readFile, listPids: fx.listPids, pageSize: 1, selfPid: 1 });
  ps.sample([live(10)]);
  fx.procs.set(50, { ppid: 1, rss: 3 });
  c.tick(3000);
  const s = [live(10), live(50)];
  ps.sample(s);
  ps.attach(s);
  assert.equal(fx.st.lists, 2);
  assert.equal(s[1].resources.rss, 3);
});

test('Linux: 표본 사이가 CPU_GAP_MS 보다 멀면 cpu 는 모른다', () => {
  const c = clock();
  const fx = fakeProc([[10, { ppid: 1 }]]);
  const ps = createProcStat({ platform: 'linux', now: c, readFile: fx.readFile, listPids: fx.listPids, pageSize: 1, selfPid: 1 });
  ps.sample([live(10)]);
  c.tick(CPU_GAP_MS + 1);
  const s = [live(10)];
  ps.sample(s);
  ps.attach(s);
  assert.equal(s[0].resources.cpu, null);
});

test('Linux prime: 수집 전에 받은 CPU 시간으로 수집 뒤 첫 표본부터 cpu 를 낸다 (--json)', () => {
  const c = clock();
  const fx = fakeProc([[10, { ppid: 1, ticks: 0 }], [11, { ppid: 10, ticks: 0 }]]);
  const ps = createProcStat({ platform: 'linux', now: c, readFile: fx.readFile, listPids: fx.listPids, pageSize: 1, selfPid: 1 });
  ps.prime();
  c.tick(2000);
  fx.procs.get(11).ticks += 100;
  const s = [live(10)];
  ps.sample(s, { force: true });
  ps.attach(s);
  assert.equal(s[0].resources.cpu, 50);
  assert.equal(fx.st.lists, 1, 'prime 의 훑기를 그대로 쓴다');
});

test('macOS: ps 표 한 번을 뒤에서 부르고, 두 번째 표본부터 cpu 를 낸다', async () => {
  const c = clock();
  let cpu = 1;
  let calls = 0;
  const table = () => `  10     1  2048   0:${String(cpu).padStart(2, '0')}.00\n  11    10  1024   0:00.00\n  12     1   999   5:00.00\n`;
  const runPs = () => (calls++, Promise.resolve(table()));
  const ps = createProcStat({ platform: 'darwin', now: c, runPs, selfPid: 1 });
  assert.equal(ps.method, 'ps');
  const s = [live(10)];
  ps.sample(s);
  // 뒤에서 도는 동안 다시 불러도 겹쳐 띄우지 않는다.
  ps.sample(s, { force: true });
  await ps.settle();
  ps.attach(s);
  assert.deepEqual(s[0].resources, { cpu: null, rss: 3072 * 1024, procs: 2, shared: 1, at: c.t });
  c.tick(2000);
  cpu = 2;
  ps.sample(s);
  await ps.settle();
  ps.attach(s);
  assert.equal(s[0].resources.cpu, 50);
  assert.equal(calls, 2);
});

test('macOS prime: ps 를 수집 전에 바로 띄워, 두 표본 간격이 수집 시간에 가깝다 (--json)', async () => {
  const c = clock();
  let cpuSec = 0;
  const started = [];
  // ps 는 시작 순간의 표를 내고 40ms 뒤에 끝난다.
  const runPs = () => {
    started.push(c.t);
    const text = `  10     1  2048   0:${cpuSec.toFixed(2).padStart(5, '0')}\n`;
    return new Promise((resolve) => setTimeout(() => {
      c.tick(40);
      resolve(text);
    }, 0));
  };
  const ps = createProcStat({ platform: 'darwin', now: c, runPs, selfPid: 1 });
  ps.prime();
  // 동기 수집 500ms. 그동안 에이전트가 0.25초 CPU 를 썼다.
  c.tick(500);
  cpuSec = 0.25;
  await ps.settle();
  const s = [live(10)];
  ps.sample(s, { force: true });
  await ps.settle();
  ps.attach(s);
  assert.equal(started.length, 2);
  assert.ok(started[1] - started[0] >= 500, `두 ps 시작 간격 ${started[1] - started[0]}ms`);
  assert.notEqual(s[0].resources.cpu, null);
  assert.ok(Math.abs(s[0].resources.cpu - 46.3) < 1, `cpu ${s[0].resources.cpu}`);
});

test('macOS: ps 가 실패하면 값을 붙이지 않고 다음 차례에 다시 해 본다', async () => {
  const c = clock();
  let fail = true;
  const runPs = () => (fail ? Promise.reject(new Error('timeout')) : Promise.resolve('  10  1  4  0:00.00\n'));
  const ps = createProcStat({ platform: 'darwin', now: c, runPs, selfPid: 1 });
  const s = [live(10)];
  ps.sample(s);
  await ps.settle();
  ps.attach(s);
  assert.equal(s[0].resources, undefined);
  fail = false;
  c.tick(1000);
  ps.sample(s);
  await ps.settle();
  ps.attach(s);
  assert.equal(s[0].resources.rss, 4096);
});

test('Windows 등: 지원하지 않아 아무것도 읽지 않고 붙이지 않는다', async () => {
  for (const platform of ['win32', 'freebsd']) {
    let touched = 0;
    const ps = createProcStat({ platform, hasProc: false, readFile: () => touched++, listPids: () => (touched++, []), runPs: () => (touched++, Promise.resolve('')) });
    assert.equal(ps.method, null);
    ps.prime();
    assert.equal(ps.sample([live(10)], { force: true }), false);
    await ps.settle();
    const s = [live(10)];
    ps.attach(s);
    assert.equal(s[0].resources, undefined);
    assert.equal(touched, 0);
  }
});

test('세션 연결: 같은 pid 를 쓰는 Codex app-server 세션은 같은 값과 shared, 원격·끝난 세션은 붙이지 않는다', () => {
  const c = clock();
  const fx = fakeProc([[10, { ppid: 1, rss: 5 }], [30, { ppid: 1 }]]);
  const ps = createProcStat({ platform: 'linux', now: c, readFile: fx.readFile, listPids: fx.listPids, pageSize: 1, selfPid: 1 });
  const s = [live(10, { tool: 'codex', id: 'a' }), live(10, { tool: 'codex', id: 'b' }), live(30, { host: 'box' }), live(30, { live: false, status: 'ended' })];
  ps.sample(s);
  ps.attach(s);
  assert.equal(s[0].resources.shared, 2);
  assert.equal(s[1].resources, s[0].resources);
  assert.equal(s[2].resources, undefined);
  assert.equal(s[3].resources, undefined);
});

test('wantsResources: 그 값을 보이는 화면이 켤 때만 참 (지금 화면은 켜지 않는다)', () => {
  assert.equal(wantsResources({}), false);
  assert.equal(wantsResources(null), false);
  assert.equal(wantsResources({ wantResources: true }), true);
});

test('--json: 세션 resources 와 맨 위 resources.method (필드 추가만, schema 1 그대로)', () => {
  const at = Date.UTC(2026, 11, 17, 0, 0, 0);
  const data = { at, usage: null, limits: null, sessions: [live(10, { resources: { cpu: 12.5, rss: 2048, procs: 3, shared: 1, at } }), live(11)] };
  const j = toJson(data, '0.0.0', { resources: 'proc' });
  assert.equal(j.schema, 1);
  assert.deepEqual(j.resources, { method: 'proc' });
  assert.deepEqual(j.sessions[0].resources, { cpu: 12.5, rss: 2048, procs: 3, shared: 1, at: '2026-12-17T00:00:00.000Z' });
  assert.equal(j.sessions[1].resources, null);
  assert.deepEqual(toJson(data, '0.0.0').resources, { method: null });
});
