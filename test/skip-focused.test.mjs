// 보고 있는 Zellij pane 의 끝남 알림 생략 (#428). zellij 는 부르지 않는다. 모두 _setRunner fixture 로 준다.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { _setRunner, focusedPanes, keepAlerts, parseClients } from '../src/where.mjs';
import { createNotifier, fireKind, notifyOptions } from '../src/notify.mjs';
import { resolveConfig } from '../src/config.mjs';
import { KNOWN } from '../src/cli/options.mjs';
import { parseCli } from '../src/cli/args.mjs';

const HEAD = 'CLIENT_ID ZELLIJ_PANE_ID RUNNING_COMMAND';
const ONE = `${HEAD}\n1 terminal_18 claude --resume x\n`;
const TWO = `${HEAD}\n1 terminal_18 claude --resume x\n2 terminal_3 bash\n3 plugin_2 \n`;
const BIN = '/usr/bin/zellij';

const where = (session, pane, extra = {}) => ({ mux: 'zellij', session, pane, tab: null, attachable: true, ...extra });
const sess = (id, w, extra = {}) => ({ id, tool: 'claude', project: 'demo', cwd: '/r', state: 'idle', where: w, ...extra });

afterEach(() => _setRunner(null, () => null));

// runner: 부른 인자를 남기고 out(인자) 를 돌려준다 (함수면 그 값, Error 면 reject).
function runner(out) {
  const calls = [];
  _setRunner(async (file, args) => {
    calls.push([file, ...args]);
    const v = typeof out === 'function' ? out(args) : out;
    if (v instanceof Error) throw v;
    return v;
  }, () => BIN);
  return calls;
}

// 가짜 알리미: 데스크톱 알림 도구와 훅 호출을 나눠 남긴다.
function notifier({ notify = true } = {}) {
  const calls = [];
  const n = createNotifier({ notify, onWaiting: 'echo', env: { PATH: '/bin' }, platform: 'linux', notifier: { kind: 'notify-send', path: '/x/notify-send' }, spawnFn: (file, args, o) => (calls.push({ file, args, env: o.env }), { once() {}, kill() {} }) });
  return { n, desk: () => calls.filter((c) => c.file === '/x/notify-send'), hook: () => calls.filter((c) => c.env?.AITOP_EVENT), calls };
}

test('list-clients 출력: 머리가 맞을 때만, 둘째 열 terminal_N 만', () => {
  assert.deepEqual(parseClients(ONE), new Set(['18']));
  assert.deepEqual(parseClients(TWO), new Set(['18', '3']));
  assert.deepEqual(parseClients(`${HEAD}\n`), new Set(), '머리만 있으면 붙은 화면 없음');
  assert.equal(parseClients(''), null);
  assert.equal(parseClients('No active zellij sessions found.'), null);
  assert.equal(parseClients('1 terminal_18 claude'), null, '머리 없는 출력은 모르는 모양');
});

test('focusedPanes: 정확한 argv, 셸 없음, 같은 세션 동시 호출은 한 번', async () => {
  const calls = runner(ONE);
  const [a, b] = await Promise.all([focusedPanes('magpie'), focusedPanes('magpie')]);
  assert.deepEqual(a, new Set(['18']));
  assert.equal(a, b);
  assert.deepEqual(calls, [[BIN, '--session', 'magpie', 'action', 'list-clients']]);
  await focusedPanes('magpie');
  assert.equal(calls.length, 2, '끝난 뒤에는 다시 묻는다 (캐시 없음)');
});

test('focusedPanes: 무효 이름·zellij 없음은 runner 0, 실패·시간 초과·모르는 출력은 null', async () => {
  let calls = runner(ONE);
  for (const name of ['-x', 'a b', '', '한글', 'x'.repeat(65)]) assert.equal(await focusedPanes(name), null, name);
  assert.equal(calls.length, 0);
  _setRunner(async () => ONE, () => null);
  assert.equal(await focusedPanes('magpie'), null, 'zellij 없음');
  runner(new Error('boom'));
  assert.equal(await focusedPanes('magpie'), null);
  runner('garbage');
  assert.equal(await focusedPanes('magpie'), null);
  // 끝나지 않는 runner: 시간 제한 뒤 null.
  _setRunner(() => new Promise(() => {}), () => BIN);
  const t0 = Date.now();
  assert.equal(await focusedPanes('magpie', { timeoutMs: 50 }), null);
  assert.ok(Date.now() - t0 < 1000);
});

test('keepAlerts: 같은 pane 포커스만 빼고, 다른 pane·붙은 화면 없음·실패·원격·무효 이름은 남긴다', async () => {
  const a = sess('a', where('magpie', '18'));
  const b = sess('b', where('magpie', '7'));
  const calls = runner(ONE);
  assert.deepEqual(await keepAlerts([a, b]), [b]);
  assert.equal(calls.length, 1, '한 zellij 세션에 두 에이전트여도 list-clients 1회');
  runner(`${HEAD}\n`);
  assert.deepEqual(await keepAlerts([a]), [a], '붙은 화면 없음');
  runner(new Error('fail'));
  assert.deepEqual(await keepAlerts([a]), [a], '명령 실패');
  // 원격, attachable false, 무효 이름, tmux, 위치 모름은 묻지도 않는다.
  const others = [
    sess('r', where('magpie', '18'), { host: 'dev' }),
    sess('n', where('magpie', '18', { attachable: false })),
    sess('d', where('-x', '18')),
    sess('t', { mux: 'tmux', session: null, pane: '%18', tab: null }),
    sess('u', null),
  ];
  const c2 = runner(ONE);
  assert.deepEqual(await keepAlerts(others), others);
  assert.equal(c2.length, 0);
  // lookup 이 reject 해도 알린다.
  assert.deepEqual(await keepAlerts([a], async () => Promise.reject(new Error('x'))), [a]);
});

test('끝남: 보고 있는 pane 이면 데스크톱 알림만 빠지고 훅은 같은 인자·AITOP_* 로 돈다', async () => {
  const a = sess('a', where('magpie', '18'));
  runner(ONE);
  const f = notifier();
  await fireKind(f.n, [a], 'done', { skipFocused: true, keep: keepAlerts });
  assert.equal(f.desk().length, 0);
  assert.equal(f.hook().length, 1);
  // 거르지 않은 경로(옵션 끔)와 훅 argv·env 가 같다.
  const g = notifier();
  const c = runner(ONE);
  await fireKind(g.n, [a], 'done', { skipFocused: false, keep: keepAlerts });
  assert.equal(c.length, 0, '옵션을 끄면 list-clients 를 부르지 않는다');
  assert.equal(g.desk().length, 1);
  assert.deepEqual(f.hook()[0], g.hook()[0]);
  assert.equal(f.hook()[0].env.AITOP_EVENT, 'done');
});

test('끝남: 다른 pane 이면 데스크톱 알림 인자는 거르지 않을 때와 같다', async () => {
  const b = sess('b', where('magpie', '7'));
  runner(ONE);
  const f = notifier();
  await fireKind(f.n, [b], 'done', { skipFocused: true, keep: keepAlerts });
  const g = notifier();
  g.n.fire([b], 'done');
  assert.deepEqual(f.desk().map((c) => c.args), g.desk().map((c) => c.args));
  assert.equal(f.desk().length, 1);
});

test('응답 대기·컨텍스트는 list-clients 를 부르지 않고 늘 알린다', async () => {
  const a = sess('a', where('magpie', '18'));
  const calls = runner(ONE);
  for (const kind of ['waiting', 'context']) {
    const f = notifier();
    await fireKind(f.n, [a], kind, { skipFocused: true, keep: keepAlerts });
    assert.equal(f.desk().length, 1, kind);
    assert.equal(f.hook()[0].env.AITOP_EVENT, kind);
  }
  assert.equal(calls.length, 0);
});

test('데스크톱 알림이 꺼져 있으면 list-clients 를 부르지 않고 훅만 돈다', async () => {
  const a = sess('a', where('magpie', '18'));
  const calls = runner(ONE);
  const f = notifier({ notify: false });
  await fireKind(f.n, [a], 'done', { skipFocused: true, keep: keepAlerts });
  assert.equal(calls.length, 0);
  assert.equal(f.hook().length, 1);
});

test('설정 skipFocused 는 기본 true, --no-skip-focused · --skip-focused 가 덮는다', () => {
  assert.equal(resolveConfig({ env: {}, file: { values: {}, problems: [] } }).values.skipFocused.value, true);
  assert.ok(KNOWN.has('--skip-focused') && KNOWN.has('--no-skip-focused'));
  const flag = (argv) => parseCli(argv).flag('skip-focused');
  assert.equal(flag([]), undefined);
  assert.equal(flag(['--no-skip-focused']), false);
  assert.equal(flag(['--no-skip-focused', '--skip-focused']), true);
  assert.equal(resolveConfig({ env: {}, flags: { skipFocused: false }, file: { values: { skipFocused: true }, problems: [] } }).values.skipFocused.value, false);
  // notify 옵션 해석에는 끼지 않는다.
  assert.equal(notifyOptions(['--no-skip-focused']).error, null);
});

// 끝나기를 손으로 정하는 가짜 자식. exit() 로 끝낸다.
function manual() {
  const calls = [];
  const kids = [];
  const spawnFn = (file, args, o) => {
    const h = {};
    calls.push({ file, args, env: o.env });
    const kid = { once: (ev, fn) => (h[ev] = fn), kill() {}, exit: () => h.exit?.() };
    kids.push(kid);
    return kid;
  };
  const n = createNotifier({ notify: true, env: { PATH: '/bin' }, platform: 'linux', notifier: { kind: 'notify-send', path: '/x/notify-send' }, spawnFn });
  return { n, calls, kids };
}
const titleOf = (c) => c.args.at(-2);

test('데스크톱 알림이 바쁠 때 늦은 끝남은 기다리는 응답 대기를 밀어내지 않는다', () => {
  const m = manual();
  m.n.fireDesk([sess('x', null, { state: 'waiting' })], 'waiting');
  m.n.fireDesk([sess('w', null, { state: 'waiting' })], 'waiting');
  m.n.fireDesk([sess('d', null)], 'done');
  m.kids[0].exit();
  assert.equal(m.calls.length, 2);
  assert.match(titleOf(m.calls[1]), /응답|wait/i, '기다리던 응답 대기가 뜬다');
  m.kids[1].exit();
  assert.equal(m.calls.length, 2, '끝남은 버려진다');
  assert.equal(m.n.desk.stats.dropped, 1);
});

test('기다리는 끝남은 새 응답 대기가 밀어낸다', () => {
  const m = manual();
  m.n.fireDesk([sess('x', null)], 'done');
  m.n.fireDesk([sess('d', null)], 'done');
  m.n.fireDesk([sess('w', null, { state: 'waiting' })], 'waiting');
  m.kids[0].exit();
  assert.equal(m.calls.length, 2);
  assert.match(titleOf(m.calls[1]), /응답|wait/i);
  assert.equal(m.n.desk.stats.dropped, 1);
});

test('pane 확인 중에 a 로 데스크톱 알림을 끄면 끝남 알림은 뜨지 않고 훅은 돈다', async () => {
  const f = notifier();
  let release;
  const keep = (list) => new Promise((r) => (release = () => r(list)));
  const done = fireKind(f.n, [sess('a', where('magpie', '7'))], 'done', { skipFocused: true, keep });
  await Promise.resolve();
  f.n.setNotify(false);
  release();
  await done;
  assert.equal(f.desk().length, 0);
  assert.equal(f.hook().length, 1);
});
