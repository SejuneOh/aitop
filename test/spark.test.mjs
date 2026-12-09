// #390 헤더 지출 스파크라인과 상세 24시간 막대의 최대값·눈금. levelBar 경계 값도 여기서 본다.
// 화면 스냅숏을 다시 만들려면 UPDATE_SPARK_SNAPSHOT=1 로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { at, session } from './detail-fixture.mjs';
import { levelBar, setNow } from '../src/ui/draw.mjs';
import { glyphs } from '../src/ui/glyphs.mjs';
import { setAmbiguous, width } from '../src/text.mjs';
import { setLang } from '../src/i18n.mjs';
import { SLOT_MS, addSlot, lastHourBinsOf, lastHourOf } from '../src/sources/common.mjs';
import { header } from '../src/ui/table.mjs';
import { activityScale, activitySpark, detail } from '../src/ui/detail.mjs';
import { render } from '../src/ui.mjs';

const bar = (v) => levelBar(v).map((x) => x.t).join('');
const strip = (x) => x.replace(/\x1b\]8;[^\x07]*\x07/g, '').replace(/\x1b\[[0-9;]*m/g, '');
const round = (x) => Math.round(x * 1e6) / 1e6;
const SPARK = /[▁-█]/;

test('levelBar: 빈 목록·0·칸 하나·모두 같음·큰 튐', () => {
  assert.deepEqual(levelBar([]), []);
  assert.equal(bar([0]), '▁');
  assert.equal(bar([0, 0, 0]), '▁▁▁');
  assert.equal(bar([5]), '█');
  assert.equal(bar([1, 1, 1]), '███');
  assert.equal(bar([1, 1000]), '▂█', '아주 작은 값도 ▂ 로 남는다');
  assert.equal(bar([1, 100, 2, 3]), '▂█▂▂', '큰 튐은 선형 그대로');
  assert.equal(bar([0.1, 0.2, 0.2, 0.4, 0.7, 1.4]), '▂▂▂▃▅█', '딱 1/7 인 값이 소수 오차로 한 단계 올라가지 않는다');
});

test('levelBar: NaN·Infinity·음수·null·글자는 0 으로 보고, 모든 조각에 글자가 있고 폭이 칸 수와 같다', () => {
  const cases = [[NaN, 2], [Infinity, 1], [-Infinity, 4], [-3, 2], [null, undefined, 7], ['5', 5], [NaN, NaN], [Infinity, Infinity]];
  for (const v of cases) {
    const out = levelBar(v);
    assert.equal(out.length, v.length, String(v));
    for (const x of out) assert.ok(typeof x.t === 'string' && x.t.length === 1 && glyphs().week.includes(x.t), `${v}: ${x.t}`);
    assert.equal(width(out.map((x) => x.t).join('')), v.length);
  }
  assert.equal(bar([NaN, 2]), '▁█', 'NaN 하나가 막대 전체를 ▁ 로 만들지 않는다');
  assert.equal(bar([Infinity, 1]), '▁█');
  assert.equal(bar([-3, 2]), '▁█');
  assert.equal(bar([NaN, NaN]), '▁▁');
  setAmbiguous('wide');
  try {
    assert.equal(bar([NaN, Infinity, 0, 4]), '___#');
  } finally {
    setAmbiguous('narrow');
  }
});

// ── 칸 묶기 ──
const sumBins = (bins) => bins.reduce((a, b) => ({ cost: a.cost + b.cost, costNoCache: a.costNoCache + b.costNoCache, unknown: a.unknown || b.unknown }), { cost: 0, costNoCache: 0, unknown: false });
const same = (bins, books, now) => {
  const s = sumBins(bins);
  const h = lastHourOf(books, now);
  assert.equal(bins.length, 6);
  assert.equal(round(s.cost), round(h.cost), `now=${now}`);
  assert.equal(round(s.costNoCache), round(h.costNoCache), `now=${now}`);
  assert.equal(s.unknown, h.unknown, `now=${now}`);
};

test('칸 묶기: 5분 칸을 둘씩 묶은 10분 칸 6개, 지금 칸이 마지막. 합이 lastHourOf 와 같다', () => {
  const NOW = Date.parse('2026-12-09T05:07:30Z');
  const cur = Math.floor(NOW / SLOT_MS) * SLOT_MS;
  const slots = {};
  // 지금 칸부터 거꾸로 12칸에 1, 2, …, 12 달러
  for (let i = 0; i < 12; i++) addSlot(slots, cur - i * SLOT_MS + 1000, i + 1, (i + 1) / 2, false);
  const bins = lastHourBinsOf([slots], NOW);
  assert.deepEqual(bins.map((b) => b.cost), [11 + 12, 9 + 10, 7 + 8, 5 + 6, 3 + 4, 1 + 2], '오래된 칸 → 지금 칸');
  same(bins, [slots], NOW);
});

test('칸 묶기: 5분 경계·1시간 넘은 칸·시계가 앞선 미래 칸·장부 여럿·가격 모름에서도 합이 lastHourOf 와 같다', () => {
  const base = Date.parse('2026-12-09T05:00:00Z');
  const a = {};
  const b = {};
  for (let i = -3; i < 26; i++) addSlot(a, base - i * SLOT_MS + 7000, 0.1 * (i + 4), 0.05 * (i + 4), i === 5);
  addSlot(b, base + 2 * SLOT_MS, 2, 1, false); // 시계가 앞선 칸
  addSlot(b, base - 30 * 60_000, 1.5, 0.5, true);
  for (const now of [base, base + 1, base + SLOT_MS - 1, base + SLOT_MS, base + 2.5 * SLOT_MS, base - 37_123]) {
    same(lastHourBinsOf([a, b, {}, undefined], now), [a, b, {}, undefined], now);
  }
  // 5분 경계에서는 lastHourOf 가 13칸을 센다. 가장 오래된 칸은 첫 칸에 들어간다.
  const one = {};
  addSlot(one, base - 3600_000, 4, 4, false);
  addSlot(one, base, 1, 1, false);
  assert.deepEqual(lastHourBinsOf([one], base).map((x) => x.cost), [4, 0, 0, 0, 0, 1]);
  assert.deepEqual(lastHourBinsOf([], base).map((x) => x.cost), [0, 0, 0, 0, 0, 0]);
});

// ── 헤더 ──
const NOW = at;
const sess = { tool: 'claude', id: 'a', name: 'a', cwd: '/w', status: 'busy', live: true, phase: { kind: 'think' }, updatedAt: NOW, tokens: { total: 1 }, cost: 1, context: {}, members: [], events: [] };
const BINS = [0.1, 0.2, 0.2, 0.4, 0.7, 1.4];
const binsOf = (v, f = 1 / 3) => v.map((c) => ({ cost: c, costNoCache: c * f, unknown: false }));
const usageOf = (extra = {}) => ({ today: { cost: 12.3, costNoCache: 4.1, tokens: 1e6 }, week: { cost: 50, costNoCache: 20, tokens: 1e7 }, lastHour: { cost: 3, costNoCache: 1, unknown: false }, recentToday: { cost: 3, costNoCache: 1, unknown: false, ms: 3600_000 }, days7: [1, 2, 0, 4, 5, 6, 7].map((c) => ({ cost: c, costNoCache: c / 2 })), lastHourBins: binsOf(BINS), loading: null, ...extra });
const head = (W, { u = usageOf(), costMode = 'api', sessions = [sess], budgetDay } = {}) => strip(header({ data: { sessions, usage: u, at: NOW }, costMode, budgetDay }, W));
const rateOf = (line) => line.match(/\((\$[\d.,]+)\/h( [^)]*)?\)/);

test('헤더: 지출 속도 괄호 안에 10분 칸 6개 스파크라인, 140칸 ko·en', () => {
  setLang('ko');
  assert.match(head(140), /오늘 \$12\.30 \(\$3\.00\/h [▁-█]{6}\) 1\.0M · 7일 \$50\.00 [▁-█]{7} 10\.0M · /);
  setLang('en');
  assert.match(head(140), /today \$12\.30 \(\$3\.00\/h [▁-█]{6}\) 1\.0M · 7d \$50\.00 [▁-█]{7} 10\.0M · /);
  setLang('ko');
  assert.match(head(140, { u: usageOf({ lastHourBins: binsOf([0, 0, 0, 0, 0, 3]) }) }), /\(\$3\.00\/h ▁▁▁▁▁█\)/, '지금 칸만');
  assert.match(head(140, { u: usageOf({ lastHourBins: binsOf([0.01, 0, 0, 0, 0, 2.99]) }) }), /\(\$3\.00\/h ▂▁▁▁▁█\)/, '큰 튐에도 쓴 칸은 ▂');
  assert.match(head(140, { u: usageOf({ lastHourBins: binsOf([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) }) }), /\(\$3\.00\/h ██████\)/, '모두 같으면 모두 █');
  assert.match(head(140, { u: usageOf({ lastHourBins: binsOf([NaN, 1, Infinity, 1, 0, 1]) }) }), /\(\$3\.00\/h ▁█▁█▁█\)/, 'NaN·Infinity 는 0');
  assert.match(head(140, { costMode: 'net', u: usageOf({ lastHourBins: binsOf([3, 0, 0, 0, 0, 0], 0).map((b, i) => (i === 5 ? { ...b, costNoCache: 1 } : b)) }) }), /\(\$1\.00\/h ▁▁▁▁▁█\)/, '캐시 제외 기준은 칸의 costNoCache');
});

test('헤더: 지출 속도가 숨으면 스파크라인도 없다 ($0.005 미만·집계 중·칸 없음·1시간 값 없음)', () => {
  setLang('ko');
  const hidden = [
    usageOf({ lastHour: { cost: 0.004, costNoCache: 0.001, unknown: false } }),
    usageOf({ loading: 0.5 }),
    usageOf({ lastHour: undefined }),
  ];
  for (const u of hidden) for (const W of [80, 140, 200]) assert.doesNotMatch(head(W, { u }), /\/h/, `W=${W}`);
  for (const W of [80, 140]) assert.match(head(W, { u: usageOf({ lastHourBins: undefined }) }), /\(\$3\.00\/h\)/, '칸이 없으면(예전 캐시) 숫자만');
  assert.match(head(140, { u: usageOf({ lastHourBins: [] }) }), /\(\$3\.00\/h\)/);
});

test('헤더: 줄일 때 7일 막대 → 토큰 수 → API 표시 → 스파크라인 → 지출 속도 순으로 뺀다. 40~200칸 폭 그대로, 그래프는 늘 /h 숫자와 같이', () => {
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    // 80칸은 토큰 수보다 지출 속도와 스파크라인 (D1). 100칸은 7일 막대만 빠진다.
    assert.match(head(80), /\(\$3\.00\/h [▁-█]{6}\) · (7일|7d) \$50\.00 · /, `${lang} 80`);
    assert.doesNotMatch(head(80), /1\.0M/, `${lang} 80`);
    assert.match(head(100), /\(\$3\.00\/h [▁-█]{6}\) 1\.0M · (7일|7d) \$50\.00 10\.0M · /, `${lang} 100`);
    assert.match(head(140), /\(\$3\.00\/h [▁-█]{6}\) 1\.0M · (7일|7d) \$50\.00 [▁-█]{7} 10\.0M · /, `${lang} 140`);
    for (const sessions of [[sess], [sess, { ...sess, id: 'b', status: 'idle' }, { ...sess, id: 'c', status: 'waiting' }, { ...sess, id: 'd', status: 'idle', unseen: true }]])
      for (const costMode of ['api', 'net'])
        for (let W = 40; W <= 200; W++) {
          const line = head(W, { sessions, costMode });
          assert.equal(width(line), W, `${lang} W=${W}`);
          const r = rateOf(line);
          const spark = r?.[2] ?? '';
          if (spark) assert.match(spark, /^ [▁-█]{6}$/, `${lang} W=${W}: ${line}`);
          // 괄호 밖에 6칸 막대가 따로 나오는 일은 없다 (7일 막대는 7칸).
          assert.doesNotMatch(line.replace(r?.[0] ?? '\0', ''), /(^|[^▁-█])[▁-█]{6}([^▁-█]|$)/, `${lang} W=${W}`);
          // 7일 막대가 보이면 그보다 먼저 빠지는 지출 속도는 (자리가 되는 한) 스파크라인보다 늦게 빠진다: 스파크라인이 있으면 속도도 있다.
          if (spark) assert.ok(r[1], `${lang} W=${W}`);
        }
  }
  setLang('ko');
});

test('헤더: 예산 경고는 스파크라인보다 오래 남는다', () => {
  setLang('ko');
  const u = usageOf({ today: { cost: 30, costNoCache: 10, tokens: 1e6 }, recentToday: { cost: 3, costNoCache: 1, unknown: false, ms: 3600_000 } });
  for (const W of [60, 80, 100, 120, 160]) {
    const line = head(W, { u, budgetDay: 30 });
    assert.match(line, /예상 \$\d+!/, `W=${W}: ${line}`);
  }
});

test('헤더: 폭을 한 칸씩 넓혀도 한 번 보인 지출 속도·스파크라인은 사라지지 않고, 그래프는 숫자 없이 나오지 않는다 (60~200칸)', () => {
  const crowd = [sess, { ...sess, id: 'b', status: 'idle' }, { ...sess, id: 'c', status: 'waiting' }, { ...sess, id: 'd', status: 'idle', unseen: true }, { ...sess, id: 'e', status: 'idle', phase: { kind: 'error' }, error: 'x' }];
  try {
    for (const lang of ['ko', 'en'])
      for (const sessions of [[sess], crowd])
        for (const budgetDay of [undefined, 15])
          for (const costMode of ['api', 'net']) {
            setLang(lang);
            const name = `${lang} 상태${sessions.length} 예산${budgetDay ?? '없음'} ${costMode}`;
            let prev = null;
            for (let W = 60; W <= 200; W++) {
              const line = head(W, { sessions, budgetDay, costMode });
              assert.equal(width(line), W, `${name} W=${W}`);
              const r = rateOf(line);
              const now = { rate: Boolean(r), spark: Boolean(r?.[2]) };
              // 그래프는 괄호 안 /h 숫자 뒤에만 있다.
              if (now.spark) assert.match(r[2], /^ [▁-█]{6}$/, `${name} W=${W}: ${line}`);
              assert.doesNotMatch(line.replace(r?.[0] ?? '\0', ''), /(^|[^▁-█])[▁-█]{6}([^▁-█]|$)/, `${name} W=${W}: ${line}`);
              if (prev?.rate) assert.ok(now.rate, `${name}: W=${W - 1} 에서 보인 지출 속도가 W=${W} 에서 사라짐\n${line}`);
              if (prev?.spark) assert.ok(now.spark, `${name}: W=${W - 1} 에서 보인 스파크라인이 W=${W} 에서 사라짐\n${line}`);
              prev = now;
            }
          }
  } finally {
    setLang('ko');
  }
});

test('헤더: AITOP_AMBIGUOUS=wide 에서는 스파크라인도 1칸 ASCII 막대', () => {
  setLang('ko');
  setAmbiguous('wide');
  try {
    const line = head(140);
    assert.doesNotMatch(line, SPARK);
    assert.match(line, /\(\$3\.00\/h [_.:\-=+*#]{6}\)/);
    assert.equal(width(line), 140);
  } finally {
    setAmbiguous('narrow');
  }
});

// ── 상세 24시간 눈금 ──
const H = 3600_000;
const hour = Math.floor(at / H) * H;
const act = {};
[0, 0, 5, 9, 1, 0, 20, 40, 3, 0, 0, 8].forEach((v, i) => {
  if (v) act[hour - (11 - i) * H] = v * 1e4;
});
const fix = () => ({ ...session(), id: 'fix', activity: act });

test('24시간 막대: 보이는 12칸이 모두 0 이면 최대 0/시간 을 붙이지 않는다', () => {
  setLang('ko');
  setNow(at);
  const s = { activity: { [hour - 20 * H]: 5000 } };
  const txt = (room) => activitySpark(s, room).map((x) => x.t).join('');
  assert.equal(txt(30), '  ▁▁▁▁▁▁▁▁▁▁▁▁ 12시간');
  assert.match(txt(80), /^ {2}[▁-█]{24} 24시간 · 최대 5\.0k\/시간$/, '24칸에는 쓴 시간이 있어 최대값을 붙인다');
  assert.doesNotMatch(txt(30), /최대 0/);
});

test('눈금 줄: 6시간마다 그 칸의 시각, 막대 칸 위치에 맞고 폭을 넘지 않는다', () => {
  setNow(at);
  // at = 05:00 UTC. 24칸이면 첫 칸이 06시.
  assert.equal(activityScale(0, 24, 80)[0].t, '06    12    18    00');
  assert.equal(activityScale(3, 12, 80)[0].t, '   18    00', '12칸이면 첫 칸이 18시');
  assert.equal(activityScale(0, 24, 19)[0].t, '06    12    18', '줄 끝을 넘는 눈금은 뺀다');
  assert.equal(activityScale(0, 24, 20)[0].t, '06    12    18    00');
  assert.deepEqual(activityScale(0, 0, 80), []);
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Kolkata'; // +05:30
    const s = activityScale(0, 24, 80)[0].t;
    assert.equal(width(s) <= 80, true);
    assert.match(s, /^( *\d\d)+$/);
  } finally {
    process.env.TZ = tz;
  }
});

test('상세 패널: 눈금 줄은 오른쪽 칸이 넉넉할 때(ROOMY)만, 목록 포커스 중에는 없다', () => {
  setLang('ko');
  setNow(at);
  const lines = (W, Hh, view = { tab: 'now' }) => detail(fix(), W, Hh, 0, view).map(strip);
  const scaleAfter = (ls) => {
    const i = ls.findIndex((l) => l.includes('최근 활동'));
    return /(^|\s)06 {4}12 {4}18 {4}00(\s|$)/.test(ls[i + 1] ?? '');
  };
  assert.ok(scaleAfter(lines(140, 40)), '140x40');
  assert.ok(!scaleAfter(lines(140, 16)), '낮은 상세');
  assert.ok(!scaleAfter(lines(140, 40, { tab: 'now', focus: 'files', filePath: fix().files[0].path })), '목록 포커스');
  // 경계: 오른쪽 칸 줄 수가 15 → 없음, 16 → 있음. 상세 높이를 하나씩 올려 처음 나타나는 높이를 찾는다.
  let first = null;
  for (let Hh = 10; Hh <= 40 && first == null; Hh++) if (scaleAfter(lines(140, Hh))) first = Hh;
  assert.ok(first != null);
  for (let Hh = first; Hh <= 40; Hh++) assert.ok(scaleAfter(lines(140, Hh)), `H=${Hh}`);
  // 눈금 06 이 막대 첫 칸 바로 아래
  const ls = lines(140, 40);
  const i = ls.findIndex((l) => l.includes('최근 활동'));
  // 왼쪽 칸에 한글(2칸)이 있으므로 글자 수가 아니라 화면 칸으로 잰다.
  const col = (l, k) => width(l.slice(0, k));
  const barAt = col(ls[i], ls[i].search(SPARK));
  const tickAt = col(ls[i + 1], ls[i + 1].search(/06 {4}12/));
  assert.equal(tickAt, barAt);
});

// ── 화면 스냅숏 ──
const SNAP = fileURLToPath(new URL('./spark-screen.snapshot.json', import.meta.url));
const UPDATE = process.env.UPDATE_SPARK_SNAPSHOT === '1';

test('스냅숏: ko·en x 80x24(상세 닫힘·열림)·140x40 의 헤더와 24시간 줄', () => {
  const realNow = Date.now;
  Date.now = () => at;
  setNow(at);
  const tools = { tools: { claude: { tool: 'claude', state: 'ok', path: '~/.claude', records: 3, lastAt: at, running: 1 } } };
  const out = {};
  try {
    for (const lang of ['ko', 'en'])
      for (const [W, Hh, open] of [[80, 24, false], [80, 24, true], [140, 40, false]]) {
        setLang(lang);
        const view = { data: { sessions: [fix()], usage: usageOf(), errors: [], at, tools }, selectedId: 'fix', showDetail: open ? true : 'auto', frame: 0, tab: 'now' };
        const ls = render(view, W, Hh).map(strip);
        for (const l of ls) assert.ok(width(l) <= W, `${lang} ${W}x${Hh}: ${l}`);
        const i = ls.findIndex((l) => /최근 활동|Recent activity/.test(l));
        out[`${lang} ${W}x${Hh}${open ? ' open' : ''}`] = [ls[0].trimEnd(), ...(i >= 0 ? ls.slice(i, i + 2).map((l) => l.trimEnd()) : [])];
      }
  } finally {
    Date.now = realNow;
    setLang('ko');
  }
  if (UPDATE) writeFileSync(SNAP, JSON.stringify(out, null, 2) + '\n');
  assert.deepEqual(out, JSON.parse(readFileSync(SNAP, 'utf8')));
});
