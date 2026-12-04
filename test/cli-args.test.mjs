// 인자 해석(parseCli)·모르는 옵션 알림(unknownMessage)·실행 모드 고르기(pickMode) 단위 시험 (#386).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCli, unknownMessage } from '../src/cli/args.mjs';
import { pickMode } from '../src/cli/mode.mjs';
import { setLang } from '../src/i18n.mjs';

setLang('ko');

test('parseCli: 값 옵션을 꺼내고 남은 인자로 help all·켜고 끄는 옵션을 본다', () => {
  const p = parseCli(['--theme', 'light', '--bell', '--no-bell', '--all', '--help', 'all', '--budget-day', '50', '--line-width', '30', '--line=tmux']);
  assert.equal(p.error, undefined);
  assert.equal(p.theme, 'light');
  assert.equal(p.helpAll, true);
  assert.deepEqual(p.rest, ['--bell', '--no-bell', '--all', '--help']);
  assert.ok(p.args.has('--help') && !p.args.has('all'));
  assert.equal(p.flag('bell'), false);
  assert.equal(p.flag('all'), true);
  assert.equal(p.flag('debug'), undefined);
  assert.equal(p.budget.value, 50);
  assert.equal(p.line.mode, 'tmux');
  assert.equal(p.line.width, 30);
});

test('parseCli: --theme=값, 값이 빠진 --theme, -h all, --help=all', () => {
  assert.equal(parseCli(['--theme=dark']).theme, 'dark');
  assert.equal(parseCli(['--theme']).theme, '');
  assert.equal(parseCli(['--theme', '--once']).theme, '');
  assert.equal(parseCli([]).theme, null);
  assert.equal(parseCli(['-h', 'all']).helpAll, true);
  const eq = parseCli(['--help=all']);
  assert.equal(eq.helpAll, true);
  assert.deepEqual(eq.rest, ['--help']);
  // 바로 뒤의 all 하나만 꺼낸다
  assert.deepEqual(parseCli(['--help', 'all', 'all']).rest, ['--help', 'all']);
  assert.equal(parseCli(['all']).helpAll, false);
});

test('parseCli: notify·onWaiting 은 명령줄에서 준 값만, 뒤에 준 쪽을 따른다', () => {
  assert.equal(parseCli([]).notifyFlag, undefined);
  assert.equal(parseCli(['--notify']).notifyFlag, true);
  assert.equal(parseCli(['--notify', '--no-notify']).notifyFlag, false);
  assert.deepEqual(parseCli(['--notify=waiting,done']).notifyFlag, ['waiting', 'done']);
  assert.equal(parseCli([]).onWaitingFlag, undefined);
  assert.equal(parseCli(['--on-waiting', 'true']).onWaitingFlag, 'true');
  assert.equal(parseCli(['--on-waiting', 'true', '--no-on-waiting']).onWaitingFlag, null);
});

test('parseCli: 값 옵션 오류는 첫 오류 하나만 돌려준다', () => {
  for (const argv of [['--budget-day', 'x'], ['--line-width', '0'], ['--report', 'weekly'], ['--remote', '-bad'], ['--on-waiting']]) {
    const p = parseCli(argv);
    assert.equal(typeof p.error, 'string', argv.join(' '));
    assert.deepEqual(Object.keys(p), ['error'], argv.join(' '));
  }
  assert.equal(parseCli(['--report', 'daily', '--remote', 'dev']).error, undefined);
});

test('parseCli: --report trace 는 다른 값 옵션의 값을 세션으로 잡지 않는다 (#395)', () => {
  for (const argv of [
    ['--report', 'trace', '--remote', 'dev', 'abc'],
    ['--remote', 'dev', '--report', 'trace', 'abc'],
    ['--report', 'trace', 'abc', '--remote', 'dev'],
    ['--report', 'trace', '--remote=dev', 'abc'],
  ]) {
    const p = parseCli(argv);
    assert.equal(p.error, undefined, argv.join(' '));
    assert.equal(p.report.session, 'abc', argv.join(' '));
    assert.deepEqual(p.remote.value, ['dev'], argv.join(' '));
    assert.deepEqual(p.rest, [], argv.join(' '));
  }
  // 값 없는 옵션 뒤의 인자는 그대로 세션이다
  const b = parseCli(['--report', 'trace', '--no-bell', 'abc', '--remote', 'dev']);
  assert.equal(b.report.session, 'abc');
  assert.deepEqual(b.rest, ['--no-bell']);
  // --theme 값도 예전처럼 건너뛴다
  assert.equal(parseCli(['--report', 'trace', '--theme', 'light', 'abc']).report.session, 'abc');
});

test('unknownMessage: 값이 빠진 --theme, 오타 제안, 잘못된 --theme 값, 문제 없으면 null', () => {
  const msg = (argv) => {
    const p = parseCli(argv);
    return unknownMessage({ args: p.args, theme: p.theme });
  };
  assert.equal(msg(['--once', '--theme', 'light']), null);
  assert.equal(msg(['--theme']), 'aitop: --theme 값이 없습니다 (auto, dark, light, contrast 중 하나)\n');
  assert.equal(msg(['--hell']), 'aitop: 알 수 없는 옵션 --hell (혹시 --help?)\naitop: 전체 옵션은 aitop --help\n');
  assert.equal(msg(['--zzzzzz', '--onec']), 'aitop: 알 수 없는 옵션 --zzzzzz, --onec (혹시 --once?)\naitop: 전체 옵션은 aitop --help\n');
  assert.equal(msg(['--theme', 'lihgt']), 'aitop: 알 수 없는 옵션 --theme lihgt (혹시 --theme light?)\naitop: 전체 옵션은 aitop --help\n');
  // 값 옵션은 먼저 꺼내므로 모르는 옵션이 아니다
  assert.equal(msg(['--lang-x']), 'aitop: 알 수 없는 옵션 --lang-x (혹시 --lang?)\naitop: 전체 옵션은 aitop --help\n');
});

test('pickMode: 우선순위 help > version > printConfig > line > sessions > trace > report > doctor > once > live', () => {
  const m = (argv, o = {}) => pickMode({ args: new Set(argv), tty: true, ...o });
  assert.equal(m(['--help', '--version']), 'help');
  assert.equal(m(['-h']), 'help');
  assert.equal(m(['-v', '--print-config']), 'version');
  assert.equal(m(['--print-config', '--doctor'], { line: { mode: 'plain' } }), 'printConfig');
  assert.equal(m([], { line: { mode: 'plain' }, report: { kind: 'daily' } }), 'line');
  assert.equal(m([], { report: { kind: 'sessions' } }), 'sessions');
  assert.equal(m([], { report: { kind: 'trace' } }), 'trace');
  assert.equal(m(['--doctor'], { report: { kind: 'monthly' } }), 'report');
  assert.equal(m(['--doctor', '--once']), 'doctor');
  assert.equal(m(['--once']), 'once');
  assert.equal(m(['--json']), 'once');
  assert.equal(m([]), 'live');
  // 터미널이 아니면(파이프·파일) once. tty 를 주지 않아도 once.
  assert.equal(m([], { tty: false }), 'once');
  assert.equal(pickMode({ args: new Set() }), 'once');
});
