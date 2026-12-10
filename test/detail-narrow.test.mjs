import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ROOT, at, session } from './detail-fixture.mjs';
import { width } from '../src/text.mjs';
import { fill, setNow } from '../src/ui/draw.mjs';
import { detail, rightColumn, summaryLines, tabNote, turnCostLine } from '../src/ui/detail.mjs';
import { turnCosts } from '../src/turns.mjs';
import { render } from '../src/ui.mjs';
import { setLang } from '../src/i18n.mjs';

// Windows 는 경로를 \ 로 이어 붙이고 보인다. 기대값은 / 로 적었으므로 비교 전에 / 로 바꾼다 (Linux·macOS 는 그대로).
const px = (p) => (process.platform === 'win32' ? String(p).replace(/\\/g, '/') : p);

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const draw = (W, H, view = { tab: 'now' }) => {
  setNow(at);
  return detail(session(), W, H, 0, view).map(strip).map(px);
};
const VIEWS = [{ tab: 'now' }, { tab: 'all', costMode: 'net' }, { tab: 'now', focus: 'files', filePath: `${ROOT}/src/ui/draw.mjs` }, { tab: 'now', focus: 'diff', filePath: `${ROOT}/src/ui/draw.mjs` }];

// wide-detail.snapshot.json: 100칸 이상 경계 폭(100·101·120·150) × 높이 16·24 의 상세 패널(고정 세션). 좁은 화면 한 칸 구성 전과 같은 출력이다.
// 넓은 화면 배치는 바뀌면 안 되므로, 이 테스트가 깨지면 스냅숏을 고치기 전에 의도한 변경인지 먼저 확인한다.
test('100칸 이상의 상세 패널은 좁은 화면 대응 전과 같다', () => {
  const snapshot = JSON.parse(readFileSync(new URL('./wide-detail.snapshot.json', import.meta.url), 'utf8'));
  for (const key of Object.keys(snapshot)) {
    const [W, H] = key.split('x').map(Number);
    assert.deepEqual(draw(W, H).map((l) => l.trimEnd()), snapshot[key], key);
  }
  assert.deepEqual(Object.keys(snapshot), ['100x16', '100x24', '101x16', '101x24', '120x16', '120x24', '150x16', '150x24']);
});

// 지시 n 개, 첫 지시 앞 비용(before) 1 인 세션. 합이 cost·costNoCache 와 맞는다.
function manyTurns(n = 30) {
  const turns = Array.from({ length: n }, (_, i) => ({ n: i + 1, at: at - (n - i) * 60_000, text: `지시 ${i + 1}`, c: 1 + i * 0.05 + (i % 3) * 0.01, cn: 0.5 + i * 0.02 }));
  const main = 1 + n * 0.05 + 0.02;
  return { ...session(), turns, cost: main, costNoCache: 0.5 + n * 0.02, turnCost: { main, mainNoCache: 0.5 + n * 0.02, parts: [] } };
}

test('지시별 비용 줄(#403)은 넓힐수록 줄지 않고, 다른 줄을 밀어내지 않는다', () => {
  const turnLine = (lines) => lines.find((l) => l.includes('지시별'))?.split('│')[1] ?? null;
  const parts = (l) => (l ? [(l.match(/[▁▂▃▄▅▆▇█]/g) ?? []).length, /최대/.test(l), /이전/.test(l)] : [0, false, false]);
  const mono = (label, seq) => {
    let prev = parts(null);
    for (const [w, l] of seq) {
      const cur = parts(l);
      assert.ok(cur[0] >= prev[0] && cur[1] >= prev[1] && cur[2] >= prev[2], `${label} w=${w}: ${l}`);
      prev = cur;
    }
    return prev;
  };
  setNow(at);
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  mono('fixture', range(100, 200).map((W) => [W, turnLine(draw(W, 24))]));
  // 지시가 많고 before 가 있는 세션: 막대 칸·최대·이전이 폭을 늘려도 줄거나 사라지지 않는다.
  const big = manyTurns(30);
  const last = mono('turnCostLine', range(20, 120).map((w) => [w, turnCostLine(big, w, { tab: 'now' })?.map((x) => x.t).join('') ?? null]));
  assert.ok(last[0] >= 4 && last[1] && last[2], '넉넉하면 모두 보인다');
  mono('detail', range(100, 160).map((W) => [W, turnLine(detail(big, W, 24, 0, { tab: 'now' }).map(strip))]));
  // 낮은 화면: 컨텍스트 줄이 들어갈 자리가 없으면 지시별 줄을 두지 않는다.
  for (const H of [12, 14, 16, 18, 20]) {
    const plain = draw(120, H, { tab: 'now' });
    const without = detail({ ...session(), turnCost: null }, 120, H, 0, { tab: 'now' }).map(strip).map(px);
    const left = (ls) => ls.map((l) => l.split('│')[1] ?? '').filter((l) => l.trim() && !l.includes('지시별'));
    assert.deepEqual(left(plain), left(without), `H=${H}: 다른 줄은 그대로`);
  }
});

// 지시 20개가 모두 파일을 고친 세션 (지시 탭이 많다). 지시 글 길이는 len.
function editedTurns(len, n = 20) {
  const turns = Array.from({ length: n }, (_, i) => ({ n: i + 1, at: at - (n - i) * 120_000, text: 'x'.repeat(len), c: i * 0.05, cn: i * 0.02 }));
  const files = turns.map((t, i) => ({ path: `${ROOT}/src/f${i}.mjs`, edits: 1, add: 1, del: 0, at: t.at + 30_000, hunks: [], log: [{ at: t.at + 30_000, add: 1, del: 0 }] }));
  return { ...session(), turns, files, cost: n * 0.05, costNoCache: n * 0.02, turnCost: { main: n * 0.05, mainNoCache: n * 0.02, parts: [] } };
}

test('탭 줄의 지시 비용(#403)은 넓혀도 사라지지 않고, 상세의 지시별 줄도 줄지 않는다 (ko·en)', () => {
  const bars = (l) => (l?.match(/[▁▂▃▄▅▆▇█]/g) ?? []).length;
  try {
    for (const lang of ['ko', 'en']) {
      setLang(lang);
      const costRe = lang === 'ko' ? /비용 \$/ : /cost \$/;
      const turnRe = lang === 'ko' ? /지시별/ : /Prompts/;
      for (const len of [5, 15]) {
        const s = editedTurns(len);
        for (const tab of [2, 10, 19, 'now']) {
          for (let H = 11; H <= 15; H++) {
            let seen = false;
            let prev = [0, false, false];
            for (let W = 100; W <= 220; W++) {
              setNow(at);
              const lines = detail(s, W, H, 0, { tab }).map(strip);
              const right = lines.map((l) => l.split('│')[2] ?? '');
              const shown = right.some((l) => costRe.test(l));
              assert.ok(shown || !seen, `${lang} len=${len} tab=${tab} H=${H} W=${W}: 탭 비용이 사라졌다`);
              seen ||= shown;
              const tl = lines.map((l) => l.split('│')[1] ?? '').find((l) => turnRe.test(l)) ?? null;
              const cur = [bars(tl), /최대|max/.test(tl ?? ''), /이전|earlier/.test(tl ?? '')];
              assert.ok(cur[0] >= prev[0] && cur[1] >= prev[1] && cur[2] >= prev[2], `${lang} len=${len} tab=${tab} H=${H} W=${W}: ${tl}`);
              prev = cur;
            }
          }
        }
      }
    }
  } finally {
    setLang('ko');
  }
});

test('음수인 지시 비용은 0 으로 보이고 원래 값은 그대로 둔다 (#403)', () => {
  setNow(at);
  // 둘째 지시가 -0.02 (같은 message.id 가 지시 경계 뒤에 작은 값으로 다시 온 경우).
  const turns = [0, 0.05, 0.03].map((c, i) => ({ n: i + 1, at: at - (3 - i) * 60_000, text: `t${i + 1}`, c, cn: c }));
  const s = { ...session(), turns, cost: 0.02, costNoCache: 0.02, turnCost: { main: 0.02, mainNoCache: 0.02, parts: [] } };
  const raw = turnCosts(s);
  assert.ok(Math.abs(raw.turns[1].cost + 0.02) < 1e-9 && Math.abs(raw.turns[2].cost + 0.01) < 1e-9, '데이터는 음수 그대로');
  const line = turnCostLine(s, 80, { tab: 'now' }).map((x) => x.t).join('');
  assert.match(line, /이번 \$0\.00/);
  assert.doesNotMatch(line, /-/);
  const note = tabNote({ key: 'now', turn: turns[2] }, [], s, { tab: 'now' }).map((x) => x.t).join('');
  assert.match(note, /비용 \$0\.00/);
  assert.doesNotMatch(summaryLines(s, 200, 0, { tab: 'now' }).at(-1).map((x) => x.t).join(''), /-\$/);
});

test('좁은 화면의 지시별 비용은 둘째 요약 줄에서 가장 먼저 빠진다 (#403)', () => {
  setNow(at);
  const second = (w, s = session()) => summaryLines(s, w, 0, { tab: 'now' }).at(-1).map((x) => x.t).join('');
  for (let w = 60; w <= 160; w++) {
    const l = second(w);
    if (/이번 \$/.test(l)) assert.ok(/pid 218093/.test(l) && /ctx/.test(l), `w=${w}: ${l}`);
  }
  assert.match(second(140), /이번 \$0\.03 ▃▅█▄/);
  assert.doesNotMatch(second(140, { ...session(), turnCost: null }), /이번/);
});

test('100칸 미만은 칸을 나누지 않고 모든 줄이 화면 폭 안에 든다', () => {
  for (let W = 56; W <= 99; W++) {
    for (const H of [12, 16, 24]) {
      for (const view of VIEWS) {
        const lines = draw(W, H, view);
        assert.equal(lines.length, H, `W=${W} H=${H}`);
        for (const l of lines) assert.ok(width(l) <= W, `W=${W} H=${H} ${view.focus ?? view.tab}: ${l}`);
        // 가운데 세로줄이 없다.
        assert.ok(lines.slice(1, -1).every((l) => !l.slice(1, -1).includes('│')), `W=${W} 칸 나눔 없음`);
      }
    }
  }
});

test('좁은 화면 요약 줄에 토큰·비용·컨텍스트가 있다', () => {
  for (let W = 56; W <= 99; W++) {
    const [, first, second] = draw(W, 16);
    assert.match(first, /도구 실행 · Bash · .*aitop/, `W=${W}`);
    assert.match(second, /571k .*\$0\.17 · ctx 5%/, `W=${W}`);
  }
  assert.match(draw(80, 16)[2], /571k \+서브2 \(입력 90\.3k·출력 18\.4k·캐시 463k·적중 80%\) · \$0\.17 · ctx 5%/);
  assert.match(draw(90, 16)[2], /ctx 5% · pid 218093/);
  assert.match(draw(80, 16, { tab: 'now', costMode: 'net' })[2], /캐시제외 \$0\.09/);
});

test('서브에이전트 수는 토큰 내역 다음으로 빠지고, 없으면 붙지 않는다', () => {
  const second = (W, extra = {}) => {
    setNow(at);
    const s = session();
    Object.assign(s.tokens, extra);
    return detail(s, W, 16, 0, { tab: 'now' }).map(strip)[2];
  };
  assert.match(second(80), /571k \+서브2 \(입력/);
  // 내역이 빠질 만큼 좁아도 서브에이전트 수는 남는다.
  assert.match(second(56), /571k \+서브2 · \$0\.17 · ctx 5%/);
  assert.doesNotMatch(second(56), /입력/);
  assert.doesNotMatch(second(80, { subCount: 0 }), /서브/);
});

test('80칸에서 최근 활동은 안쪽 전체 폭을 쓴다', () => {
  const W = 80;
  const texts = session().events.map((e) => e.text);
  // 활동 줄마다 시각 뒤에 보이는 글자 폭. 같은 활동끼리 비교한다.
  const shown = (lines) => {
    const out = new Map();
    for (const l of lines) {
      const m = l.match(/\d\d:\d\d:\d\d  [•↳❯] (.*?)[\s│]*$/);
      const t = m && texts.find((x) => x.startsWith(m[1].replace(/…$/, '')));
      if (t) out.set(t, width(m[1]));
    }
    return out;
  };
  const after = shown(draw(W, 16));
  // 한 칸 구성 전에는 오른쪽 칸 폭(W - 왼쪽 칸 - 7)만 썼다.
  const leftW = Math.min(46, Math.max(30, Math.floor((W - 4) * 0.38)));
  const rightW = W - leftW - 7;
  setNow(at);
  const before = shown(rightColumn(session(), rightW, 14, { tab: 'now' }).map((r) => strip(fill(r, rightW).map((x) => x.t).join(''))));
  const common = [...after.keys()].filter((t) => before.has(t));
  assert.ok(common.length >= 4, `공통 활동 ${common.length}개`);
  const sum = (m) => common.reduce((a, t) => a + m.get(t), 0);
  assert.ok(sum(after) > sum(before) * 1.4, `before=${sum(before)} after=${sum(after)}`);
  // 잘리는 긴 활동은 안쪽 폭 끝까지 쓴다.
  const long = draw(W, 16).find((l) => l.includes('$ COLUMNS=80'));
  assert.ok(width(long.replace(/[\s│]+$/, '')) >= W - 4, long);
});

test('화면 전체 그리기: 80칸은 요약 줄, 100칸은 왼쪽 칸 구획', () => {
  const view = { data: { sessions: [session()], usage: null, errors: [], at }, selectedId: 'fix', showDetail: true, frame: 0, tab: 'now' };
  const narrow = render(view, 80, 30).map(strip);
  assert.ok(narrow.some((l) => /^│   571k \+서브2 \(입력/.test(l)));
  assert.ok(!narrow.some((l) => l.startsWith('│ ── 세션 ─')));
  const wide = render(view, 100, 30).map(strip);
  assert.ok(wide.some((l) => l.startsWith('│ ── 세션 ─')));
});

test('색이 없어도 좁은 화면 요약이 읽힌다', () => {
  const script = `
    const { ROOT, at, session } = await import(${JSON.stringify(new URL('./detail-fixture.mjs', import.meta.url).href)});
    const { render } = await import(${JSON.stringify(new URL('../src/ui.mjs', import.meta.url).href)});
    const view = { data: { sessions: [session()], usage: null, errors: [], at }, selectedId: 'fix', showDetail: true, frame: 0, tab: 'now', focus: 'files', filePath: ROOT + '/src/ui/draw.mjs' };
    process.stdout.write(render(view, 80, 30).join('\\n'));`;
  const out = px(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' }));
  assert.doesNotMatch(out, /\x1b\[/);
  assert.match(out, /^┃   571k \+서브2 \(입력 90\.3k·출력 18\.4k·캐시 463k·적중 80%\) · \$0\.17 · ctx 5%/m);
  assert.match(out, /^┃ ▌▸ src\/ui\/draw\.mjs/m);
});
