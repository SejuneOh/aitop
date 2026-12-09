// 기간 보기 r (#392): --report --days 7 과 같은 숫자, 80x24·140x40 화면, 키(열고 닫기·포커스 유지·무시하는 때·최소 배치 토스트).
// 가짜 Claude 홈과 가짜 Codex 기록(임시 폴더)만 읽는다. 실제 사용자 폴더는 보지 않는다.
// 스냅숏을 다시 만들려면 UPDATE_PERIOD_SNAPSHOT=1 로 돌린다.
// 날짜·시계를 어느 시간대에서나 같게.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeClaudeHome, assistant, usage } from './fixture.mjs';

const fx = makeClaudeHome();
process.env.CODEX_HOME = join(mkdtempSync(join(tmpdir(), 'aitop-period-codex-')), 'codex');

const { collect } = await import('../src/collect.mjs');
const { collectReport, buildReport, formatReport, reportJson } = await import('../src/report.mjs');
const { render } = await import('../src/ui.mjs');
const { periodReport } = await import('../src/ui/period.mjs');
const { onKey, KEY } = await import('../src/keys.mjs');
const { footer } = await import('../src/ui/chrome.mjs');
const { BAR, helpContext, keysText } = await import('../src/help.mjs');
const { periodLines } = await import('../src/ui/period.mjs');
const { setLang } = await import('../src/i18n.mjs');
const { AT, fakeBooks, fakeUsage, periodView } = await import('./period.fixture.mjs');

const UPDATE = process.env.UPDATE_PERIOD_SNAPSHOT === '1';
const strip = (l) => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\s+$/, '');
const screen = (view, W, H) => render(view, W, H, AT).map(strip);

// 리포트 표의 날짜 줄·합계 줄을 칸으로 (칸 사이는 두 칸 이상). 첫 칸(날짜)은 뺀다.
const reportCells = (text) =>
  text
    .split('\n')
    .filter((l) => /^(\d{4}-\d\d-\d\d|합계|Total) /.test(l))
    .map((l) => l.split(/\s{2,}/).slice(1));
// 기간 보기 상자의 날짜 줄·합계 줄을 같은 모양으로. 날짜별 막대(마지막 칸, 숫자 없음)는 뺀다.
const screenCells = (lines) =>
  lines
    .filter((l) => /^│\s+(\d\d-\d\d|합계|Total)/.test(l))
    .map((l) => l.replace(/^│\s+/, '').replace(/\s*│$/, '').split(/\s{2,}/).slice(1).filter((c) => c === '-' || /\$/.test(c)));

test('가짜 장부: 화면의 날짜별·도구별·합계 칸이 리포트(--report --days 7) 표와 한 칸씩 같다 (ko·en, 80·140칸)', () => {
  const books = fakeBooks();
  const r = buildReport(books, { by: 'tool', days: 7, now: AT });
  assert.deepEqual(periodReport(books, AT), r, '같은 buildReport 결과');
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    const want = reportCells(formatReport(r));
    assert.equal(want.length, 8, '날짜 7줄 + 합계');
    for (const [W, H] of [[80, 24], [140, 40]]) assert.deepEqual(screenCells(screen(periodView(), W, H)), want, `${lang} ${W}x${H}`);
  }
  setLang('ko');
});

// 진짜 수집 경로: 가짜 Claude 기록 + 가짜 Codex 기록을 실시간 수집(collect)으로 읽은 usage.books 와,
// --report 가 쓰는 collectReport 의 books 로 만든 리포트(--json 모양)가 같다.
const DAY = 86400_000;
const now = Date.now();
const ago = (d) => new Date(now - d * DAY).toISOString();
fx.transcript('period00-1', [
  { ...assistant('p1', [], usage(1_000_000, 20_000), 'claude-opus-5-5'), timestamp: ago(0) },
  { ...assistant('p2', [], usage(300_000, 5_000), 'claude-sonnet-5-5'), timestamp: ago(1) },
  { ...assistant('p3', [], usage(50_000, 1_000), 'claude-opus-5-5'), timestamp: ago(4) },
  // 7일 밖: 기간 보기에도 리포트 --days 7 에도 들지 않는다.
  { ...assistant('p4', [], usage(9_000_000, 0), 'claude-opus-5-5'), timestamp: ago(9) },
]);
{
  const d = new Date(now - 2 * DAY);
  const dir = join(process.env.CODEX_HOME, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const count = (at, input, output) => ({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: 0, output_tokens: output, total_tokens: input + output }, last_token_usage: { total_tokens: 1 } } } });
  const rows = [{ type: 'session_meta', payload: { id: 'cdx', cwd: '/work/demo' } }, { type: 'turn_context', payload: { model: 'gpt-5.1-codex', cwd: '/work/demo' } }, count(now - 2 * DAY, 400_000, 10_000), count(now - 60_000, 600_000, 20_000)];
  const p = join(dir, 'rollout-cdx.jsonl');
  writeFileSync(p, rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
  utimesSync(p, now / 1000, now / 1000);
}

test('실제 수집 경로: collect 의 usage.books 로 만든 기간 표 = collectReport(--report --days 7) 의 표', async () => {
  const data = collect({ showEnded: true, now });
  assert.equal(data.usage.loading, null, '다 읽었다');
  const mine = periodReport(data.usage.books, now);
  const { books, partial } = await collectReport({ days: 7, now });
  assert.equal(partial, false);
  const theirs = buildReport(books, { by: 'tool', days: 7, now });
  assert.deepEqual(reportJson(mine, 'x'), reportJson(theirs, 'x'));
  assert.deepEqual(mine.columns, ['claude', 'codex'], 'Claude 와 Codex 가 함께 든다');
  assert.ok(mine.total.tokens > 0);
  // 헤더 7일 합계와도 같은 장부다.
  assert.ok(Math.abs(mine.total.cost - data.usage.week.cost) < 1e-9);
  assert.equal(mine.total.tokens, data.usage.week.tokens);
  // usage.books 는 평범한 데이터다 (#394): 도구 이름과 최근 7일 날짜만.
  assert.deepEqual(structuredClone(data.usage.books), data.usage.books);
  for (const b of data.usage.books) {
    assert.deepEqual(Object.keys(b), ['tool', 'days']);
    assert.ok(Object.keys(b.days).every((k) => mine.rows.some((x) => x.date === k)), '7일 밖 날짜는 넘기지 않는다');
  }
});

test('스냅숏: 80x24·140x40 × ko·en, 집계 중·가격표 없음 모양', () => {
  const got = {};
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    for (const [W, H] of [[80, 24], [140, 40]]) got[`${lang} ${W}x${H}`] = screen(periodView(), W, H);
  }
  setLang('ko');
  got['ko 80x24 집계 중'] = screen(periodView({}, fakeUsage(fakeBooks(), AT, { loading: 0.34 })), 80, 24);
  const odd = fakeBooks();
  odd[0].days['2026-10-30'] = { ...odd[0].days['2026-10-30'], unknown: true };
  got['ko 80x24 가격표 없음'] = screen(periodView({}, fakeUsage(odd)), 80, 24);
  got['ko 80x24 장부 없음'] = screen(periodView({}, null), 80, 24);
  const file = new URL('./period-screen.snapshot.json', import.meta.url);
  if (UPDATE) writeFileSync(file, JSON.stringify(got, null, 1) + '\n');
  assert.ok(existsSync(file), '스냅숏 파일이 없다 (UPDATE_PERIOD_SNAPSHOT=1 로 만든다)');
  assert.deepEqual(got, JSON.parse(readFileSync(file, 'utf8')));
  // 80x24 는 상자 안 20줄에 표·도구별 몫·안내가 다 들어간다 (스크롤 안내 없음).
  assert.ok(!got['ko 80x24'].some((l) => l.includes('줄 더')), got['ko 80x24'].join('\n'));
  assert.ok(got['ko 80x24'].some((l) => l.includes('Gemini CLI')), 'Gemini CLI 가 빠졌다고 알린다');
});

// 키: 80x24(좁음)에서 깊이 0~2 에서 r 로 열고, r·Esc 로 닫으면 포커스가 그대로다.
function setup(extra = {}) {
  const calls = [];
  const view = { ...periodView({ period: false, cols: 80, rows: 24, help: false, searching: false, focus: null, section: 'files', tab: 'all', filePath: '/work/demo/a.mjs' }), ...extra };
  const act = { quit: () => calls.push('quit'), refresh: () => calls.push('refresh'), move: (d) => calls.push(`move ${d}`), next: () => calls.push('next'), keepVisible: () => calls.push('keep'), notice: (k) => calls.push(`notice ${k}`), cycleTheme: () => calls.push('theme') };
  const press = (...keys) => keys.forEach((k) => onKey(view, k, act));
  return { view, calls, press };
}

test('r 는 표·상세·목록에서 열고, r·Esc 로 닫으면 있던 깊이로 돌아온다 (새로 읽지 않는다)', () => {
  for (const focus of [null, 'detail', 'files']) {
    for (const close of ['r', KEY.esc]) {
      const { view, calls, press } = setup({ focus, detailPeek: focus != null });
      press('r');
      assert.equal(view.period, true, `${focus} 에서 열림`);
      assert.equal(view.focus, focus);
      assert.equal(helpContext(view), 'period');
      // 열린 동안 표 키는 버린다 (세션 이동·정렬·상세 토글 없음).
      press('j', 's', 'd', 'n', KEY.enter);
      assert.equal(view.sort, 'default');
      assert.equal(view.focus, focus);
      press(close);
      assert.equal(view.period, false, `${focus} 에서 ${JSON.stringify(close)} 로 닫힘`);
      assert.equal(view.focus, focus, '포커스 그대로');
      assert.deepEqual(calls, [], 'refresh·move 를 부르지 않는다');
    }
  }
});

test('본문(깊이 3)·검색 입력·도움말 모달에서는 r 이 기간 보기를 열지 않는다', () => {
  const body = setup({ focus: 'diff' });
  body.press('r');
  assert.equal(body.view.period, false);
  const search = setup({ searching: true, filter: '' });
  search.press('r');
  assert.equal(search.view.period, false);
  assert.equal(search.view.filter, 'r', '검색어 글자로 들어간다');
  const help = setup({ help: true });
  help.press('r');
  assert.equal(help.view.period, false);
  assert.equal(help.view.help, true);
});

test('최소 배치에서는 열지 않고 토스트로 알린다', () => {
  const { view, calls, press } = setup({ cols: 50, rows: 20 });
  press('r');
  assert.equal(view.period, false);
  assert.deepEqual(calls, ['notice foot.periodTooSmall']);
});

test('기간 보기 위의 ? 는 도움말을 열고, 닫으면 기간 보기로 돌아온다. q 는 끝, t 는 테마', () => {
  const { view, calls, press } = setup();
  press('r', '?');
  assert.equal(view.help, true);
  assert.equal(view.period, true);
  assert.ok(screen(view, 80, 24)[1].includes('키 목록'), '도움말이 위에 그려진다');
  assert.match(screen(view, 80, 24)[2], /기간 보기 +\(지금 화면\)/, '도움말 맥락은 기간 보기');
  press('?');
  assert.equal(view.help, false);
  assert.equal(view.period, true);
  press('t', 'q');
  assert.deepEqual(calls, ['theme', 'quit']);
});

test('넘치면 ↑↓ 로 스크롤하고 끝에서 멈춘다', () => {
  const { view, press } = setup({ cols: 80, rows: 16 });
  press('r');
  const first = screen(view, 80, 16);
  assert.ok(first.some((l) => l.includes('줄 더')), first.join('\n'));
  press(KEY.end);
  assert.equal(view.periodScroll, view.periodMax);
  assert.ok(view.periodMax > 0);
  const last = screen(view, 80, 16);
  assert.ok(last.some((l) => l.includes('합계')));
  press(KEY.home);
  assert.equal(view.periodScroll, 0);
});

test('키 줄: 176칸 표부터 r 기간 칩, 그보다 좁으면 없음, 기간 보기 안에서는 닫기 안내', () => {
  const sel = periodView().data.sessions[0];
  const bar = (v, W) => strip(footer({ ...periodView({ period: false }), ...v }, W, 1, sel));
  // r 은 어느 칩보다 먼저 빠지는 prio 13 이라 남는 자리가 있을 때만 보인다. ko 는 176칸부터 (0.47 의 칩 자리는 그대로).
  assert.match(bar({}, 176), / r {2}기간 /);
  assert.doesNotMatch(bar({}, 175), / r {2}기간 /);
  assert.doesNotMatch(bar({}, 80), / r {2}기간 /);
  assert.doesNotMatch(bar({ detailToggle: false }, 200), / r {2}기간 /, '최소 배치는 안내하지 않는다');
  assert.match(bar({ period: true }, 80), /Esc {2}닫기 +r {2}닫기/);
  assert.match(keysText('ko'), /기간 보기: r\/Esc 닫기/);
});

// 넓음 배치(#391, 230칸 이상)에서도 기간 보기는 상세 칸과 나뉘지 않고 머리 줄과 키 줄 사이 전체 폭 상자 하나다.
test('넓음 배치(230·260칸): 기간 보기 상자가 전체 폭이고 숫자는 리포트와 같다', async () => {
  const { width } = await import('../src/text.mjs');
  const { layoutOf } = await import('../src/ui/layout.mjs');
  const want = reportCells(formatReport(buildReport(fakeBooks(), { by: 'tool', days: 7, now: AT })));
  for (const [W, H] of [[230, 40], [260, 50]]) {
    assert.equal(layoutOf(W, H), 'wide');
    const lines = screen(periodView(), W, H);
    assert.equal(lines.length, H);
    assert.ok(lines[1].startsWith('╭─ 기간 보기') && lines[1].endsWith('╮') && width(lines[1]) === W, `${W}: 위 테두리`);
    assert.ok(lines[H - 2].startsWith('╰') && lines[H - 2].endsWith('╯') && width(lines[H - 2]) === W, `${W}: 아래 테두리`);
    // 상자 안 줄은 모두 양 끝이 테두리이고, 상세 칸 구분(│)이 없다.
    for (const l of lines.slice(2, H - 2)) {
      assert.ok(l.startsWith('│') && l.endsWith('│') && width(l) === W, `${W}: ${l.slice(0, 40)}`);
      assert.ok(!l.slice(1, -1).includes('│'), `${W}: 칸이 나뉘지 않는다`);
    }
    assert.deepEqual(screenCells(lines), want, `${W}x${H} 숫자`);
    assert.match(lines.at(-1), /Esc {2}닫기 +r {2}닫기/);
  }
  // 넓음 배치의 표 키 줄에도 r 기간 칩이 있다.
  assert.match(screen(periodView({ period: false }), 230, 40).at(-1), / r {2}기간 /);
});

// 리뷰 반영: 날짜 창은 장부를 센 시각(usage.now)으로 잡는다. 수집 중 자정을 넘겨 data.at 이 다음 날이어도 헤더 7일과 같다.
test('수집 중 자정을 넘겨도 기간 보기 합계가 헤더 7일과 같다 (usage.now 기준)', () => {
  const now = Date.parse('2026-10-30T23:59:59.900Z');
  const at = now + 300;
  // 하루 $1 장부 8일치 (오늘 포함, 7일 창 밖 하루 포함).
  const days = {};
  for (let i = 0; i < 8; i++) days[new Date(now - i * 86400_000).toISOString().slice(0, 10)] = { tokens: 1000, cost: 1, costNoCache: 0.5, unknown: false, models: {} };
  const books = [{ tool: 'claude', days }];
  const usage = fakeUsage(books, now);
  assert.equal(usage.week.cost, 7, '헤더 7일 $7');
  const view = { ...periodView({}, usage), data: { sessions: [], usage, errors: [], at } };
  const lines = render(view, 80, 24, at).map(strip);
  const total = lines.find((l) => /^│\s+합계/.test(l));
  assert.match(total, /\$7\.00/, total);
  assert.match(lines.find((l) => l.includes('~')), /2026-10-24 ~ 2026-10-30/);
  // data.at 으로 잡으면 하루 밀려 $6 이 된다 (예전 동작).
  assert.equal(periodLines(usage, at, 76, 20).report.total.cost, 6);
});

// 리뷰 반영: r 칩은 남는 자리가 있을 때만 보인다. 0.47 의 키 줄(모든 칩과 ⊘ 읽기전용)은 60~260칸 어디서나 그대로이고, 넓힐수록 칩이 줄지 않는다.
test('키 줄: r 칩이 들어와도 0.47 의 모든 칩과 ⊘ 는 그대로이고(60~260칸 ko·en), 넓힐수록 칩이 줄지 않는다', () => {
  const sel = periodView().data.sessions[0];
  const STATES = [{}, { preview: true }, { sort: 'cost', group: 'project' }, { showDetail: true }, { detailToggle: false }, { theme: 'dark', notify: true }];
  const keysOf = (line) => BAR.map((c) => c.key).filter((k) => new RegExp(`(^|\\s)${k.replace(/[?/]/g, '\\$&')}\\s{2}\\S`).test(line));
  const bar = (v, W) => strip(footer({ ...periodView({ period: false }), showDetail: false, ...v }, W, 1, sel));
  const RO = { ko: '⊘ 읽기전용', en: '⊘ read-only' };
  const at = BAR.findIndex((c) => c.id === 'period');
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    for (const v of STATES) {
      let prev = 0;
      for (let W = 60; W <= 260; W++) {
        const now = bar(v, W);
        // 0.47 키 줄: BAR 에서 r 을 잠깐 빼고 그린다.
        const [r] = BAR.splice(at, 1);
        let old;
        try {
          old = bar(v, W);
        } finally {
          BAR.splice(at, 0, r);
        }
        const tag = `${lang} ${W} ${JSON.stringify(v)}\n${now}\n${old}`;
        // 0.47 의 칩 집합과 같다 (r 만 더해질 수 있다). 라벨(줄인 이름 포함)도 r 칩을 빼면 같다.
        assert.deepEqual(keysOf(now).filter((k) => k !== 'r'), keysOf(old), tag);
        assert.equal(now.replace(/ r {2}\S+ {4}/, ' ').replace(/\s+/g, ' '), old.replace(/\s+/g, ' '), tag);
        assert.equal(now.endsWith(RO[lang]), old.endsWith(RO[lang]), tag);
        const n = keysOf(now).length;
        assert.ok(n >= prev, `넓혔는데 칩이 줄었다: ${tag}`);
        prev = n;
      }
    }
  }
  setLang('ko');
});
