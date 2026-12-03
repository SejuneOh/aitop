// 80x24 좁은 화면 (#373): 데모 가짜 기록(scripts/demo/seed.mjs --keep)을 --once --all 로 그리면 세션이 모두 보인다.
// 상세 패널은 좁은 배치에서 접힌 채 시작하고, 표 아래(키 줄 바로 위)에 고른 세션의 미리보기 두 줄이 온다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync, rmSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { BIN } from './session.mjs';
import { width } from '../../src/text.mjs';
import { loadSqlite } from '../../src/sqlite.mjs';

const SEED = fileURLToPath(new URL('../../scripts/demo/seed.mjs', import.meta.url));

// 데모 seed 는 Windows 경로(C:\...)로 기록 폴더 이름을 만들지 못한다 (scripts/demo/seed.mjs 는 이번 범위 밖).
const skip = process.platform === 'win32' && '데모 seed(scripts/demo/seed.mjs)가 Windows 경로를 지원하지 않음';
// agy 대화 하나는 SQLite 기록이라 node:sqlite 로 file: 주소를 열 수 있을 때만 읽힌다 (Node 22.13·22.14 는 못 함, src/sqlite.mjs).
const EXPECTED = loadSqlite() ? 7 : 6;

test('seed 80x24 --once --all: 세션이 모두 보이고 … +N 줄이 없으며, 상세 대신 미리보기 두 줄이 온다', { skip, timeout: 60_000 }, () => {
  const out = execFileSync(process.execPath, [SEED, '--keep'], { encoding: 'utf8' });
  const vars = Object.fromEntries([...out.matchAll(/^export (\w+)=(.*)$/gm)].map((m) => [m[1], m[2]]));
  // seed 가 만든 임시 홈(임시 폴더 아래 aitop-demo-*)이 아니면 실제 기록을 읽거나 지우지 않게 여기서 멈춘다.
  const root = vars.HOME ? dirname(vars.HOME) : '';
  assert.ok(root && basename(root).startsWith('aitop-demo-') && dirname(root) === realpathSync(tmpdir()), `seed 임시 홈이 아니다: ${vars.HOME}`);
  const env = { ...process.env, ...vars };
  try {
    const run = (args, extra = {}) => execFileSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...env, ...extra } });
    // 같은 기계에서 도는 다른 시험의 가짜 프로세스가 세션으로 잡힐 수 있어, 폴더가 seed 임시 홈 아래인 것만 센다.
    const names = JSON.parse(run(['--json', '--all'])).sessions.filter((s) => s.cwd?.startsWith(root)).map((s) => s.name);
    assert.equal(names.length, EXPECTED, `데모 세션 수 (SQLite ${loadSqlite() ? '읽음' : '못 읽음'}): ${names.join(', ')}`);
    // 파이프로 내면 키 줄과 높이 맞춤 빈 줄을 빼고 낸다 (#292). 화면 크기는 COLUMNS·LINES 로 정한다.
    const strip = (l) => l.replace(/\x1b\[[0-9;]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
    const lines = run(['--once', '--all'], { COLUMNS: '80', LINES: '24' }).trimEnd().split('\n').map(strip);
    const text = lines.join('\n');
    // 이름 칸이 좁아 긴 이름은 … 로 줄므로 앞 8자로 찾는다.
    for (const n of names) assert.ok(text.includes(n.slice(0, 8)), `${n} 이 보인다\n${text}`);
    assert.doesNotMatch(text, /… \+\d+ (session|세션)/, '가려진 세션이 없다');
    assert.ok(!lines.some((l) => l.startsWith('╭')), '좁은 배치는 상세 패널을 접은 채 시작한다');
    assert.match(lines.at(-2), /^── .+ ⏎ (detail|상세) ─$/, '미리보기 첫 줄: 이름 · 폴더 · 브랜치와 ⏎ 안내');
    assert.ok(lines.every((l) => width(l) <= 80), '모든 줄이 80칸 안');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
