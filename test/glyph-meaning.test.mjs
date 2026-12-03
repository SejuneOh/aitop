// 기호 하나에는 뜻 하나만 (#376). 세 층으로 본다.
// 1) 세트 안: 모든 키에 뜻이 적혀 있고, 뜻이 다른 키가 같은 글자를 쓰지 않는다 (EXCEPTIONS 만 허용).
// 2) 그린 화면: 게이지·상세 ctx 에 상태 기호(! ~ 등)가 다시 붙지 않고, 상태 기호는 상태 칸과 헤더 수 자리에만 선다.
//    NO_COLOR 는 import 때 굳으므로 자식 프로세스(glyph-screen.fixture.mjs)로 그리고 스냅숏과 견준다.
// 3) 소스: 세트 밖에 기호 글자를 새로 적지 않는다 (KNOWN 만 허용).
// 스냅숏을 다시 만들려면 UPDATE_GLYPH_SNAPSHOT=1 로 돌린다.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GLYPH_MEANING, STRUCTURE_KEYS, STATUS_KEYS, glyphSets } from '../src/ui/glyphs.mjs';
import { gauge } from '../src/ui/draw.mjs';
import { render } from '../src/ui.mjs';
import { setAmbiguous } from '../src/text.mjs';

afterEach(() => setAmbiguous('narrow'));

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SNAP = new URL('./glyph-screen.snapshot.json', import.meta.url);
const UPDATE = process.env.UPDATE_GLYPH_SNAPSHOT === '1';

// 같은 글자를 여러 키가 써도 되는 경우. 늘리면 리뷰에서 보이도록 이유를 적는다.
const EXCEPTIONS = [
  { set: 'SAFE', char: '|', keys: ['tool', 'cursor', 'edge', 'memberPipe', 'member'], why: '셋 다 세로 막대 모양이고 자리(도구 줄·입력 줄·테두리)가 달라 헷갈리지 않는다' },
  { set: 'SAFE', char: '#', keys: ['pin', 'bar', 'edge', 'progress', 'week'], why: '고정은 SESSION 칸, 막대는 CONTEXT 칸·진행 막대에만 선다' },
  { set: 'SAFE', char: '-', keys: ['event', 'rule', 'edge', 'member', 'memberLast', 'week'], why: '목록 점 - 는 줄 머리에만 서고, 가로줄·가지는 구조 글자다' },
  { set: 'SAFE', char: '.', keys: ['ended', 'bar', 'progress', 'week'], why: 'NO_COLOR 막대의 빈칸 . 은 CONTEXT 칸에만 선다' },
  { set: 'SAFE', char: '*', keys: ['unseen', 'week'], why: '7일 막대 높이 글자는 헤더 막대 안에만 선다' },
  { set: 'NORMAL', char: '▏', keys: ['cursor', 'progress'], why: '입력 커서와 집계 진행 막대의 오른쪽 끝, 둘 다 세로 막대 모양이고 같은 화면에 서지 않는다' },
];

// 글자 하나씩 모은다. 여러 글자 값(가지 '├─ ', 막대 '▁▂…', 합계 'sum')은 글자마다 센다. 단 sum 처럼 낱말인 값은 통째로 본다.
function charsOf(v) {
  if (typeof v === 'string') return /^[a-z]{2,}$/.test(v) ? [v] : [...v].filter((c) => c !== ' ');
  return Object.values(v).flatMap(charsOf);
}

for (const [name, G] of Object.entries(glyphSets())) {
  test(`${name}: 모든 키에 뜻(GLYPH_MEANING)이나 구조(STRUCTURE_KEYS)가 적혀 있다`, () => {
    for (const k of Object.keys(G)) assert.ok(k in GLYPH_MEANING || STRUCTURE_KEYS.includes(k), `${name}.${k}: 뜻을 적지 않은 새 키`);
    for (const k of STATUS_KEYS) assert.ok(k in GLYPH_MEANING, k);
  });

  test(`${name}: 글자 하나에는 뜻 하나 (구조 글자와도 겹치지 않는다, 예외는 EXCEPTIONS)`, () => {
    const users = new Map();
    for (const [k, v] of Object.entries(G)) {
      const what = GLYPH_MEANING[k] ?? `structure:${k}`;
      for (const c of charsOf(v)) {
        if (!users.has(c)) users.set(c, new Map());
        users.get(c).set(k, what);
      }
    }
    const used = new Set();
    for (const [c, keys] of users) {
      const meanings = new Set(keys.values());
      // 뜻이 있는 키가 하나도 없으면 구조 글자끼리다 (상자·막대).
      if (![...keys.keys()].some((k) => k in GLYPH_MEANING) || meanings.size === 1) continue;
      const ok = EXCEPTIONS.find((e) => e.set === name && e.char === c);
      used.add(ok);
      const desc = [...keys].map(([k, m]) => `${k}(${m})`).join(', ');
      assert.ok(ok, `${name}: '${c}' 가 여러 뜻으로 쓰인다: ${desc}`);
      for (const k of keys.keys()) assert.ok(ok.keys.includes(k), `${name}: '${c}' 예외에 없는 키 ${k}: ${desc}`);
    }
    // 더 겹치지 않게 된 예외는 지운다.
    for (const e of EXCEPTIONS.filter((x) => x.set === name)) assert.ok(used.has(e), `${name}: 쓰이지 않는 예외 '${e.char}'`);
  });
}

test('세트 사이: 기본에서 같은 뜻인 두 키는 SAFE 에서도 같은 뜻이다 (예: 호출 트리 완료 = 완료)', () => {
  const { NORMAL, SAFE } = glyphSets();
  assert.equal(SAFE.traceDone, SAFE.done);
  assert.equal(NORMAL.traceDone, NORMAL.done);
  assert.notEqual(SAFE.traceFail, SAFE.times, '실패와 묶음 수(x3)');
  assert.ok(!('traceRun' in NORMAL) && !('waitingBlink' in NORMAL), '없앤 키');
});

test('게이지 숫자 칸에는 단계 기호(! ~)나 다른 상태 기호를 붙이지 않는다 (두 세트, 0~100%)', () => {
  for (const mode of ['narrow', 'wide']) {
    setAmbiguous(mode);
    for (let u = 0; u <= 1000; u += 10) {
      const tail = gauge(u, 1000, 11).at(-1).t;
      assert.match(tail, /^ *\d+%$/, `${mode} ${u}: '${tail}'`);
    }
  }
});

test('세션 행의 도구 이름은 굵게 그리지 않는다: 행에서 가장 강한 것은 상태 기호 (#376)', { skip: Boolean(process.env.NO_COLOR) }, () => {
  const at = Date.now();
  const s = { tool: 'claude', id: 'x', name: 'job', cwd: '/w', status: 'waiting', live: true, phase: { kind: 'waiting' }, updatedAt: at, tokens: { total: 1 }, members: [], events: [] };
  const line = render({ data: { sessions: [s], usage: null, errors: [], at }, selectedId: null, showDetail: false, frame: 0 }, 140, 10).find((l) => l.includes('job'));
  const cell = (word) => line.slice(line.lastIndexOf('\x1b[0m', line.indexOf(word)), line.indexOf(word));
  assert.doesNotMatch(cell('claude'), /\x1b\[1m/, '도구 이름');
  assert.match(cell('◆'), /\x1b\[1m/, '응답 대기 기호는 굵게');
});

// 자식 프로세스로 NO_COLOR 화면을 그린다.
const screen = (ambiguous) => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./glyph-screen.fixture.mjs', import.meta.url))], { env: { ...process.env, NO_COLOR: '1', AITOP_AMBIGUOUS: ambiguous }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('NO_COLOR·ASCII 스냅숏: 상태 기호는 상태 칸과 헤더 수 자리에만, 게이지·ctx 에는 숫자만', () => {
  const got = { narrow: screen('narrow'), wide: screen('wide') };
  for (const [mode, s] of Object.entries(got)) {
    const G = glyphSets()[mode === 'wide' ? 'SAFE' : 'NORMAL'];
    const rows = s.table.slice(4).filter((l) => /^.\S /.test(l) && l.trim());
    // 상태 칸(2번째 칸)을 뺀 행 나머지와 헤더 수 자리 밖에는 ! (멈춤) 이 없다. ~ 는 어디에도 없다.
    for (const l of rows) {
      const rest = l.slice(2);
      assert.ok(!rest.includes('!'), `${mode}: 행 안의 ! '${l}'`);
      assert.ok(!rest.includes('~'), `${mode}: 행 안의 ~ '${l}'`);
      assert.ok(!rest.includes(G.unseen) || G.unseen === '*', `${mode}: 행 안의 확인 전 기호 '${l}'`);
    }
    assert.equal(rows.filter((l) => l[1] === G.stopped).length, 1, `${mode}: 멈춤 행 하나`);
    assert.match(s.table[0], new RegExp(`\\${G.stopped} 1 멈춤`));
    assert.match(s.table[0], new RegExp(`${G.working} 1 작업 중`));
    assert.match(s.table[0], new RegExp(`${G.sum} 7\\.0k tok`));
    for (const g of s.group) assert.ok(g.startsWith(`  ${G.group} `), g);
    for (const [u, t] of Object.entries(s.gauge)) assert.match(t, /[^!~]\d+%$/, `${mode} ${u}: ${t}`);
    assert.match(s.ctx, /ctx 92%$/);
  }
  assert.ok(!got.wide.table.join('\n').match(/[◆●○◐▾Σ▌▍★]/u), 'SAFE 화면에 기본 세트 기호가 남지 않는다');
  if (UPDATE || !existsSync(SNAP)) writeFileSync(SNAP, JSON.stringify(got, null, 2) + '\n');
  assert.deepEqual(got, JSON.parse(readFileSync(SNAP, 'utf8')));
});

// 세트 밖에 적어 둔 기호 글자 (화살표·상자·도형·딩뱃·점자·그리스 대문자). 파일마다 지금 있는 것만 허용한다.
// 새 기호가 필요하면 glyphs.mjs 세트에 키로 넣어 ASCII 대체를 갖게 한다.
const KNOWN = {
  'src/ui/glyphs.mjs': { chars: '─█░▃▁▂▄▅▆▇▕▏◆●◐○✓▌▍▲├└│✗◷⠿Σ▾', why: '기호 세트 자체' },
  'src/ui/theme.mjs': { chars: '╭╮╰╯─│┏┓┗┛━┃', why: '상자 테두리 EDGE (SAFE 는 glyphs.mjs)' },
  'src/ui/draw.mjs': { chars: '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏', why: '스피너 SPIN, 점자라 폭이 N' },
  'src/ui/chrome.mjs': { chars: '⠋◆●○◐✓▲↑↓←→', why: '범례 LEGEND_IDS (legendMark 로 세트 기호로 바뀜), 키 이름 화살표' },
  'src/ui/artifact-view.mjs': { chars: '→←↑↓✓✗', why: '키 이름 화살표, 아티팩트 결과 표시 (U5: 이번 범위 밖)' },
  'src/ui/detail.mjs': { chars: '▸❯↳→←', why: '상세 목록 고른 줄·지시·답 머리, 키 화살표 (U7: 이번 범위 밖)' },
  'src/ui/table.mjs': { chars: '→', why: '빈 화면 안내 글의 화살표' },
  'src/attention.mjs': { chars: '◆●', why: '창 제목 (2◆ 1●): 표와 같은 뜻' },
};
const SYMBOL = /[←-⇿─-◿✀-➿⠀-⣿Α-Ω]/gu;

test('소스: 세트 밖에 새 기호 글자를 적지 않는다 (KNOWN 만 허용)', () => {
  const files = [...readdirSync(`${ROOT}/src/ui`).filter((f) => f.endsWith('.mjs')).map((f) => `src/ui/${f}`), 'src/trace.mjs', 'src/attention.mjs'];
  for (const f of files) {
    const allowed = KNOWN[f]?.chars ?? '';
    readFileSync(`${ROOT}/${f}`, 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*\/\//.test(l)) return;
      const code = l.replace(/\s\/\/\s.*$/, '');
      for (const [c] of code.matchAll(SYMBOL)) assert.ok(allowed.includes(c), `${f}:${i + 1} '${c}': glyphs.mjs 세트에 키로 넣는다`);
    });
  }
});

test('게이지·trace 의 예전 두 뜻 기호를 소스에 다시 적지 않는다', () => {
  const draw = readFileSync(`${ROOT}/src/ui/draw.mjs`, 'utf8');
  assert.doesNotMatch(draw, /waitingBlink/);
  assert.doesNotMatch(readFileSync(`${ROOT}/src/trace.mjs`, 'utf8'), /traceRun/);
});
