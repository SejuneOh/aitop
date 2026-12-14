// 작업 끝남(done)·context 경고 알림 (#204). 실제 알림은 띄우지 않고 가짜 spawnFn 으로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventWatch, takeEvents } from '../src/attention.mjs';
import { notifyOptions, parseEvents, createNotifier, notifyText } from '../src/notify.mjs';
import { readConfigFile, resolveConfig, configText } from '../src/config.mjs';
import { settingsLine } from '../src/help.mjs';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const S = 1000;
const M = 60 * S;
const s = (id, status, extra = {}) => ({ id, status, live: status !== 'ended', tool: 'claude', project: 'demo', context: { used: 0, window: 200_000 }, ...extra });

// 상태 목록을 시간 순서로 흘려 보내고 나온 알림을 모은다. steps: [[ms, status, extra?], ...]
function run(steps, opts = {}) {
  const w = createEventWatch(opts);
  const out = [];
  for (const [at, status, extra] of steps) out.push(...takeEvents(w, [s('a', status, extra)], { now: at }).map((e) => `${e.kind}@${at}`));
  return out;
}

test('3분 넘게 작업한 뒤 대기가 5초 이어지면 done 을 한 번만 알린다', () => {
  assert.deepEqual(run([[0, 'busy'], [2 * M, 'shell'], [4 * M, 'idle'], [4 * M + 2 * S, 'idle'], [4 * M + 5 * S, 'idle'], [5 * M, 'idle'], [6 * M, 'idle']]), ['done@245000']);
});

test('짧은 작업은 알리지 않는다', () => {
  assert.deepEqual(run([[0, 'busy'], [2 * M, 'idle'], [2 * M + 10 * S, 'idle']]), []);
});

test('도구 호출 사이의 잠깐 대기는 끝남이 아니고, 같은 작업으로 이어 센다', () => {
  // 1분마다 2초씩 대기로 깜빡여도 알리지 않다가, 진짜로 멈춘 뒤에 한 번 알린다 (작업 시간은 처음부터 센다).
  const steps = [];
  for (let m = 0; m < 4; m++) steps.push([m * M, 'busy'], [m * M + 30 * S, 'idle'], [m * M + 32 * S, 'busy']);
  steps.push([4 * M, 'idle'], [4 * M + 6 * S, 'idle']);
  assert.deepEqual(run(steps), ['done@246000']);
  // 깜빡임만 있는 짧은 작업은 알리지 않는다.
  assert.deepEqual(run([[0, 'busy'], [10 * S, 'idle'], [12 * S, 'busy'], [20 * S, 'idle'], [30 * S, 'idle']]), []);
});

test('응답 대기는 done 이 아니다 (응답 대기 알림이 따로 있다)', () => {
  assert.deepEqual(run([[0, 'busy'], [4 * M, 'waiting'], [5 * M, 'waiting'], [6 * M, 'waiting']]), []);
  // 허락하고 이어서 일하다 끝나면 한 번 알린다.
  assert.deepEqual(run([[0, 'busy'], [2 * M, 'waiting'], [3 * M, 'busy'], [4 * M, 'idle'], [4 * M + 5 * S, 'idle']]), ['done@245000']);
});

test('응답 대기 시간은 작업 시간에 넣지 않는다 (10초 작업 + 1시간 허락 대기 뒤 끝나도 알리지 않는다)', () => {
  const H = 60 * M;
  assert.deepEqual(run([[0, 'busy'], [10 * S, 'waiting'], [H, 'waiting'], [H + 1 * S, 'busy'], [H + 3 * S, 'idle'], [H + 9 * S, 'idle']]), []);
  // 허락 대기 뒤 바로 대기(idle)로 끝나도 마찬가지다.
  assert.deepEqual(run([[0, 'busy'], [10 * S, 'waiting'], [H, 'idle'], [H + 6 * S, 'idle']]), []);
  // 작업 시간 합(2분 + 1분 30초)이 3분을 넘으면 사이의 응답 대기와 상관없이 알린다.
  assert.deepEqual(run([[0, 'busy'], [2 * M, 'waiting'], [H, 'busy'], [H + 90 * S, 'idle'], [H + 95 * S, 'idle']]), [`done@${H + 95 * S}`]);
});

test('끝난 세션, 하위 에이전트 줄, 상태를 추측한 세션은 알리지 않는다', () => {
  assert.deepEqual(run([[0, 'busy'], [4 * M, 'ended'], [4 * M + 10 * S, 'ended']]), []);
  assert.deepEqual(run([[0, 'busy', { live: false }], [4 * M, 'idle', { live: false }], [4 * M + 10 * S, 'idle', { live: false }]]), []);
  assert.deepEqual(run([[0, 'busy', { parentId: 'p' }], [4 * M, 'idle', { parentId: 'p' }], [4 * M + 10 * S, 'idle', { parentId: 'p' }]]), []);
  assert.deepEqual(run([[0, 'busy', { statusGuessed: true }], [4 * M, 'idle'], [4 * M + 10 * S, 'idle']]), []);
  // 세션 안의 하위 에이전트(members)가 바뀌어도 세션 상태가 그대로면 따로 알리지 않는다.
  const w = createEventWatch();
  takeEvents(w, [s('a', 'idle', { members: [{ name: 'x', status: 'busy' }] })], { now: 0 });
  assert.deepEqual(takeEvents(w, [s('a', 'idle', { members: [{ name: 'x', status: 'idle' }] })], { now: 10 * M }), []);
});

test('같은 작업은 다시 알리지 않고, 새 작업이 길게 이어지면 다시 알린다', () => {
  const steps = [[0, 'busy'], [4 * M, 'idle'], [4 * M + 5 * S, 'idle'], [5 * M, 'busy'], [5 * M + 10 * S, 'idle'], [5 * M + 20 * S, 'idle'], [6 * M, 'busy'], [10 * M, 'idle'], [10 * M + 5 * S, 'idle']];
  assert.deepEqual(run(steps), ['done@245000', 'done@605000']);
});

test('doneMs 로 기준 시간을 바꾸고, 준비 전(ready=false)에는 알리지 않는다', () => {
  assert.deepEqual(run([[0, 'busy'], [2 * M, 'idle'], [2 * M + 5 * S, 'idle']], { doneMs: 1 * M }), ['done@125000']);
  const w = createEventWatch();
  takeEvents(w, [s('a', 'busy')], { now: 0, ready: false });
  takeEvents(w, [s('a', 'idle')], { now: 4 * M, ready: false });
  assert.deepEqual(takeEvents(w, [s('a', 'idle')], { now: 4 * M + 5 * S, ready: false }), []);
});

test('context 는 90% 를 넘을 때 한 번 알리고, 85% 아래로 내려간 뒤에야 다시 알린다', () => {
  const ctx = (pct) => ({ context: { used: pct * 2000, window: 200_000 } });
  const steps = [[0, 'busy', ctx(50)], [1, 'busy', ctx(91)], [2, 'busy', ctx(95)], [3, 'busy', ctx(88)], [4, 'busy', ctx(92)], [5, 'busy', ctx(20)], [6, 'busy', ctx(90)]];
  assert.deepEqual(run(steps), ['context@1', 'context@6']);
  // 처음 본 세션이 이미 넘었으면 알리지 않는다. 창 크기를 모르면 건너뛴다.
  assert.deepEqual(run([[0, 'idle', ctx(95)], [1, 'idle', ctx(96)]]), []);
  assert.deepEqual(run([[0, 'idle', { context: { used: 10, window: 0 } }], [1, 'idle', { context: { used: 999, window: 0 } }]]), []);
});

test('기록을 다 읽기 전(loading)의 새 세션은 context 기준선만 잡고, 다 읽었을 때 이미 넘었으면 알리지 않는다', () => {
  const ctx = (pct, loading) => ({ context: { used: pct * 2000, window: 200_000 }, ...(loading ? { loading: true } : {}) });
  // 여러 틱에 걸쳐 읽는 동안 값이 올라가 다 읽은 첫 틱에 95% 여도 알리지 않는다.
  assert.deepEqual(run([[0, 'idle', ctx(10, true)], [1, 'idle', ctx(60, true)], [2, 'idle', ctx(95)], [3, 'idle', ctx(96)]]), []);
  // 읽는 중에 이미 높았다가 다 읽은 뒤에도 높으면 알리지 않고, 내려갔다 다시 넘으면 알린다.
  assert.deepEqual(run([[0, 'idle', ctx(92, true)], [1, 'idle', ctx(93)], [2, 'idle', ctx(40)], [3, 'busy', ctx(91)]]), ['context@3']);
  // 다 읽은 뒤 기준선이 낮았으면 그 뒤 넘을 때 알린다.
  assert.deepEqual(run([[0, 'idle', ctx(10, true)], [1, 'idle', ctx(50)], [2, 'busy', ctx(91)]]), ['context@2']);
});

test('도움말 설정 줄은 알림이 꺼져 있으면 종류를 보이지 않는다', () => {
  assert.equal(settingsLine({ budgetDay: null, notify: false, events: ['waiting', 'done'], onWaiting: true, debug: false }, 'ko'), '예산 없음 · 알림 꺼짐 · 대기 명령 있음 · 디버그 꺼짐');
});

test('--notify=<종류> 와 설정 파일 notify 배열을 해석하고, --notify 만 주면 기본(waiting)은 그대로다', () => {
  assert.deepEqual(parseEvents('waiting, done,context'), ['waiting', 'done', 'context']);
  assert.equal(parseEvents('done,stalled'), null);
  assert.equal(parseEvents(''), null);
  assert.deepEqual(notifyOptions(['--notify']).events, ['waiting']);
  assert.deepEqual(notifyOptions([]), { notify: false, events: ['waiting'], eventsSet: false, onWaiting: null, rest: [], error: null });
  const a = notifyOptions(['--notify=done,context', '--all']);
  assert.deepEqual([a.notify, a.events, a.eventsSet, a.rest], [true, ['done', 'context'], true, ['--all']]);
  assert.match(notifyOptions(['--notify=stall']).error, /waiting,done,context/);
  assert.ok(notifyOptions(['--notify=']).error);
  // 설정 파일: 배열이면 켜고 종류를 정한다. 명령줄 --notify=<종류> 가 이긴다. --no-notify 는 데스크톱만 끈다.
  assert.deepEqual(notifyOptions([], { notify: ['done'] }).events, ['done']);
  assert.equal(notifyOptions([], { notify: ['done'] }).notify, true);
  assert.deepEqual(notifyOptions(['--notify=context'], { notify: ['done'] }).events, ['context']);
  assert.deepEqual(notifyOptions(['--notify'], { notify: ['done'] }).events, ['done']);
  const off = notifyOptions(['--no-notify'], { notify: ['waiting', 'done'], onWaiting: 'x' });
  assert.deepEqual([off.notify, off.events, off.onWaiting], [false, ['waiting', 'done'], 'x']);
});

test('설정 파일 notify 배열·doneMinutes 를 받고, 잘못된 값은 무시한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aitop-done-'));
  const file = join(dir, 'config.json');
  const resolve = (body) => {
    writeFileSync(file, JSON.stringify(body));
    chmodSync(file, 0o600);
    return resolveConfig({ env: {}, file: readConfigFile(file) });
  };
  const ok = resolve({ notify: ['waiting', 'done'], doneMinutes: 5 });
  assert.deepEqual([ok.values.notify.value, ok.values.doneMinutes.value], [['waiting', 'done'], 5]);
  assert.match(configText(ok), /notify +waiting,done +file/);
  const bad = resolve({ notify: ['stall'], doneMinutes: 0 });
  assert.deepEqual([bad.values.notify.source, bad.values.doneMinutes.value], ['default', 3]);
  assert.equal(bad.problems.length, 2);
  assert.equal(resolve({ notify: [] }).values.notify.source, 'default');
  rmSync(dir, { recursive: true, force: true });
});

test('알리미는 종류별 문구를 쓰고 --on-waiting 명령에 AITOP_EVENT 를 넘긴다', () => {
  // 가짜 자식은 pid 가 없다 (그룹 종료가 aitop 자신에게 가지 않게).
  const calls = [];
  const fake = (file, args, opts) => {
    calls.push({ file, args, env: opts.env });
    return { once() {}, kill() {} };
  };
  const n = createNotifier({ notify: true, onWaiting: 'echo', notifier: { kind: 'notify-send', path: '/x/notify-send' }, env: { PATH: '/bin' }, spawnFn: fake });
  n.fire([s('a', 'idle')], 'done');
  assert.equal(calls[0].file, '/x/notify-send');
  assert.deepEqual(calls[0].args.slice(-2), ['aitop: 작업 끝남 (claude)', 'demo']);
  assert.equal(calls[1].env.AITOP_EVENT, 'done');
  const w = [];
  const m = createNotifier({ onWaiting: 'echo', env: {}, spawnFn: (f, a, o) => (w.push(o.env), { once() {}, kill() {} }) });
  m.fire([s('a', 'waiting')]);
  assert.equal(w[0].AITOP_EVENT, 'waiting', '종류를 주지 않으면 예전처럼 waiting');
  assert.deepEqual(notifyText([s('a', 'busy', { context: { used: 186_000, window: 200_000 } })], 'en', 'context'), { title: 'aitop: context over 90% (claude)', body: 'demo · 93%' });
  assert.equal(notifyText([s('a', 'idle'), s('b', 'idle')], 'en', 'done').body, '2 sessions finished their work');
});

test('도움말 설정 줄은 기본 종류면 예전 그대로, 종류를 정하면 함께 보인다', () => {
  assert.equal(settingsLine({ budgetDay: null, notify: true, events: ['waiting'], onWaiting: false, debug: false }, 'ko'), '예산 없음 · 알림 켜짐 · 디버그 꺼짐');
  assert.equal(settingsLine({ budgetDay: null, notify: true, events: ['waiting', 'done'], onWaiting: false, debug: false }, 'ko'), '예산 없음 · 알림 켜짐 (waiting,done) · 디버그 꺼짐');
});

// 끝남 알림 본문 (#421): 이름 · 시간 · 파일 수 · 비용 · 위치. 숫자는 모두 이번(마지막) 지시 기준.
// fixture: 지시 2개(1번 $0.30, 2번 $0.42, 2번은 5000ms 에 시작). 2번 지시 뒤에 파일 3개, 1번 지시 뒤에 파일 1개를 고쳤다.
// 알림 시각 NOW 는 2번 지시 시작 6분 뒤.
const NOW = 5000 + 6 * M;
const edit = (path, at) => ({ path, log: [{ at, add: 1, del: 0 }], hunks: [] });
const doneSession = (extra = {}) => ({
  ...s('a', 'idle'),
  customName: 'fix-login',
  turns: [{ n: 1, at: 1000, text: 'a', c: 0 }, { n: 2, at: 5000, text: 'b', c: 0.3 }],
  turnCost: { main: 0.72, parts: [] },
  cost: 0.72,
  files: [edit('a.js', 2000), edit('b.js', 6000), edit('c.js', 7000), edit('d.js', 8000)],
  where: { mux: 'zellij', session: 'magpie', pane: '18', tab: null },
  ...extra,
});
const doneBody = (extra, lang = 'ko', now = NOW) => notifyText([doneSession(extra)], lang, 'done', now).body;

test('끝남 알림 본문: 시간·파일 수·비용·위치를 숫자로만 붙인다 (ko/en)', () => {
  assert.deepEqual(notifyText([doneSession()], 'ko', 'done', NOW), { title: 'aitop: 작업 끝남 (claude)', body: 'fix-login · 6분 · 파일 3개 · $0.42 · zellij magpie/18' });
  assert.deepEqual(notifyText([doneSession()], 'en', 'done', NOW), { title: 'aitop: done (claude)', body: 'fix-login · 6 min · 3 files · $0.42 · zellij magpie/18' });
  // 파일 이름·지시 글은 들어가지 않는다.
  assert.doesNotMatch(doneBody(), /a\.js|b\.js|"b"/);
  // 파일 하나는 단수.
  assert.equal(doneBody({ files: [edit('b.js', 6000)] }, 'en'), 'fix-login · 6 min · 1 file · $0.42 · zellij magpie/18');
});

test('끝남 알림 시간: 59.5분은 1시간, 60분 1시간, 61분 1시간 1분, 75분 (ko/en)', () => {
  const at = (min) => 5000 + min * M;
  const time = (min, lang) => doneBody({ files: [], cost: null, where: null }, lang, at(min));
  assert.equal(time(59.4, 'ko'), 'fix-login · 59분');
  assert.equal(time(59.5, 'ko'), 'fix-login · 1시간');
  assert.equal(time(60, 'ko'), 'fix-login · 1시간');
  assert.equal(time(61, 'ko'), 'fix-login · 1시간 1분');
  assert.equal(time(75, 'ko'), 'fix-login · 1시간 15분');
  assert.equal(time(59.5, 'en'), 'fix-login · 1 h');
  assert.equal(time(61, 'en'), 'fix-login · 1 h 1 min');
  assert.equal(time(0.4, 'ko'), 'fix-login', '1분이 안 되면 뺀다');
});

test('끝남 알림 시간은 마지막 지시 시작부터 센다 (이어진 지시·늦게 본 세션)', () => {
  // 바로 이어 보낸 지시(대기 줄의 다음 지시): 앞 지시 시간은 넣지 않는다.
  const queued = { turns: [{ n: 1, at: 0, text: 'a', c: 0 }, { n: 2, at: 20 * M, text: 'b', c: 0.3 }] };
  assert.match(doneBody(queued, 'ko', 23 * M), /^fix-login · 3분 /);
  // aitop 이 지시 중간에 처음 본 세션도 기록의 시작 시각부터 센다.
  const w = createEventWatch();
  const mid = doneSession({ status: 'busy', turns: [{ n: 1, at: 0, text: 'a', c: 0 }] });
  takeEvents(w, [mid], { now: 8 * M });
  takeEvents(w, [{ ...mid, status: 'idle' }], { now: 12 * M });
  const [ev] = takeEvents(w, [{ ...mid, status: 'idle' }], { now: 12 * M + 5 * S });
  assert.equal(ev.kind, 'done');
  assert.match(notifyText([ev.session], 'ko', 'done', 12 * M + 5 * S).body, /^fix-login · 12분 /);
  // 지시 기록이 없거나 시각이 없거나 앞날이면 시간을 뺀다.
  assert.equal(doneBody({ turns: undefined, files: undefined }), 'fix-login · zellij magpie/18');
  assert.equal(doneBody({ turns: [{ n: 1, text: 'a' }], turnCost: null }), 'fix-login · 파일 4개 · zellij magpie/18');
  assert.equal(doneBody({}, 'ko', 4000), 'fix-login · 파일 3개 · $0.42 · zellij magpie/18');
});

test('끝남 알림 본문: 0 이거나 모르는 부분, 노이즈 파일은 뺀다', () => {
  assert.equal(doneBody({ where: null }), 'fix-login · 6분 · 파일 3개 · $0.42');
  // 이번 지시에 고친 파일이 없으면 (이전 지시 파일은 세지 않는다).
  assert.equal(doneBody({ files: [edit('a.js', 2000)] }), 'fix-login · 6분 · $0.42 · zellij magpie/18');
  // lock·빌드 결과 파일은 세지 않는다.
  assert.equal(doneBody({ files: [edit('b.js', 6000), edit('package-lock.json', 6500), edit('dist/x.js', 7000)] }), 'fix-login · 6분 · 파일 1개 · $0.42 · zellij magpie/18');
  assert.equal(doneBody({ files: [edit('package-lock.json', 6500)] }), 'fix-login · 6분 · $0.42 · zellij magpie/18');
  // 비용: 덜 읽음, 가격 모르는 모델, 비용 없음, 지시별로 못 나눔, 0 이면 뺀다.
  for (const extra of [{ loading: true }, { costUnknown: true }, { cost: null }, { cost: 1 }, { turnCost: null }, { turnCost: { main: 0.3, parts: [] }, cost: 0.3 }]) {
    assert.equal(doneBody(extra), 'fix-login · 6분 · 파일 3개 · zellij magpie/18', JSON.stringify(extra));
  }
  // 아무것도 모르면 예전처럼 이름만.
  assert.equal(notifyText([s('a', 'idle')], 'ko', 'done').body, 'demo');
});

test('끝남 알림: 여러 세션 문구, 알림 도구 인자 형식, AITOP_* 는 그대로', () => {
  assert.deepEqual(notifyText([doneSession(), doneSession({ id: 'b' })], 'ko', 'done', NOW), { title: 'aitop: 작업 끝남', body: '2개 세션이 다음 지시를 기다립니다' });
  assert.equal(notifyText([doneSession(), doneSession({ id: 'b' })], 'en', 'done', NOW).body, '2 sessions finished their work');
  const calls = [];
  const n = createNotifier({ notify: true, onWaiting: 'echo', env: {}, platform: 'linux', find: () => ({ kind: 'notify-send', path: '/x/notify-send' }), spawnFn: (file, args, o) => (calls.push({ file, args, env: o.env }), { once() {}, kill() {} }) });
  n.fire([doneSession({ where: null })], 'done');
  const desk = calls.find((c) => c.file === '/x/notify-send');
  assert.deepEqual(desk.args.slice(0, 2), ['--app-name=aitop', '--']);
  // 알림 시각은 지금이라 시간 부분은 크다. 나머지 형식만 본다.
  assert.match(desk.args.at(-1), /^fix-login · .+ · 파일 3개 · \$0\.42$/);
  const hook = calls.find((c) => c.env?.AITOP_EVENT);
  assert.deepEqual(Object.keys(hook.env).filter((k) => k.startsWith('AITOP_')).sort(), ['AITOP_CWD', 'AITOP_EVENT', 'AITOP_HOST', 'AITOP_PROJECT', 'AITOP_SESSION_ID', 'AITOP_TOOL', 'AITOP_WAITING_FOR', 'AITOP_WHERE']);
});

test('끝남 알림 위치는 where.mjs 의 짧은 표시 글을 쓰고 제어 문자가 들어가지 않는다', () => {
  const body = doneBody({ where: { mux: 'zellij', session: 'mag\x1b[31mpie\x07', pane: '18\n', tab: null } });
  assert.doesNotMatch(body, /[\x00-\x1f\x7f]/);
  assert.match(body, /^fix-login · 6분 · 파일 3개 · \$0\.42 · zellij /);
});

test('끝남 알림 위치: 검사를 못 넘은 세션 이름에는 where.mjs 처럼 ? 를 붙인다', () => {
  assert.equal(doneBody({ where: { mux: 'zellij', session: 'prod', pane: '18', tab: null, attachable: false } }), 'fix-login · 6분 · 파일 3개 · $0.42 · zellij prod?/18');
  assert.equal(doneBody({ where: { mux: 'zellij', session: 'prod', pane: '18', tab: null, attachable: true } }), 'fix-login · 6분 · 파일 3개 · $0.42 · zellij prod/18');
});
