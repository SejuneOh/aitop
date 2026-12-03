// aitop --help 요약과 --help all (#375). 요약은 20줄 이하·80칸 안, 전체는 --help all · -h all · --help=all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeClaudeHome } from './fixture.mjs';
import { width } from '../src/text.mjs';
import { t } from '../src/i18n.mjs';

makeClaudeHome();
const BIN = fileURLToPath(new URL('../bin/aitop.mjs', import.meta.url));
const run = (args, env = {}) => spawnSync(process.execPath, [BIN, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20_000 });
const LANGS = { ko: { AITOP_LANG: 'ko' }, en: { AITOP_LANG: 'en' } };

test('--help 요약은 20줄 이하, 설정 파일 줄 말고는 80칸 안 (ko·en)', () => {
  for (const [lang, env] of Object.entries(LANGS)) {
    const r = run(['--help'], env);
    assert.equal(r.status, 0, lang);
    const lines = r.stdout.replace(/\n$/, '').split('\n');
    assert.ok(lines.length <= 20, `${lang}: ${lines.length}줄`);
    for (const l of lines.filter((x) => !/(설정 파일|Config file):/.test(x))) assert.ok(width(l) <= 80, `${lang}: ${l}`);
    assert.match(r.stdout, /aitop --help all/, `${lang}: 전체 안내`);
  }
});

test('--help all · -h all · --help=all 은 같은 전체 도움말이고, 모든 긴 옵션을 담는다', () => {
  const all = run(['--help', 'all']).stdout;
  assert.equal(run(['-h', 'all']).stdout, all);
  assert.equal(run(['--help=all']).stdout, all);
  assert.ok(all.split('\n').length > 40);
  for (const o of ['--once', '--all', '--line', '--statusline', '--json', '--remote', '--report', '--doctor', '--bell', '--notify', '--on-waiting', '--show-requests', '--budget-day', '--theme', '--color-blind', '--lang', '--debug', '--print-config', '--version', '--no-remote']) assert.ok(all.includes(o), o);
  assert.notEqual(run(['--help']).stdout, all);
});

test('aitop all, aitop --help foo 는 예전처럼 모르는 옵션으로 2 종료', () => {
  for (const [args, bad] of [[['all'], 'all'], [['--help', 'foo'], 'foo'], [['--help', 'all', 'all'], 'all']]) {
    const r = run(args, LANGS.ko);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stderr, `aitop: 알 수 없는 옵션 ${bad}\naitop: 전체 옵션은 aitop --help\n`);
  }
});

test('요약은 폭을 보지 않는다: COLUMNS 40·200 이 같은 바이트', () => {
  const a = run(['--help'], { COLUMNS: '40' }).stdout;
  assert.equal(run(['--help'], { COLUMNS: '200' }).stdout, a);
  assert.equal(run(['--help']).stdout, a);
});

test('요약이 안내하는 --옵션은 모두 실제 옵션이다', () => {
  const all = run(['--help', 'all']).stdout;
  for (const lang of Object.values(LANGS)) {
    const opts = new Set(run(['--help'], lang).stdout.match(/--[a-z][a-z-]*/g));
    for (const o of opts) assert.ok(all.includes(o), o);
  }
});

test('같은 말: 요약 키 줄의 ? 키 목록, 화면 도움말 제목도 키 목록', () => {
  for (const [lang, env] of Object.entries(LANGS)) {
    const out = run(['--help'], env).stdout;
    assert.ok(out.includes(`? ${t('key.help', null, { lang })}`), lang);
    const title = t('help.title', null, { lang });
    assert.ok(title.toLowerCase().startsWith(t('key.help', null, { lang }).toLowerCase()), `${lang}: ${title}`);
  }
});
