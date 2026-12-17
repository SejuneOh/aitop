// 세션별 사건 시계열 (#461): 종류별 변환, 40분 창, 칸 요약, 상한, 수집원별 가짜 입력.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadSqlite } from '../src/sqlite.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'aitop-series-')));
process.env.AITOP_AGY_HOME = root;
process.env.XDG_CACHE_HOME = join(root, 'cache');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude-empty');
process.env.CODEX_HOME = join(root, 'codex-missing');
mkdirSync(join(root, 'conversations'));
mkdirSync(join(root, 'presence'));

const { noteSeries, seriesWindow, seriesBins, attachSeries, _resetSeries, SERIES_WINDOW_MS, MAX_SERIES, SERIES_BIN_MS } = await import('../src/series.mjs');
const { pushEvent } = await import('../src/sources/common.mjs');
const { ClaudeTracker } = await import('../src/sources/claude-tracker.mjs');
const { _test: codex } = await import('../src/sources/codex.mjs');
const { readConversation } = await import('../src/sources/antigravity.mjs');
const { createBudget } = await import('../src/tail.mjs');
const fx = await import('./agy-fixture.mjs');

const MIN = 60_000;
const T = Date.UTC(2026, 11, 17, 3, 0, 0);
const iso = (ms) => new Date(ms).toISOString();
const kinds = (list) => list.map((e) => e.kind);

test('noteSeries: 시각 순 자리에 넣고, 가장 새 사건보다 40분 넘게 오래된 것은 버린다', () => {
  const st = {};
  noteSeries(st, T, 'prompt');
  noteSeries(st, T + 2 * MIN, 'reply');
  noteSeries(st, T + MIN, 'tool');
  assert.deepEqual(kinds(st.series), ['prompt', 'tool', 'reply'], '늦게 온 사건은 시각 자리로');
  noteSeries(st, T + SERIES_WINDOW_MS + 30_000, 'prompt');
  assert.deepEqual(kinds(st.series), ['tool', 'reply', 'prompt'], '창 밖(가장 새 것 기준 40분 넘은) 사건은 버린다');
  assert.equal(noteSeries(st, NaN, 'tool'), null, '시각을 모르면 넣지 않는다');
  assert.equal(noteSeries(st, T - 3 * SERIES_WINDOW_MS, 'tool'), null, '이미 창 밖인 늦은 사건은 바로 버린다');
  assert.equal(st.series.length, 3);
  assert.deepEqual(noteSeries(st, T + SERIES_WINDOW_MS + 31_000, 'toolEnd', true), { at: T + SERIES_WINDOW_MS + 31_000, kind: 'toolEnd', err: 1 });
});

test('noteSeries: 세션당 상한을 넘으면 오래된 것부터 버린다', () => {
  const st = {};
  for (let i = 0; i < MAX_SERIES + 250; i++) noteSeries(st, T + i * 100, 'tool');
  assert.equal(st.series.length, MAX_SERIES);
  assert.equal(st.series[0].at, T + 250 * 100, '앞(오래된) 것이 버려진다');
  assert.equal(st.series.at(-1).at, T + (MAX_SERIES + 249) * 100);
});

test('seriesWindow: 지금 기준 창 안만, 원 배열은 그대로', () => {
  const list = [{ at: T - 50 * MIN, kind: 'prompt' }, { at: T - 39 * MIN, kind: 'tool' }, { at: T, kind: 'reply' }, { at: T + MIN, kind: 'tool' }];
  assert.deepEqual(kinds(seriesWindow(list, T)), ['tool', 'reply'], '40분 앞과 지금 뒤는 뺀다');
  assert.equal(list.length, 4);
  assert.deepEqual(seriesWindow(undefined, T), []);
  assert.deepEqual(seriesWindow(list, T, 70 * MIN).length, 3, '창 크기를 바꿀 수 있다');
});

test('pushEvent: 지시·도구·응답이 시계열에도 들어가고, 글이 비면 넣지 않는다', () => {
  const st = { events: [] };
  pushEvent(st, iso(T), 'prompt', '고쳐 줘');
  pushEvent(st, iso(T + 1000), 'tool', '$ npm test');
  pushEvent(st, iso(T + 2000), 'reply', '**끝**');
  pushEvent(st, iso(T + 3000), 'reply', '   ');
  assert.deepEqual(st.series, [{ at: T, kind: 'prompt' }, { at: T + 1000, kind: 'tool' }, { at: T + 2000, kind: 'reply' }]);
  for (let i = 0; i < 100; i++) pushEvent(st, iso(T + 10_000 + i), 'tool', `t${i}`);
  assert.equal(st.events.length, 40, 'events 는 그대로 최근 40개');
  assert.equal(st.series.length, 103, '시계열은 40분 창으로 따로 쌓인다');
});

test('Claude: 지시·도구 시작·도구 끝(오류 결과)·응답·API 오류를 시계열로(오류 줄은 error 하나), 캐시에도 남긴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aitop-series-claude-'));
  const path = join(dir, 's.jsonl');
  const rows = [
    { type: 'user', timestamp: iso(T), message: { content: '테스트 돌려 줘' } },
    { type: 'assistant', timestamp: iso(T + 1000), message: { id: 'm1', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'npm test' } }] } },
    { type: 'user', timestamp: iso(T + 5000), message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'fail', is_error: true }] } },
    { type: 'assistant', timestamp: iso(T + 6000), message: { id: 'm2', content: [{ type: 'text', text: '실패했습니다' }] } },
    { type: 'assistant', timestamp: iso(T + 7000), isApiErrorMessage: true, error: 'server_error', message: { id: 'm3', content: [{ type: 'text', text: 'API Error' }] } },
  ];
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const t = new ClaudeTracker(path);
  t.update({ left: Infinity, read: 0 });
  assert.deepEqual(t.series, [
    { at: T, kind: 'prompt' },
    { at: T + 1000, kind: 'tool' },
    { at: T + 5000, kind: 'toolEnd', err: 1 },
    { at: T + 6000, kind: 'reply' },
    { at: T + 7000, kind: 'error' },
  ]);
  assert.equal(t.events.at(-1).text, 'API Error', '활동 목록(events)에는 오류 글이 그대로 남는다');
  assert.deepEqual(t.snapshot().series, t.series);
});

test('Codex: 지시·도구 시작·도구 끝·응답·작업 끝', () => {
  const st = codex.newState('/nonexistent/rollout-series.jsonl');
  const ev = (ms, payload) => ({ type: 'event_msg', timestamp: iso(ms), payload });
  const item = (ms, payload) => ({ type: 'response_item', timestamp: iso(ms), payload });
  codex.applyLine(st, ev(T, { type: 'task_started' }));
  codex.applyLine(st, ev(T + 100, { type: 'user_message', message: '빌드해 줘' }));
  codex.applyLine(st, item(T + 1000, { type: 'function_call', name: 'shell', call_id: 'c1', arguments: '{"command":["make"]}' }));
  codex.applyLine(st, item(T + 3000, { type: 'function_call_output', call_id: 'c1', output: 'ok' }));
  codex.applyLine(st, ev(T + 4000, { type: 'agent_message', message: '됐습니다' }));
  codex.applyLine(st, ev(T + 5000, { type: 'task_complete' }));
  assert.deepEqual(kinds(st.series), ['prompt', 'tool', 'toolEnd', 'reply', 'end']);
  assert.equal(st.series[2].at, T + 3000);
  assert.deepEqual(codex.snapshot(st).series, st.series, '캐시에 남는다');
});

test('Antigravity: 진행 기록의 지시·도구·응답이 시계열로 들어간다', { skip: !loadSqlite() && 'agy 기록을 immutable 로 열 수 없는 Node' }, () => {
  fx.makeConversation(root, 'a1', [{ input: 10, output: 1 }]);
  fx.makeSteps(root, 'a1', [fx.prompt('확인', fx.T0), fx.toolStep(['run_command', { CommandLine: 'ls' }], 3, fx.T0 + 2000), fx.reply('정상', null, fx.T0 + 3000)]);
  const g = readConversation('a1', createBudget());
  assert.deepEqual(g.series, [{ at: fx.T0, kind: 'prompt' }, { at: fx.T0 + 2000, kind: 'tool' }, { at: fx.T0 + 3000, kind: 'reply' }]);
});

test('attachSeries: 응답 대기 시작·끝을 수집 시각으로 적고, 살아 있는 세션에만 창 안 사건을 붙인다', () => {
  _resetSeries();
  const own = [{ at: T - 50 * MIN, kind: 'prompt' }, { at: T - MIN, kind: 'tool' }];
  const live = { tool: 'claude', id: 'a', status: 'busy', series: own };
  const ended = { tool: 'claude', id: 'b', status: 'ended', series: own };
  attachSeries([live, ended], T);
  assert.deepEqual(kinds(live.series), ['tool'], '창 밖은 빼고');
  assert.equal(ended.series, undefined, '끝난 세션에는 붙이지 않는다');
  assert.deepEqual(own.length, 2, '수집원 배열은 바꾸지 않는다');

  const s = (status) => ({ tool: 'claude', id: 'a', status, series: own });
  const w1 = s('waiting');
  attachSeries([w1], T + 1000);
  const w2 = s('waiting');
  attachSeries([w2], T + 2000);
  const w3 = s('busy');
  attachSeries([w3], T + 9000);
  assert.deepEqual(w3.series.map((e) => [e.kind, e.at]), [['tool', T - MIN], ['wait', T + 1000], ['waitEnd', T + 9000]], '바뀐 때만 적는다');

  attachSeries([], T + 10_000);
  const again = s('busy');
  attachSeries([again], T + 11_000);
  assert.deepEqual(kinds(again.series), ['tool'], '안 보인 세션의 대기 표본은 버린다');
});

test('seriesBins: 30초 칸 80개, 종류별 수와 대기 걸침', () => {
  const now = T;
  const list = [
    { at: now - 45 * MIN, kind: 'wait' },
    { at: now - 39 * MIN, kind: 'waitEnd' },
    { at: now - 10 * MIN, kind: 'prompt' },
    { at: now - 10 * MIN + 1000, kind: 'tool' },
    { at: now - 10 * MIN + 2000, kind: 'tool' },
    { at: now - 10 * MIN + 29_000, kind: 'toolEnd', err: 1 },
    { at: now - 61_000, kind: 'wait' },
    { at: now - 1000, kind: 'reply' },
  ];
  const bins = seriesBins(list, now);
  assert.equal(bins.length, 80);
  assert.equal(bins[0].at, now - 40 * MIN);
  assert.equal(bins[79].at, now - SERIES_BIN_MS);
  const b = bins[60];
  assert.deepEqual([b.prompt, b.tool, b.toolEnd], [1, 2, 1], '같은 칸에 모인다');
  assert.equal(bins[79].reply, 1);
  assert.deepEqual(bins.map((x) => x.waiting).map((w, i) => (w ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 77, 78, 79], '창 앞에서 시작한 대기는 첫 칸부터, 끝나지 않은 대기는 지금까지');
  assert.equal(bins.reduce((a, x) => a + x.wait + x.waitEnd, 0), 2, '창 밖(45분 전) 대기 시작은 세지 않는다');
  const minute = seriesBins(list, now, { binMs: 60_000 });
  assert.equal(minute.length, 40, '칸 크기를 바꿀 수 있다 (레인의 + - 시간 폭)');
  assert.equal(minute[30].tool, 2);
  assert.equal(seriesBins(undefined, now).length, 80);
});

test('attachSeries → seriesBins: 40분 넘게 이어진 대기도 레인에 남는다 (#461 리뷰)', () => {
  _resetSeries();
  const row = (status) => ({ tool: 'claude', id: 'long', status, series: [] });
  attachSeries([row('waiting')], T);
  const still = row('waiting');
  attachSeries([still], T + 45 * MIN);
  assert.deepEqual(still.series, [{ at: T, kind: 'wait' }], '창 앞에서 시작해 아직 열린 대기의 wait 는 남긴다');
  assert.equal(seriesBins(still.series, T + 45 * MIN).filter((b) => b.waiting).length, 80, '아직 대기 중이면 모든 칸');
  const after = row('busy');
  attachSeries([after], T + 50 * MIN);
  assert.deepEqual(kinds(after.series), ['wait', 'waitEnd'], '끝난 대기도 시작을 남긴다');
  assert.equal(seriesBins(after.series, T + 50 * MIN).filter((b) => b.waiting).length, 80, '대기 끝 칸까지 모두');
  const later = row('busy');
  attachSeries([later], T + 95 * MIN);
  assert.deepEqual(later.series, [], '대기 끝도 창 밖이 되면 둘 다 버린다');
});

test('attachSeries: Claude 행의 waitSince 가 있으면 대기 시작 시각으로 쓴다', () => {
  _resetSeries();
  const s = { tool: 'claude', id: 'ws', status: 'waiting', waitSince: T - 5 * MIN, series: [] };
  attachSeries([s], T);
  assert.deepEqual(s.series, [{ at: T - 5 * MIN, kind: 'wait' }]);
});
