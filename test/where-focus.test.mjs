// o 키로 Zellij pane 포커스 (#427). zellij 는 부르지 않는다. 모두 _setRunner fixture 로 준다.
// 이 PC 의 zellij 는 0.43.1 이라 0.44.1 출력은 실제로 확인하지 못했다 (미검증).
// list-panes --json 모양은 docs.rs zellij-utils 0.44.1 cli.rs·zellij.dev 문서 기준, list-clients 는 0.43.1 실측 모양.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { _setRunner, focusAction, focusSupported, parsePaneIds, whereAction, VERSION_RETRY_MS } from '../src/where.mjs';

const BIN = '/usr/bin/zellij';
// list-panes-0.44.json (미검증, 문서 기준)
const PANES = JSON.stringify([
  { id: 18, is_plugin: false, is_focused: false, tab_id: 0, tab_name: 'review' },
  { id: 3, is_plugin: false, is_focused: true, tab_id: 0, tab_name: 'review' },
  { id: 7, is_plugin: true, is_focused: false, tab_id: 1, tab_name: 'bar' },
]);
// list-clients-none/one/two.txt
const HEAD = 'CLIENT_ID ZELLIJ_PANE_ID RUNNING_COMMAND';
const CLIENTS_NONE = `${HEAD}\n`;
const CLIENTS_ONE = `${HEAD}\n1 terminal_3 aitop\n`;
const CLIENTS_TWO = `${HEAD}\n1 terminal_3 aitop\n2 terminal_18 claude --resume x\n`;

const W = { mux: 'zellij', session: 'sincere-magpie', pane: '18', tab: null, attachable: true };
const sess = (w = W, extra = {}) => ({ id: 'a', tool: 'claude', live: true, pid: 10, where: w, ...extra });
const ARGV = {
  version: '--version',
  help: 'action focus-pane-id --help',
  panes: '--session sincere-magpie action list-panes --json',
  clients: '--session sincere-magpie action list-clients',
  focus: '--session sincere-magpie action focus-pane-id terminal_18',
};

afterEach(() => _setRunner(null, () => null));

// 단계별 답을 정한 가짜 runner. 값이 Error 면 reject, 'hang' 이면 끝나지 않는다. 부른 argv 를 남긴다.
function fake(over = {}) {
  const out = { version: 'zellij 0.44.1\n', help: 'focus-pane-id help', panes: PANES, clients: CLIENTS_ONE, focus: '', ...over };
  const calls = [];
  _setRunner(async (file, args) => {
    assert.equal(file, BIN);
    const line = args.join(' ');
    calls.push(line);
    const step = Object.keys(ARGV).find((k) => ARGV[k] === line);
    const v = out[step];
    if (v === 'hang') return new Promise(() => {});
    if (v instanceof Error) throw v;
    return v;
  }, () => BIN);
  return calls;
}

const COPY = 'zellij attach sincere-magpie';
const VARS = { where: 'zellij sincere-magpie · pane 18' };

test('버전: 0.44.1 부터 포커스 지원', () => {
  for (const [v, want] of [['zellij 0.43.1', false], ['zellij 0.44.0', false], ['zellij 0.44.1', true], ['zellij 0.45.0', true], ['zellij 1.0.0', true], ['bad', false]]) {
    assert.equal(focusSupported(v), want, v);
  }
});

test('list-panes: 플러그인은 빼고 번호만. 모르는 모양이면 null', () => {
  assert.deepEqual(parsePaneIds(PANES), new Set(['18', '3']));
  assert.deepEqual(parsePaneIds(JSON.stringify({ panes: [{ pane_id: 4 }] })), new Set(['4']));
  assert.equal(parsePaneIds('not json'), null);
  assert.equal(parsePaneIds('{"x":1}'), null);
});

test('0.43.1·0.44.0 이면 포커스 명령을 부르지 않고 기존 위치 토스트와 복사', async () => {
  for (const version of ['zellij 0.43.1\n', 'zellij 0.44.0\n']) {
    const calls = fake({ version });
    const r = await focusAction(sess());
    assert.deepEqual(r, whereAction(sess()), version);
    assert.deepEqual(calls, [ARGV.version], version);
    // 버전을 알고 나면 다음 누름은 바로 기존 동작 (명령 0).
    assert.equal(focusAction(sess()), null);
    assert.equal(calls.length, 1);
  }
});

test('0.44.1: --help 한 번, 그다음 list-panes → list-clients → focus-pane-id 순서', async () => {
  const calls = fake();
  assert.deepEqual(await focusAction(sess()), { key: 'foot.focused', vars: VARS, copy: null });
  assert.deepEqual(calls, [ARGV.version, ARGV.help, ARGV.panes, ARGV.clients, ARGV.focus]);
  // 두 번째 누름은 버전·--help 를 다시 묻지 않는다.
  calls.length = 0;
  await focusAction(sess());
  assert.deepEqual(calls, [ARGV.panes, ARGV.clients, ARGV.focus]);
});

test('붙은 클라이언트가 둘이어도 포커스한다', async () => {
  const calls = fake({ clients: CLIENTS_TWO });
  assert.equal((await focusAction(sess())).key, 'foot.focused');
  assert.equal(calls.at(-1), ARGV.focus);
});

test('--help 가 하위 명령을 모른다고 하면 기존 동작(복사)이고, 바로 그만둬 다음부터 명령 0', async () => {
  const calls = fake({ help: new Error("error: unrecognized subcommand 'focus-pane-id'") });
  assert.deepEqual(await focusAction(sess()), { key: 'foot.whereCopied', vars: VARS, copy: COPY });
  assert.deepEqual(calls, [ARGV.version, ARGV.help]);
  assert.equal(focusAction(sess()), null);
  assert.equal(focusAction(sess(), { now: Date.now() + VERSION_RETRY_MS * 10 }), null);
  assert.equal(calls.length, 2);
});

test('--help 실패·시간 초과는 60초 뒤 다시 묻고, 세 번 실패하면 이번 실행에는 그만둔다', async () => {
  const calls = fake({ help: 'hang' });
  const helps = () => calls.filter((c) => c === ARGV.help).length;
  let now = 1_000_000;
  assert.equal((await focusAction(sess(), { now, timeoutMs: 20 })).key, 'foot.whereCopied');
  assert.equal(helps(), 1);
  // 60초 안의 누름은 묻지 않고 기존 동작(null).
  assert.equal(focusAction(sess(), { now: now + VERSION_RETRY_MS - 1 }), null);
  assert.equal(helps(), 1);
  now += VERSION_RETRY_MS;
  await focusAction(sess(), { now, timeoutMs: 20 });
  assert.equal(helps(), 2);
  now += VERSION_RETRY_MS;
  await focusAction(sess(), { now, timeoutMs: 20 });
  assert.equal(helps(), 3);
  // 세 번 실패하면 끝.
  assert.equal(focusAction(sess(), { now: now + VERSION_RETRY_MS * 10 }), null);
  assert.equal(helps(), 3);
});

test('--help 가 한 번 실패해도 60초 뒤 성공하면 포커스한다', async () => {
  let fail = true;
  const calls = fake({ help: undefined });
  _setRunner(async (file, args) => {
    const line = args.join(' ');
    calls.push(line);
    if (line === ARGV.version) return 'zellij 0.44.1';
    if (line === ARGV.help) {
      if (fail) throw new Error('timeout');
      return 'ok';
    }
    if (line === ARGV.panes) return PANES;
    if (line === ARGV.clients) return CLIENTS_ONE;
    return '';
  }, () => BIN);
  const now = 1_000_000;
  assert.equal((await focusAction(sess(), { now })).key, 'foot.whereCopied');
  fail = false;
  assert.equal((await focusAction(sess(), { now: now + VERSION_RETRY_MS })).key, 'foot.focused');
  assert.equal(calls.filter((c) => c === ARGV.help).length, 2);
});

test('pane 이 사라졌거나 플러그인 번호면 포커스하지 않는다', async () => {
  for (const pane of ['99', '7']) {
    const calls = fake();
    const r = await focusAction(sess({ ...W, pane }));
    assert.equal(r.key, 'foot.focusGone', pane);
    assert.equal(r.copy, null);
    assert.ok(!calls.some((c) => c.includes('focus-pane-id terminal_')), pane);
    assert.ok(!calls.includes(ARGV.clients), pane);
  }
});

test('붙은 화면이 없으면 포커스하지 않고 attach 복사', async () => {
  const calls = fake({ clients: CLIENTS_NONE });
  assert.deepEqual(await focusAction(sess()), { key: 'foot.focusDetached', vars: VARS, copy: COPY });
  assert.deepEqual(calls.slice(-2), [ARGV.panes, ARGV.clients]);
});

test('list-panes·list-clients·focus-pane-id 실패, 시간 초과, 모르는 출력이면 focusFail + 복사', async () => {
  const cases = [
    [{ panes: new Error('no session') }, ARGV.panes],
    [{ panes: 'garbage' }, ARGV.panes],
    [{ clients: new Error('x') }, ARGV.clients],
    [{ clients: 'weird output' }, ARGV.clients],
    [{ focus: new Error('exit 1') }, ARGV.focus],
    [{ focus: 'hang' }, ARGV.focus],
    [{ panes: 'hang' }, ARGV.panes],
  ];
  for (const [over, last] of cases) {
    const calls = fake(over);
    const r = await focusAction(sess(), { timeoutMs: 20 });
    assert.deepEqual(r, { key: 'foot.focusFail', vars: VARS, copy: COPY }, JSON.stringify(over));
    assert.equal(calls.at(-1), last, JSON.stringify(over));
  }
});

test('터미널이 아니면 실패해도 복사하지 않는다', async () => {
  fake({ focus: new Error('x') });
  assert.equal((await focusAction(sess(), { tty: false })).copy, null);
});

test('버전 확인이 실패하면 기존 동작이고, 60초 뒤 다시 묻고, 세 번 실패하면 이번 실행에는 그만둔다', async () => {
  const calls = fake({ version: 'hang' });
  const vers = () => calls.filter((c) => c === ARGV.version).length;
  let now = 1_000_000;
  assert.deepEqual(await focusAction(sess(), { now, timeoutMs: 20 }), whereAction(sess()));
  assert.equal(vers(), 1);
  // 60초 안의 누름은 명령 0, 기존 동작(null).
  assert.equal(focusAction(sess(), { now: now + VERSION_RETRY_MS - 1 }), null);
  assert.equal(calls.length, 1);
  now += VERSION_RETRY_MS;
  await focusAction(sess(), { now, timeoutMs: 20 });
  now += VERSION_RETRY_MS;
  await focusAction(sess(), { now, timeoutMs: 20 });
  assert.equal(vers(), 3);
  assert.equal(focusAction(sess(), { now: now + VERSION_RETRY_MS * 10 }), null);
  assert.equal(calls.length, 3);
});

test('버전 확인이 한 번 실패해도 60초 뒤 성공하면 포커스한다', async () => {
  let fail = true;
  const calls = fake();
  _setRunner(async (file, args) => {
    const line = args.join(' ');
    calls.push(line);
    if (line === ARGV.version) {
      if (fail) throw new Error('timeout');
      return 'zellij 0.44.1';
    }
    if (line === ARGV.panes) return PANES;
    if (line === ARGV.clients) return CLIENTS_ONE;
    return '';
  }, () => BIN);
  const now = 1_000_000;
  assert.deepEqual(await focusAction(sess(), { now }), whereAction(sess()));
  fail = false;
  assert.equal((await focusAction(sess(), { now: now + VERSION_RETRY_MS })).key, 'foot.focused');
  assert.equal(calls.filter((c) => c === ARGV.version).length, 2);
});

test('무효 이름·attachable false·원격·pane 이상·zellij 없음·위치 없음이면 해당 없음(null), 명령 0', () => {
  const calls = fake();
  const bad = [
    sess({ ...W, session: '-x' }),
    sess({ ...W, attachable: false }),
    sess(W, { host: 'dev' }),
    sess({ ...W, pane: '1234567' }),
    sess({ ...W, pane: '1;rm' }),
    sess({ mux: 'tmux', session: null, pane: '%1', tab: null }),
    sess(null),
    null,
  ];
  for (const s of bad) assert.equal(focusAction(s), null, JSON.stringify(s));
  assert.equal(calls.length, 0);
  _setRunner(async () => 'zellij 0.44.1', () => null);
  assert.equal(focusAction(sess()), null);
});

test('진행 중에 다시 누르면 무시하고 명령은 한 번만', async () => {
  const calls = fake();
  const p = focusAction(sess());
  assert.equal(focusAction(sess()), 'busy');
  assert.equal(focusAction(sess()), 'busy');
  assert.equal((await p).key, 'foot.focused');
  assert.equal(calls.filter((c) => c === ARGV.focus).length, 1);
  // 끝나면 다시 누를 수 있다.
  assert.notEqual(focusAction(sess()), 'busy');
});

// 다른 handle 이 없는 따로 된 node 에서, 끝나지 않는 runner 도 시간 제한 뒤 focusFail 로 끝난다 (타이머가 이벤트 루프를 붙잡는다).
test('끝나지 않는 runner: 따로 실행해도 시간 제한 뒤 focusFail', () => {
  const url = new URL('../src/where.mjs', import.meta.url).href;
  const code = `
    const { _setRunner, focusAction } = await import(${JSON.stringify(url)});
    _setRunner(async (f, a) => (a[0] === '--version' ? 'zellij 0.44.1' : a.includes('--help') ? 'ok' : new Promise(() => {})), () => '/usr/bin/zellij');
    const w = { mux: 'zellij', session: 'sincere-magpie', pane: '18', tab: null, attachable: true };
    const r = await focusAction({ id: 'a', where: w }, { timeoutMs: 50 });
    process.stdout.write(r.key);
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(out, 'foot.focusFail');
});
