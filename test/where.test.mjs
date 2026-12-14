// 세션 위치 (#420): environ 파서, pid 재사용, Zellij 탭 이름(명령 실행 여부), o 키, 원격 cleanWhere, 화면 폭 단조.
// 실제 /proc 의 environ 과 zellij 는 부르지 않는다. 모두 _setEnvironReader·_setRunner fixture 로 준다.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { at, session } from './detail-fixture.mjs';
import { width } from '../src/text.mjs';
import { setNow } from '../src/ui/draw.mjs';
import { detail, summaryLines } from '../src/ui/detail.mjs';
import { render } from '../src/ui.mjs';
import { WIDE_W } from '../src/ui/layout.mjs';
import { setLang, t } from '../src/i18n.mjs';
import { onKey } from '../src/keys.mjs';
import { cleanSession, cleanWhere } from '../src/remote.mjs';
import { notifyText, waitingEnv } from '../src/notify.mjs';
import { toJson } from '../src/json.mjs';
import { keysText } from '../src/help.mjs';
import { VERSION_RETRY_MS, _setEnvironReader, _setRunner, _settle, attachCmd, attachWhere, parseEnviron, parsePanes, readWhere, tabsSupported, whereAction, whereText } from '../src/where.mjs';

const env = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\0') + '\0';
const ZJ = env({ PATH: '/usr/bin', ZELLIJ: '0', ZELLIJ_SESSION_NAME: 'sincere-magpie', ZELLIJ_PANE_ID: '18', SECRET_TOKEN: 'x' });
const W = { mux: 'zellij', session: 'sincere-magpie', pane: '18', tab: null, attachable: true };
// --json·원격으로 나가는 모양 (attachable 은 이 기기 안에서만 쓴다).
const OUT = { mux: 'zellij', session: 'sincere-magpie', pane: '18', tab: null };

afterEach(() => {
  _setEnvironReader(() => '', () => null, 'linux');
  _setRunner(null, () => null);
});

test('environ 에서 zellij > herdr > tmux 순으로 필요한 키만 읽는다', () => {
  assert.deepEqual(parseEnviron(ZJ), W);
  assert.deepEqual(parseEnviron(env({ HERDR_PANE_ID: '3', TMUX: '/tmp/tmux-1/default,1,0', TMUX_PANE: '%4' })), { mux: 'herdr', session: null, pane: '3', tab: null });
  assert.deepEqual(parseEnviron(env({ TMUX: '/tmp/tmux-1/default,1,0', TMUX_PANE: '%4' })), { mux: 'tmux', session: null, pane: '%4', tab: null });
  assert.deepEqual(parseEnviron(env({ ...{ ZELLIJ_SESSION_NAME: 'a', ZELLIJ_PANE_ID: '1' }, HERDR_PANE_ID: '3' })).mux, 'zellij');
  assert.equal(parseEnviron(env({ PATH: '/usr/bin', HOME: '/home/x' })), null);
  assert.equal(parseEnviron(''), null);
  assert.equal(parseEnviron(env({ TMUX_PANE: '%4' })), null, 'TMUX 없이 TMUX_PANE 만 있으면 tmux 안이 아니다');
});

test('pane 이 이상하면 버리고, 이름이 검사를 못 넘으면 화면에만 보이고 attach 명령은 만들지 않는다', () => {
  for (const name of ['-x;rm', 'a;rm -rf ~', '$(id)', 'a b', 'x'.repeat(65), '-help', 'a`b`', '작업 세션']) {
    const w = parseEnviron(env({ ZELLIJ_SESSION_NAME: name, ZELLIJ_PANE_ID: '1' }));
    assert.equal(w.session, name.length > 64 ? name.slice(0, 63) + '…' : name, name);
    assert.equal(attachCmd(w), null, name);
    assert.equal(whereAction({ where: w }).key, 'foot.where', name);
  }
  assert.equal(parseEnviron(env({ ZELLIJ_SESSION_NAME: 'a\x1b[31mb\x07', ZELLIJ_PANE_ID: '1' })).session, 'a[31mb', '제어 문자는 지운다');
  assert.equal(parseEnviron(env({ ZELLIJ_SESSION_NAME: '', ZELLIJ_PANE_ID: '1' })), null, '이름이 비면 버린다');
  for (const name of ['\x1b', '   ', '\u200b\u2028', ' \t ']) {
    const w = parseEnviron(env({ ZELLIJ_SESSION_NAME: name, ZELLIJ_PANE_ID: '1' }));
    assert.equal(whereText(w), 'zellij ? · pane 1', '지운 뒤 비거나 공백뿐이면 모르는 이름');
    assert.equal(whereText(w, true), 'zellij ?/1');
    assert.equal(attachCmd(w), null);
  }
  for (const pane of ['', 'a', '1;2', '1234567', '-1']) assert.equal(parseEnviron(env({ ZELLIJ_SESSION_NAME: 'ok', ZELLIJ_PANE_ID: pane })), null, `pane ${pane}`);
  assert.equal(parseEnviron(env({ ZELLIJ_SESSION_NAME: 'ok' })), null, 'pane 이 없으면 버린다');
  assert.equal(parseEnviron(env({ HERDR_PANE_ID: '3;x' })), null);
  assert.equal(parseEnviron(env({ TMUX: 'x', TMUX_PANE: '%4;x' })), null);
  assert.equal(parseEnviron(env({ ZELLIJ_SESSION_NAME: 'a.b_c-1', ZELLIJ_PANE_ID: '0' })).session, 'a.b_c-1');
});

test('(pid, 시작 틱)마다 한 번만 읽고, pid 를 다른 프로세스가 다시 쓰면 옛 위치를 보이지 않는다', () => {
  let reads = 0;
  let ticks = 100;
  let raw = ZJ;
  _setEnvironReader(() => (reads++, raw), () => ticks, 'linux');
  assert.deepEqual(readWhere(42), W);
  assert.deepEqual(readWhere(42), W);
  assert.equal(reads, 1, '같은 프로세스는 캐시');
  ticks = 200;
  raw = env({ PATH: '/usr/bin' });
  assert.equal(readWhere(42), null, '시작 틱이 다르면 다시 읽는다');
  assert.equal(reads, 2);
});

test('읽을 수 없으면(EACCES, 시작 틱 모름, Linux 밖) 비운다', () => {
  _setEnvironReader(() => {
    throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
  }, () => 1, 'linux');
  assert.equal(readWhere(42), null);
  let reads = 0;
  _setEnvironReader(() => (reads++, ZJ), () => null, 'linux');
  assert.equal(readWhere(42), null);
  _setEnvironReader(() => (reads++, ZJ), () => 1, 'darwin');
  assert.equal(readWhere(42), null);
  _setEnvironReader(() => (reads++, ZJ), () => 1, 'win32');
  assert.equal(readWhere(42), null);
  assert.equal(reads, 0, 'Linux 밖이나 시작 틱을 모르면 environ 을 읽지 않는다');
});

test('살아 있는 이 기기 세션만 위치를 붙이고, 이번에 모르는 위치는 지운다', () => {
  const asked = [];
  _setEnvironReader((pid) => (asked.push(pid), ZJ), () => 1, 'linux');
  const list = [
    { id: 'a', live: true, pid: 10 },
    { id: 'b', live: false, pid: 11 },
    { id: 'c', live: true, pid: 12, host: 'box' },
    { id: 'd', live: true, pid: null },
    { id: 'e', live: true, pid: 13, home: '/mnt/c/Users/me/.claude' },
    { id: 'f', live: false, pid: 14, where: W },
  ];
  attachWhere(list);
  assert.deepEqual(list.map((s) => Boolean(s.where)), [true, false, false, false, false, false]);
  assert.ok(!('where' in list[5]), '끝난 세션의 옛 위치는 지운다');
  assert.deepEqual(asked, [10], 'Windows 쪽·원격·끝난 세션은 environ 을 읽지 않는다');
});

test('zellij 가 PATH 에 없으면 어떤 명령도 부르지 않는다', async () => {
  const calls = [];
  _setEnvironReader(() => ZJ, () => 1, 'linux');
  _setRunner(async (f, a) => (calls.push([f, ...a]), ''), () => null);
  attachWhere([{ live: true, pid: 10 }], { tabs: true });
  await _settle();
  attachWhere([{ live: true, pid: 10 }], { tabs: true });
  assert.deepEqual(calls, []);
});

test('tabs 를 켜지 않으면(한 번 출력) zellij 를 부르지 않는다', async () => {
  const calls = [];
  _setEnvironReader(() => ZJ, () => 1, 'linux');
  _setRunner(async (f, a) => (calls.push([f, ...a]), 'zellij 0.44.1'), () => '/usr/bin/zellij');
  attachWhere([{ live: true, pid: 10 }]);
  await _settle();
  assert.deepEqual(calls, []);
});

// list-panes --json 출력 모양은 실제 0.44 로 확인하지 못했다 (문서 기준 fixture).
const PANES = JSON.stringify([
  { id: 18, is_plugin: false, tab_name: 'review', title: 'claude' },
  { id: 2, is_plugin: true, tab_name: 'bar' },
  { id: 7, is_plugin: false, tab: { name: 'build\x1b[31m' } },
]);

test('zellij 0.43.1 이면 list-panes 를 부르지 않고, 0.44.0 이면 세션마다 한 번 불러 탭 이름을 붙인다', async () => {
  _setEnvironReader(() => ZJ, () => 1, 'linux');
  for (const [ver, want] of [['zellij 0.43.1\n', false], ['zellij 0.44.0\n', true]]) {
    const calls = [];
    _setRunner(async (f, a) => (calls.push(a.join(' ')), a[0] === '--version' ? ver : PANES), () => '/usr/bin/zellij');
    const s = () => [{ live: true, pid: 10 }, { live: true, pid: 11 }];
    attachWhere(s(), { tabs: true });
    await _settle();
    attachWhere(s(), { tabs: true });
    await _settle();
    const list = attachWhere(s(), { tabs: true });
    assert.equal(calls.filter((c) => c === '--version').length, 1, `${ver} 버전은 한 번만`);
    const lp = calls.filter((c) => c.includes('list-panes'));
    assert.deepEqual(lp, want ? ['--session sincere-magpie action list-panes --json --tab'] : [], ver);
    assert.equal(list[0].where.tab, want ? 'review' : null);
    if (want) assert.equal(whereText(list[0].where), 'zellij sincere-magpie · pane 18 · review');
  }
});

test('탭 이름은 10초 동안 캐시하고, 명령이 실패해도 위치는 그대로다', async () => {
  _setEnvironReader(() => ZJ, () => 1, 'linux');
  let n = 0;
  _setRunner(async (f, a) => {
    if (a[0] === '--version') return 'zellij 0.44.1';
    n++;
    throw new Error('timeout');
  }, () => '/usr/bin/zellij');
  attachWhere([{ live: true, pid: 10 }], { tabs: true });
  await _settle();
  for (let i = 0; i < 5; i++) {
    attachWhere([{ live: true, pid: 10 }], { tabs: true });
    await _settle();
  }
  assert.equal(n, 1);
  assert.deepEqual(attachWhere([{ live: true, pid: 10 }])[0].where, W);
});

test('list-panes 출력: 플러그인은 빼고 제어 문자는 지운다. 모르는 모양이면 빈 표', () => {
  const m = parsePanes(PANES);
  assert.deepEqual([...m], [['18', 'review'], ['7', 'build[31m']]);
  assert.equal(parsePanes('not json').size, 0);
  assert.equal(parsePanes('{"x":1}').size, 0);
  assert.equal(parsePanes(JSON.stringify({ panes: [{ pane_id: 3, tab_name: 't' }] })).get('3'), 't');
  assert.equal(tabsSupported('zellij 0.43.1'), false);
  assert.equal(tabsSupported('zellij 0.44.0'), true);
  assert.equal(tabsSupported('zellij 1.0.0'), true);
  assert.equal(tabsSupported(''), false);
});

test('위치 글: 전체·짧게·herdr·tmux', () => {
  assert.equal(whereText(W), 'zellij sincere-magpie · pane 18');
  assert.equal(whereText(W, true), 'zellij sincere-magpie/18');
  assert.equal(whereText({ ...W, session: 'a-very-long-session-name' }, true), 'zellij a-very-long-s…/18');
  assert.equal(whereText({ mux: 'herdr', session: null, pane: '3' }), 'herdr 3');
  assert.equal(whereText({ mux: 'tmux', session: null, pane: '%4' }, true), 'tmux %4');
  assert.equal(whereText(null), '');
  assert.equal(attachCmd(W), 'zellij attach sincere-magpie');
  assert.equal(attachCmd({ ...W, session: '-x;rm' }), null);
  assert.equal(attachCmd({ mux: 'tmux', pane: '%4' }), null);
});

test('o 키: 위치를 토스트로 보이고, 이 기기의 Zellij 세션이면 attach 명령만 복사한다', () => {
  const got = [];
  const view = { data: { sessions: [{ id: 'a', where: W }] }, selectedId: 'a', filter: '' };
  onKey(view, 'o', { where: (s) => got.push(s?.id) });
  assert.deepEqual(got, ['a']);
  assert.deepEqual(whereAction({ where: W }), { key: 'foot.whereCopied', vars: { where: 'zellij sincere-magpie · pane 18' }, copy: 'zellij attach sincere-magpie' });
  assert.deepEqual(whereAction({ where: W }, { tty: false }), { key: 'foot.where', vars: { where: 'zellij sincere-magpie · pane 18' }, copy: null });
  assert.equal(whereAction({ where: W, host: 'box' }).copy, null, '원격 세션은 토스트만');
  assert.equal(whereAction({ where: { mux: 'tmux', session: null, pane: '%4' } }).copy, null);
  assert.deepEqual(whereAction({}), { key: 'foot.whereNone', vars: null, copy: null });
  assert.equal(whereAction(null).key, 'foot.whereNone');
  assert.equal(t('foot.whereCopied', { where: 'zellij x · pane 1' }), "zellij x · pane 1 · 'zellij attach' 명령을 클립보드로 보냄 (OSC 52)");
  assert.equal(t('foot.whereCopied', { where: 'zellij x · pane 1' }, { lang: 'en' }), "zellij x · pane 1 · 'zellij attach' sent to clipboard (OSC 52)");
  // 키 줄은 그대로, 도움말·--help 에만 o 가 있다.
  assert.match(keysText('ko'), /o 위치/);
});

test('원격 위치는 허용 값만 받는다 (cleanWhere)', () => {
  assert.deepEqual(cleanWhere(W), OUT);
  assert.equal(cleanWhere({ mux: 'screen', pane: '1' }), null);
  assert.equal(cleanWhere({ mux: 'zellij', pane: '' }), null);
  assert.equal(cleanWhere('x'), null);
  const w = cleanWhere({ mux: 'zellij', session: 'a\x1b[31mb', pane: '1'.repeat(80), tab: 7 });
  assert.equal(w.session, 'ab');
  assert.ok(w.pane.length <= 64);
  assert.equal(w.tab, null);
  const s = cleanSession({ id: 'x', tool: 'claude', status: 'idle', where: W }, 'box');
  assert.deepEqual(s.where, OUT);
  assert.equal(attachCmd(s.where), null, '원격 위치는 복사하지 않는다');
  assert.ok(!('where' in cleanSession({ id: 'x', tool: 'claude', status: 'idle' }, 'box')));
});

test('--json·알림 본문·AITOP_WHERE 에 같은 위치', () => {
  const s = { tool: 'claude', id: 'a', project: 'aitop', status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, where: W };
  assert.deepEqual(toJson({ sessions: [s], at }).sessions[0].where, OUT);
  assert.equal(toJson({ sessions: [{ ...s, where: undefined }], at }).sessions[0].where, null);
  assert.equal(waitingEnv(s).AITOP_WHERE, 'zellij sincere-magpie · pane 18');
  assert.equal(waitingEnv({ ...s, where: undefined }).AITOP_WHERE, '');
  assert.equal(notifyText([s], 'ko').body, 'aitop · zellij sincere-magpie/18 · Bash');
});

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const withWhere = (extra = {}) => ({ ...session(), where: { ...W, tab: 'review' }, ...extra });

test('넓은 상세: 위치 줄은 폴더·브랜치 다음, 색 없음, 다른 줄을 밀어내지 않는다 (가장 먼저 빠진다)', () => {
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    try {
      const label = lang === 'ko' ? '위치' : 'Where';
      for (let H = 8; H <= 40; H++) {
        for (const W0 of [100, 140, 200]) {
          setNow(at);
          const a = detail(withWhere(), W0, H, 0, { tab: 'now' });
          setNow(at);
          const b = detail(session(), W0, H, 0, { tab: 'now' });
          const left = (ls) => ls.map((l) => strip(l).split('│')[1] ?? '');
          const la = left(a);
          const row = la.findIndex((l) => l.includes(` ${label} `));
          if (row < 0) {
            assert.deepEqual(la, left(b), `${lang} ${W0}x${H}: 위치 줄이 없으면 그대로`);
            continue;
          }
          // 위치 줄을 빼면 위치가 없을 때와 같은 줄들이다 (빈 줄 하나를 차지했을 뿐).
          const rest = la.filter((_, i) => i !== row);
          const lb = left(b);
          assert.deepEqual(rest.filter((l) => l.trim()), lb.filter((l) => l.trim()), `${lang} ${W0}x${H}`);
          assert.match(la[row - 1], lang === 'ko' ? /브랜치/ : /Branch/);
          // 색 없음: 값 조각 앞에 색 코드가 없다 (라벨 색이 끝난 뒤 리셋만).
          const raw = a[row];
          const at0 = raw.indexOf('zellij');
          assert.ok(at0 > 0);
          assert.doesNotMatch(raw.slice(raw.lastIndexOf('\x1b[', at0), at0), /\x1b\[(?:3[0-9]|38;)/, `${lang} ${W0}x${H}: 색 없음`);
        }
      }
    } finally {
      setLang('ko');
    }
  }
});

test('넓은 상세: 폭을 1칸씩 늘려도 위치 글이 줄지 않는다 (100→200)', () => {
  for (const H of [16, 24, 40]) {
    let prev = '';
    for (let W0 = 100; W0 <= 200; W0++) {
      setNow(at);
      const left = detail(withWhere(), W0, H, 0, { tab: 'now' }).map((l) => strip(l).split('│')[1] ?? '');
      const line = (left.find((l) => / 위치 /.test(l)) ?? '').trim();
      // 넓어지면 같은 글이거나, 잘린 글이 더 길어지거나, 짧은 글이 전체 글로 바뀐다.
      const info = (l) => (l.includes('· review') ? 3 : l.includes('pane') ? 2 : l ? 1 : 0);
      assert.ok(info(line) >= info(prev), `H=${H} W=${W0}: ${prev} → ${line}`);
      if (info(line) === info(prev)) assert.ok(width(line) >= width(prev), `H=${H} W=${W0}: ${prev} → ${line}`);
      prev = line;
    }
    if (H > 16) assert.match(prev, /^위치 +zellij sincere-magpie · pane 18$/, '왼쪽 칸 최대 폭(46칸)에서는 탭 이름만 빠진다');
  }
  setNow(at);
  const short = detail(withWhere({ where: { ...W, tab: 'rv' } }), 200, 40, 0, { tab: 'now' }).map(strip).join('\n');
  assert.match(short, /위치 +zellij sincere-magpie · pane 18 · rv/, '들어가면 탭 이름까지');
});

test('좁은 화면: 위치는 첫 요약 줄 맨 끝, 가장 먼저 빠지고, 폭을 늘리면 사라지지 않는다', () => {
  setNow(at);
  const first = (w, s) => summaryLines(s, w, 0, { tab: 'now' })[0].map((x) => x.t).join('');
  let seen = false;
  for (let w = 40; w <= 200; w++) {
    const a = first(w, withWhere());
    const b = first(w, session());
    const shown = a.includes('zellij sincere-magpie/18');
    assert.ok(shown || !seen, `w=${w}: 넓혔는데 위치가 사라졌다`);
    seen ||= shown;
    // 다른 덧붙임(브랜치·종류·시작)과 폴더 전체가 다 들어간 뒤에만 붙는다.
    if (shown) assert.equal(a, `${b} · zellij sincere-magpie/18`, `w=${w}: 다른 것은 다 남은 뒤에만`);
    else assert.equal(a, b, `w=${w}: 위치가 다른 것을 밀어내지 않는다`);
    assert.ok(width(a) <= w);
  }
  assert.ok(seen);
  // 80x24 에서는 위치가 가장 먼저 빠져 보이지 않는다.
  setNow(at);
  assert.ok(!detail(withWhere(), 80, 24, 0, { tab: 'now' }).map(strip).join('\n').includes('zellij'));
});

test('zellij --version 이 실패하면 60초 뒤 다시 묻고, 세 번 실패하면 이번 실행에는 그만둔다', async () => {
  _setEnvironReader(() => ZJ, () => 1, 'linux');
  let fail = 2;
  const calls = [];
  _setRunner(async (f, a) => {
    calls.push(a[0] === '--version' ? 'v' : 'lp');
    if (a[0] === '--version' && fail-- > 0) throw new Error('timeout');
    return a[0] === '--version' ? 'zellij 0.44.1' : PANES;
  }, () => '/usr/bin/zellij');
  const T = 1_000_000;
  const tick = async (now) => {
    const list = attachWhere([{ live: true, pid: 10 }], { tabs: true, now });
    await _settle();
    return list;
  };
  await tick(T);
  await tick(T + 1000);
  assert.deepEqual(calls, ['v'], '60초 안에는 다시 묻지 않는다');
  await tick(T + VERSION_RETRY_MS);
  assert.deepEqual(calls, ['v', 'v']);
  await tick(T + 2 * VERSION_RETRY_MS);
  assert.deepEqual(calls, ['v', 'v', 'v'], '세 번째에 성공');
  await tick(T + 2 * VERSION_RETRY_MS + 1);
  assert.equal((await tick(T + 2 * VERSION_RETRY_MS + 2))[0].where.tab, 'review');

  // 세 번 다 실패하면 더 묻지 않는다.
  const again = [];
  _setRunner(async (f, a) => {
    again.push(a[0]);
    throw new Error('timeout');
  }, () => '/usr/bin/zellij');
  for (let i = 0; i < 10; i++) await tick(T + i * VERSION_RETRY_MS);
  assert.deepEqual(again, ['--version', '--version', '--version']);
});

test('list-panes 가 연달아 세 번 실패하면 이번 실행에는 부르지 않는다. 성공하면 다시 센다', async () => {
  const pids = { 10: 's1', 11: 's2', 12: 's3', 13: 's4', 14: 's5' };
  _setEnvironReader((pid) => env({ ZELLIJ_SESSION_NAME: pids[pid], ZELLIJ_PANE_ID: '1' }), () => 1, 'linux');
  const seen = [];
  let ok = new Set();
  _setRunner(async (f, a) => {
    if (a[0] === '--version') return 'zellij 0.44.1';
    seen.push(a[1]);
    if (ok.has(a[1])) return PANES;
    throw new Error('unknown subcommand');
  }, () => '/usr/bin/zellij');
  const T = 1_000_000;
  const tick = async (list, now) => {
    attachWhere(list.map((pid) => ({ live: true, pid })), { tabs: true, now });
    await _settle();
  };
  await tick([10], T);
  // 두 번 실패, 한 번 성공(계수 초기화), 다시 두 번 실패: 아직 부른다.
  await tick([10, 11], T + 1);
  ok = new Set(['s3']);
  await tick([12], T + 2);
  ok = new Set();
  await tick([13, 14], T + 3);
  assert.deepEqual(seen, ['s1', 's2', 's3', 's4', 's5']);
  // 세 번째 연속 실패 뒤에는 TTL 이 지나도 부르지 않는다.
  await tick([10], T + 4);
  assert.equal(seen.length, 6);
  for (let i = 1; i <= 5; i++) await tick([10, 11, 12], T + i * 60_000);
  assert.equal(seen.length, 6, '그만둔 뒤에는 새 프로세스를 띄우지 않는다');
});

test('넓음 배치(#391)의 상세 칸: 위치는 따로 한 줄, 가장 먼저 빠지고, 폭을 늘려도 줄지 않는다', (t) => {
  t.mock.method(Date, 'now', () => at);
  const s = withWhere({ id: 's' });
  const view = (extra = {}) => ({ data: { sessions: [s], usage: null, errors: [], at, tools: { tools: {} } }, selectedId: 's', showDetail: true, frame: 0, tab: 'now', ...extra });
  const where = (lines) => lines.map(strip).find((l) => / 위치  zellij/.test(l)) ?? '';
  for (const H of [30, 40, 50]) {
    let prev = '';
    for (let W0 = WIDE_W; W0 <= WIDE_W + 40; W0++) {
      setNow(at);
      const l = where(render(view(), W0, H));
      const cur = l.slice(l.lastIndexOf('│ │') + 3).replace(/│\s*$/, '').trim();
      const info = (x) => (x.includes('· review') ? 3 : x.includes('pane') ? 2 : x ? 1 : 0);
      assert.ok(info(cur) > info(prev) || (info(cur) === info(prev) && width(cur) >= width(prev)), `H=${H} W=${W0}: ${prev} → ${cur}`);
      if (prev) assert.ok(cur, `H=${H} W=${W0}: 넓혔는데 위치가 사라졌다`);
      prev = cur;
    }
    if (H >= 40) assert.match(prev, /위치  zellij sincere-magpie · pane 18/, `H=${H}`);
  }
  // 낮으면 따로 두지 않는다 (첫 줄 규칙만, 긴 경로라 빠진다). 다른 줄을 밀어내지 않는다.
  setNow(at);
  const low = render(view(), WIDE_W + 20, 24).map(strip).join('\n');
  assert.doesNotMatch(low, /위치  zellij/);
  setNow(at);
  const a = detail(s, 80, 40, 0, { tab: 'now' }, { wide: true }).map(strip);
  setNow(at);
  const b = detail(session(), 80, 40, 0, { tab: 'now' }, { wide: true }).map(strip);
  const i = a.findIndex((l) => / 위치  zellij/.test(l));
  assert.ok(i > 0);
  assert.deepEqual(a.filter((_, k) => k !== i).slice(0, 8), b.slice(0, 8), '위치 줄을 빼면 그대로');
  setNow(at);
  assert.ok(!detail(s, 80, 40, 0, { tab: 'now' }).map(strip).some((l) => / 위치  zellij/.test(l)), '좁은 배치(넓음 아님)는 따로 두지 않는다');
});

// 리뷰 반영: 지우거나 줄인 뒤의 이름이 다른 세션의 유효한 이름이 되어도 복사·탭 조회를 하지 않는다.
const SNEAKY = ['prod\x1b', 'prod​', '‮prod', 'p'.repeat(64) + '\x01', 'prod\n', 'prod\t', '﻿prod', 'pro⁦d'];

test('원래 이름이 검사를 못 넘으면 다듬은 이름이 유효해 보여도 attach 명령·list-panes·탭 이름이 없다', async () => {
  for (const name of SNEAKY) {
    const w = parseEnviron(env({ ZELLIJ_SESSION_NAME: name, ZELLIJ_PANE_ID: '3' }));
    assert.equal(w.attachable, false, JSON.stringify(name));
    assert.equal(attachCmd(w), null, JSON.stringify(name));
    assert.equal(whereAction({ where: w }).copy, null);
    assert.doesNotMatch(whereText(w), /[\u0000-\u001f\u007f-\u009f​-‍⁠﻿‪-‮⁦-⁩]/);
  }
  const calls = [];
  _setEnvironReader((pid) => env({ ZELLIJ_SESSION_NAME: SNEAKY[pid - 10], ZELLIJ_PANE_ID: '3' }), () => 1, 'linux');
  _setRunner(async (f, a) => (calls.push(a.join(' ')), a[0] === '--version' ? 'zellij 0.44.1' : JSON.stringify([{ id: 3, tab_name: 'prod-tab' }])), () => '/usr/bin/zellij');
  const list = () => SNEAKY.map((_, i) => ({ live: true, pid: 10 + i }));
  for (let i = 0; i < 3; i++) {
    attachWhere(list(), { tabs: true });
    await _settle();
  }
  assert.deepEqual(calls, [], '유효한 세션이 없으면 zellij 를 부르지 않는다');
  // 진짜 prod 세션이 함께 있어도 탭 이름은 그 세션에만 붙는다.
  _setEnvironReader((pid) => env({ ZELLIJ_SESSION_NAME: pid === 9 ? 'prod' : SNEAKY[pid - 10], ZELLIJ_PANE_ID: '3' }), () => 1, 'linux');
  for (let i = 0; i < 3; i++) {
    attachWhere([{ live: true, pid: 9 }, ...list()], { tabs: true });
    await _settle();
  }
  const got = attachWhere([{ live: true, pid: 9 }, ...list()], { tabs: true });
  assert.deepEqual(calls.filter((c) => c.includes('list-panes')), ['--session prod action list-panes --json --tab']);
  assert.equal(got[0].where.tab, 'prod-tab');
  assert.equal(attachCmd(got[0].where), 'zellij attach prod');
  assert.ok(got.slice(1).every((s) => s.where.tab === null && attachCmd(s.where) === null));
});

test('줄바꿈·탭이 든 이름도 상세와 토스트에서 한 줄이고, 유효한 이름은 그대로다', () => {
  const w = parseEnviron(env({ ZELLIJ_SESSION_NAME: 'evil\nX\tY\r', ZELLIJ_PANE_ID: '3' }));
  assert.equal(whereText(w), 'zellij evilXY? · pane 3');
  const toast = t(whereAction({ where: w }).key, whereAction({ where: w }).vars);
  assert.doesNotMatch(toast, /[\n\t\r]/);
  for (const W0 of [80, 140]) {
    for (const opts of [{}, { wide: true }]) {
      setNow(at);
      const lines = detail({ ...session(), where: w }, W0, 40, 0, { tab: 'now' }, opts);
      assert.equal(lines.length, 40);
      for (const l of lines) assert.doesNotMatch(l, /[\n\t\r]/);
    }
  }
  // 원격 값(cleanWhere 를 거친 것)도 그릴 때 다시 다듬는다.
  assert.equal(whereText({ mux: 'zellij', session: 'a‮b', pane: '1', tab: 't​x' }), 'zellij ab · pane 1 · tx');
  assert.deepEqual(parseEnviron(ZJ), W);
  assert.equal(whereText(W), 'zellij sincere-magpie · pane 18');
});

// 리뷰 3: 줄·문단 구분, 방향 표시, 소프트 하이픈, 변형 선택자, 태그 문자, 짝 없는 서로게이트.
const ODD = { ls: '\u2028', ps: '\u2029', lrm: '\u200e', rlm: '\u200f', alm: '\u061c', shy: '\u00ad', vs: '\ufe0f', tag: '\u{e0041}', lone: '\ud800' };
const BAD = /[\u2028\u2029\u200e\u200f\u061c\u00ad\ufe00-\ufe0f\u{e0000}-\u{e007f}\ud800-\udfff]/u;

test('새 글자 묶음은 상세·토스트·알림·탭 이름에서 지우고, 검사를 못 넘은 이름에는 ? 를 붙인다', () => {
  for (const [k, ch] of Object.entries(ODD)) {
    const w = parseEnviron(env({ ZELLIJ_SESSION_NAME: `pr${ch}od`, ZELLIJ_PANE_ID: '3' }));
    assert.equal(w.attachable, false, k);
    assert.equal(whereText(w), 'zellij prod? · pane 3', k);
    assert.equal(whereText(w, true), 'zellij prod?/3', k);
    const toast = t(whereAction({ where: w }).key, whereAction({ where: w }).vars);
    assert.doesNotMatch(toast, BAD, k);
    const s = { tool: 'claude', id: 'a', project: 'aitop', status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, where: w };
    assert.equal(waitingEnv(s).AITOP_WHERE, 'zellij prod? · pane 3', k);
    assert.equal(notifyText([s], 'ko').body, 'aitop · zellij prod?/3 · Bash', k);
    setNow(at);
    for (const l of detail({ ...session(), where: w }, 140, 40, 0, { tab: 'now' }).map(strip)) assert.doesNotMatch(l, BAD, k);
    const lp = parsePanes(JSON.stringify([{ id: 1, tab_name: `ta${ch}b` }]));
    assert.equal(lp.get('1'), 'tab', `탭 이름 ${k}`);
    assert.equal(whereText({ ...W, tab: `ta${ch}b` }), 'zellij sincere-magpie · pane 18 · tab', `그릴 때 탭 ${k}`);
  }
  assert.equal(parsePanes(JSON.stringify([{ id: 1, tab_name: '\u2028 \u200e' }])).size, 0, '공백뿐인 탭 이름은 버린다');
  // 유효한 이름은 ? 없이 그대로.
  const ok = parseEnviron(env({ ZELLIJ_SESSION_NAME: 'prod', ZELLIJ_PANE_ID: '3' }));
  assert.equal(whereText(ok), 'zellij prod · pane 3');
  assert.equal(whereText(ok, true), 'zellij prod/3');
  assert.equal(waitingEnv({ where: ok }).AITOP_WHERE, 'zellij prod · pane 3');
});

test('--json: 검사를 못 넘은 이름은 session null (mux·pane 은 그대로), 유효한 이름은 그대로', () => {
  const bad = parseEnviron(env({ ZELLIJ_SESSION_NAME: 'prod\x1b', ZELLIJ_PANE_ID: '3' }));
  assert.deepEqual(toJson({ sessions: [{ tool: 'claude', id: 'a', where: bad }], at }).sessions[0].where, { mux: 'zellij', session: null, pane: '3', tab: null });
  const ok = parseEnviron(env({ ZELLIJ_SESSION_NAME: 'prod', ZELLIJ_PANE_ID: '3' }));
  assert.deepEqual(toJson({ sessions: [{ tool: 'claude', id: 'a', where: ok }], at }).sessions[0].where, { mux: 'zellij', session: 'prod', pane: '3', tab: null });
});
