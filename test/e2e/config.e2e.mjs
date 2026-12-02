// 설정 파일($XDG_CONFIG_HOME/aitop/config.json)을 실제 bin/aitop.mjs 로 읽어 --print-config, --doctor, 테마·아이콘에 반영되는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BIN, makeSession } from './session.mjs';
import { assistant, user, usage } from '../fixture.mjs';

const fx = makeSession();

function configHome(body, mode = 0o600) {
  const xdg = mkdtempSync(join(tmpdir(), 'aitop-xdg-'));
  mkdirSync(join(xdg, 'aitop'));
  const path = join(xdg, 'aitop', 'config.json');
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body));
  chmodSync(path, mode);
  return { xdg, path };
}
const env = (xdg, extra = {}) => {
  const e = { ...process.env, XDG_CONFIG_HOME: xdg, ...extra };
  for (const k of ['AITOP_THEME', 'AITOP_ICONS', 'AITOP_SHOW_REQUESTS', 'AITOP_COLOR_BLIND', 'COLORFGBG']) if (!(k in extra)) delete e[k];
  return e;
};
const run = (xdg, args, extra) => execFileSync(process.execPath, [BIN, ...args], { env: env(xdg, extra), encoding: 'utf8', timeout: 20_000 });

test('--print-config 는 키마다 값과 출처, 파일 위치를 보인다', () => {
  const { xdg, path } = configHome({ theme: 'light', icons: 'ascii', bell: true, all: true, budgetDay: 5, nope: 1 });
  const out = run(xdg, ['--print-config', '--all', '--theme', 'dark'], { AITOP_ICONS: 'plain' });
  // Windows 경로의 \ 도 정규식에서 글자 그대로 보도록 모두 이스케이프한다.
  assert.match(out, new RegExp(`^설정 파일: ${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(있음\\)`));
  assert.match(out, /^theme +"dark" +flag$/m);
  assert.match(out, /^icons +"plain" +env$/m);
  assert.match(out, /^bell +true +file$/m);
  assert.match(out, /^all +true +flag$/m);
  assert.match(out, /^showRequests +false +default$/m);
  assert.match(out, /^budgetDay +5 +file$/m);
  assert.match(out, /모르는 키 "nope"/);

  const json = JSON.parse(run(xdg, ['--print-config', '--json']));
  assert.equal(json.path, path);
  assert.equal(json.exists, true);
  assert.deepEqual(json.values.theme, { value: 'light', source: 'file' });
  assert.deepEqual(json.values.icons, { value: 'ascii', source: 'file' });
});

test('--no-bell · --no-all · --no-show-requests 는 파일과 환경 변수에서 켠 값을 끈다', () => {
  const { xdg } = configHome({ bell: true, all: true, showRequests: true, notify: true });
  const out = run(xdg, ['--print-config', '--no-bell', '--no-all', '--no-show-requests', '--no-notify'], { AITOP_SHOW_REQUESTS: '1' });
  for (const k of ['bell', 'all', 'showRequests', 'notify']) assert.match(out, new RegExp(`^${k} +false +flag$`, 'm'));
  // 같은 옵션을 켜고 끄면 뒤에 준 쪽을 따른다.
  assert.match(run(xdg, ['--print-config', '--no-bell', '--bell']), /^bell +true +flag$/m);
});

test('설정 파일이 없어도 --print-config 는 위치와 기본값을 보인다', () => {
  const xdg = mkdtempSync(join(tmpdir(), 'aitop-xdg-'));
  const out = run(xdg, ['--print-config']);
  assert.match(out, /^설정 파일: .*[\\/]aitop[\\/]config\.json \(없음\)/);
  assert.match(out, /^theme +auto +default$/m);
});

test('파일의 theme·icons 가 화면 모듈을 불러오기 전에 반영된다', () => {
  const light = configHome({ theme: 'light', icons: 'ascii' }).xdg;
  const dark = configHome({ theme: 'dark' }).xdg;
  // 밝은 테마의 brand 색 #0862cb, 어두운 테마의 brand 색 #7dd3fc
  const lightOut = run(light, ['--once'], { FORCE_COLOR: '1' });
  assert.match(lightOut, /8;98;203/);
  assert.doesNotMatch(lightOut, /125;211;252/);
  assert.match(run(dark, ['--once'], { FORCE_COLOR: '1' }), /125;211;252/);
  // 환경 변수가 파일보다 앞선다.
  assert.match(run(light, ['--once'], { FORCE_COLOR: '1', AITOP_THEME: 'dark' }), /125;211;252/);
  assert.match(run(light, ['--help']), /^>_ai aitop/);
});

test('theme contrast·auto: 파일·환경 변수·옵션 모두 받고, --doctor 는 밝은 배경의 contrast 를 경고한다 (#368)', () => {
  fx.transcript('e2ecfghc-1', [user('고대비'), assistant('hc1', [], usage(1000, 10))]);
  const hc = configHome({ theme: 'contrast' }).xdg;
  // 고대비 brand #8fdcff, 어두운 테마 brand #7dd3fc, 밝은 테마 brand #0862cb
  const brand = { contrast: /143;220;255/, dark: /125;211;252/, light: /8;98;203/ };
  assert.match(run(hc, ['--print-config']), /^theme +"contrast" +file$/m);
  assert.match(run(hc, ['--once'], { FORCE_COLOR: '1' }), brand.contrast);
  assert.match(run(hc, ['--once'], { FORCE_COLOR: '1', COLORFGBG: '0;15' }), brand.contrast, 'COLORFGBG 를 보지 않는다');
  // auto 는 파일 값을 되돌려 COLORFGBG 로 고른다.
  assert.match(run(hc, ['--print-config', '--theme', 'auto']), /^theme +auto +flag$/m);
  assert.match(run(hc, ['--once', '--theme=auto'], { FORCE_COLOR: '1', COLORFGBG: '0;15' }), brand.light);
  assert.match(run(hc, ['--once'], { FORCE_COLOR: '1', AITOP_THEME: 'auto' }), brand.dark);
  assert.match(run(configHome({}).xdg, ['--once'], { FORCE_COLOR: '1', AITOP_THEME: 'contrast' }), brand.contrast);
  // --doctor: contrast 인데 COLORFGBG 가 밝은 배경이면 한 줄 경고. 어두운 배경이면 없다.
  assert.match(run(hc, ['--doctor'], { COLORFGBG: '0;15' }), /! 테마 +contrast 는 검은 배경용인데 COLORFGBG 가 밝은 배경을 알림/);
  assert.match(run(hc, ['--doctor'], { COLORFGBG: '0;15', AITOP_LANG: 'en' }), /! theme +contrast is for a black background but COLORFGBG reports a light one/);
  assert.doesNotMatch(run(hc, ['--doctor'], { COLORFGBG: '15;0' }), /COLORFGBG/);
  assert.doesNotMatch(run(configHome({}).xdg, ['--doctor'], { COLORFGBG: '0;15' }), /COLORFGBG/);
  assert.deepEqual(JSON.parse(run(hc, ['--doctor', '--json'], { COLORFGBG: '0;15' })).theme, { contrastOnLight: true });
});

test('색약 팔레트: --color-blind > AITOP_COLOR_BLIND > 파일 colorBlind, 밝기와 따로 고른다', () => {
  fx.transcript('e2ecfgcb-1', [user('색'), assistant('cb1', [], usage(1000, 10))]);
  const { xdg } = configHome({ colorBlind: true, theme: 'light' });
  assert.match(run(xdg, ['--print-config']), /^colorBlind +true +file$/m);
  assert.match(run(xdg, ['--print-config'], { AITOP_COLOR_BLIND: '0' }), /^colorBlind +false +env$/m);
  assert.match(run(xdg, ['--print-config', '--no-color-blind'], { AITOP_COLOR_BLIND: '1' }), /^colorBlind +false +flag$/m);
  // 돈 색: 밝은 색약 #3a4fc0, 밝은 기본 #3f6212, 어두운 색약 #d4dcff
  const money = { lightCb: /38;2;58;79;192m/, light: /38;2;63;98;18m/, darkCb: /38;2;212;220;255m/ };
  const lightCb = run(xdg, ['--once'], { FORCE_COLOR: '1' });
  assert.match(lightCb, money.lightCb);
  assert.doesNotMatch(lightCb, money.light);
  assert.match(run(xdg, ['--once', '--no-color-blind'], { FORCE_COLOR: '1' }), money.light);
  const plain = configHome({}).xdg;
  assert.match(run(plain, ['--once', '--color-blind', '--theme', 'dark'], { FORCE_COLOR: '1' }), money.darkCb);
  assert.match(run(plain, ['--once'], { FORCE_COLOR: '1', AITOP_COLOR_BLIND: '1', COLORFGBG: '0;15' }), money.lightCb, 'COLORFGBG 자동 판별과 함께');
  const doc = JSON.parse(run(plain, ['--doctor', '--json'], { AITOP_COLOR_BLIND: 'yes' }));
  assert.ok(doc.config.problems.some((p) => /AITOP_COLOR_BLIND 값 "yes"/.test(p)));
});

test('잘못된 설정은 무시하고 --doctor 에 알린다 (JSON 도)', () => {
  const bad = configHome('{ "theme": ').xdg;
  assert.match(run(bad, ['--once']), /e2e 세션/, '잘못된 JSON 이어도 실행된다');
  assert.match(run(bad, ['--doctor']), /설정 .*config\.json[\s\S]*! 설정 파일이 올바른 JSON 이 아니라/);

  // onWaiting 을 받지 않는 경우: POSIX 는 넓은 mode, Windows 는 사용자 프로필 밖의 설정 파일 (#196).
  // Windows 는 mode 를 보지 않으므로, 프로필(USERPROFILE)을 설정 파일이 없는 다른 임시 폴더로 돌려 밖으로 만든다.
  const win = process.platform === 'win32';
  const shared = configHome({ onWaiting: 'echo hi', showRequests: 'yes' }, 0o666).xdg;
  const extra = win ? { USERPROFILE: mkdtempSync(join(tmpdir(), 'aitop-profile-')) } : {};
  const doc = JSON.parse(run(shared, ['--doctor', '--json'], extra));
  assert.equal(doc.config.exists, true);
  assert.equal(doc.config.values.onWaiting.source, 'default');
  const why = win ? /onWaiting 은 무시합니다: 설정 파일이 사용자 프로필\(%USERPROFILE%\) 밖에 있어/ : /onWaiting 은 무시합니다: 그룹·다른 사용자가 쓸 수 있음 \(mode 666\)/;
  assert.ok(doc.config.problems.some((p) => why.test(p)), doc.config.problems.join('\n'));
  assert.ok(doc.config.problems.some((p) => /showRequests 값 "yes"/.test(p)));
  // Windows: 같은 파일도 프로필 아래면 받는다.
  if (win) assert.equal(JSON.parse(run(shared, ['--doctor', '--json'])).config.values.onWaiting.source, 'file');
});

test('파일의 showRequests 가 --json 에 반영된다', () => {
  const id = 'e2ecfg00-1';
  fx.session({ sessionId: id, pid: process.pid, name: '대기 세션', status: 'waiting', waitingFor: 'approve Bash', cwd: '/work/demo' });
  fx.transcript(id, [user('배포해줘'), assistant('w1', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { description: 'Deploy', command: 'make deploy' } }], usage(10, 5))]);
  const on = JSON.parse(run(configHome({ showRequests: true }).xdg, ['--json']));
  assert.equal(on.sessions.find((s) => s.id === id).waitDetail, 'make deploy');
  const off = JSON.parse(run(configHome({}).xdg, ['--json']));
  assert.ok(!('waitDetail' in off.sessions.find((s) => s.id === id)));
});

test('하루 예산: --budget-day > AITOP_BUDGET_DAY > 파일, --json 의 usage.budget, 잘못된 값은 오류', () => {
  const { xdg } = configHome({ budgetDay: 50 });
  assert.match(run(xdg, ['--print-config']), /^budgetDay +50 +file$/m);
  assert.match(run(xdg, ['--print-config'], { AITOP_BUDGET_DAY: '30' }), /^budgetDay +30 +env$/m);
  assert.match(run(xdg, ['--print-config', '--budget-day', '20'], { AITOP_BUDGET_DAY: '30' }), /^budgetDay +20 +flag$/m);
  assert.match(run(xdg, ['--print-config', '--budget-day=7.5']), /^budgetDay +7\.5 +flag$/m);
  assert.match(run(xdg, ['--print-config', '--no-budget-day']), /^budgetDay +- +flag$/m);

  fx.transcript('e2ecfg00-2', [user('예산'), assistant('b1', [], usage(1000, 10))]);
  const on = JSON.parse(run(xdg, ['--json']));
  assert.equal(on.usage.budget.day, 50);
  assert.ok(on.usage.budget.projected >= on.usage.today.cost - 1e-4);
  assert.ok(['ok', 'caution', 'warn'].includes(on.usage.budget.level));
  assert.equal(typeof on.usage.budget.unknown, 'boolean');
  assert.ok(!('budget' in JSON.parse(run(xdg, ['--json', '--no-budget-day'])).usage));

  const bad = spawnSync(process.execPath, [BIN, '--budget-day', 'abc'], { env: env(xdg), encoding: 'utf8', timeout: 20_000 });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--budget-day 값 "abc"/);
  const neg = spawnSync(process.execPath, [BIN, '--budget-day', '-5'], { env: env(xdg), encoding: 'utf8', timeout: 20_000 });
  assert.equal(neg.status, 2);
  assert.match(neg.stderr, /--budget-day 값 "-5" 이 잘못되었습니다/);
  const doc = JSON.parse(run(xdg, ['--doctor', '--json'], { AITOP_BUDGET_DAY: 'abc' }));
  assert.ok(doc.config.problems.some((p) => /AITOP_BUDGET_DAY 값 "abc"/.test(p)));
  assert.equal(doc.config.values.budgetDay.source, 'file');
});

// 실시간 화면(가상 터미널)에서 설정 파일의 notify·onWaiting 이 알림으로 이어지는지 본다.
// notify-send 는 PATH 앞에 둔 가짜로 바꿔 호출 여부를 파일에 남긴다.
const hasScript = spawnSync('script', ['--version'], { encoding: 'utf8' }).stdout?.includes('util-linux');

async function liveAlerts(body, { mode = 0o600, args = [] } = {}) {
  const fx = makeSession();
  const dir = mkdtempSync(join(tmpdir(), 'aitop-cfg-alert-'));
  const notifyLog = join(dir, 'notify.log');
  const hookLog = join(dir, 'hook.log');
  mkdirSync(join(dir, 'bin'));
  // WSL 은 powershell.exe(Windows 알림)를 먼저 쓰므로 그것도 가짜로 바꾼다 (#250). 진짜 알림이 뜨지 않게 한다.
  for (const name of ['notify-send', 'powershell.exe']) writeFileSync(join(dir, 'bin', name), `#!/bin/sh\necho called >> '${notifyLog}'\n`, { mode: 0o755 });
  const { xdg } = configHome(typeof body === 'function' ? body(hookLog) : body, mode);
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  const wait = (id, name, pid) => {
    fx.session({ sessionId: id, pid, name, status: 'waiting', waitingFor: 'approve Bash', cwd: '/work/demo' });
    fx.transcript(id, [user('해줘'), assistant(id, [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }], usage(10, 5))]);
  };
  wait('e2ecfgold-1', '처음부터 대기', process.pid);
  const cmd = `stty cols 140 rows 45; exec "$AITOP_NODE" "$AITOP_BIN" ${args.join(' ')}`;
  const child = spawn('script', ['-qfec', cmd, '/dev/null'], { cwd: dir, env: { ...env(xdg), PATH: `${join(dir, 'bin')}:${process.env.PATH}`, AITOP_NODE: process.execPath, AITOP_BIN: BIN } });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => (out += d));
  try {
    const end = Date.now() + 8_000;
    while (!out.includes('처음부터 대기') && Date.now() < end) await sleep(50);
    await sleep(1_500);
    wait('e2ecfgnew-1', '새 대기', other.pid);
    const until = Date.now() + 5_000;
    while (!existsSync(notifyLog) && !existsSync(hookLog) && Date.now() < until) await sleep(100);
    await sleep(1_500);
    return { notified: existsSync(notifyLog), hooked: existsSync(hookLog) };
  } finally {
    if (child.exitCode == null) child.kill('SIGKILL');
    other.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
}

const skip = !hasScript && 'util-linux script 없음';
const hook = (log) => `echo hit >> '${log}'`;

test('설정 파일의 notify·onWaiting 이 실시간 화면의 알림을 켠다', { skip, timeout: 60_000 }, async () => {
  assert.deepEqual(await liveAlerts((log) => ({ notify: true, onWaiting: hook(log) })), { notified: true, hooked: true });
});

test('그룹·다른 사용자가 쓸 수 있는 파일의 onWaiting 은 실행하지 않는다', { skip, timeout: 60_000 }, async () => {
  assert.deepEqual(await liveAlerts((log) => ({ notify: true, onWaiting: hook(log) }), { mode: 0o666 }), { notified: true, hooked: false });
});

test('--no-notify 는 설정 파일의 notify 를 끈다', { skip, timeout: 60_000 }, async () => {
  // onWaiting 이 실행된 것으로 새 대기를 알아챘음을 확인하고, 그때 데스크톱 알림은 없어야 한다.
  assert.deepEqual(await liveAlerts((log) => ({ notify: true, onWaiting: hook(log) }), { args: ['--no-notify'] }), { notified: false, hooked: true });
});

test('--no-on-waiting 은 설정 파일의 onWaiting 을 끈다', { skip, timeout: 60_000 }, async () => {
  // 데스크톱 알림이 온 것으로 새 대기를 알아챘음을 확인하고, 그때 명령은 실행되지 않아야 한다.
  assert.deepEqual(await liveAlerts((log) => ({ notify: true, onWaiting: hook(log) }), { args: ['--no-on-waiting'] }), { notified: true, hooked: false });
});

test('--print-config 는 notify·onWaiting 의 출처를 보인다', () => {
  const { xdg } = configHome({ notify: true, onWaiting: 'say hi' });
  const out = run(xdg, ['--print-config']);
  assert.match(out, /^notify +true +file$/m);
  // Windows 는 파일 권한을 확인하지 못해 설정 파일의 onWaiting 을 받지 않는다 (#196).
  if (process.platform !== 'win32') assert.match(out, /^onWaiting +"say hi" +file$/m);
  const cli = run(xdg, ['--print-config', '--no-notify', '--on-waiting', 'echo cli']);
  assert.match(cli, /^notify +false +flag$/m);
  assert.match(cli, /^onWaiting +"echo cli" +flag$/m);
  assert.match(run(xdg, ['--print-config', '--no-on-waiting']), /^onWaiting +- +flag$/m);
});
