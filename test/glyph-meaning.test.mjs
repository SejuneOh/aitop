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
import { gauge, SPIN } from '../src/ui/draw.mjs';
import { render } from '../src/ui.mjs';
import { setAmbiguous } from '../src/text.mjs';
import { NO_COLOR } from '../src/ui/theme.mjs';

afterEach(() => setAmbiguous('narrow'));

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SNAP = new URL('./glyph-screen.snapshot.json', import.meta.url);
const UPDATE = process.env.UPDATE_GLYPH_SNAPSHOT === '1';
const SPIN_0 = SPIN[0];

// 같은 글자를 여러 키가 써도 되는 경우. 늘리면 리뷰에서 보이도록 이유를 적는다.
const EXCEPTIONS = [
  { set: 'SAFE', char: '|', keys: ['tool', 'cursor', 'edge', 'memberPipe', 'member'], why: '셋 다 세로 막대 모양이고 자리(도구 줄·입력 줄·테두리)가 달라 헷갈리지 않는다' },
  { set: 'SAFE', char: '#', keys: ['pin', 'bar', 'edge', 'progress', 'week', 'heat'], why: '고정은 SESSION 칸, 막대는 CONTEXT 칸·진행 막대에만, 잔디 칸은 모니터 잔디 줄에만 선다' },
  { set: 'SAFE', char: '-', keys: ['event', 'rule', 'edge', 'member', 'memberLast', 'week'], why: '목록 점 - 는 줄 머리에만 서고, 가로줄·가지는 구조 글자다' },
  { set: 'SAFE', char: '.', keys: ['ended', 'bar', 'progress', 'week', 'heat'], why: 'NO_COLOR 막대의 빈칸 . 은 CONTEXT 칸에만, 잔디 빈 칸 . 은 모니터 잔디 줄에만 선다' },
  { set: 'SAFE', char: '*', keys: ['unseen', 'week', 'heat'], why: '확인 전 * 는 상태 칸과 헤더 `* N 확인 전` 에 서고, 같은 헤더 줄의 7일 막대에도 높이 글자 * 가 선다. 막대는 여러 글자가 이어진 덩어리라 수와 이름이 붙는 홀로 선 * 와 모양으로 갈린다' },
  // 색이 없을 때만 모니터 잔디(#448)의 빈 칸이 · 다. 잔디 줄은 24칸이 · 로 이어진 덩어리라 상태 칸에 홀로 선 종료 · 와 갈린다.
  { set: 'NORMAL', char: '·', keys: ['ended', 'heat'], when: NO_COLOR, why: '종료 · 는 상태 칸에만, 잔디 빈 칸 · 는 모니터 잔디 줄에만 선다' },
  // 색이 있을 때만 진행 막대가 ▕█░▏ 이다. NO_COLOR 에서는 [#.] 라 겹치지 않는다.
  { set: 'NORMAL', char: '▏', keys: ['cursor', 'progress'], when: !NO_COLOR, why: '입력 커서와 집계 진행 막대의 오른쪽 끝, 둘 다 세로 막대 모양이고 같은 화면에 서지 않는다' },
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
    for (const e of EXCEPTIONS.filter((x) => x.set === name && x.when !== false)) assert.ok(used.has(e), `${name}: 쓰이지 않는 예외 '${e.char}'`);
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

// 자식 프로세스로 NO_COLOR 화면을 그린다. 사용자 환경(AITOP_*, COLORFGBG, LANG 등)이 끼지 않게 환경 변수를 좁혀 넘긴다.
const screen = (ambiguous) => {
  const keep = ['PATH', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR'];
  const env = { ...Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]])), NO_COLOR: '1', AITOP_AMBIGUOUS: ambiguous, AITOP_LANG: 'ko', LANG: 'C', TZ: 'UTC' };
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./glyph-screen.fixture.mjs', import.meta.url))], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

// 스냅숏은 기호 자리(상태 칸, 헤더 수, 고정·비용 상위·컨텍스트, 경과 시간, 묶음 머리)만 담는다. 표 배치가 바뀌어도 기호가 같으면 통과한다.
test('NO_COLOR·ASCII 스냅숏: 상태 기호는 상태 칸과 헤더 수 자리에만, 게이지·ctx 에는 숫자만', () => {
  const got = { narrow: screen('narrow'), wide: screen('wide') };
  for (const [mode, s] of Object.entries(got)) {
    const G = glyphSets()[mode === 'wide' ? 'SAFE' : 'NORMAL'];
    // 상태 칸(행의 앞 두 칸) 밖에는 ! (멈춤) 도 ~ 도 없다.
    assert.deepEqual(s.stray, [], `${mode}: 상태 칸 밖의 ! ~`);
    assert.deepEqual(Object.values(s.rows).map((r) => r.status), [G.waiting, G.unseen, SPIN_0, G.idle, G.stopped, G.live, G.ended], mode);
    assert.equal(s.rows.idle.pin, G.pin);
    assert.deepEqual([s.rows.busy.hot, s.rows.stop.hot], [G.hot, G.hot]);
    for (const r of Object.values(s.rows)) assert.match(r.ctx, /^\d+%$/, `${mode}: 컨텍스트 칸에 단계 기호 없음`);
    assert.deepEqual(s.header, [`${G.waiting} 1 응답 대기`, `${G.stopped} 1 멈춤`, `${G.working} 1 작업 중`, `${G.unseen} 1 확인 전`, `${G.idle} 2 지시 대기`, `${G.sum} 7.0k tok`]);
    assert.deepEqual(s.elapsed, [`${G.elapsed}3m12s`]);
    assert.ok(s.group.length && s.group.every((g) => g === G.group), mode);
    for (const [u, t] of Object.entries(s.gauge)) assert.match(t, /[^!~]\d+%$/, `${mode} ${u}: ${t}`);
    assert.equal(s.ctx, 'ctx 92%');
  }
  if (UPDATE || !existsSync(SNAP)) writeFileSync(SNAP, JSON.stringify(got, null, 2) + '\n');
  assert.deepEqual(got, JSON.parse(readFileSync(SNAP, 'utf8')));
});

// 세트 밖에 적어 둔 기호 글자 (그리스 대문자·화살표·기술 기호·상자·도형·기타 기호·딩뱃·점자). 파일마다 지금 있는 것만 허용한다.
// 새 기호가 필요하면 glyphs.mjs 세트에 키로 넣어 ASCII 대체를 갖게 한다.
const KNOWN = {
  'src/ui/glyphs.mjs': { chars: '─█░▒▓■▃▁▂▄▅▆▇▕▏◆●◐○✓▌▍▲├└│✗★◷⠿Σ▾', why: '기호 세트 자체' },
  'src/ui/theme.mjs': { chars: '╭╮╰╯─│┏┓┗┛━┃', why: '상자 테두리 EDGE (SAFE 는 glyphs.mjs)' },
  'src/ui/draw.mjs': { chars: '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏', why: '스피너 SPIN, 점자라 폭이 N' },
  'src/ui/chrome.mjs': { chars: '⠋◆●○◐★✓▲↑↓←→⏎', why: '범례 LEGEND_IDS (legendMark 로 세트 기호로 바뀜), 키 이름 화살표·⏎' },
  'src/ui/artifact-view.mjs': { chars: '→←↑↓✓✗☆★', why: '키 이름 화살표, 아티팩트 결과 표시(U5: 이번 범위 밖), HTML 이름 붙은 문자(&check; &starf; 등) 풀이 표' },
  'src/ui/detail.mjs': { chars: '▸❯↳→←', why: '상세 목록 고른 줄·지시·답 머리, 키 화살표 (U7: 이번 범위 밖)' },
  'src/ui/table.mjs': { chars: '→', why: '빈 화면 안내 글의 화살표' },
  'src/ui/tabs.mjs': { chars: '↑↓⏎', why: '메뉴 탭 키 바의 키 이름 화살표·⏎ (#489, chrome.mjs 와 같다)' },
  'src/ui/monitor.mjs': { chars: '↑↓', why: '모니터 네트워크 받기·보내기 화살표 (#441, 폭은 text.mjs width 가 센다)' },
  'src/attention.mjs': { chars: '◆●', why: '창 제목 (2◆ 1●): 표와 같은 뜻' },
  'src/sources/common.mjs': { chars: '▸', why: '서브에이전트 호출 글 머리 (U7: 이번 범위 밖)' },
};
const SYMBOL = /[Α-Ω←-⇿⌀-⏿─-◿☀-⛿✀-➿⠀-⣿]/gu;

test('소스: 세트 밖에 새 기호 글자를 적지 않는다 (KNOWN 만 허용)', () => {
  const dir = (d) => readdirSync(`${ROOT}/${d}`).filter((f) => f.endsWith('.mjs')).map((f) => `${d}/${f}`);
  const files = [...dir('src/ui'), ...dir('src/sources'), 'src/trace.mjs', 'src/attention.mjs', 'src/line.mjs'];
  // 허용 목록이 쓰이지 않게 되면(파일이 없어지거나 기호가 빠지면) 지운다.
  for (const f of Object.keys(KNOWN)) assert.ok(files.includes(f), `KNOWN 의 ${f} 가 검사 대상에 없다`);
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
