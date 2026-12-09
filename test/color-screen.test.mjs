// 색 스냅숏 (#388): 5개 팔레트 × 고정 시각·고정 프레임 화면의 색을 조각마다 hex 로 적어 견준다.
// 다른 화면 스냅숏은 색 코드를 벗겨 보므로, 색 이름을 바꾸는 리팩터링이 출력을 바꾸지 않았는지는 이 시험만 본다.
// 팔레트는 import 때 굳으므로 팔레트마다 자식 프로세스(color-screen.fixture.mjs)로 그린다.
// 스냅숏을 다시 만들려면 UPDATE_COLOR_SNAPSHOT=1 로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SNAP = new URL('./color-screen.snapshot.json', import.meta.url);
const UPDATE = process.env.UPDATE_COLOR_SNAPSHOT === '1';
// 팔레트 이름 → 자식 프로세스 환경. contrast 는 색약 옵션과 함께여도 contrast 하나다.
const PALETTES = {
  dark: { AITOP_THEME: 'dark', AITOP_COLOR_BLIND: '0' },
  light: { AITOP_THEME: 'light', AITOP_COLOR_BLIND: '0' },
  contrast: { AITOP_THEME: 'contrast', AITOP_COLOR_BLIND: '0' },
  'dark-cb': { AITOP_THEME: 'dark', AITOP_COLOR_BLIND: '1' },
  'light-cb': { AITOP_THEME: 'light', AITOP_COLOR_BLIND: '1' },
};

// 사용자 환경(NO_COLOR, COLORFGBG, AITOP_*, LANG 등)이 끼지 않게 환경 변수를 좁혀 넘긴다. 캐시·홈은 빈 임시 폴더다.
function screen(name, home) {
  const keep = ['PATH', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR'];
  const env = {
    ...Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]])),
    ...PALETTES[name],
    HOME: home, USERPROFILE: home, XDG_CACHE_HOME: home, AITOP_LANG: 'ko', LANG: 'C', TZ: 'UTC', AITOP_AMBIGUOUS: 'narrow', AITOP_COWORK_HOME: 'off', FORCE_HYPERLINK: '0',
  };
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./color-screen.fixture.mjs', import.meta.url))], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('색 스냅숏: 5개 팔레트의 표·상세·diff·아티팩트·도움말·빈 화면·토스트 색이 스냅숏과 같다', () => {
  const home = mkdtempSync(join(tmpdir(), 'aitop-color-'));
  try {
    const got = Object.fromEntries(Object.keys(PALETTES).map((name) => [name, screen(name, home)]));
    // 팔레트마다 색이 실제로 들어갔는지 (NO_COLOR 가 새어 들면 모두 같아진다).
    assert.notDeepEqual(got.dark, got.light);
    assert.match(got.dark.table[0], /\{#[0-9a-f]{6} /);
    if (UPDATE) writeFileSync(SNAP, JSON.stringify(got, null, 1) + '\n');
    assert.ok(existsSync(SNAP), '스냅숏 파일이 없다 (UPDATE_COLOR_SNAPSHOT=1 로 만든다)');
    const snap = JSON.parse(readFileSync(SNAP, 'utf8'));
    // 화면 하나씩 견줘 실패 메시지에 바뀐 줄만 보이게 한다.
    for (const name of Object.keys(PALETTES)) {
      assert.deepEqual(Object.keys(got[name]), Object.keys(snap[name] ?? {}), `${name}: 화면 목록`);
      for (const k of Object.keys(got[name])) assert.deepEqual(got[name][k], snap[name][k], `${name}.${k}`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
