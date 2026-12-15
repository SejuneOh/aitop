// 모니터용 시스템·프로세스 사용량 수집기 (#439). 실제 /proc·ps·CIM·netstat 을 읽지 않는다. 모두 fixture 와 바꿔 끼운 시계로 준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSysStat, cpuTimes, parseNetDev, parseNetstat, parseProcStat, parseVmRss, procName, sumTrees, WINDOW_MS, NET_EVERY_MS, PROC_GAP_MS,
} from '../src/sysstat.mjs';
import { parsePs, parseCim, CIM_SCRIPT, processTable, _setWinScanner, createWinScanner } from '../src/procs.mjs';

// 바꿔 끼우는 시계.
function clock(t = 1_000_000) {
  const c = () => c.t;
  c.t = t;
  c.tick = (ms) => (c.t += ms);
  return c;
}

// 코어 2개짜리 가짜 os. busy·idle 을 ms 로 더해 간다. 부른 횟수를 센다.
function fakeOs({ total = 16e9, free = 4e9 } = {}) {
  const st = { user: 0, idle: 0, calls: 0, mem: 0, total, free };
  return {
    st,
    add(busy, idle) {
      st.user += busy;
      st.idle += idle;
    },
    cpus() {
      st.calls++;
      const times = { user: st.user / 2, nice: 0, sys: 0, irq: 0, idle: st.idle / 2 };
      return [{ times }, { times: { ...times } }];
    },
    totalmem: () => (st.mem++, st.total),
    freemem: () => st.free,
  };
}

// /proc/<pid>/stat 한 줄. ')' 뒤 칸: 1=ppid, 11=utime, 12=stime, 19=starttime.
const stat = (pid, name, ppid, utime, stime, start = 500) =>
  `${pid} (${name}) S ${ppid} ${pid} ${pid} 0 -1 4194560 0 0 0 0 ${utime} ${stime} 0 0 20 0 1 0 ${start} 1000 100`;
const status = (kb) => `Name:\tx\nVmPeak:\t 99 kB\nVmRSS:\t ${kb} kB\nThreads:\t1\n`;

const NET_DEV = (rx, tx, loRx = 999) => `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: ${loRx} 10 0 0 0 0 0 0 ${loRx} 10 0 0 0 0 0 0
  eth0: ${rx} 300 0 0 0 0 0 119 ${tx} 200 0 0 0 0 0 0
docker0: 100 1 0 0 0 0 0 0 50 1 0 0 0 0 0 0
`;

// macOS netstat -ib 모양 (Address 가 빈 <Link#> 줄, 같은 인터페이스의 inet 줄, 꺼진 인터페이스 *).
const NETSTAT = (rx, tx) => `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                         81034     0   12345678    81034     0   12345678     0
lo0        16384 127           localhost          81034     -   12345678    81034     -   12345678     -
gif0*      1280  <Link#2>                             0     0          0        0     0          0     0
en0        1500  <Link#6>    a4:83:e7:00:00:01  2400000     0 ${rx}  1500000     0 ${tx}     0
en0        1500  192.168.1     192.168.1.10     2400000     - ${rx}  1500000     - ${tx}     -
utun0      1380  <Link#15>                           10     0        200       12     0        300     0
`;

test('cpuTimes·parseNetDev·parseNetstat·parseProcStat·parseVmRss', () => {
  assert.deepEqual(cpuTimes([{ times: { user: 1, nice: 2, sys: 3, irq: 4, idle: 10 } }, { times: { user: 0, nice: 0, sys: 0, irq: 0, idle: 5 } }]), { idle: 15, total: 25, n: 2 });
  assert.deepEqual(parseNetDev(NET_DEV(1000, 400)), { rx: 1100, tx: 450 }, 'lo 는 빼고 나머지는 합한다');
  assert.equal(parseNetDev('Inter-|\n face |\n'), null);
  // en0 의 <Link#> 줄과 utun0 만 센다. lo0 와 inet 줄은 뺀다.
  assert.deepEqual(parseNetstat(NETSTAT(5000, 3000)), { rx: 5200, tx: 3300 });
  assert.equal(parseNetstat('garbage'), null);
  assert.deepEqual(parseProcStat(stat(7, 'node (x) y', 3, 40, 10, 1234)), { ppid: 3, ticks: 50, start: 1234 });
  assert.equal(parseProcStat('nope'), null);
  assert.equal(parseVmRss(status(2048)), 2048 * 1024);
  assert.equal(parseVmRss('Name:\tkthreadd\n'), 0);
});

test('procName: 실행 파일 이름 + 첫 인자까지만, 경로는 마지막 이름만', () => {
  assert.equal(procName(['/usr/bin/node', '/home/u/p/node_modules/.bin/vitest', 'run', '--secret=x'], 'linux'), 'node vitest');
  assert.equal(procName(['npm', 'test'], 'linux'), 'npm test');
  assert.equal(procName(['/bin/sleep'], 'linux'), 'sleep');
  assert.equal(procName(['C:\\Program Files\\nodejs\\node.exe', 'C:\\w\\build.js', '--x'], 'win32'), 'node build.js');
  assert.equal(procName([], 'linux'), '?');
  // 옵션·= 가 든 첫 인자는 비밀번호·토큰일 수 있어 실행 파일 이름만 보인다.
  assert.equal(procName(['/usr/bin/mysql', '-pSECRET', 'db'], 'linux'), 'mysql');
  assert.equal(procName(['curl', '--token=SECRET'], 'linux'), 'curl');
  assert.equal(procName(['env', 'API_KEY=SECRET', 'node'], 'linux'), 'env');
});

test('procName: 허용 목록 실행기만 첫 인자를 보이고, 주소·계정·비밀번호는 보이지 않는다', () => {
  // 허용 목록 밖 실행기는 이름만
  assert.equal(procName(['/usr/bin/curl', 'https://user:pw@host/x'], 'linux'), 'curl');
  assert.equal(procName(['psql', 'postgres://u:pw@db:5432/app'], 'linux'), 'psql');
  assert.equal(procName(['sshpass', 'hunter2', 'ssh', 'h'], 'linux'), 'sshpass');
  assert.equal(procName(['C:\\Windows\\System32\\runas.exe', '/user:admin', 'cmd'], 'win32'), 'runas');
  // 허용 목록 실행기라도 주소·계정 꼴 인자는 보이지 않는다
  assert.equal(procName(['git', 'https://u:pw@github.com/x.git'], 'linux'), 'git');
  assert.equal(procName(['node', 'user@host'], 'linux'), 'node');
  assert.equal(procName(['node', 'a:b'], 'linux'), 'node');
  assert.equal(procName(['node.exe', '/flag'], 'win32'), 'node');
  // 보이는 경우
  assert.equal(procName(['npm', 'test'], 'linux'), 'npm test');
  assert.equal(procName(['node', '/w/scripts/build.js'], 'linux'), 'node build.js');
  assert.equal(procName(['python', 'manage.py', 'runserver'], 'linux'), 'python manage.py');
  assert.equal(procName(['bash', '-c', 'echo hi'], 'linux'), 'bash');
  assert.equal(procName(['cargo', 'build'], 'linux'), 'cargo build');
  assert.equal(procName(['C:\\Program Files\\nodejs\\node.exe', 'C:\\w\\build.js'], 'win32'), 'node build.js');
  assert.ok(procName(['x', 'y'.repeat(100)], 'linux').length <= 40);
});

test('sumTrees: 트리 합, 하위 2개, 없는 pid 는 null, 순환 방지', () => {
  const nodes = new Map([
    [10, { ppid: 1, cpu: 0.1, rss: 100, argv: ['claude'] }],
    [11, { ppid: 10, cpu: 0.5, rss: 10, argv: ['bash', '-c'] }],
    [12, { ppid: 11, cpu: 0.8, rss: 20, argv: ['npm', 'test'] }],
    [13, { ppid: 10, cpu: 0.2, rss: 5, argv: ['git', 'status'] }],
    [14, { ppid: 10, cpu: 0, rss: 1, argv: ['zsh'] }],
    [20, { ppid: 21, cpu: 0, rss: 1, argv: ['a'] }],
    [21, { ppid: 20, cpu: 0, rss: 1, argv: ['b'] }],
  ]);
  const out = sumTrees(nodes, [10, 99, 20], 'linux');
  const a = out.get(10);
  assert.ok(Math.abs(a.cpu - 1.6) < 1e-9);
  assert.equal(a.rss, 136);
  assert.equal(a.count, 5);
  assert.deepEqual(a.top, [{ name: 'npm test', cpu: 0.8 }, { name: 'bash', cpu: 0.5 }]);
  assert.equal(out.get(99), null);
  assert.equal(out.get(20).count, 2);
  nodes.get(13).cpu = null;
  assert.equal(sumTrees(nodes, [10], 'linux').get(10).cpu, null, '모르는 값이 있으면 합도 모른다');
});

test('detail 꺼짐: os.cpus() 한 번과 메모리만, 다른 재료는 부르지 않는다', () => {
  const now = clock();
  const os = fakeOs();
  const boom = () => assert.fail('부르면 안 된다');
  const st = createSysStat({ now, os, platform: 'linux', readFile: boom, table: boom, runNetstat: boom });
  st.sample();
  assert.equal(st.series().cpu.length, 0, '첫 표본은 차이를 낼 수 없다');
  assert.deepEqual(st.series().mem, [{ t: now.t, used: 12e9, total: 16e9 }]);
  os.add(300, 700);
  now.tick(1000);
  st.sample({ detail: false, pids: [10] });
  assert.equal(os.st.calls, 2);
  const [pt] = st.series().cpu;
  assert.equal(pt.t, now.t);
  assert.ok(Math.abs(pt.v - 0.3) < 1e-9);
  const l = st.latest();
  assert.ok(Math.abs(l.cpu - 0.3) < 1e-9);
  assert.equal(l.cores, 2);
  assert.equal(l.rx, null);
  assert.equal(st.procs().size, 0);
  // 같은 순간에 다시 불러 차이가 없으면 점을 넣지 않는다.
  st.sample();
  assert.equal(st.series().cpu.length, 1);
});

test('고리 버퍼: 최근 3분만 둔다', () => {
  const now = clock();
  const os = fakeOs();
  const st = createSysStat({ now, os, platform: 'win32' });
  for (let i = 0; i < 400; i++) {
    os.add(10, 90);
    st.sample();
    now.tick(1000);
  }
  const s = st.series();
  const tLast = now.t - 1000;
  assert.ok(s.mem.every((p) => p.t >= tLast - WINDOW_MS));
  assert.equal(s.mem.length, 181);
  assert.equal(s.cpu.length, 181);
  assert.ok(s.cpu.every((p) => Math.abs(p.v - 0.1) < 1e-9));
  // series 는 복사본이다.
  s.cpu.length = 0;
  assert.equal(st.series().cpu.length, 181);
});

test('Linux: /proc/net/dev 차이로 초당 바이트, 카운터가 줄면 모름', () => {
  const now = clock();
  let net = NET_DEV(1000, 500);
  const st = createSysStat({ now, os: fakeOs(), platform: 'linux', readFile: (p) => (p === '/proc/net/dev' ? net : ''), table: () => ({ kind: 'proc', list: [] }) });
  st.sample({ detail: true });
  assert.equal(st.latest().rx, null);
  now.tick(2000);
  net = NET_DEV(5000, 2500);
  st.sample({ detail: true });
  assert.deepEqual(st.series().rx, [{ t: now.t, bps: 2000 }]);
  assert.deepEqual(st.series().tx, [{ t: now.t, bps: 1000 }]);
  now.tick(1000);
  net = NET_DEV(10, 2600);
  st.sample({ detail: true });
  assert.equal(st.latest().rx, null);
  assert.equal(st.latest().tx, 100);
  assert.equal(st.series().rx.length, 1);
  // 화면을 오래 닫았다 열면 긴 평균을 내지 않는다.
  now.tick(PROC_GAP_MS + 1);
  net = NET_DEV(99999, 99999);
  st.sample({ detail: true });
  assert.equal(st.series().tx.length, 2);
  assert.equal(st.latest().caps.net, true);
});

test('Linux: /proc/net/dev 를 못 읽으면 네트워크를 끈다', () => {
  const st = createSysStat({ now: clock(), os: fakeOs(), platform: 'linux', readFile: () => { throw new Error('ENOENT'); }, table: () => ({ kind: null, list: [] }) });
  st.sample({ detail: true, pids: [5] });
  assert.equal(st.latest().caps.net, false);
  assert.equal(st.latest().caps.procs, false);
  assert.equal(st.procs().get(5), null);
});

test('Linux: 프로세스 트리 CPU·RSS 합과 하위 2개, 첫 표본은 CPU 모름', () => {
  const now = clock();
  const files = new Map();
  const reads = [];
  const set = (ticks) => {
    files.set('/proc/100/stat', stat(100, 'claude', 1, ticks.a, 0));
    files.set('/proc/101/stat', stat(101, 'bash', 100, ticks.b, 0));
    files.set('/proc/102/stat', stat(102, 'node', 101, ticks.c, 0));
    files.set('/proc/200/stat', stat(200, 'other', 1, ticks.d, 0));
  };
  files.set('/proc/100/status', status(1000));
  files.set('/proc/101/status', status(10));
  files.set('/proc/102/status', status(500));
  files.set('/proc/200/status', status(77));
  const list = [
    { pid: 100, argv: ['/usr/bin/claude', '--resume', 'abc'] },
    { pid: 101, argv: ['/bin/bash', '-c', 'npm test -- --secret'] },
    { pid: 102, argv: ['/usr/bin/node', '/w/node_modules/.bin/vitest', 'run'] },
    { pid: 200, argv: ['other'] },
  ];
  const readFile = (p) => {
    reads.push(p);
    if (!files.has(p)) throw new Error('ENOENT ' + p);
    return files.get(p);
  };
  const st = createSysStat({ now, os: fakeOs(), platform: 'linux', readFile, table: () => ({ kind: 'proc', list }) });
  set({ a: 100, b: 10, c: 0, d: 5 });
  st.sample({ detail: true, pids: [100, 999] });
  const first = st.procs().get(100);
  assert.equal(first.cpu, null);
  assert.equal(first.rss, 1510 * 1024);
  assert.equal(first.count, 3);
  assert.equal(st.procs().get(999), null, '목록에 없는 pid');
  assert.ok(!reads.includes('/proc/200/status'), '트리 밖 프로세스의 status 는 읽지 않는다');

  // 2초 뒤: claude 20틱, bash 2틱, node 150틱 (100틱 = 1초)
  now.tick(2000);
  set({ a: 120, b: 12, c: 150, d: 5 });
  st.sample({ detail: true, pids: [100] });
  const p = st.procs().get(100);
  assert.ok(Math.abs(p.cpu - (0.1 + 0.01 + 0.75)) < 1e-9);
  assert.deepEqual(p.top.map((x) => x.name), ['node vitest', 'bash']);
  assert.ok(Math.abs(p.top[0].cpu - 0.75) < 1e-9);
  assert.equal(st.procs().has(999), false, '이번에 묻지 않은 pid 는 빠진다');
  // 결과에 명령줄 전체가 들지 않는다.
  assert.ok(!JSON.stringify(p).includes('secret'));
});

test('Linux: pid 를 다시 쓴 프로세스(시작 시각이 다름)는 직전 값과 빼지 않는다', () => {
  const now = clock();
  let s = stat(100, 'claude', 1, 1000, 0, 500);
  const st = createSysStat({ now, os: fakeOs(), platform: 'linux', readFile: (p) => (p.endsWith('/stat') ? s : status(1)), table: () => ({ kind: 'proc', list: [{ pid: 100, argv: ['claude'] }] }) });
  st.sample({ detail: true, pids: [100] });
  now.tick(1000);
  s = stat(100, 'claude', 1, 30, 0, 900);
  st.sample({ detail: true, pids: [100] });
  // 새 프로세스: 누계 30틱 전체가 이 1초 구간의 것.
  assert.ok(Math.abs(st.procs().get(100).cpu - 0.3) < 1e-9);
});

test('macOS: ps 의 %cpu·rss 칸을 그대로 합한다 (parsePs withUsage)', () => {
  const out = [
    '  500     1  12.5  204800 /usr/local/bin/claude --resume x',
    '  501   500  80,0   10240 /bin/zsh -c npm test',
    '  502   501   3.0    4096 node /x/jest.js',
    '  900     1   1.0    1024 /usr/bin/other',
  ].join('\n');
  const list = parsePs(out, () => true, true, true);
  assert.deepEqual(list[0], { pid: 500, ppid: 1, argv: ['/usr/local/bin/claude', '--resume', 'x'], cpu: 12.5, rss: 204800 * 1024 });
  assert.equal(list[1].cpu, 80, '쉼표 소수점 로케일');
  // 예전 형식 호출은 그대로다.
  assert.deepEqual(parsePs('  12  1 /bin/x', () => true, true), [{ pid: 12, ppid: 1, argv: ['/bin/x'] }]);

  const st = createSysStat({ now: clock(), os: fakeOs(), platform: 'darwin', table: () => ({ kind: 'ps', list }), runNetstat: async () => NETSTAT(0, 0) });
  st.sample({ detail: true, pids: [500] });
  const p = st.procs().get(500);
  assert.ok(Math.abs(p.cpu - 0.955) < 1e-9);
  assert.equal(p.rss, (204800 + 10240 + 4096) * 1024);
  assert.deepEqual(p.top.map((x) => x.name), ['zsh', 'node jest.js']);
  return st.settle();
});

test('macOS: netstat 은 detail 일 때만, 2초에 한 번, 뒤에서', async () => {
  const now = clock();
  let calls = 0;
  let rx = 1000;
  const runNetstat = async () => {
    calls++;
    return NETSTAT(rx, 0);
  };
  const st = createSysStat({ now, os: fakeOs(), platform: 'darwin', table: () => ({ kind: 'ps', list: [] }), runNetstat });
  st.sample({ detail: false });
  assert.equal(calls, 0);
  st.sample({ detail: true });
  await st.settle();
  assert.equal(calls, 1);
  now.tick(1000);
  st.sample({ detail: true });
  assert.equal(calls, 1, '2초가 안 지났다');
  now.tick(NET_EVERY_MS - 1000);
  rx = 7000;
  st.sample({ detail: true });
  await st.settle();
  assert.equal(calls, 2);
  // 차이 6000 바이트 / 2초. utun0 의 200 은 두 번 모두 같다.
  assert.deepEqual(st.series().rx, [{ t: now.t, bps: 3000 }]);
});

test('macOS: netstat 이 시간 안에 끝나지 않으면 버리고 다음 차례에 다시 묻는다', async () => {
  const now = clock();
  let calls = 0;
  const st = createSysStat({
    now, os: fakeOs(), platform: 'darwin', table: () => ({ kind: 'ps', list: [] }), netTimeoutMs: 20,
    runNetstat: () => {
      calls++;
      return new Promise(() => {});
    },
  });
  st.sample({ detail: true });
  await st.settle();
  assert.equal(st.latest().rx, null);
  now.tick(NET_EVERY_MS);
  st.sample({ detail: true });
  await st.settle();
  assert.equal(calls, 2);
});

test('Windows: CIM 의 CPU 시간·WorkingSet, 목록이 바뀔 때만 차이를 낸다, 네트워크 없음', () => {
  const b64 = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
  const cim = (t1, t2) => parseCim(b64([
    { p: 40, q: 4, n: 'claude.exe', c: 'claude.exe', s: 1000, t: t1, w: 300_000_000 },
    { p: 41, q: 40, n: 'node.exe', c: '"C:\\nodejs\\node.exe" C:\\w\\test.js --token=x', s: 2000, t: t2, w: 50_000_000 },
    // 부모 pid 40 을 쓰지만 claude 보다 먼저 뜬 다른 프로세스 (pid 재사용)
    { p: 42, q: 40, n: 'old.exe', c: 'old.exe', s: 500, t: 9_999_999, w: 1 },
  ]));
  const first = cim(1000, 0);
  assert.equal(first[0].cpuMs, 1000);
  assert.equal(first[0].rss, 300_000_000);
  // 예전 출력(칸 없음)은 예전 모양 그대로.
  assert.deepEqual(parseCim(JSON.stringify({ p: 7, n: 'a.exe', c: 'a.exe', s: 1 }))[0], { pid: 7, ppid: null, name: 'a.exe', argv: ['a.exe'], start: 1 });
  for (const k of ['KernelModeTime', 'UserModeTime', 'WorkingSetSize']) assert.match(CIM_SCRIPT, new RegExp(k));
  assert.equal(CIM_SCRIPT.match(/Get-CimInstance/g).length, 1, 'CIM 호출은 하나 그대로');

  const now = clock(10_000);
  let tab = { kind: 'cim', list: first, at: 10_000 };
  const st = createSysStat({ now, os: fakeOs(), platform: 'win32', table: () => tab });
  st.sample({ detail: true, pids: [40] });
  assert.equal(st.procs().get(40).cpu, null);
  assert.equal(st.procs().get(40).count, 2, 'pid 를 다시 쓴 프로세스는 하위로 세지 않는다');
  // 같은 목록이면 다시 내지 않는다.
  now.tick(1000);
  st.sample({ detail: true, pids: [40] });
  assert.equal(st.procs().get(40).cpu, null);
  // 5초 뒤 새 목록: claude 0.5초, node 2초 CPU 시간
  tab = { kind: 'cim', list: cim(1500, 2000), at: 15_000 };
  now.tick(4000);
  st.sample({ detail: true, pids: [40] });
  const p = st.procs().get(40);
  assert.ok(Math.abs(p.cpu - 0.5) < 1e-9);
  assert.equal(p.rss, 350_000_000);
  assert.deepEqual(p.top, [{ name: 'node test.js', cpu: 0.4 }]);
  assert.equal(st.latest().caps.net, false);
  assert.deepEqual(st.series().rx, []);
});

test('processTable: Windows 목록기의 목록과 받은 시각을 준다', () => {
  const list = [{ pid: 3, ppid: 1, argv: ['a.exe'], start: 1 }];
  const prev = _setWinScanner({ list: () => list, ok: () => true, at: () => 4242, startOf: () => null, ms: () => 1 });
  try {
    const t = processTable();
    assert.equal(t.kind, 'cim');
    assert.equal(t.at, 4242);
    assert.deepEqual(t.list, list);
  } finally {
    _setWinScanner(prev);
  }
});

// 실제 Windows 목록기(createWinScanner)를 끼운다. 매 초 sample 하고, 5초마다 뒤에서 새 목록을 받는다.
// scanAll 은 부를 때마다 새 배열을 주므로, 배열이 바뀐 것으로 새 목록을 가리면 목록 사이 4초 동안 CPU 가 null 이 된다 (리뷰 1차).
function winRig(asyncResults) {
  const now = clock(0);
  const b64 = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
  // 목록마다 claude 의 누계 CPU 시간(ms)
  const out = (ms) => b64([
    { p: 40, q: 4, n: 'claude.exe', c: 'claude.exe', s: 1, t: ms, w: 100 },
    { p: 41, q: 40, n: 'node.exe', c: 'node.exe x.js', s: 2, t: 0, w: 10 },
  ]);
  const queue = asyncResults.slice();
  const scanner = createWinScanner({
    now,
    runSync: () => out(0),
    runAsync: async () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return out(next);
    },
  });
  return { now, scanner };
}

test('Windows: 실제 목록기로 매 초 표본, 목록 사이에도 CPU 가 null 이 아니고 새 목록에서 바뀐다', async () => {
  const { now, scanner } = winRig([1000, 3500, 4000]);
  const prev = _setWinScanner(scanner);
  try {
    const st = createSysStat({ now, os: fakeOs(), platform: 'win32' });
    const cpu = [];
    for (let s = 0; s <= 16; s++) {
      now.t = s * 1000;
      st.sample({ detail: true, pids: [40] });
      cpu.push(st.procs().get(40)?.cpu ?? null);
      await scanner.settle();
    }
    // 0~5초: 첫 목록뿐이라 모름. 6초(5초에 받은 목록)부터는 늘 숫자다.
    assert.deepEqual(cpu.slice(0, 6), [null, null, null, null, null, null]);
    assert.ok(cpu.slice(6).every((v) => v != null), JSON.stringify(cpu));
    // 1초 / 5초 = 0.2, 다음 목록 2.5초 / 5초 = 0.5, 그다음 0.5초 / 5초 = 0.1
    assert.ok(cpu.slice(6, 11).every((v) => Math.abs(v - 0.2) < 1e-9), JSON.stringify(cpu));
    assert.ok(cpu.slice(11, 16).every((v) => Math.abs(v - 0.5) < 1e-9), JSON.stringify(cpu));
    assert.ok(Math.abs(cpu[16] - 0.1) < 1e-9, JSON.stringify(cpu));
  } finally {
    _setWinScanner(prev);
  }
});

test('Windows: 목록기가 한 번 실패해 직전 목록을 둘 때 CPU 를 null·0 으로 바꾸지 않고 직전 숫자를 둔다', async () => {
  const { now, scanner } = winRig([1000, new Error('timeout'), 3500]);
  const prev = _setWinScanner(scanner);
  try {
    const st = createSysStat({ now, os: fakeOs(), platform: 'win32' });
    const cpu = [];
    for (let s = 0; s <= 16; s++) {
      now.t = s * 1000;
      st.sample({ detail: true, pids: [40] });
      cpu.push(st.procs().get(40)?.cpu ?? null);
      await scanner.settle();
    }
    // 10초의 실패 뒤에도 0.2 를 그대로 둔다. 15초에 받은 목록은 10초 사이 2.5초 → 0.25.
    assert.ok(cpu.slice(6, 16).every((v) => Math.abs(v - 0.2) < 1e-9), JSON.stringify(cpu));
    assert.ok(Math.abs(cpu[16] - 0.25) < 1e-9, JSON.stringify(cpu));
    assert.equal(scanner.ok(), true);
  } finally {
    _setWinScanner(prev);
  }
});
