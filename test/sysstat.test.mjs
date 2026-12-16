// 모니터 PC 한 줄의 시스템 CPU·RAM·네트워크 수집기 (#439, #448). 실제 /proc·netstat 을 읽지 않는다. 모두 fixture 와 바꿔 끼운 시계로 준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSysStat, cpuTimes, parseNetDev, parseNetstat, NET_EVERY_MS, NET_GAP_MS, CPU_GAP_MS } from '../src/sysstat.mjs';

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

test('cpuTimes·parseNetDev·parseNetstat', () => {
  assert.deepEqual(cpuTimes([{ times: { user: 1, nice: 2, sys: 3, irq: 4, idle: 10 } }, { times: { user: 0, nice: 0, sys: 0, irq: 0, idle: 5 } }]), { idle: 15, total: 25, n: 2 });
  assert.deepEqual(parseNetDev(NET_DEV(1000, 400)), { rx: 1100, tx: 450 }, 'lo 는 빼고 나머지는 합한다');
  assert.equal(parseNetDev('Inter-|\n face |\n'), null);
  // en0 의 <Link#> 줄과 utun0 만 센다. lo0 와 inet 줄은 뺀다.
  assert.deepEqual(parseNetstat(NETSTAT(5000, 3000)), { rx: 5200, tx: 3300 });
  assert.equal(parseNetstat('garbage'), null);
});

test('CPU·RAM: os.cpus() 시간 차이와 totalmem·freemem, 첫 표본은 CPU 모름', () => {
  const now = clock();
  const os = fakeOs();
  const st = createSysStat({ now, os, platform: 'win32' });
  st.sample();
  assert.equal(st.latest().cpu, null, '첫 표본은 차이를 낼 수 없다');
  assert.deepEqual(st.latest().mem, { used: 12e9, total: 16e9 });
  os.add(300, 700);
  now.tick(1000);
  st.sample();
  assert.equal(os.st.calls, 2);
  const l = st.latest();
  assert.equal(l.t, now.t);
  assert.ok(Math.abs(l.cpu - 0.3) < 1e-9);
  assert.equal(l.cores, 2);
  assert.equal(l.rx, null);
  assert.equal(l.caps.net, false, 'Windows 는 네트워크를 읽지 않는다');
  // 같은 순간에 다시 불러 차이가 없으면 직전 값을 둔다.
  st.sample();
  assert.ok(Math.abs(st.latest().cpu - 0.3) < 1e-9);
  assert.deepEqual(Object.keys(st).sort(), ['latest', 'sample', 'settle'], '세션별 프로세스·고리 버퍼는 없다 (#448)');
});

test('CPU: 닫혔다 다시 열려 표본 사이가 벌어지면 닫힌 동안의 평균을 내지 않고 다음 표본까지 모른다', () => {
  const now = clock();
  const os = fakeOs();
  const st = createSysStat({ now, os, platform: 'win32' });
  st.sample();
  os.add(500, 500);
  now.tick(1000);
  st.sample();
  assert.ok(Math.abs(st.latest().cpu - 0.5) < 1e-9);
  // 닫혀 있던 1분: 그동안 PC 는 거의 놀았다.
  os.add(600, 59_400);
  now.tick(60_000);
  st.sample();
  assert.equal(st.latest().cpu, null, `${CPU_GAP_MS}ms 넘게 벌어지면 -`);
  os.add(900, 100);
  now.tick(1000);
  st.sample();
  assert.ok(Math.abs(st.latest().cpu - 0.9) < 1e-9, '다음 표본부터 이번 1초 값');
});

test('Linux: /proc/net/dev 차이로 초당 바이트, 카운터가 줄면 모름, 오래 닫았다 열면 처음부터', () => {
  const now = clock();
  let net = NET_DEV(1000, 500);
  const st = createSysStat({ now, os: fakeOs(), platform: 'linux', readFile: (p) => (p === '/proc/net/dev' ? net : '') });
  st.sample();
  assert.equal(st.latest().rx, null);
  now.tick(2000);
  net = NET_DEV(5000, 2500);
  st.sample();
  assert.equal(st.latest().rx, 2000);
  assert.equal(st.latest().tx, 1000);
  now.tick(1000);
  net = NET_DEV(10, 2600);
  st.sample();
  assert.equal(st.latest().rx, null);
  assert.equal(st.latest().tx, 100);
  now.tick(NET_GAP_MS + 1);
  net = NET_DEV(99999, 99999);
  st.sample();
  assert.equal(st.latest().tx, null, '긴 평균을 내지 않는다');
  assert.equal(st.latest().caps.net, true);
});

test('Linux: /proc/net/dev 를 못 읽으면 네트워크를 끈다', () => {
  const st = createSysStat({ now: clock(), os: fakeOs(), platform: 'linux', readFile: () => { throw new Error('ENOENT'); } });
  st.sample();
  assert.equal(st.latest().caps.net, false);
  assert.equal(st.latest().rx, null);
});

test('macOS: netstat 은 2초에 한 번, 뒤에서', async () => {
  const now = clock();
  let calls = 0;
  let rx = 1000;
  const runNetstat = async () => {
    calls++;
    return NETSTAT(rx, 0);
  };
  const st = createSysStat({ now, os: fakeOs(), platform: 'darwin', runNetstat });
  st.sample();
  await st.settle();
  assert.equal(calls, 1);
  now.tick(1000);
  st.sample();
  assert.equal(calls, 1, '2초가 안 지났다');
  now.tick(NET_EVERY_MS - 1000);
  rx = 7000;
  st.sample();
  await st.settle();
  assert.equal(calls, 2);
  // 차이 6000 바이트 / 2초. utun0 의 200 은 두 번 모두 같다.
  assert.equal(st.latest().rx, 3000);
});

test('macOS: netstat 이 시간 안에 끝나지 않으면 버리고 다음 차례에 다시 묻는다', async () => {
  const now = clock();
  let calls = 0;
  const st = createSysStat({
    now, os: fakeOs(), platform: 'darwin', netTimeoutMs: 20,
    runNetstat: () => {
      calls++;
      return new Promise(() => {});
    },
  });
  st.sample();
  await st.settle();
  assert.equal(st.latest().rx, null);
  now.tick(NET_EVERY_MS);
  st.sample();
  await st.settle();
  assert.equal(calls, 2);
});
