// Overview 비용 패널 (#477): 고정 데이터 56x15 스냅숏, 폭·높이 잘림, 빈 데이터, 비용 기준, 설정 가격 표지, NO_COLOR.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { costPanel, costSegs, costMeta, costData, hourAxis, spread } from '../src/ui/overview/cost.mjs';
import { hourStart, dayKey, lastDays } from '../src/sources/common.mjs';
import { setCustomPrices } from '../src/pricing.mjs';
import { setLang } from '../src/i18n.mjs';
import { width } from '../src/text.mjs';
import { glyphs } from '../src/ui/glyphs.mjs';

after(() => {
  setLang('ko');
  setCustomPrices(null);
});

// 로컬 시각으로 정한 지금: 시간 축 눈금(로컬 0·6·12·18시)이 시간대와 상관없이 같은 자리에 온다.
const NOW = new Date(2026, 11, 18, 15, 8).getTime();
const COSTS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 4, 9, 12, 8, 3, 0, 0, 0, 0, 0, 0, 0, 2, 6, 10, 14, 18, 22, 30, 26, 20, 15, 12, 9, 6, 3, 2, 0, 0, 0, 0, 0, 5, 8, 12, 17, 21, 17];
const hourly = (costs = COSTS) => costs.map((cost, i) => ({ at: hourStart(NOW) - (costs.length - 1 - i) * 3600_000, tokens: cost ? 1 : 0, cost, unknown: false, tools: {}, models: {} }));

function usage(over = {}) {
  const today = dayKey(NOW);
  const yesterday = lastDays(2, NOW)[1];
  return {
    now: NOW,
    today: { tokens: 1, cost: 117.2, costNoCache: 21.4, unknown: false },
    week: { tokens: 1, cost: 1589, costNoCache: 300, unknown: false },
    lastHour: { cost: 17.1, costNoCache: 3 },
    hourly: hourly(),
    books: [
      { tool: 'claude', days: { [today]: { tokens: 1, cost: 85.6, costNoCache: 15, models: { 'claude-opus-5-5': { tokens: 1, cost: 70.3 }, 'claude-sonnet-5': { tokens: 1, cost: 15.3 } } }, [yesterday]: { tokens: 1, cost: 50, costNoCache: 9, models: { 'claude-opus-5-5': { tokens: 1, cost: 50 } } } } },
      { tool: 'codex', days: { [today]: { tokens: 1, cost: 31.6, costNoCache: 6.4, models: { 'gpt-5.5': { tokens: 1, cost: 31.6 } } } } },
    ],
    loading: null,
    ...over,
  };
}

const text = (segs) => segs.map((x) => x.t).join('');
const plain = (data, w, h, opts = {}) => costSegs(data, w, h, { now: NOW, ...opts }).map(text);
const ANSI = /\x1b\[[0-9;]*m/g;

test('56x15 스냅숏: 첫 줄, 24시간 그래프와 시간 축, 도구별, 모델별', () => {
  const F = glyphs().bar.fill;
  const E = glyphs().bar.empty;
  const bar = (n) => F.repeat(n) + E.repeat(29 - n);
  assert.deepEqual(plain({ usage: usage() }, 56, 15), [
    '오늘 $117 ($17/h)  7일 $1,589  캐시 몫 $95.80',
    '$30          ⣿⣿⣀⣀                                       ',
    '          ⢠⣤⣤⣿⣿⣿⣿                                   ⣀⣀  ',
    '        ⢰⣶⣾⣿⣿⣿⣿⣿⣿⣿⣿⡇                             ⢠⣤⣤⣿⣿⣤⣤',
    '      ⢸⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣧⣤⡄                       ⢠⣤⣼⣿⣿⣿⣿⣿⣿',
    '    ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣀⣀                 ⢰⣶⣾⣿⣿⣿⣿⣿⣿⣿⣿',
    '  0 ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣶⣶⣤⣤⡄          ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿',
    '        18           00           06           12   지금',
    '── 도구별 (오늘) ───────────────────────────────────────',
    `Claude·Cowork ${bar(21)}  73%  $85.60`,
    `Codex         ${bar(8)}  27%  $31.60`,
    `Antigravity   ${bar(0)}   0%   $0.00`,
    'Gemini CLI    장부 없음 (프로세스만 보임)',
    '── 모델별 (오늘) ───────────────────────────────────────',
    'opus-5-5 $70.30  gpt-5.5 $31.60  sonnet-5 $15.30',
  ]);
  assert.deepEqual(text(costMeta({ usage: usage() })).trim(), '24h · API 환산');
});

test('어떤 크기에서도 줄 수는 h 이하, 줄 폭은 w 이하이고 line() 결과는 정확히 w 칸', () => {
  for (const data of [{ usage: usage() }, {}, { usage: usage({ hourly: [], books: [] }) }])
    for (const mode of ['api', 'net'])
      for (let w = 0; w <= 80; w += 3)
        for (let h = 0; h <= 20; h++) {
          const segs = costSegs(data, w, h, { now: NOW, costMode: mode });
          assert.ok(segs.length <= h, `${w}x${h} 줄 수`);
          for (const s of segs) assert.ok(width(text(s)) <= w, `${w}x${h} ${mode}: ${text(s)}`);
          for (const l of costPanel(data, w, h, { now: NOW, costMode: mode })) assert.equal(width(l.replace(ANSI, '')), w, `${w}x${h} line 폭`);
        }
});

test('좁은 폭: 첫 줄은 캐시 몫, $/h 순으로 빠지고 막대가 3칸보다 좁으면 막대를 뺀다', () => {
  const [head] = plain({ usage: usage() }, 34, 15);
  assert.equal(head, '오늘 $117 ($17/h)  7일 $1,589');
  assert.equal(plain({ usage: usage() }, 26, 15)[0], '오늘 $117  7일 $1,589');
  const narrow = plain({ usage: usage() }, 28, 15);
  assert.equal(narrow[9], 'Claude·Cowork  73%  $85.60');
});

test('낮은 높이: 모델별 → Gemini 줄 → 도구별 → 시간 축 순으로 빠지고 그래프는 남는다', () => {
  const at = (h) => plain({ usage: usage() }, 56, h);
  assert.equal(at(1).length, 1);
  assert.equal(at(3).length, 3);
  assert.ok(!at(3).some((l) => l.includes('도구별')));
  assert.ok(at(7).some((l) => l.includes('지금')) && !at(7).some((l) => l.includes('도구별')));
  assert.ok(at(8).some((l) => l.includes('도구별')) && !at(8).some((l) => l.includes('Gemini')));
  assert.ok(at(9).some((l) => l.includes('Gemini')) && !at(9).some((l) => l.includes('모델별')));
  assert.ok(at(11).some((l) => l.includes('모델별')));
  // 그래프는 6줄까지. 남는 높이는 비우고, 모델이 한 줄에 다 들어가지 않으면 모델별이 두 줄까지 쓴다.
  assert.equal(at(30).length, 15);
  assert.deepEqual(plain({ usage: usage() }, 40, 30).slice(-2), ['opus-5-5 $70.30  gpt-5.5 $31.60', 'sonnet-5 $15.30']);
  assert.deepEqual(plain({ usage: usage() }, 40, 15).slice(-1), ['opus-5-5 $70.30  gpt-5.5 $31.60']);
});

test('장부가 없을 때: 금액은 -, 그래프·모델 자리에 장부 없음', () => {
  for (const data of [{}, null, undefined, { usage: null }]) {
    const l = plain(data, 56, 15);
    assert.equal(l.length, 15);
    assert.equal(l[0], '오늘 -  7일 -');
    assert.ok(l.some((x) => x.trim() === '장부 없음'));
    assert.match(l[9], /^Claude·Cowork .*\s+-\s+-$/);
    assert.equal(l[14], '장부 없음');
  }
});

test('시간 계열이 비었거나 모두 0 일 때: 그래프 자리에 사유, 모델 몫이 없으면 오늘 기록 없음', () => {
  for (const h of [[], hourly(COSTS.map(() => 0)), undefined]) {
    const l = plain({ usage: usage({ hourly: h, books: [] }) }, 56, 15);
    assert.ok(l.some((x) => x.includes('최근 24시간 기록 없음')));
    assert.ok(!l.join('').match(/[⡀-⣿]/), '점자 없음');
    assert.equal(l[14], '오늘 기록 없음');
    assert.match(l[9], / {3}-\s+\$0\.00$/);
  }
});

test('캐시 제외 기준: 합계·$/h·도구별은 costNoCache, 그래프 축·모델별에는 API 표시', () => {
  const l = plain({ usage: usage() }, 56, 15, { costMode: 'net' });
  assert.equal(l[0], '오늘 $21.40 ($3.00/h)  7일 $300  캐시 몫 $95.80');
  assert.match(l[7], /API 지금$/);
  assert.match(l[9], /70%\s+\$15\.00$/);
  assert.match(l[13], /모델별 \(오늘\) .* API ─$/);
  assert.equal(text(costMeta({}, { costMode: 'net' })), '24h · 캐시 제외');
});

test('집계 중이면 $/h 를 숨기고 진행률을 붙인다', () => {
  const l = plain({ usage: usage({ loading: 0.63 }) }, 70, 15);
  assert.equal(l[0], '오늘 $117  7일 $1,589  캐시 몫 $95.80  집계 중 60%');
  assert.equal(costData({ usage: usage({ loading: 0.63 }) }).rate, null);
});

test('설정 가격(#457)을 쓰면 제목 오른쪽에 ·설정가', () => {
  setCustomPrices({ 'claude-opus-5-5': { input: 1, output: 2 } });
  assert.equal(text(costMeta({})), '24h · API 환산·설정가');
  setCustomPrices(null);
  assert.equal(text(costMeta({})), '24h · API 환산');
});

test('영어: ov.cost.* 문구', () => {
  setLang('en');
  const l = plain({ usage: usage() }, 56, 15);
  assert.equal(l[0], 'today $117 ($17/h)  7d $1,589  cache $95.80');
  assert.match(l[7], /now$/);
  assert.equal(l[12], 'Gemini CLI    no ledger (process only)');
  assert.equal(text(costMeta({})), '24h · API cost');
  setLang('ko');
});

test('spread: 늘릴 때는 계단, 줄일 때는 평균', () => {
  assert.deepEqual(spread([1, 2], 4), [1, 1, 2, 2]);
  assert.deepEqual(spread([1, 3, 5, 7], 2), [2, 6]);
  assert.deepEqual(spread([], 4), []);
  assert.deepEqual(spread([NaN, 2], 2), [0, 2]);
});

test('hourAxis: 0·6·12·18시 눈금, 오른쪽 끝 지금, 폭은 cols', () => {
  const h = hourly().slice(-24);
  const a = hourAxis(h, 48);
  assert.equal(width(a), 48);
  assert.match(a, /^ {4}18 {10}00 {10}06 {10}12 {2,}지금$/);
  assert.equal(width(hourAxis(h, 3)), 3);
  assert.equal(hourAxis(h, 0), '');
  assert.equal(width(hourAxis([], 20)), 20);
});

test('NO_COLOR: 색 코드 없이 막대는 █ 와 ░ 로 갈린다', () => {
  const src = `
    const { costPanel } = await import(${JSON.stringify(new URL('../src/ui/overview/cost.mjs', import.meta.url).href)});
    const { hourStart, dayKey } = await import(${JSON.stringify(new URL('../src/sources/common.mjs', import.meta.url).href)});
    const now = ${NOW};
    const usage = { now, today: { cost: 10, costNoCache: 2 }, week: { cost: 20, costNoCache: 4 }, hourly: [{ at: hourStart(now), cost: 3 }],
      books: [{ tool: 'claude', days: { [dayKey(now)]: { tokens: 1, cost: 7.5, costNoCache: 1, models: { 'claude-opus-5-5': { tokens: 1, cost: 7.5 } } } } },
              { tool: 'codex', days: { [dayKey(now)]: { tokens: 1, cost: 2.5, costNoCache: 1, models: {} } } }], loading: null };
    console.log(costPanel({ usage }, 56, 15, { now }).join('\\n'));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes('\x1b'), '색 코드 없음');
  const lines = r.stdout.split('\n');
  const claude = lines.find((l) => l.startsWith('Claude·Cowork'));
  const codex = lines.find((l) => l.startsWith('Codex'));
  assert.match(claude, /█+░+ +75% +\$7\.50 *$/);
  assert.match(codex, /█+░+ +25% +\$2\.50 *$/);
  assert.match(lines[0], /^오늘 \$10\.00 {2}7일 \$20\.00 {2}캐시 몫 \$8\.00/);
});
