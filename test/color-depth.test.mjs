// 색 깊이 (#456, Q5): 자동 감지 규칙, --color·AITOP_COLOR·설정 파일 color 우선순위, 256·16 변환, 낮춘 색표의 대비.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCli, unknownMessage } from '../src/cli/args.mjs';
import { readConfigFile, resolveConfig } from '../src/config.mjs';
import { colorCheck, doctorText } from '../src/doctor.mjs';
import * as theme from '../src/ui/theme.mjs';
import { ANSI16, detectColorDepth, hex256, keptContrast, PALETTES, pair16, pair256, pickColorDepth, style, to16, to256 } from '../src/ui/theme.mjs';

const BIN = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'bin', 'aitop.mjs');

test('자동 감지는 확실할 때만 낮추고, 단서가 없으면 지금처럼 24비트다', () => {
  const d = (env) => detectColorDepth(env);
  assert.deepEqual(d({}), { depth: 'truecolor', why: 'default' }, '단서 없음: 기존 화면 그대로');
  assert.deepEqual(d({ TERM: 'xterm-256color' }), { depth: 'truecolor', why: 'default' }, 'xterm-256color 는 24비트 터미널도 흔히 쓴다 (SSH)');
  assert.deepEqual(d({ TERM: 'tmux-256color', TMUX: '/tmp/x' }), { depth: 'truecolor', why: 'default' }, 'tmux 는 필요하면 스스로 256색으로 바꾼다');
  assert.deepEqual(d({ COLORTERM: 'truecolor' }), { depth: 'truecolor', why: 'COLORTERM' });
  assert.deepEqual(d({ COLORTERM: '24bit' }), { depth: 'truecolor', why: 'COLORTERM' });
  assert.deepEqual(d({ COLORTERM: 'TrueColor' }), { depth: 'truecolor', why: 'COLORTERM' });
  assert.deepEqual(d({ STY: '123.pts-0.host', COLORTERM: 'truecolor' }), { depth: '256', why: 'STY' }, 'GNU screen 은 바깥 COLORTERM 을 물려받아도 256');
  assert.deepEqual(d({ TERM_PROGRAM: 'Apple_Terminal', TERM: 'xterm-256color' }), { depth: '256', why: 'TERM_PROGRAM' });
  assert.deepEqual(d({ TERM_PROGRAM: 'Apple_Terminal', COLORTERM: 'truecolor' }), { depth: 'truecolor', why: 'COLORTERM' }, '24비트를 알리는 새 Terminal.app');
  assert.deepEqual(d({ TERM: 'linux' }), { depth: '16', why: 'TERM' });
  assert.deepEqual(d({ TERM: 'linux', COLORTERM: 'truecolor' }), { depth: 'truecolor', why: 'COLORTERM' });
});

test('AITOP_COLOR 가 있으면 감지보다 먼저 쓰고, 24bit 는 truecolor, 모르는 값은 감지로 간다', () => {
  assert.deepEqual(pickColorDepth({ AITOP_COLOR: '256', COLORTERM: 'truecolor' }), { depth: '256', why: 'option' });
  assert.deepEqual(pickColorDepth({ AITOP_COLOR: '16' }), { depth: '16', why: 'option' });
  assert.deepEqual(pickColorDepth({ AITOP_COLOR: 'truecolor', STY: 'x' }), { depth: 'truecolor', why: 'option' });
  assert.deepEqual(pickColorDepth({ AITOP_COLOR: '24bit', STY: 'x' }), { depth: 'truecolor', why: 'option' });
  assert.deepEqual(pickColorDepth({ AITOP_COLOR: 'blue', STY: 'x' }), { depth: '256', why: 'STY' });
});

test('설정 color: 옵션 > AITOP_COLOR > 설정 파일 > 기본값(auto), auto 는 null, 24bit 는 truecolor', () => {
  const missing = readConfigFile('/nonexistent/aitop/config.json');
  const file = { ...missing, values: { color: '16' } };
  const pick = (r) => `${r.values.color.value}@${r.values.color.source}`;
  assert.equal(pick(resolveConfig({ env: {}, file: missing })), 'null@default');
  assert.equal(pick(resolveConfig({ env: {}, file })), '16@file');
  assert.equal(pick(resolveConfig({ env: { AITOP_COLOR: '256' }, file })), '256@env');
  assert.equal(pick(resolveConfig({ flags: { color: 'truecolor' }, env: { AITOP_COLOR: '256' }, file })), 'truecolor@flag');
  assert.equal(pick(resolveConfig({ flags: { color: 'auto' }, env: { AITOP_COLOR: '256' }, file })), 'null@flag', '--color auto 는 아래 값을 덮고 감지로 간다');
  assert.equal(pick(resolveConfig({ flags: { color: '24bit' }, env: {}, file })), 'truecolor@flag');
  assert.equal(pick(resolveConfig({ flags: { color: 'none' }, env: {}, file })), 'none@flag');
  const bad = resolveConfig({ env: { AITOP_COLOR: '8' }, file });
  assert.equal(pick(bad), '16@file');
  assert.ok(bad.problems.some((p) => p.includes('AITOP_COLOR')), bad.problems.join('\n'));
});

test('--color 256, --color=16 을 꺼내고, 값이 없거나 틀리면 알린다', () => {
  assert.equal(parseCli(['--color', '256', '--once']).color, '256');
  assert.deepEqual(parseCli(['--color', '256', '--once']).rest, ['--once']);
  assert.equal(parseCli(['--color=16']).color, '16');
  assert.equal(parseCli(['--color-blind']).color, null, '--color-blind 는 다른 옵션');
  assert.deepEqual(parseCli(['--color-blind']).rest, ['--color-blind']);
  assert.equal(parseCli(['--color', '--all']).color, '');
  assert.match(unknownMessage({ args: new Set(), theme: null, color: '' }), /--color 값이 없습니다/);
  assert.match(unknownMessage({ args: new Set(), theme: null, color: '265' }), /--color 265 .*--color 256/);
  assert.match(unknownMessage({ args: new Set(), theme: null, color: 'rainbow' }), /auto, truecolor, 24bit, 256, 16, none 중 하나/);
  assert.equal(unknownMessage({ args: new Set(), theme: null, color: 'none' }), null);
});

// 단계별 출력: 같은 style() 이 깊이마다 다른 SGR 을 낸다. 24비트는 예전 바이트 그대로다.
test('style() 은 깊이마다 38;2 · 38;5 · 30~97 을 내고, 24비트 출력은 예전과 같다', () => {
  const prev = theme._setColorDepth('truecolor');
  try {
    assert.equal(style({ fg: '#e6e8ee', bg: '#2a3550', bold: true }), '\x1b[0m\x1b[1m\x1b[38;2;230;232;238m\x1b[48;2;42;53;80m');
    theme._setColorDepth('256');
    const s256 = style({ fg: '#e6e8ee', bg: '#2a3550' });
    assert.match(s256, /^\x1b\[0m\x1b\[38;5;\d+m\x1b\[48;5;\d+m$/);
    assert.doesNotMatch(s256, /38;2/);
    assert.equal(style({ fg: '#ff0000' }), '\x1b[0m\x1b[38;5;196m', '큐브에 있는 색은 그대로');
    assert.equal(style({ fg: '#808080' }), '\x1b[0m\x1b[38;5;244m', '회색은 회색 띠로');
    theme._setColorDepth('16');
    assert.equal(style({ fg: '#f87878' }), '\x1b[0m\x1b[91m', '밝은 빨강');
    assert.equal(style({ fg: '#c5202c' }), '\x1b[0m\x1b[31m', '빨강');
    assert.equal(style({ fg: '#e6e8ee', bg: '#2a3550' }), '\x1b[0m\x1b[37m', '옅은 선택 행 배경은 16색에서 그리지 않는다');
    assert.equal(style({ fg: '#0b0e14', bg: '#7dd3fc', bold: true }), '\x1b[0m\x1b[1m\x1b[30m\x1b[106m', '칩 배경은 그린다');
  } finally {
    theme._setColorDepth(prev);
  }
});

test('256색 변환: 큐브·회색 띠 값은 그대로, 번호와 #rrggbb 가 왕복한다', () => {
  for (const n of [16, 21, 46, 196, 226, 231, 232, 244, 255]) assert.equal(to256(hex256(n)), n, `${n} ${hex256(n)}`);
  assert.equal(hex256(16), '#000000');
  assert.equal(hex256(231), '#ffffff');
  assert.equal(hex256(232), '#080808');
  assert.equal(hex256(255), '#eeeeee');
  assert.equal(to256('#010101'), 16);
});

test('16색 변환: 색상 계열과 밝기로 고르고, 채도 낮은 색은 회색 네 단계', () => {
  const cases = { '#ff0000': 9, '#800000': 1, '#00ff00': 10, '#006400': 2, '#ffff00': 11, '#808000': 3, '#5c5cff': 12, '#000080': 4, '#ff00ff': 13, '#00ffff': 14, '#000000': 0, '#7f7f7f': 8, '#d0d0d0': 7, '#ffffff': 15, '#e8865f': 9 };
  for (const [h, n] of Object.entries(cases)) assert.equal(to16(h), n, h);
  assert.equal(to16('#141821', 'bg'), null, '어두운 띠');
  assert.equal(to16('#f3f5f7', 'bg', true), null, '밝은 띠');
  assert.equal(to16('#0862cb', 'bg', true), 4, '밝은 테마의 칩 배경은 그린다');
});

// --- 낮춘 색표의 대비 (theme.test.mjs 의 24비트 규칙을 낮춘 색에 다시 잰다) ---
const lum = (h) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const TERMINAL = { dark: ['#0c0c0c', '#000000'], light: ['#ffffff'], contrast: ['#000000', '#0c0c0c'] };
const base = (name) => name.split('-')[0];
const INFO = ['text', 'muted', 'subtle', 'idle', 'ended', 'work', 'wait', 'workTool', 'caution', 'stop', 'money', 'focus'];
const BANDS = ['bgTab', 'bgSelect', 'bgWait', 'bgBand'];
// style() 과 같은 길: 배경이 있으면 쌍으로, 없으면 글자만 바꾼다. 배경 없는 글자는 터미널 배경 위에서 잰다.
const q256 = (fg, bg, light) => {
  const p = pair256(fg, bg, light);
  return { fg: p.fg == null ? null : hex256(p.fg), bg: p.bg == null ? null : hex256(p.bg) };
};

for (const [name, P] of Object.entries(PALETTES)) {
  const light = base(name) === 'light';
  const floor = name === 'contrast' ? 7 : 4.5;
  test(`${name} 256색: 정보 글자는 터미널 배경과 모든 띠에서 ${floor}:1 이상이고 원래 대비를 크게 잃지 않는다`, () => {
    const colors = [...INFO.map((k) => [k, P[k]]), ...Object.entries(P.tools)];
    for (const [k, c] of colors) {
      for (const t of TERMINAL[base(name)]) {
        const v = contrast(q256(c, null, light).fg, t);
        assert.ok(v >= floor, `${k} ${c} → ${q256(c, null, light).fg} on ${t}: ${v.toFixed(2)}`);
      }
      for (const b of BANDS) {
        const q = q256(c, P[b], light);
        const v = contrast(q.fg, q.bg);
        assert.ok(v >= floor && v >= keptContrast(contrast(c, P[b])) - 1e-9, `${k} ${c} → ${q.fg} on ${b} ${q.bg}: ${v.toFixed(2)}`);
      }
    }
    const diff = [q256(P.diffAdd, P.diffAddBg, light), q256(P.diffDel, P.diffDelBg, light)];
    for (const q of diff) assert.ok(contrast(q.fg, q.bg) >= 4.5, `diff ${q.fg} on ${q.bg}`);
    for (const chip of [P.focus, P.chipBg]) {
      const q = q256(P.onChip, chip, light);
      assert.ok(contrast(q.fg, q.bg) >= 4.5, `칩 ${q.fg} on ${q.bg}: ${contrast(q.fg, q.bg).toFixed(2)}`);
    }
  });

  test(`${name} 256색: text > muted > subtle 위계와 선택 행·잔디 단계가 남는다`, () => {
    for (const b of [null, ...BANDS]) {
      const on = b ? q256(P.text, P[b], light).bg : TERMINAL[base(name)][0];
      const c = ['text', 'muted', 'subtle'].map((k) => contrast(q256(P[k], b && P[b], light).fg, on));
      assert.ok(c[0] > c[1] && c[1] > c[2], `${b ?? 'terminal'}: ${c.map((x) => x.toFixed(2)).join(' > ')}`);
    }
    const sel = q256(null, P.bgSelect, light).bg;
    assert.notEqual(sel, q256(null, P.bgBand, light).bg, '선택 행은 배경 띠와 다르다');
    assert.notEqual(sel, hex256(to256(TERMINAL[base(name)][0])), '선택 행은 터미널 배경과 다르다');
    const t = TERMINAL[base(name)][0];
    const heat = P.heat.map((h) => contrast(q256(h, null, light).fg, t));
    for (let i = 0; i < 4; i++) assert.ok(heat[i + 1] > heat[i], `잔디 ${i}→${i + 1}: ${heat.map((x) => x.toFixed(2)).join(' ')}`);
  });

  test(`${name} 256색: 응답 대기 색은 다른 글자색과 겹치지 않는다`, () => {
    const wait = q256(P.wait, null, light).fg;
    const others = [...Object.entries(P).filter(([k, c]) => typeof c === 'string' && !['wait', 'bgWait'].includes(k) && !k.startsWith('bg') && !k.endsWith('Bg')), ...Object.entries(P.tools)];
    for (const [k, c] of others) assert.notEqual(q256(c, null, light).fg, wait, `${k} ${c}`);
  });

  test(`${name} 16색: 글자는 터미널 배경색이 되지 않고, 응답 대기는 혼자 노랑이며, 칩 글자는 칩 배경과 다르다`, () => {
    const term = light ? 15 : 0;
    const fgTokens = Object.entries(P).filter(([k, c]) => typeof c === 'string' && !k.startsWith('bg') && !k.endsWith('Bg') && k !== 'onChip');
    for (const [k, c] of [...fgTokens, ...Object.entries(P.tools)]) assert.notEqual(pair16(c, null, light).fg, term, `${k} ${c}`);
    const wait = pair16(P.wait, null, light).fg;
    assert.equal(wait & 7, 3, '노랑 계열');
    for (const [k, c] of [...fgTokens.filter(([k]) => k !== 'wait'), ...Object.entries(P.tools)]) assert.notEqual(pair16(c, null, light).fg, wait, `${k} ${c}`);
    for (const chip of [P.focus, P.chipBg]) {
      const p = pair16(P.onChip, chip, light);
      assert.ok(p.bg != null && p.bg !== p.fg, `칩 ${chip}: ${p.fg} on ${p.bg}`);
    }
    for (const b of [...BANDS, 'diffAddBg', 'diffDelBg']) assert.equal(pair16(P.text, P[b], light).bg, null, `${b} 는 그리지 않는다`);
    // text ≥ muted ≥ subtle 밝기 순서 (어두운 배경은 밝을수록, 밝은 배경은 어두울수록 위)
    const L = ['text', 'muted', 'subtle'].map((k) => lum(ANSI16[pair16(P[k], null, light).fg]));
    assert.ok(light ? L[0] <= L[1] && L[1] <= L[2] : L[0] >= L[1] && L[1] >= L[2], L.join(' '));
  });

  // 16색의 실제 색은 터미널 테마가 정한다. 어두운 배경 팔레트만 xterm 기본값으로 대비를 잰다 (밝은 터미널 테마는 보통 노랑·청록을 진하게 바꿔 둔다).
  // 기준은 4:1 이다. xterm 의 밝은 파랑(12, #5c5cff)이 검정에서 4.43 이라 터미널 기본 색이 4.5 에 못 미친다.
  if (!light) {
    test(`${name} 16색: 정보 글자는 xterm 기본 16색 기준 검은 배경에서 4:1 이상`, () => {
      for (const [k, c] of [...INFO.map((k) => [k, P[k]]), ...Object.entries(P.tools)]) {
        const v = contrast(ANSI16[pair16(c, null, false).fg], '#000000');
        assert.ok(v >= 4, `${k} ${c} → ${pair16(c, null, false).fg}: ${v.toFixed(2)}`);
      }
    });
  }
}

test('--doctor 는 색 깊이와 근거를 보인다', () => {
  assert.deepEqual(colorCheck({ env: { COLORTERM: 'truecolor' } }), { depth: 'truecolor', why: 'COLORTERM', value: 'truecolor' });
  assert.deepEqual(colorCheck({ env: { STY: '1.x' } }), { depth: '256', why: 'STY', value: '1.x' });
  assert.deepEqual(colorCheck({ env: {} }), { depth: 'truecolor', why: 'default' });
  assert.deepEqual(colorCheck({ env: { AITOP_COLOR: '16' } }), { depth: '16', why: 'option', value: '16' });
  assert.deepEqual(colorCheck({ env: { NO_COLOR: '1', COLORTERM: 'truecolor' } }), { depth: 'none', why: 'NO_COLOR' });
  const text = (color, lang) => doctorText({ platform: 'linux', processes: true, tools: {}, color }, '9.9.9', 0, lang);
  assert.match(text({ depth: '256', why: 'TERM_PROGRAM', value: 'Apple_Terminal' }, 'ko'), /○ 색 +256색 · TERM_PROGRAM=Apple_Terminal\n +→ 색이 틀려 보이면 --color 256/);
  assert.match(text({ depth: 'truecolor', why: 'default' }, 'en'), /✓ color +24-bit · no hint found, keeping 24-bit/);
});

// 실제 실행: 옵션·환경 변수·NO_COLOR 가 화면 출력까지 이어지는지.
test('aitop --once 의 색 깊이: --color, AITOP_COLOR, 자동 감지, none, NO_COLOR', () => {
  const root = mkdtempSync(join(tmpdir(), 'aitop-color-'));
  const iso = { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), AITOP_AGY_HOME: join(root, 'agy'), GEMINI_HOME: join(root, 'gemini'), XDG_CACHE_HOME: join(root, 'cache'), XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state') };
  const env = { ...process.env, ...iso, FORCE_COLOR: '1', NO_COLOR: '' };
  delete env.AITOP_COLOR;
  delete env.STY;
  const run = (args, extra = {}) => spawnSync(process.execPath, [BIN, '--once', ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
  const kinds = (s) => ({ t: /\x1b\[38;2;/.test(s), c256: /\x1b\[38;5;/.test(s), c16: /\x1b\[(3[0-7]|9[0-7])m/.test(s), any: /\x1b\[/.test(s) });
  const k = (args, extra) => {
    const r = run(args, extra);
    assert.equal(r.status, 0, r.stderr);
    return kinds(r.stdout);
  };
  assert.deepEqual(k([], { COLORTERM: '', TERM: 'xterm-256color', TERM_PROGRAM: '' }), { t: true, c256: false, c16: false, any: true }, '단서 없으면 24비트');
  assert.deepEqual(k(['--color', '256']), { t: false, c256: true, c16: false, any: true });
  assert.deepEqual(k(['--color=16']), { t: false, c256: false, c16: true, any: true });
  assert.deepEqual(k([], { AITOP_COLOR: '256' }), { t: false, c256: true, c16: false, any: true });
  assert.deepEqual(k(['--color', 'truecolor'], { AITOP_COLOR: '256' }), { t: true, c256: false, c16: false, any: true }, '옵션이 환경 변수를 덮는다');
  assert.deepEqual(k([], { STY: '1.pts', COLORTERM: 'truecolor' }), { t: false, c256: true, c16: false, any: true }, 'GNU screen 자동 감지');
  assert.deepEqual(k(['--color', 'auto'], { AITOP_COLOR: '16', COLORTERM: 'truecolor' }), { t: true, c256: false, c16: false, any: true }, 'auto 는 물려받은 AITOP_COLOR 를 덮는다');
  assert.equal(k(['--color', 'none']).any, false, 'none 은 NO_COLOR 와 같다');
  assert.equal(k(['--color', '256'], { NO_COLOR: '1' }).any, false, 'NO_COLOR 는 그대로 이긴다');
  const bad = run(['--color', 'rainbow']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--color rainbow/);
  const doc = spawnSync(process.execPath, [BIN, '--doctor', '--json', '--color', '256'], { env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(doc.stdout).color, { depth: '256', why: 'option', value: '256' });
});
