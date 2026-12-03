// 80x24 좁은 화면 (#373): 데모 가짜 기록(scripts/demo/seed.mjs --keep)을 --once --all 로 그리면 세션이 모두 보인다.
// 상세 패널은 좁은 배치에서 접힌 채 시작하고, 표 아래(키 줄 바로 위)에 고른 세션의 미리보기 두 줄이 온다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIN } from './session.mjs';
import { width } from '../../src/text.mjs';

const SEED = fileURLToPath(new URL('../../scripts/demo/seed.mjs', import.meta.url));

test('seed 80x24 --once --all: 세션이 모두 보이고 … +N 줄이 없으며, 상세 대신 미리보기 두 줄이 온다', { timeout: 60_000 }, () => {
  const out = execFileSync(process.execPath, [SEED, '--keep'], { encoding: 'utf8' });
  const env = { ...process.env };
  for (const m of out.matchAll(/^export (\w+)=(.*)$/gm)) env[m[1]] = m[2];
  const root = dirname(env.HOME);
  try {
    const run = (args, extra = {}) => execFileSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...env, ...extra } });
    const names = JSON.parse(run(['--json', '--all'])).sessions.map((s) => s.name);
    assert.ok(names.length >= 7, `데모 세션 수 ${names.length}`);
    // 파이프로 내면 키 줄과 높이 맞춤 빈 줄을 빼고 낸다 (#292). 화면 크기는 COLUMNS·LINES 로 정한다.
    const strip = (l) => l.replace(/\x1b\[[0-9;]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
    const lines = run(['--once', '--all'], { COLUMNS: '80', LINES: '24' }).trimEnd().split('\n').map(strip);
    const text = lines.join('\n');
    // 이름 칸이 좁아 긴 이름은 … 로 줄므로 앞 8자로 찾는다.
    for (const n of names) assert.ok(text.includes(n.slice(0, 8)), `${n} 이 보인다\n${text}`);
    assert.doesNotMatch(text, /… \+\d+ (session|세션)/, '가려진 세션이 없다');
    assert.ok(!lines.some((l) => l.startsWith('╭')), '좁은 배치는 상세 패널을 접은 채 시작한다');
    assert.match(lines.at(-2), /^── .+ d (detail|상세) ─$/, '미리보기 첫 줄: 이름 · 폴더 · 브랜치와 d 안내');
    assert.ok(lines.every((l) => width(l) <= 80), '모든 줄이 80칸 안');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
