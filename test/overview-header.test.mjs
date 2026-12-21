// Overview 머리줄 경로와 섹션 탭 줄 (#474): 폭 120·80·50, ko·en, NO_COLOR. 메뉴 탭 줄(sectionTabs)은 #489 부터 5개 탭이다.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { MENU, SECTIONS, costSegs, countSegs, crumbSegs, crumbs, pathHeader, sectionTabs, stateCounts } from '../src/ui/overview/header.mjs';
import { ROOT, push, routeOf } from '../src/ui/route.mjs';
import { setLang } from '../src/i18n.mjs';
import { width } from '../src/text.mjs';
import { PALETTE } from '../src/ui/theme.mjs';
import { BRAND } from '../src/brand.mjs';

afterEach(() => setLang('ko'));

const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
// 로고는 AITOP_ICONS 에 따라 바뀌므로 글을 견줄 때는 LOGO 로 바꿔 본다 (폭은 바꾸기 전에 센다).
const logo = (s) => s.replace(BRAND.logo, 'LOGO');
const AT = new Date(2026, 11, 18, 15, 8, 30).getTime();
const SESSIONS = [
  { id: 'a', name: 'fix-login', live: true, status: 'waiting' },
  { id: 'b', name: 'docs-cleanup', live: true, status: 'busy' },
  { id: 'c', name: 'release-notes', live: true, status: 'shell' },
  { id: 'd', name: 'hq', live: true, status: 'idle', phase: { kind: 'idle' } },
  { id: 'e', name: 'review', live: true, status: 'idle', unseen: true, phase: { kind: 'unseen' } },
  { id: 'f', name: 'old', live: false, status: 'ended' },
];
const DATA = { sessions: SESSIONS, at: AT, usage: { today: { cost: 117.2, costNoCache: 20.5 }, week: { cost: 1589, costNoCache: 300 } } };
const DASH = [ROOT];
const SESSION = push(push([ROOT], { name: 'section', section: 'progress' }), { name: 'session', id: 'a' });

test('crumbs: 대시보드만 있으면 Overview › 대시보드, 섹션·세션이 쌓이면 그 이름', () => {
  assert.deepEqual(crumbs(DASH).map((c) => c.long), ['Overview', '대시보드']);
  assert.deepEqual(crumbs([]).map((c) => c.long), ['Overview', '대시보드']);
  const names = { a: 'fix-login' };
  assert.deepEqual(crumbs(SESSION, { nameOf: (id) => names[id] }).map((c) => c.long), ['Overview', '진행 상황', 'fix-login']);
  // 이름을 모르면 id 를 쓴다. 도움말 덮개는 경로에 넣지 않는다.
  assert.deepEqual(crumbs(push(SESSION, { name: 'help' })).map((c) => c.long), ['Overview', '진행 상황', 'a']);
  // 지금 스택(routeOf)의 상세·변경 파일도 이름이 붙는다.
  const now = routeOf({ focus: 'files', selectedId: 'a' });
  assert.deepEqual(crumbs(now, { nameOf: (id) => names[id] }).map((c) => c.long), ['Overview', 'fix-login', '변경 파일 목록']);
  setLang('en');
  assert.deepEqual(crumbs(SESSION, { nameOf: (id) => names[id] }).map((c) => c.long), ['Overview', 'Progress', 'fix-login']);
  assert.deepEqual(crumbs(DASH).map((c) => c.long), ['Overview', 'Dashboard']);
});

test('crumbSegs: 마지막 칸만 굵고 앞 칸은 흐린 색, 줄이면 앞 칸을 짧게 또는 … 로', () => {
  const list = crumbs(SESSION, { nameOf: () => 'fix-login' });
  const segs = crumbSegs(list);
  assert.equal(segs.map((x) => x.t).join(''), 'Overview › 진행 상황 › fix-login');
  const last = segs.at(-1);
  assert.equal(last.bold, true);
  assert.equal(last.fg, PALETTE.text);
  for (const x of segs.slice(0, -1)) {
    assert.ok(!x.bold);
    assert.equal(x.fg, PALETTE.subtle);
  }
  assert.equal(crumbSegs(list, 'short').map((x) => x.t).join(''), 'Overview › 진행 › fix-login');
  assert.equal(crumbSegs(list, 'tail').map((x) => x.t).join(''), '… › fix-login');
});

test('stateCounts·countSegs: 살아 있는 세션만, 0 인 상태는 빼고, 긴 말과 짧은 꼴', () => {
  const c = stateCounts(SESSIONS);
  // 확인 전(unseen)은 쉼에 넣는다. 끝난 세션은 세지 않는다.
  assert.deepEqual(c, { waiting: 1, stopped: 0, working: 2, idle: 2 });
  assert.equal(countSegs(c).map((x) => x.t).join(''), '◆ 1 응답  ⠿ 2 작업 중  ○ 2 쉼');
  assert.equal(countSegs(c, 'short').map((x) => x.t).join(''), '◆1 ⠿2 ○2');
  assert.deepEqual(countSegs(c, 'none'), []);
  assert.equal(countSegs({ waiting: 0, stopped: 1, working: 0, idle: 0 }).map((x) => x.t).join(''), '! 1 멈춤');
  setLang('en');
  assert.equal(countSegs(c).map((x) => x.t).join(''), '◆ 1 wait  ⠿ 2 working  ○ 2 idle');
});

test('costSegs: 기준 · 오늘 · 7일 · 시각, 캐시 제외 기준, 집계 중', () => {
  const s = (...a) => costSegs(...a).map((x) => x.t).join('');
  assert.equal(s(DATA), 'API 환산 · 오늘 $117 · 7일 $1,589 · 15:08');
  assert.equal(s(DATA, 'net'), '캐시 제외 · 오늘 $20.50 · 7일 $300 · 15:08');
  assert.equal(s(DATA, 'api', 'week'), '오늘 $117 · 7일 $1,589 · 15:08');
  assert.equal(s(DATA, 'api', 'today'), '오늘 $117 · 15:08');
  assert.equal(s(DATA, 'api', 'cost'), '오늘 $117');
  assert.equal(s(DATA, 'api', 'none'), '');
  const loading = { ...DATA, usage: { loading: 0.3 } };
  assert.equal(s(loading), '집계 중 · 15:08');
  assert.equal(s(loading, 'api', 'today'), '15:08');
  assert.equal(s({ at: AT }), '15:08');
  setLang('en');
  assert.equal(s(DATA), 'API cost · today $117 · 7d $1,589 · 15:08');
});

// 폭마다 기대하는 머리줄 (색 뺀 글). 줄은 늘 정확히 W 칸이다.
const HEADER = {
  ko: {
    120: [/^ LOGO  Overview › 진행 상황 › fix-login {3}◆ 1 응답 {2}⠿ 2 작업 중 {2}○ 2 쉼 +API 환산 · 오늘 \$117 · 7일 \$1,589 · 15:08 $/, /^ LOGO  Overview › 대시보드 {3}◆ 1 응답/],
    80: [/^ LOGO  Overview › 진행 › fix-login {3}◆1 ⠿2 ○2 +오늘 \$117 · 7일 \$1,589 · 15:08 $/, /^ LOGO  Overview › 대시보드 {3}◆1 ⠿2 ○2 +오늘 \$117 · 7일 \$1,589 · 15:08 $/],
    50: [/^ LOGO  … › fix-login {3}◆1 ⠿2 ○2 +오늘 \$117(?: · 15:08)? $/, /^ LOGO  … › 대시보드 {3}◆1 ⠿2 ○2 +오늘 \$117(?: · 15:08)? $/],
  },
  en: {
    120: [/^ LOGO  Overview › Progress › fix-login {3}◆ 1 wait {2}⠿ 2 working {2}○ 2 idle +API cost · today \$117 · 7d \$1,589 · 15:08 $/, /^ LOGO  Overview › Dashboard {3}◆ 1 wait/],
    80: [/^ LOGO  Overview › Progress › fix-login {3}◆1 ⠿2 ○2 +today \$117 · 15:08 $/, /^ LOGO  Overview › Dashboard {3}◆1 ⠿2 ○2 +today \$117 · 7d \$1,589 · 15:08 $/],
    50: [/^ LOGO  … › fix-login {3}◆1 ⠿2 ○2 +today \$117 $/, /^ LOGO  … › Dashboard {3}◆1 ⠿2 ○2 +today \$117 $/],
  },
};

for (const lang of ['ko', 'en']) {
  for (const W of [120, 80, 50]) {
    test(`pathHeader ${lang} 폭 ${W}: 경로·상태 수·비용 칩, 정확히 W 칸`, () => {
      setLang(lang);
      const [deep, dash] = HEADER[lang][W];
      const a = plain(pathHeader({ data: DATA }, W, SESSION));
      const b = plain(pathHeader({ data: DATA }, W, DASH));
      assert.equal(width(a), W, a);
      assert.equal(width(b), W, b);
      assert.match(logo(a), deep);
      assert.match(logo(b), dash);
    });
    test(`sectionTabs ${lang} 폭 ${W}: 지금 탭만 [ ] 로 감싸고 넘치지 않는다`, () => {
      setLang(lang);
      for (const cur of MENU) {
        const s = plain(sectionTabs(W, cur));
        assert.equal(width(s), W, s);
        assert.equal((s.match(/\[/g) ?? []).length, 1, s);
        assert.match(s, new RegExp(`\\[${MENU.indexOf(cur) + 1} `));
      }
    });
  }
}

test('sectionTabs: 메뉴 탭 5개 (#489), 폭별 꼴과 오른쪽 글, 번호로 고르기, 지금 탭 없음', () => {
  const s = (...a) => plain(sectionTabs(...a)).trimEnd();
  assert.deepEqual(MENU, ['sessions', ...SECTIONS]);
  assert.equal(s(120, 'sessions'), ' [1 세션]  2 진행 상황  3 비용  4 리소스  5 한도');
  assert.equal(s(80, 'cost'), ' 1 세션  2 진행 상황  [3 비용]  4 리소스  5 한도');
  assert.equal(s(44, 'progress'), ' 1 세션  [2 진행]  3 비용  4 리소스  5 한도');
  assert.equal(s(42, 'progress'), ' 1 [2 진행] 3 4 5');
  assert.equal(s(30, 'resources'), ' 1 2 3 [4 리소스] 5');
  assert.equal(s(20, 4), ' 1 2 3 4 [5 한도]');
  assert.equal(s(12, 'progress'), ' [2 진행]');
  assert.equal(s(120, null), ' 1 세션  2 진행 상황  3 비용  4 리소스  5 한도');
  // 오른쪽 글은 문자열이나 조각 배열이고, 들어갈 때만 붙는다.
  assert.match(s(120, 'progress', '세션 6'), / {2,}세션 6$/);
  assert.match(s(120, 'progress', [{ t: '세션 6' }, { t: ' · 끝남 1' }]), / {2,}세션 6 · 끝남 1$/);
  assert.doesNotMatch(s(56, 'progress', '세션 6'), /세션 6/);
  // 지금 탭은 길잡이 색·굵게, 나머지는 흐린 색.
  const raw = sectionTabs(120, 'cost');
  assert.match(raw, /\x1b\[1m[^\x1b]*\x1b\[38;2;[\d;]+m\[3 비용\]/);
  setLang('en');
  assert.equal(s(60, 'limits'), ' 1 Sessions  2 Progress  3 Cost  4 Resources  [5 Limits]');
  assert.equal(s(50, 'limits'), ' 1 Sessions  2 Progress  3 Cost  4 Res  [5 Limits]');
});

test('pathHeader: 상태가 모두 0 이고 장부가 없으면 경로와 시각만, 아주 좁아도 W 칸', () => {
  const data = { sessions: [], at: AT };
  const a = plain(pathHeader({ data }, 80, DASH));
  assert.match(logo(a), /^ LOGO  Overview › 대시보드 +15:08 $/);
  for (const W of [30, 20, 10]) assert.equal(width(plain(pathHeader({ data: DATA }, W, SESSION))), W);
  // 캐시 제외 기준이면 기준 칩이 바뀐다.
  assert.match(plain(pathHeader({ data: DATA, costMode: 'net' }, 120, SESSION)), /캐시 제외 · 오늘 \$20\.50/);
});

test('NO_COLOR: 이스케이프 없이 그리고, 지금 탭은 [ ] 로 갈린다 (ko·en, 120·80·50)', () => {
  const mod = pathToFileURL(fileURLToPath(new URL('../src/ui/overview/header.mjs', import.meta.url))).href;
  const i18n = pathToFileURL(fileURLToPath(new URL('../src/i18n.mjs', import.meta.url))).href;
  const code = `
    const h = await import(process.argv[1]);
    const { setLang } = await import(process.argv[2]);
    const data = ${JSON.stringify(DATA)};
    const stack = ${JSON.stringify(SESSION)};
    const out = [];
    for (const lang of ['ko', 'en']) { setLang(lang); for (const W of [120, 80, 50]) out.push(h.pathHeader({ data }, W, stack), h.sectionTabs(W, 'cost')); }
    console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, mod, i18n], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = JSON.parse(r.stdout);
  assert.equal(lines.length, 12);
  const Ws = [120, 80, 50, 120, 80, 50];
  lines.forEach((l, i) => {
    assert.doesNotMatch(l, /\x1b/, l);
    assert.equal(width(l), Ws[i >> 1], l);
  });
  assert.match(logo(lines[0]), /^ LOGO  Overview › 진행 상황 › fix-login {3}◆ 1 응답/);
  assert.match(lines[1], /\[3 비용\]/);
  assert.match(lines[11], /\[3 Cost\]/);
});
