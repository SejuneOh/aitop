// 시각 고정 스냅숏 (#394): Date.now 를 바꿔치기하지 않고 collect({ now }) 와 render(view, W, H, now) 에 같은 시각을 넘겨
// 가짜 Claude 홈의 수집 결과를 그린다. 기록 줄의 timestamp 와 파일 수정 시각도 그 시각에 맞춰 둔다.
// 스냅숏을 다시 만들려면 UPDATE_COLLECT_SNAPSHOT=1 로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';

process.env.TZ = 'UTC';
process.env.AITOP_AMBIGUOUS = 'narrow';
const fx = makeClaudeHome();
const { collect } = await import('../src/collect.mjs');
const { render } = await import('../src/ui.mjs');
const { _setLinks } = await import('../src/ui/theme.mjs');
_setLinks(false);
const { createWinScanner, _setWinScanner } = await import('../src/procs.mjs');
// 터미널 위치(#420)는 실제 environ 대신 fixture 로 준다 (어느 OS·터미널에서나 같은 화면).
const { _setEnvironReader } = await import('../src/where.mjs');
_setEnvironReader(() => 'ZELLIJ_SESSION_NAME=sincere-magpie\0ZELLIJ_PANE_ID=18\0', () => 1, 'linux');

const SNAP = new URL('./collect-screen.snapshot.json', import.meta.url);
const UPDATE = process.env.UPDATE_COLLECT_SNAPSHOT === '1';
const AT = Date.parse('2026-10-30T05:00:00Z');
const ago = (s) => AT - s * 1000;
// 기록 줄과 파일 수정 시각을 고정 시각 기준으로 둔다.
const when = (row, ms) => ({ ...row, timestamp: new Date(ms).toISOString() });
const touch = (p, ms) => utimesSync(p, new Date(ms), new Date(ms));
// 프로세스 목록은 실제 OS 대신 가짜 목록기(win-procs.test.mjs 와 같은 _setWinScanner)로 준다. 어느 OS 에서나 같은 길을 탄다.
// 이 프로세스(살아 있는 세션의 주인)만 있고, 시작 시각은 고정 시각보다 앞이다. 실제 시작 시각을 쓰면 Windows 는 고정 시각보다
// 늦게 뜬 프로세스를 pid 재사용으로 보아 세션을 끝난 것으로 친다. Codex·Gemini 프로세스도 이 목록에 없으니 보이지 않는다.
const b64 = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
_setWinScanner(createWinScanner({ runSync: () => b64([{ p: process.pid, q: 1, n: 'node.exe', c: 'node test.mjs', s: AT - 3600_000 }]), runAsync: async () => b64([{ p: process.pid, q: 1, n: 'node.exe', c: 'node test.mjs', s: AT - 3600_000 }]) }));

// 살아 있는 세션(이 테스트 프로세스 pid): 지시 → Agent 로 팀원 하나 → 파일 편집. 팀원은 Grep 을 돌리는 중.
fx.session({ sessionId: 'aaaaaaaa-1', name: 'demo', updatedAt: ago(5) });
touch(
  fx.transcript('aaaaaaaa-1', [
    when(user('설정 화면을 고쳐 줘'), ago(600)),
    when(assistant('m1', [{ type: 'tool_use', id: 't1', name: 'Agent', input: { subagent_type: 'Explore', description: '파일 조사' } }], usage(1200, 300, 40_000, 2000)), ago(540)),
    when(assistant('m2', [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/work/demo/src/a.mjs', old_string: 'const a = 1;', new_string: 'const a = 2;' } }], usage(800, 200, 41_000)), ago(30)),
  ]),
  ago(30),
);
touch(
  fx.subagent('aaaaaaaa-1', 'sub1', { agentType: 'Explore', description: '파일 조사', toolUseId: 't1' }, [when(assistant('s1', [{ type: 'tool_use', id: 'x', name: 'Grep', input: { pattern: 'TODO' } }], usage(100, 20, 5000)), ago(20))]),
  ago(20),
);
// 끝난 세션(세션 파일 없음, 기록만): 두 시간 전에 끝났다.
touch(fx.transcript('bbbbbbbb-2', [when(user('README 다듬기'), ago(9000)), when(assistant('m3', [{ type: 'text', text: '다듬었습니다.' }], usage(500, 100, 10_000)), ago(7200))], '-work-docs'), ago(7200));

// 색·링크 코드를 벗기고, 실행마다 다른 이 프로세스의 pid 는 <pid> 로 바꾼다 (뒤 공백까지 합쳐 폭은 그대로).
const strip = (l) => l.replace(/\x1b\[[0-9;]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(new RegExp(`pid ${process.pid} *`), (m) => 'pid <pid>'.padEnd(m.length)).trimEnd();
const viewOf = (data, extra = {}) => ({ data, selectedId: 'aaaaaaaa-1', showDetail: false, detailBy: { narrow: null, normal: null }, showEnded: true, frame: 0, filter: '', tab: 'now', costMode: 'api', sort: 'default', group: 'none', pins: [], ready: true, budgetDay: 10, ...extra });
const SCREENS = {
  table: [{}, 140, 16],
  detail: [{ showDetail: true }, 140, 44],
  narrow: [{}, 80, 20],
};

function screens() {
  const all = collect({ showEnded: true, now: AT });
  assert.equal(all.at, AT, '수집 시각은 넘긴 now');
  // Codex·Gemini 는 이 PC 에서 도는 프로세스를 보므로 가짜 홈의 Claude 세션만 그린다.
  const data = { ...all, sessions: all.sessions.filter((s) => s.tool === 'claude') };
  return Object.fromEntries(Object.entries(SCREENS).map(([name, [extra, W, H]]) => [name, render(viewOf(data, extra), W, H, AT).map(strip)]));
}

test('시각을 고정한 수집 결과의 화면이 스냅숏과 같다 (Date.now 바꿔치기 없이)', () => {
  const got = screens();
  assert.ok(got.table.join('\n').includes('demo'), '살아 있는 세션이 보인다');
  assert.ok(!JSON.stringify(got).includes('aitop-fixture'), '임시 폴더 경로가 화면에 없다');
  // 같은 시각으로 다시 모아 그려도 같다 (갱신 사이 캐시를 거쳐도).
  assert.deepEqual(screens(), got);
  if (UPDATE) writeFileSync(SNAP, JSON.stringify(got, null, 1) + '\n');
  assert.ok(existsSync(SNAP), '스냅숏 파일이 없다 (UPDATE_COLLECT_SNAPSHOT=1 로 만든다)');
  assert.deepEqual(got, JSON.parse(readFileSync(SNAP, 'utf8')));
});
