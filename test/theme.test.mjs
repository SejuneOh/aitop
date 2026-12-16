import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUDGET_TOKEN, paletteName, pickColorBlind, pickTheme, PALETTES } from '../src/ui/theme.mjs';
import * as theme from '../src/ui/theme.mjs';
import { render } from '../src/ui.mjs';

const BIN = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'bin', 'aitop.mjs');

test('테마는 AITOP_THEME, COLORFGBG 배경색, 기본값 어두움 순으로 고른다', () => {
  assert.equal(pickTheme({}), 'dark');
  assert.equal(pickTheme({ AITOP_THEME: 'light' }), 'light');
  assert.equal(pickTheme({ AITOP_THEME: 'dark', COLORFGBG: '0;15' }), 'dark');
  assert.equal(pickTheme({ COLORFGBG: '0;15' }), 'light');
  assert.equal(pickTheme({ COLORFGBG: '0;7' }), 'light');
  assert.equal(pickTheme({ COLORFGBG: '15;0' }), 'dark');
  assert.equal(pickTheme({ COLORFGBG: '15;default;0' }), 'dark');
  assert.equal(pickTheme({ COLORFGBG: 'x' }), 'dark');
});

test('contrast 는 COLORFGBG 를 보지 않고, auto 는 자동 판별이다 (#368)', () => {
  assert.equal(pickTheme({ AITOP_THEME: 'contrast' }), 'contrast');
  assert.equal(pickTheme({ AITOP_THEME: 'contrast', COLORFGBG: '0;15' }), 'contrast');
  assert.equal(pickTheme({ AITOP_THEME: 'auto', COLORFGBG: '0;15' }), 'light');
  assert.equal(pickTheme({ AITOP_THEME: 'auto' }), 'dark');
  assert.equal(pickTheme({ AITOP_THEME: 'blue', COLORFGBG: '0;15' }), 'light');
  assert.equal(paletteName('contrast', true), 'contrast', '고대비는 그 자체로 색약 안전');
  assert.equal(paletteName('contrast', false), 'contrast');
  assert.equal(paletteName('dark', true), 'dark-cb');
});

// WCAG 상대 휘도 대비
const lum = (h) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// 터미널 배경: 어두운 테마는 Windows Terminal Campbell(#0c0c0c)과 검정, 밝은 테마는 흰색, 고대비는 검정과 Campbell.
const TERMINAL = { dark: ['#0c0c0c', '#000000'], light: ['#ffffff'], contrast: ['#000000', '#0c0c0c'] };
// 색약 팔레트(dark-cb, light-cb)는 이름 앞부분의 배경을 쓴다.
const base = (name) => name.split('-')[0];
const INFO = ['text', 'muted', 'subtle', 'idle', 'ended', 'work', 'wait', 'workTool', 'caution', 'stop', 'money', 'focus'];

// HSV 색상각(0~360). 두 색이 같은 색 계열인지 보는 데 쓴다.
const hue = (h) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b);
  const d = mx - Math.min(r, g, b);
  if (!d) return 0;
  const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (x * 60 + 360) % 360;
};
const hueGap = (a, b) => {
  const d = Math.abs(hue(a) - hue(b));
  return Math.min(d, 360 - d);
};

for (const [name, P] of Object.entries(PALETTES)) {
  test(`${name}: 정보를 담은 글자색은 모든 배경에서 4.5:1 이상이다`, () => {
    const bgs = [...TERMINAL[base(name)], P.bgTab, P.bgSelect, P.bgWait, P.bgBand];
    const colors = [...INFO.map((k) => [k, P[k]]), ...Object.entries(P.tools)];
    for (const bg of bgs) for (const [k, c] of colors) assert.ok(contrast(c, bg) >= 4.5, `${k} ${c} on ${bg}: ${contrast(c, bg).toFixed(2)}`);
    assert.ok(contrast(P.diffAdd, P.diffAddBg) >= 4.5 && contrast(P.diffDel, P.diffDelBg) >= 4.5, 'diff 의 + / - 줄');
  });

  test(`${name}: text > muted > subtle 위계가 어느 배경에서도 뚜렷하다`, () => {
    for (const bg of [...TERMINAL[base(name)], P.bgTab, P.bgSelect, P.bgWait, P.bgBand]) {
      assert.ok(contrast(P.text, bg) / contrast(P.muted, bg) >= 1.3, `text/muted on ${bg}`);
      assert.ok(contrast(P.muted, bg) / contrast(P.subtle, bg) >= 1.3, `muted/subtle on ${bg}`);
    }
    assert.equal(P.ended, P.subtle, '종료 행은 subtle 단계');
  });

  test(`${name}: 대기 색은 사람이 응답할 때만 쓰므로 다른 색과 겹치지 않고, 돈 색과는 색 계열이 다르다`, () => {
    for (const [k, c] of [...Object.entries(P).filter(([k, c]) => typeof c === 'string' && k !== 'wait'), ...Object.entries(P.tools)]) assert.notEqual(c, P.wait, k);
    assert.ok(hueGap(P.money, P.wait) >= 35, `money ${P.money} vs wait ${P.wait}: ${hueGap(P.money, P.wait).toFixed(0)}°`);
    assert.ok(hueGap(P.money, P.work) >= 35, `money ${P.money} vs work ${P.work}`);
  });

  test(`${name}: 예산 주의·경고 색은 대기 색이 아니고 색 계열도 다르며, 배경 띠에서 읽힌다`, () => {
    for (const k of Object.values(BUDGET_TOKEN)) {
      assert.notEqual(k, 'wait');
      assert.notEqual(P[k], P.wait, k);
      assert.ok(hueGap(P[k], P.wait) >= 35, `${k} ${P[k]} vs wait ${P.wait}`);
      assert.ok(contrast(P[k], P.bgBand) >= 4.5, `${k} on bgBand`);
    }
    assert.equal(BUDGET_TOKEN.warn, 'warn');
    assert.notEqual(P[BUDGET_TOKEN.caution], P.warn, '주의와 경고는 다른 색');
  });
}

for (const name of ['light', 'light-cb']) {
  test(`${name}: 밝은 팔레트의 칩과 diff 배경`, () => {
    const P = PALETTES[name];
    assert.ok(contrast(P.onChip, P.focus) >= 4.5, '로고 칩');
    assert.ok(contrast(P.onChip, P.chipBg) >= 4.5, '키 칩');
    assert.ok(contrast(P.text, P.diffAddBg) >= 7 && contrast(P.text, P.diffDelBg) >= 7, 'diff 배경');
  });
}

test('contrast: 정보 글자는 모든 배경에서 7:1 이상, 테두리·장식도 3:1 이상이다 (#368)', () => {
  const P = PALETTES.contrast;
  assert.ok(P, 'contrast 팔레트');
  const bgs = [...TERMINAL.contrast, P.bgTab, P.bgSelect, P.bgWait, P.bgBand];
  const colors = [...INFO.map((k) => [k, P[k]]), ...Object.entries(P.tools)];
  for (const bg of bgs) for (const [k, c] of colors) assert.ok(contrast(c, bg) >= 7, `${k} ${c} on ${bg}: ${contrast(c, bg).toFixed(2)}`);
  for (const k of ['border', 'faint']) for (const bg of bgs) assert.ok(contrast(P[k], bg) >= 3, `${k} on ${bg}: ${contrast(P[k], bg).toFixed(2)}`);
  assert.ok(contrast(P.diffAdd, P.diffAddBg) >= 7 && contrast(P.diffDel, P.diffDelBg) >= 7, 'diff 의 + / - 줄');
  assert.ok(contrast(P.text, P.diffAddBg) >= 7 && contrast(P.text, P.diffDelBg) >= 7, 'diff 배경 위 글자');
  assert.ok(contrast(P.onChip, P.focus) >= 7 && contrast(P.onChip, P.chipBg) >= 7, '로고 칩, 키 칩');
});

// 모니터 잔디(#448)의 양 색 heat: [빈 칸, 1, 2, 3, 4]. 한 계열의 밝기 순서라 색을 못 가려도 단계가 읽혀야 한다.
// 1~4 는 터미널 배경과 선택 행 배경 모두에서 대비가 단계마다 커지고(이웃 단계 대비 1.3 이상), 1단계도 선택 행에서 보인다.
// 빈 칸은 터미널 배경에서 겨우 보이는 장식이고, 1단계보다 늘 흐리다.
for (const [name, P] of Object.entries(PALETTES)) {
  test(`${name}: 잔디 heat 는 다섯 단계이고 밝기 순서가 배경마다 뚜렷하다`, () => {
    assert.equal(P.heat.length, 5);
    for (const bg of [...TERMINAL[base(name)], P.bgSelect]) {
      const c = P.heat.map((h) => contrast(h, bg));
      for (let i = 1; i < 4; i++) assert.ok(c[i + 1] > c[i], `${bg} ${i}→${i + 1}: ${c.map((x) => x.toFixed(2)).join(' ')}`);
      assert.ok(c[1] >= 1.3, `${bg} 1단계 ${c[1].toFixed(2)}`);
      assert.ok(c[0] < c[1], `${bg} 빈 칸이 1단계보다 흐리다`);
    }
    for (let i = 0; i < 4; i++) assert.ok(contrast(P.heat[i], P.heat[i + 1]) >= 1.3, `${i}→${i + 1}: ${contrast(P.heat[i], P.heat[i + 1]).toFixed(2)}`);
    for (const bg of TERMINAL[base(name)]) assert.ok(contrast(P.heat[0], bg) >= 1.2, `빈 칸 on ${bg}`);
  });
}

for (const name of ['dark-cb', 'light-cb', 'contrast']) {
  test(`${name}: 잔디 이웃 단계는 적록 색약 시뮬레이션에서도 갈린다`, () => {
    const P = PALETTES[name];
    for (const kind of ['deutan', 'protan']) for (let i = 0; i < 4; i++) assert.ok(seenGap(P.heat[i], P.heat[i + 1], kind) >= 15, `${kind} ${i}→${i + 1}: ΔE ${seenGap(P.heat[i], P.heat[i + 1], kind).toFixed(1)}`);
  });
}

test('모든 팔레트는 같은 색 이름을 가진다', () => {
  for (const P of Object.values(PALETTES)) {
    assert.deepEqual(Object.keys(P).sort(), Object.keys(PALETTES.dark).sort());
    assert.deepEqual(Object.keys(P.tools).sort(), Object.keys(PALETTES.dark.tools).sort());
  }
});

// 색 이름은 바탕·상태·신호·데이터 네 층이다 (#388). 층에 없는 이름(옛 이름 info, busy, alert 등)이 팔레트에 들어오면 실패한다.
const LAYERS = {
  base: ['text', 'muted', 'subtle', 'faint', 'border', 'focus', 'onChip', 'chipBg', 'bgTab', 'bgSelect', 'bgBand'],
  state: ['work', 'workTool', 'unseen', 'wait', 'bgWait', 'stop', 'idle', 'ended', 'done'],
  signal: ['caution', 'warn', 'ok'],
  data: ['tools', 'money', 'code', 'diffAdd', 'diffDel', 'diffAddBg', 'diffDelBg', 'heat'],
};
test('색 이름은 네 층 중 하나에만 있고, 별칭은 바탕 이름과 같은 값이다', () => {
  const all = Object.values(LAYERS).flat();
  assert.equal(new Set(all).size, all.length, '두 층에 같은 이름');
  for (const P of Object.values(PALETTES)) {
    assert.deepEqual(Object.keys(P).sort(), [...all].sort());
    assert.equal(P.chipBg, P.muted);
    assert.equal(P.unseen, P.work);
    assert.equal(P.ok, P.work);
    assert.equal(P.done, P.subtle);
    assert.equal(P.warn, P.stop);
    assert.equal(P.code, P.workTool);
    assert.deepEqual([P.diffAdd, P.diffDel], [P.work, P.stop]);
  }
});

test('색약 팔레트는 AITOP_COLOR_BLIND=1 일 때만 쓰고, 밝기는 따로 고른다', () => {
  assert.equal(pickColorBlind({}), false);
  assert.equal(pickColorBlind({ AITOP_COLOR_BLIND: '1' }), true);
  assert.equal(pickColorBlind({ AITOP_COLOR_BLIND: '0' }), false);
  assert.equal(paletteName('dark', false), 'dark');
  assert.equal(paletteName('light', true), 'light-cb');
  assert.equal(paletteName(pickTheme({ COLORFGBG: '0;15' }), true), 'light-cb', 'COLORFGBG 자동 판별도 그대로');
});

// 적록 색약 시뮬레이션 (Machado 2009, 강도 1.0). 선형 RGB 에 곱한 뒤 CIELAB 색차(ΔE76)로 본다.
const CVD = {
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
};
const linear = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const simulate = (h, kind) => {
  const v = linear(h);
  return CVD[kind].map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2])));
};
const lab = ([r, g, b]) => {
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const Y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const Z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
};
const seenGap = (a, b, kind) => {
  const [p, q] = [simulate(a, kind), simulate(b, kind)].map(lab);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
// 색으로 갈라야 하는 쌍: 대기 ↔ 돈, 도구 실행 ↔ 돈(같은 행의 STATUS·COST), 작업 중 ↔ 경고(게이지·diff 글자), 예산 주의 ↔ 경고, 대기 ↔ 예산 주의, diff 더한 줄 ↔ 지운 줄 배경.
const MUST_DIFFER = [['wait', 'money'], ['workTool', 'money'], ['work', 'warn'], [BUDGET_TOKEN.caution, BUDGET_TOKEN.warn], ['wait', BUDGET_TOKEN.caution], ['diffAddBg', 'diffDelBg']];

for (const name of ['dark-cb', 'light-cb', 'contrast']) {
  test(`${name}: 적록 색약(1형·2형) 시뮬레이션에서도 갈라야 하는 색 쌍이 구분된다`, () => {
    const P = PALETTES[name];
    for (const kind of ['deutan', 'protan']) {
      for (const [a, b] of MUST_DIFFER) assert.ok(seenGap(P[a], P[b], kind) >= 15, `${kind} ${a} ${P[a]} vs ${b} ${P[b]}: ΔE ${seenGap(P[a], P[b], kind).toFixed(1)}`);
    }
    // 이슈의 문제: 기본 팔레트에서 대기와 돈은 적록 색약에게 거의 같은 색이다. 색약 팔레트는 훨씬 멀어야 한다.
    // contrast 는 따로 색약판이 없으므로 같은 어두운 배경의 기본 팔레트(dark)와 견준다.
    const plain = PALETTES[name === 'contrast' ? 'dark' : base(name)];
    assert.ok(seenGap(P.wait, P.money, 'deutan') > 3 * seenGap(plain.wait, plain.money, 'deutan'));
  });
}

// 기준 15 아래인 예외 쌍 (#388, 결정 D5, 12-09 사용자가 받아들임). 둘은 같은 자리에 번갈아 나올 뿐 동시에 서지 않고 글로 갈린다.
// - caution ↔ ok: 토스트 실패 vs 성공, 아티팩트 출처 `기록 본문` vs `로컬 파일`
// - focus ↔ caution: 토스트 안내 vs 실패
// 값은 12-09 의 ΔE 를 소수 첫째 자리에서 내린 하한이다. 색을 바꿔 이보다 더 가까워지면 실패한다. 15 이상이 되면 예외에서 뺀다.
const ACCEPTED_CLOSE = [
  { a: 'caution', b: 'ok', kind: 'deutan', floor: { 'dark-cb': 13.3, 'light-cb': 12.4, contrast: 11.6 } },
  { a: 'focus', b: 'caution', kind: 'protan', floor: { contrast: 11.0 } },
];
test('색약 예외 쌍(동시에 서지 않는 caution↔ok, focus↔caution)은 지금보다 더 가까워지지 않는다 (#388)', () => {
  for (const { a, b, kind, floor } of ACCEPTED_CLOSE) {
    for (const [name, min] of Object.entries(floor)) {
      const P = PALETTES[name];
      const gap = seenGap(P[a], P[b], kind);
      assert.ok(gap >= min, `${name} ${kind} ${a} vs ${b}: ΔE ${gap.toFixed(2)} < ${min}`);
      assert.ok(gap < 15, `${name} ${kind} ${a} vs ${b}: ΔE ${gap.toFixed(2)} 는 이제 기준 이상이므로 예외에서 뺀다`);
    }
  }
});

test('▲ 가 붙어도 큰 금액이 잘리지 않는다', () => {
  const at = Date.now();
  const s = { tool: 'claude', id: 'big', name: 'big', cwd: '/w', status: 'idle', live: true, phase: { kind: 'idle' }, updatedAt: at, tokens: { total: 1000 }, cost: 12345, costUnknown: true, context: {}, members: [], events: [] };
  const row = render({ data: { sessions: [s], usage: null, errors: [], at }, selectedId: 'big', showDetail: false, frame: 0 }, 140, 20).map((l) => l.replace(/\x1b\[[0-9;]*m/g, '')).find((l) => l.includes(' big '));
  assert.match(row, /▲\$12,345(?!\d)/);
});

test('비용 상위에는 ▲ 를 붙이고, 컨텍스트 85% 이상은 ! 없이 숫자로 보인다 (#376)', () => {
  const at = Date.now();
  const s = (id, cost, used) => ({ tool: 'claude', id, name: id, cwd: '/w', status: 'idle', live: true, phase: { kind: 'idle' }, updatedAt: at, tokens: { total: 1000 }, cost, context: { used, window: 1_000_000 }, members: [], events: [] });
  const lines = render({ data: { sessions: [s('aa', 50, 900_000), s('bb', 40, 100_000), s('cc', 1, 100_000)], usage: null, errors: [], at }, selectedId: 'aa', showDetail: false, frame: 0 }, 140, 20).map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
  const row = (id) => lines.find((l) => l.includes(` ${id} `));
  assert.match(row('aa'), /▲\$50\.00/);
  // ! 는 멈춤의 뜻이라 게이지에 붙이지 않는다.
  assert.match(row('aa'), / 90%/);
  assert.doesNotMatch(row('aa'), /!90%/);
  assert.match(row('bb'), /▲\$40\.00/);
  assert.doesNotMatch(row('cc'), /▲/);
  assert.match(row('cc'), / 10%/);
});

test('aitop --theme light 는 밝은 팔레트로 그리고, 모르는 값은 오류', () => {
  // 이 PC 의 기록·설정을 읽지 않고 캐시(요약 파일 포함)도 임시 폴더에 쓰게 한다.
  const root = mkdtempSync(join(tmpdir(), 'aitop-theme-'));
  const iso = { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), AITOP_AGY_HOME: join(root, 'agy'), GEMINI_HOME: join(root, 'gemini'), XDG_CACHE_HOME: join(root, 'cache'), XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const run = (...a) => spawnSync(process.execPath, [BIN, '--once', ...a], { env: { ...process.env, ...iso, FORCE_COLOR: '1', NO_COLOR: '' }, encoding: 'utf8' });
  const light = run('--theme', 'light');
  assert.equal(light.status, 0);
  assert.match(light.stdout, /38;2;31;35;40m/, '밝은 테마 글자색 #1f2328');
  assert.match(run('--theme=dark').stdout, /38;2;230;232;238m/, '어두운 테마 글자색 #e6e8ee');
  const bad = run('--theme', 'blue');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /알 수 없는 옵션 --theme blue \(auto, dark, light, contrast 중 하나\)/);
  // 고대비 글자 #ffffff (#368). focus 는 빈 화면에서 로고 칩 배경으로만 나올 수 있어 늘 나오는 글자색으로 본다. 색약 옵션을 함께 켜도 같은 팔레트다.
  const hc = run('--theme', 'contrast');
  assert.equal(hc.status, 0);
  assert.match(hc.stdout, /38;2;255;255;255m/, '고대비 글자색 #ffffff');
  assert.match(run('--theme=contrast', '--color-blind').stdout, /38;2;255;255;255m/, '색약 옵션과 함께여도 고대비 글자색');
  // --theme auto 는 물려받은 AITOP_THEME 를 덮고 COLORFGBG 로 고른다.
  const auto = spawnSync(process.execPath, [BIN, '--once', '--theme', 'auto'], { env: { ...process.env, ...iso, FORCE_COLOR: '1', NO_COLOR: '', AITOP_THEME: 'contrast', COLORFGBG: '0;15' }, encoding: 'utf8' });
  assert.equal(auto.status, 0);
  assert.match(auto.stdout, /38;2;31;35;40m/, '밝은 테마 글자색');
  for (const args of [['--theme'], ['--theme='], ['--theme', '--all']]) {
    const r = run(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /--theme 값이 없습니다/);
  }
});

// #389: 실행 중 테마를 바꾸면 PALETTE 가 새 객체로 다시 묶인다. 모듈 맨 위에서 값을 상수에 담아 두면 시작 테마 색이 굳는다.
// src 의 맨 위 문장 중 함수(화살표·function)가 아닌 선언이 PALETTE·PHASE_COLOR·BUDGET_COLOR 를 읽으면 실패한다. theme.mjs 는 setTheme 이 함께 다시 묶으므로 뺀다.
test('모듈 맨 위에서 팔레트 값을 상수에 복사해 두지 않는다 (#389)', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs') && !f.replace(/\\/g, '/').endsWith('ui/theme.mjs'));
  assert.ok(files.length > 20);
  const bad = [];
  for (const f of files) {
    const lines = readFileSync(join(root, f), 'utf8').split('\n');
    // 들여쓰지 않은 줄에서 맨 위 문장이 시작한다. 들여쓴 줄과 닫는 괄호 줄은 앞 문장에 붙인다.
    const stmts = [];
    lines.forEach((l, i) => {
      if (/^[^\s})\]/]/.test(l)) stmts.push({ at: i + 1, text: l });
      else if (stmts.length) stmts.at(-1).text += '\n' + l;
    });
    for (const s of stmts) {
      const m = s.text.match(/^(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=\s*([\s\S]*)/);
      if (!m) continue;
      if (/^(?:async\s+)?(?:function\b|(?:\([^)]*\)|[\w$]+)\s*=>)/.test(m[1])) continue;
      if (/\b(?:PALETTE|PHASE_COLOR|BUDGET_COLOR)\b/.test(m[1])) bad.push(`src/${f}:${s.at}`);
    }
  }
  assert.deepEqual(bad, [], '함수 안에서 읽거나 색 이름(토큰)만 담아 둔다');
});

test('setTheme 은 PALETTE·PHASE_COLOR·BUDGET_COLOR 를 함께 다시 묶고, 모르는 테마는 거절한다 (#389)', () => {
  const before = paletteName(theme.THEME, theme.COLOR_BLIND);
  try {
    for (const name of Object.keys(PALETTES)) {
      const [t, cb] = name.split('-');
      assert.equal(theme.setTheme(t, cb === 'cb'), name);
      assert.equal(theme.PALETTE, PALETTES[name]);
      assert.equal(theme.THEME, t);
      assert.equal(theme.PHASE_COLOR.waiting, PALETTES[name].wait);
      assert.equal(theme.BUDGET_COLOR.warn, PALETTES[name].warn);
    }
    assert.throws(() => theme.setTheme('blue'));
  } finally {
    const [t, cb] = before.split('-');
    theme.setTheme(t, cb === 'cb');
  }
});
