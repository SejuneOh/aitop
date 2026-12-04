// 명령줄 출력 고정 (#386): --help, --help all 의 바이트와 알 수 없는 옵션의 stderr·종료 코드를 ko·en 으로 스냅숏에 둔다.
// 옵션 표로 옮기기 전 출력과 같아야 한다. 스냅숏을 다시 만들려면 UPDATE_CLI_SNAPSHOT=1 로 돌린다.
// 이 PC 의 설정 파일·기록을 읽지 않게 HOME·XDG 를 임시 폴더로 두고, 경로는 <ROOT> 로 바꾼다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/aitop.mjs', import.meta.url));
const FILE = new URL('./cli-output.snapshot.json', import.meta.url);
const UPDATE = process.env.UPDATE_CLI_SNAPSHOT === '1';
const ROOT = mkdtempSync(join(tmpdir(), 'aitop-cli-'));

// 물려받은 환경 변수 가운데 실행 파일 찾기에 필요한 것만 남기고, 출력에 닿는 값은 고정한다.
const ENV = {
  PATH: process.env.PATH ?? '',
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  HOME: join(ROOT, 'home'),
  USERPROFILE: join(ROOT, 'home'),
  LOCALAPPDATA: join(ROOT, 'local'),
  APPDATA: join(ROOT, 'appdata'),
  XDG_CONFIG_HOME: join(ROOT, 'config'),
  XDG_STATE_HOME: join(ROOT, 'state'),
  XDG_CACHE_HOME: join(ROOT, 'cache'),
  CLAUDE_CONFIG_DIR: join(ROOT, 'claude-missing'),
  CODEX_HOME: join(ROOT, 'codex-missing'),
  AITOP_AGY_HOME: join(ROOT, 'agy-missing'),
  AITOP_COWORK_HOME: 'off',
  AITOP_ICONS: 'plain',
};

const clean = (s) => s.split(ROOT).join('<ROOT>').replace(/\\/g, '/');
const run = (args, lang) => {
  const r = spawnSync(process.execPath, [BIN, ...args], { env: { ...ENV, AITOP_LANG: lang }, encoding: 'utf8', timeout: 20_000 });
  return { status: r.status, stdout: clean(r.stdout), stderr: clean(r.stderr) };
};

const HELP = [['--help'], ['--help', 'all']];
const UNKNOWN = [['--notfy'], ['--zzzzzz', '--onec'], ['all'], ['--help', 'foo'], ['--help', 'all', 'all'], ['-x'], ['--theme', 'lihgt'], ['--theme=blue'], ['--theme'], ['--statuslin'], ['--hell'], ['--ince']];
// 모드 우선순위 끝-끝 조합. 날짜·시각처럼 매번 달라지는 출력은 결정적인 부분만 남긴다.
const firstLine = (r) => ({ ...r, stdout: r.stdout.split('\n')[0].replace(/\d{4}-\d{2}-\d{2}/g, '<DATE>') });
const jsonKeys = (r) => ({ ...r, stdout: Object.keys(JSON.parse(r.stdout)).join(',') });
const MODES = [[['--line', '--help']], [['--report', 'daily', '--doctor'], firstLine], [['-v', '--help']], [['--print-config', '--line']], [['--once', '--json'], jsonKeys]];

test('--help·--help all, 알 수 없는 옵션, 모드 조합 출력이 스냅숏과 같다 (ko·en)', () => {
  const got = {};
  for (const lang of ['ko', 'en']) {
    for (const args of [...HELP, ...UNKNOWN]) got[`${lang} ${args.join(' ')}`] = run(args, lang);
    for (const [args, pick = (r) => r] of MODES) got[`${lang} ${args.join(' ')}`] = pick(run(args, lang));
  }
  if (UPDATE) writeFileSync(FILE, JSON.stringify(got, null, 1) + '\n');
  assert.ok(existsSync(FILE), '스냅숏 파일이 없다 (UPDATE_CLI_SNAPSHOT=1 로 만든다)');
  const want = JSON.parse(readFileSync(FILE, 'utf8'));
  assert.deepEqual(Object.keys(got), Object.keys(want));
  for (const k of Object.keys(want)) assert.deepEqual(got[k], want[k], k);
});
