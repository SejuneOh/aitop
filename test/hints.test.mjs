// 첫 실행 토스트 (#375): 캐시 루트의 hints.json 에 본 적 있음을 적고, 알림 켜기 힌트와 겹치지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeClaudeHome } from './fixture.mjs';

makeClaudeHome();
const cacheRoot = join(process.env.XDG_CACHE_HOME, 'aitop');
const { FIRST_RUN_V, HINTS_FILE, firstRunDue, markFirstRun } = await import('../src/hints.mjs');
const { createNotifyToggle, notifyHintDue } = await import('../src/notify.mjs');
const { firstRunKeys } = await import('../src/help.mjs');
const { t } = await import('../src/i18n.mjs');

test('파일은 캐시 루트(XDG_CACHE_HOME/aitop)의 hints.json 이다', () => {
  assert.equal(HINTS_FILE, join(cacheRoot, 'hints.json'));
});

test('없음 → 띄움, 적은 뒤 → 안 띄움, 깨짐·낮은 판 → 띄움', () => {
  const file = join(cacheRoot, 'case', 'hints.json');
  assert.equal(firstRunDue({ file }), true);
  assert.equal(markFirstRun({ file, now: 5 }), true);
  assert.equal(firstRunDue({ file }), false);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { v: 1, firstRun: FIRST_RUN_V, at: 5 });
  writeFileSync(file, 'not json');
  assert.equal(firstRunDue({ file }), true);
  writeFileSync(file, JSON.stringify({ v: 1, firstRun: FIRST_RUN_V - 1 }));
  assert.equal(firstRunDue({ file }), true);
});

test('쓸 수 없으면 던지지 않고 false', () => {
  const blocker = join(cacheRoot, 'blocker');
  mkdirSync(cacheRoot, { recursive: true });
  writeFileSync(blocker, 'x');
  assert.equal(markFirstRun({ file: join(blocker, 'hints.json') }), false);
  rmSync(blocker);
});

test('알림 켜기 힌트는 첫 실행 토스트가 떠 있는 동안(visible false) 소비하지 않는다', () => {
  const state = createNotifyToggle({ on: false, explicitOff: false, available: true });
  const sessions = [{ id: 'a', live: true, status: 'waiting', phase: { kind: 'waiting' } }];
  assert.equal(notifyHintDue(state, sessions, { visible: false }), false);
  assert.equal(state.hinted, false);
});

test('토스트 문구: 처음이면: ⏎ 상세 · n 다음 볼 세션 · ? 키 목록 (ko·en)', () => {
  assert.equal(t('foot.firstRun', { keys: firstRunKeys('ko') }, { lang: 'ko' }), '처음이면: ⏎ 상세 · n 다음 볼 세션 · ? 키 목록');
  assert.equal(t('foot.firstRun', { keys: firstRunKeys('en') }, { lang: 'en' }), 'Tip: ⏎ detail · n next to check · ? keys');
  // 최소 배치는 ⏎ 가 상세를 열지 못하므로 빼고 안내한다.
  assert.equal(firstRunKeys('ko', { enter: false }), 'n 다음 볼 세션 · ? 키 목록');
});
