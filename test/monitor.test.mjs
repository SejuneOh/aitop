// #441·#448 모니터 화면 m: 세션별 잔디(120x30·80x24·60x12·59x11), 줄 폭, 칸 빼기 순서, 진하기, NO_COLOR·폭이 모호한 글자, 키, 수집 방식, 시계 타이머.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NOW, HOUR, LAST, book, fakeSys, monitorView, sessions } from './monitor.fixture.mjs';
import { makeClaudeHome } from './fixture.mjs';

makeClaudeHome();
const { render, animating } = await import('../src/ui.mjs');
const { monitorScreen, monitorColumns, monitorSessions, sessionStats, heatLevel, stateOf, fmtRate, NAME_MIN } = await import('../src/ui/monitor.mjs');
const { onKey, KEY } = await import('../src/keys.mjs');
const { createMonitorSampler, clockRedraw, monitorTimer, MONITOR_FRAME_MS } = await import('../src/monitor.mjs');
const { filterSessions } = await import('../src/ui/table.mjs');
const { helpContext, keysText, BAR_BY_ID } = await import('../src/help.mjs');
const { tableChips } = await import('../src/ui/chrome.mjs');
const { setLang, STRINGS } = await import('../src/i18n.mjs');
const { width, setAmbiguous } = await import('../src/text.mjs');
const { glyphs } = await import('../src/ui/glyphs.mjs');
const { PALETTE, NO_COLOR, style } = await import('../src/ui/theme.mjs');
const { ClaudeTracker } = await import('../src/sources/claude-tracker.mjs');
const { _test: codex } = await import('../src/sources/codex.mjs');

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const screen = (view, W, H) => render(view, W, H, NOW).map(strip);
const root = fileURLToPath(new URL('..', import.meta.url));
const NAMES = /(docs-cleanup|fix-login|api-refactor|desktop-task|gemini-cli)/;
const rowsOf = (s) => s.filter((l) => NAMES.test(l) && /^[ ▌>]\S /.test(l));
// 칸 i(0 = 가장 오래된 칸)의 로컬 시.
const hourOf = (i, n = 24) => new Date(LAST - (n - 1 - i) * HOUR).getHours();
const two = (n) => String(n).padStart(2, '0');

// 색이 있을 때의 기호(■ ▕ ▏)로 본다. NO_COLOR 모양은 아래 자식 프로세스 시험이 본다.
test('120x30: 머리 줄(WSL·상태별 수·시각), PC 한 줄, 잔디 제목·눈금, 세션 줄(받은 순서, 원격·종료·팀원 없음), 범례, 고른 세션 요약', { skip: NO_COLOR }, () => {
  const v = monitorView();
  const s = screen(v, 120, 30);
  assert.equal(s.length, 30);
  for (const l of s) assert.equal(width(l), 120, '줄마다 화면 폭');
  assert.match(s[0], /^ aitop · 모니터 · WSL +◆ 응답 1 {2}⠿ 작업 2 {2}○ 쉼 2 {2}· {2}\d\d:\d\d:42 $/);
  assert.match(s[1], /^ CPU ▕[█░]{10}▏ 37% {3}RAM ▕[█░]{10}▏ 41% 12\.7\/31\.0G {3}↓ 1\.2MB\/s {2}↑ 84KB\/s {3}오늘 \$5\.38 · 3\.6M 토큰 *$/);
  assert.match(s[3], /^ ── 세션별 활동 ─+ 지난 24시간 · 1칸 1시간 · 토큰 ─ $/);
  const rows = rowsOf(s);
  assert.deepEqual(rows.map((l) => l.match(NAMES)[1]), ['docs-cleanup', 'fix-login', 'api-refactor', 'desktop-task', 'gemini-cli'], '받은 순서');
  assert.ok(!s.some((l) => l.includes('remote-one') || l.includes(' old ')));
  assert.ok(!s.some((l) => l.includes('Explore')), '팀원 줄은 없다 (토큰은 부모 장부에 있다)');
  assert.deepEqual(v.monitorIds, ['c', 'a', 'b', 'd', 'f'], '키 처리가 쓸 순서');
  assert.ok(rows[1].startsWith('▌'), '고른 세션 표시');
  assert.match(rows[0], /^ ◆ docs-cleanup +claude {2}(■ ){24} +\d+(\.\d)?k +~\$0\.\d\d$/, '추정 비용은 ~ 를 붙이고 줄 오른쪽 끝에 맞춘다');
  assert.match(rows[4], /^ ◐ gemini-cli +gemini {2}(■ ){24} +- +-$/, '토큰 장부가 없는 도구는 빈 칸과 -');
  assert.match(s.find((l) => l.includes('적음')), /적음 ■ ■ ■ ■ ■ 많음 +◆ 응답 {2}⠿ 작업 {2}○ 쉼/);
  const pick = s.findIndex((l) => l.includes('고른 세션'));
  assert.match(s[pick], /^ ── fix-login ─+ 고른 세션 ─ $/);
  assert.match(s[pick + 1], /^ {3}도구 실행 · Bash \$ npm test {3}오늘 .+ 토큰 · ~\$\d\.\d\d · 가장 바쁜 시간 (\d\d)~(\d\d)시 \(82\.0k\)/);
  const [, from] = s[pick + 1].match(/가장 바쁜 시간 (\d\d)~/);
  assert.equal(from, two(new Date(LAST - 2 * HOUR).getHours()), '가장 바쁜 칸은 2칸 전 82k');
  assert.match(s.at(-1), /↑↓\]? +선택 +\[?⏎\]? +상세 +\[?m\]? +닫기/);
});

test('시각 눈금: 3시간마다 로컬 시를 그 칸 바로 위에, 마지막 눈금 뒤에 시, 오른쪽에 오늘 토큰 · 비용', { skip: NO_COLOR }, () => {
  for (const W of [120, 80, 64]) {
    const v = monitorView();
    const s = screen(v, W, 30);
    const c = monitorColumns(W);
    const lead = 3 + c.name + c.tool;
    const label = s[4];
    let seen = 0;
    for (let i = 0; i < c.hours; i++) {
      const h = hourOf(i, c.hours);
      const here = label.slice(lead + i * 2, lead + i * 2 + 2);
      if (h % 3 === 0) {
        assert.equal(here, two(h), `${W}칸 ${i}번 칸`);
        seen++;
      } else assert.ok(!/\d\d/.test(here), `${W}칸 ${i}번 칸에 눈금 없음`);
    }
    assert.ok(seen >= 4);
    assert.match(label, /시 {2,}오늘 토큰( · 비용)?$/);
    // 세션 줄의 잔디 칸도 같은 열에 선다.
    for (const r of rowsOf(s)) for (let i = 0; i < c.hours; i++) assert.equal(r[lead + i * 2], '■', `${W}칸 ${r.trim().slice(0, 14)} ${i}`);
  }
});

test('줄 폭: 모든 크기에서 줄마다 정확히 화면 폭 (폭이 모호한 글자를 1칸·2칸으로 세는 두 설정 모두)', () => {
  for (const mode of ['narrow', 'wide']) {
    setAmbiguous(mode);
    try {
      for (const W of [60, 61, 64, 70, 79, 80, 87, 99, 100, 119, 120, 160, 200]) {
        for (const H of [12, 16, 24, 30, 45]) {
          const s = screen(monitorView(), W, H);
          assert.equal(s.length, H);
          for (const [i, l] of s.entries()) assert.equal(width(l), W, `${mode} ${W}x${H} ${i}: ${l}`);
        }
      }
    } finally {
      setAmbiguous('narrow');
    }
  }
});

test('폭이 모호한 글자를 2칸으로 세면 잔디·게이지·상태 기호는 1칸 ASCII', () => {
  setAmbiguous('wide');
  try {
    const G = glyphs();
    assert.ok(G.heat.every((c) => /^[ -~]$/.test(c)), G.heat.join(''));
    const s = screen(monitorView(), 120, 30);
    assert.ok(!s.some((l) => /[■▕▏█░]/.test(l)));
    assert.match(s[1], /CPU \[[#.]{10}\] 37%/);
    assert.ok(rowsOf(s).every((r) => r.includes(`${G.heat[0]} `)));
  } finally {
    setAmbiguous('narrow');
  }
});

test('오늘 토큰·비용과 그 위 제목은 줄 오른쪽 끝에 맞춘다 (남는 칸 없음, 두 언어)', { skip: NO_COLOR }, () => {
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    try {
      for (const W of [60, 80, 100, 120, 160]) {
        const s = screen(monitorView(), W, 30);
        const label = s[4];
        assert.match(label, lang === 'ko' ? /오늘 토큰( · 비용)?$/ : /today tokens( · cost)?$/, `${lang} ${W}`);
        for (const r of rowsOf(s)) assert.match(r, /\S$/, `${lang} ${W}: 값이 줄 끝에 선다: ${r}`);
      }
    } finally {
      setLang('ko');
    }
  }
});

test('좁으면 비용 → 도구 → 24시간 순으로 빼고, 넓으면 이름 칸만 넓어진다', () => {
  const shape = (c) => `${c.hours}${c.tool ? '+tool' : ''}${c.cost ? '+cost' : ''}`;
  const seen = [];
  let prev = null;
  for (let W = 200; W >= 60; W--) {
    const c = monitorColumns(W);
    assert.ok(c.name >= NAME_MIN, `${W}: 이름 칸 ${c.name}`);
    const k = shape(c);
    if (k !== seen.at(-1)) seen.push(k);
    if (prev && shape(prev) === k) assert.equal(prev.name - c.name, 1, `${W}: 한 칸 줄면 이름 칸만 준다`);
    prev = c;
  }
  assert.deepEqual(seen.slice(0, 4), ['24+tool+cost', '24+tool', '24', '12+tool+cost'], seen.join(' → '));
  assert.equal(shape(monitorColumns(120)), '24+tool+cost');
  assert.equal(shape(monitorColumns(80)), '24');
});

test('60x12: 빈 줄을 빼고 세션 줄을 남긴다, 59x11: 숫자 한 줄', () => {
  const s = screen(monitorView(), 60, 12);
  assert.ok(s.filter((l) => l.includes(`${glyphs().heat[0]} ${glyphs().heat[0]}`) && !l.includes("적음")).length >= 3);
  assert.ok(s.some((l) => l.includes('고른 세션')));
  const m = screen(monitorView(), 59, 11);
  assert.equal(m.length, 11);
  assert.match(m[0], /^ CPU 37% · RAM 41% · ↓1\.2MB\/s ↑84KB\/s · 오늘 \$5\.38 · WSL/);
  assert.ok(!m.some((l) => l.includes('──')));
  assert.match(m.at(-1), /m\]? +닫기/);
});

test('진하기: 0 은 빈 칸, 나머지는 화면에 보이는 모든 칸의 최댓값 기준 1~4', () => {
  assert.equal(heatLevel(0, 100), 0);
  assert.equal(heatLevel(5, 0), 0);
  assert.equal(heatLevel(1, 100), 1);
  assert.equal(heatLevel(25, 100), 1);
  assert.equal(heatLevel(25.0001, 100), 2);
  assert.equal(heatLevel(50, 100), 2);
  assert.equal(heatLevel(75, 100), 3);
  assert.equal(heatLevel(100, 100), 4);
  assert.equal(heatLevel(NaN, 100), 0);
  // 색으로 본다: fix-login 의 2칸 전(82k)이 화면 최댓값이라 4단계, api-refactor 의 30k 는 82k 기준 2단계.
  if (!NO_COLOR) {
    const raw = render(monitorView(), 120, 30, NOW);
    const row = (name) => raw.find((l) => strip(l).includes(name));
    const at = (l) => l.split(style({ fg: PALETTE.heat[4] })).length - 1;
    assert.ok(at(row('fix-login')) >= 1, '4단계 색');
    assert.equal(at(row('api-refactor')), 0, '다른 세션은 4단계가 아니다');
    assert.ok(row('api-refactor').includes(style({ fg: PALETTE.heat[2] })));
  }
});

test('오늘 토큰·비용: 로컬 자정 뒤 칸의 합, 비용은 세션 비용을 그 몫으로 나눈 추정. 비용 기준 net 도 따른다', () => {
  const now = new Date(2026, 11, 15, 3, 30).getTime();
  const last = Math.floor(now / HOUR) * HOUR;
  const s = { tokens: { total: 1000 }, cost: 10, costNoCache: 2, activity: { [last]: 100, [last - HOUR]: 100, [last - 5 * HOUR]: 300 } };
  const midnightHours = new Date(now).getHours() + 1;
  const st = sessionStats(s, now);
  const expect = [0, 1, 5].filter((ago) => ago < midnightHours).reduce((a, ago) => a + [100, 100, 0, 0, 0, 300][ago], 0);
  assert.equal(st.today, expect);
  assert.ok(Math.abs(st.todayCost - (10 * expect) / 1000) < 1e-9);
  assert.ok(Math.abs(sessionStats(s, now, 24, 'net').todayCost - (2 * expect) / 1000) < 1e-9);
  assert.deepEqual(st.busiest, { at: last - 5 * HOUR, v: 300 });
  assert.equal(sessionStats({}, now).today, null, '장부가 없으면 모름');
  assert.equal(sessionStats({ activity: {}, tokens: { total: 0 }, cost: 0 }, now).todayCost, null);
  assert.equal(sessionStats(s, now, 12).series.length, 12);
});

test('상태 묶음: 응답 대기, 멈춤, 작업, 그 밖은 쉼', () => {
  assert.equal(stateOf({ status: 'waiting', phase: { kind: 'waiting' } }), 'wait');
  assert.equal(stateOf({ live: true, status: 'idle', phase: { kind: 'stopped' } }), 'stop');
  assert.equal(stateOf({ status: 'busy', phase: { kind: 'tool' } }), 'work');
  assert.equal(stateOf({ status: 'live', phase: { kind: 'idle' } }), 'idle');
  assert.deepEqual(monitorSessions(sessions()).map((s) => s.id), ['c', 'a', 'b', 'd', 'f']);
  assert.equal(fmtRate(84 * 1024), '84KB/s');
  assert.equal(fmtRate(1.25 * 1024 ** 2), '1.3MB/s');
  assert.equal(fmtRate(null), '-');
});

test('Windows 처럼 네트워크를 못 읽으면 -, 수집기 값이 없어도 그린다', { skip: NO_COLOR }, () => {
  const s = screen(monitorView({ sys: fakeSys({ net: false }) }), 120, 30);
  assert.match(s[1], /41% 12\.7\/31\.0G {3}네트워크 - {3}오늘/);
  assert.match(screen(monitorView({ sys: fakeSys({ net: false }) }), 59, 11)[0], /네트워크 -/);
  const none = screen(monitorView({ sys: undefined }), 120, 30);
  assert.match(none[1], /CPU ▕░{10}▏ - {3}RAM ▕░{10}▏ -/);
  assert.equal(rowsOf(none).length, 5);
});

test('85% 이상은 caution 색 (CPU·RAM 숫자와 게이지)', () => {
  const sys = fakeSys();
  sys.latest.cpu = 0.9;
  const raw = render(monitorView({ sys }), 120, 30, NOW);
  const caution = style({ fg: PALETTE.caution, bold: true });
  if (caution) assert.ok(raw[1].includes(caution + ' 90%'));
});

test('세션이 많으면 고른 세션이 보이게 넘기고, 세션이 없으면 안내 줄', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, tool: 'claude', name: `job-${i}`, live: true, status: 'idle', phase: { kind: 'idle' }, tokens: { total: 10 }, cost: 0, activity: book({ [i % 24]: 100 + i }), members: [] }));
  const v = monitorView({ data: { sessions: many, at: NOW, errors: [] }, monitorSel: 's25' });
  const s = screen(v, 100, 24);
  assert.ok(s.some((l) => l.startsWith('▌') && l.includes('job-25')));
  assert.ok(v.monitorPage >= 1);
  const e = monitorView({ data: { sessions: [], at: NOW, errors: [] } });
  const es = screen(e, 100, 24);
  assert.ok(es.some((l) => l.includes('실행 중인 AI 세션 없음')));
  assert.ok(!es.some((l) => l.includes('고른 세션')));
  assert.deepEqual(e.monitorIds, []);
});

test('NO_COLOR: 색 코드 없이 단계가 글자 모양으로 갈린다 (· ░ ▒ ▓ █, 폭이 모호하면 . : + * #)', () => {
  const run = (ambiguous) => {
    const script = `
      const { render } = await import(${JSON.stringify(pathToFileURL(join(root, 'src/ui.mjs')).href)});
      const fx = await import(${JSON.stringify(pathToFileURL(join(root, 'test/monitor.fixture.mjs')).href)});
      process.stdout.write(JSON.stringify(render(fx.monitorView(), 120, 30, fx.NOW)));`;
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'test/lang-ko.mjs')).href, '--input-type=module', '-e', script], { env: { ...process.env, NO_COLOR: '1', AITOP_AMBIGUOUS: ambiguous, TZ: 'UTC' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const lines = run('narrow');
  assert.ok(lines.every((l) => !l.includes('\x1b[')), '색 코드 없음');
  assert.match(lines[0], /aitop · 모니터 · WSL/);
  // fix-login: 9칸 전 1(░), 3칸 전 20.5k(░), 2칸 전 82k(█), 1칸 전 0(·), 지금 41k(▒).
  const fix = lines.find((l) => l.includes('fix-login'));
  assert.match(fix, /(· ){14}░ (· ){5}░ █ · ▒ /);
  assert.match(lines.find((l) => l.includes('적음')), /적음 · ░ ▒ ▓ █ 많음/);
  assert.ok(lines.some((l) => l.includes('[m] 닫기')));
  const wide = run('wide');
  assert.match(wide.find((l) => l.includes('fix-login')), /(\. ){14}: (\. ){5}: # \. \+ /);
  assert.match(wide.find((l) => l.includes('적음')), /적음 \. : \+ \* # 많음/);
});

test('English: 같은 배치, 영어 문구', { skip: NO_COLOR }, () => {
  setLang('en');
  try {
    const s = screen(monitorView(), 120, 30);
    assert.match(s[0], /aitop · monitor · WSL +◆ waiting 1 {2}⠿ working 2 {2}○ idle 2/);
    assert.match(s[1], /today \$5\.38 · 3\.6M tokens/);
    assert.ok(s.some((l) => /^ ── Activity per session ─+ last 24 hours · 1 cell = 1 hour · tokens ─ $/.test(l)));
    assert.match(s[4], /\dh {2,}today tokens · cost$/);
    assert.ok(s.some((l) => /less ■ ■ ■ ■ ■ more/.test(l)));
    assert.ok(s.some((l) => /busiest \d\d-\d\dh \(82\.0k\)/.test(l)));
    for (const l of s) assert.equal(width(l), 120);
  } finally {
    setLang('ko');
  }
});

test('i18n: 모니터 문구는 두 언어에 다 있고 em dash 가 없다', () => {
  const keys = (lang) => Object.keys(STRINGS[lang]).filter((k) => /^(mon\.|hk\.monitor|view\.monitor|key\.monitor|foot\.monitor|hk\.table\.monitor)/.test(k)).sort();
  assert.ok(keys('ko').length >= 20);
  assert.deepEqual(keys('en'), keys('ko'));
  for (const lang of ['ko', 'en']) for (const k of keys(lang)) assert.ok(!String(STRINGS[lang][k]).includes('\u2014'), `${k}: em dash 없음`);
});

// ---- 키 ----

const keyView = () => ({ ...monitorView({ monitor: false }), selectedId: 'c', focus: null, cols: 120, rows: 40, help: false, period: false, searching: false });
const recorder = () => {
  const calls = [];
  return { calls, act: { monitor: (open) => calls.push(['monitor', open]), select: (id) => calls.push(['select', id]), move: () => {}, refresh: () => {}, quit: () => calls.push(['quit']), notice: (k) => calls.push(['notice', k]) } };
};

test('키: m 으로 열고 m·Esc 로 닫는다. 깊이는 그대로', () => {
  const v = keyView();
  const { calls, act } = recorder();
  onKey(v, 'm', act);
  assert.equal(v.monitor, true);
  assert.equal(v.monitorSel, 'c', '표에서 고른 세션에서 시작');
  onKey(v, 'm', act);
  assert.equal(v.monitor, false);
  v.focus = 'detail';
  onKey(v, 'm', act);
  assert.equal(v.monitor, true, '상세에서도 연다');
  onKey(v, KEY.esc, act);
  assert.equal(v.monitor, false);
  assert.equal(v.focus, 'detail', '닫으면 있던 자리');
  assert.deepEqual(calls, [['monitor', true], ['monitor', false], ['monitor', true], ['monitor', false]]);
});

test('키: ↑↓ j k 는 모니터 순서로 고르고, Enter 는 닫고 그 세션 상세로', () => {
  const v = keyView();
  const { calls, act } = recorder();
  onKey(v, 'm', act);
  render(v, 120, 40, NOW);
  assert.deepEqual(v.monitorIds, ['c', 'a', 'b', 'd', 'f']);
  onKey(v, KEY.down, act);
  assert.equal(v.monitorSel, 'a');
  onKey(v, 'j', act);
  onKey(v, 'j', act);
  assert.equal(v.monitorSel, 'd');
  onKey(v, 'k', act);
  onKey(v, KEY.up, act);
  onKey(v, KEY.up, act);
  onKey(v, KEY.up, act);
  assert.equal(v.monitorSel, 'c', '처음에서 멈춘다');
  onKey(v, KEY.down, act);
  onKey(v, 's', act);
  assert.equal(v.sort, 'default', '표 키는 받지 않는다');
  // 선택 행 표시와 요약이 고른 세션을 따른다.
  const s = screen(v, 120, 40);
  assert.ok(s.find((l) => l.includes('fix-login') && !l.includes('──')).startsWith('▌'));
  assert.ok(s.some((l) => /── fix-login ─+ 고른 세션/.test(l)));
  onKey(v, KEY.enter, act);
  assert.equal(v.monitor, false);
  assert.deepEqual(calls.at(-1), ['select', 'a']);
  assert.equal(v.focus, 'detail', '기존 상세로 들어간다');
});

test('키: ? 는 모니터 위에 도움말을 열고, 닫으면 모니터로. 기간 보기에서는 m 을 받지 않는다', () => {
  const v = keyView();
  const { act } = recorder();
  onKey(v, 'm', act);
  onKey(v, '?', act);
  assert.equal(v.help, true);
  assert.equal(helpContext(v), 'monitor');
  assert.ok(screen(v, 120, 40).some((l) => l.includes('모니터 닫기')));
  onKey(v, '?', act);
  assert.equal(v.help, false);
  assert.equal(v.monitor, true);
  onKey(v, KEY.esc, act);
  onKey(v, 'r', act);
  assert.equal(v.period, true);
  onKey(v, 'm', act);
  assert.equal(v.monitor, false, '기간 보기 위에는 열지 않는다');
});

test('키 줄 m 칩: 실시간 화면(monitorKey)에서만, 가장 먼저 빠진다. ? 목록과 --help 에는 늘 있다', () => {
  assert.equal(BAR_BY_ID.monitor.prio, Math.max(...Object.values(BAR_BY_ID).map((c) => c.prio)));
  const base = { data: { sessions: sessions() }, detailToggle: true };
  assert.ok(!tableChips(base, null).some((c) => c.id === 'monitor'));
  assert.ok(tableChips({ ...base, monitorKey: true }, null).some((c) => c.id === 'monitor'));
  assert.match(keysText('ko'), /m 모니터/);
  assert.match(keysText('ko'), /모니터: m\/Esc 닫기/);
});

// bin 의 갱신 길(refreshNow → keepSelectionVisible)을 그대로 따른다: 검색어가 있으면 고른 세션이 검색 결과에 없을 때 첫 세션으로 바꾼다.
function refreshPath(v) {
  if (!v.filter) return;
  const list = filterSessions(v.data.sessions, v.filter);
  if (list.length && !list.some((s) => s.id === v.selectedId)) v.selectedId = list[0].id;
}

test('검색어가 걸려 있어도 모니터 Enter 는 고른 세션 상세에 남는다 (가려지면 검색어를 지운다)', () => {
  const v = { ...keyView(), filter: 'api' };
  const { act } = recorder();
  act.select = (id) => (v.selectedId = id);
  onKey(v, 'm', act);
  render(v, 120, 40, NOW);
  assert.ok(v.monitorIds.includes('c'), '모니터는 검색어와 상관없이 모든 세션');
  v.monitorSel = 'c';
  onKey(v, KEY.enter, act);
  refreshPath(v);
  assert.equal(v.selectedId, 'c', '다음 갱신 뒤에도 고른 세션');
  assert.equal(v.focus, 'detail');
  assert.equal(v.filter, '', '가린 검색어는 지운다');
  const w = { ...keyView(), filter: 'api' };
  const r2 = recorder();
  r2.act.select = (id) => (w.selectedId = id);
  onKey(w, 'm', r2.act);
  render(w, 120, 40, NOW);
  w.monitorSel = 'b';
  onKey(w, KEY.enter, r2.act);
  refreshPath(w);
  assert.equal(w.selectedId, 'b');
  assert.equal(w.filter, 'api');
});

test('세션 줄이 보이지 않는 크기(59x11)에서는 Enter·↑↓ 가 아무 일도 하지 않고 한 쪽 줄 수도 지운다', () => {
  const v = keyView();
  const { calls, act } = recorder();
  onKey(v, 'm', act);
  render(v, 120, 40, NOW);
  assert.ok(v.monitorPage > 1);
  v.cols = 59;
  v.rows = 11;
  render(v, 59, 11, NOW);
  assert.deepEqual(v.monitorIds, []);
  assert.equal(v.monitorPage, undefined);
  onKey(v, KEY.down, act);
  onKey(v, KEY.enter, act);
  assert.equal(v.monitor, true, 'Enter 로 닫히지 않는다');
  assert.ok(!calls.some((c) => c[0] === 'select'));
});

// ---- 수집 방식·타이머 ----

function fakeStat() {
  const calls = [];
  return { calls, sample: (...a) => calls.push(a), latest: () => ({ cpu: 0.5 }) };
}

test('수집: 닫혀 있으면 재지 않고, 열려 있을 때만 1초 가까이에 한 번. 연 순간(force)은 바로', () => {
  let t = 0;
  const stat = fakeStat();
  const s = createMonitorSampler({ stat, now: () => t });
  const view = { data: { sessions: sessions() }, monitor: false };
  assert.equal(s.tick(view), false);
  assert.equal(s.tick(view, { force: true }), false, '닫혀 있으면 force 여도 재지 않는다');
  assert.equal(stat.calls.length, 0);
  view.monitor = true;
  assert.equal(s.tick(view, { force: true }), true);
  t = 500;
  assert.equal(s.tick(view), false, '간격(900ms) 안에서는 다시 재지 않는다');
  t = 950;
  assert.equal(s.tick(view), true);
  t = 1000;
  assert.equal(s.tick(view, { force: true }), true);
  assert.equal(stat.calls.length, 3);
  assert.deepEqual(s.view(), { latest: { cpu: 0.5 } });
});

test('시계 타이머: 1초 간격, 열려 있을 때만 하나, 닫으면 멈춘다', () => {
  assert.equal(MONITOR_FRAME_MS, 1000);
  const live = new Set();
  let n = 0;
  const timer = monitorTimer({ onFrame: () => {}, setTimer: (fn, ms) => (assert.equal(ms, 1000), live.add(++n), n), clearTimer: (id) => live.delete(id) });
  timer.sync(false);
  assert.equal(live.size, 0);
  timer.sync(true);
  timer.sync(true);
  assert.equal(live.size, 1, '두 번 켜도 하나');
  assert.equal(timer.running(), true);
  timer.sync(false);
  assert.equal(live.size, 0);
  assert.equal(timer.running(), false);
});

test('실제 타이머: 간격마다 그리고, 닫은 뒤에는 그리지 않는다 (unref 하지 않는다)', async () => {
  let frames = 0;
  const timer = monitorTimer({ ms: 100, onFrame: () => frames++ });
  timer.sync(true);
  await new Promise((r) => setTimeout(r, 350));
  timer.sync(false);
  const seen = frames;
  assert.ok(seen >= 1 && seen <= 4, `${seen}번`);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(frames, seen, '닫은 뒤에는 그리지 않는다');
});

test('도움말이 모니터 위에 열리면 시계 타이머를 멈추고, 닫으면 다시 켠다', () => {
  const v = keyView();
  const { act } = recorder();
  const live = new Set();
  let n = 0;
  const timer = monitorTimer({ onFrame: () => {}, setTimer: () => (live.add(++n), n), clearTimer: (id) => live.delete(id) });
  const draw = () => timer.sync(clockRedraw(v));
  onKey(v, 'm', act);
  draw();
  assert.equal(live.size, 1);
  onKey(v, '?', act);
  draw();
  assert.equal(live.size, 0, '도움말 위에서는 멈춘다');
  onKey(v, '?', act);
  draw();
  assert.equal(live.size, 1, '도움말을 닫으면 다시');
  onKey(v, 'm', act);
  draw();
  assert.equal(live.size, 0);
});

test('스피너: 모니터에 작업 중 세션이 있으면 표처럼 120ms 프레임으로 돈다 (검색어와 상관없이)', () => {
  assert.equal(animating(monitorView({ filter: 'docs' })), true, 'fix-login 이 작업 중');
  const idle = sessions().filter((s) => !['a', 'b', 'r'].includes(s.id));
  assert.equal(animating(monitorView({ data: { sessions: idle, at: NOW, errors: [] } })), false);
});

test('박동 수집은 없앴다 (#448): 기록 읽기에 beats 가 없다', () => {
  assert.ok(!('beats' in new ClaudeTracker('/nonexistent.jsonl')));
  assert.ok(!('beats' in codex.newState('/nonexistent/rollout-x.jsonl')));
  assert.ok(!existsSync(join(root, 'src/ui/ecg.mjs')));
});

test('monitorScreen 은 지금 시각을 인자로 받는 순수 함수다', () => {
  const a = monitorScreen(monitorView(), 120, 29, NOW);
  const b = monitorScreen(monitorView(), 120, 29, NOW);
  assert.deepEqual(a, b);
  const later = monitorScreen(monitorView(), 120, 29, NOW + HOUR);
  assert.notDeepEqual(later.find((l) => l.includes('fix-login')), a.find((l) => l.includes('fix-login')), '1시간 뒤에는 잔디가 한 칸 민다');
});
