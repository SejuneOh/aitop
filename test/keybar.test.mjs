// 키 줄·도움말 정리 (#375): 표 키 줄의 고정 순서와 우선순위, d s g 칩, ? 키 이름, 상세 깊이의 ⏎·Tab 조건.
// 스냅숏을 다시 만들려면 UPDATE_KEYBAR_SNAPSHOT=1 로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setLang } from '../src/i18n.mjs';
import { footer, hintBar } from '../src/ui/chrome.mjs';
import { render } from '../src/ui.mjs';
import { BAR, VIEWS, firstRunKeys, keysBrief } from '../src/help.mjs';
import { width } from '../src/text.mjs';

const UPDATE = process.env.UPDATE_KEYBAR_SNAPSHOT === '1';
const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const sel = { id: 's', tool: 'claude', cwd: '/w', name: 'x', files: [{ path: '/w/a' }], artifacts: [{ id: 'a1' }] };
const base = { data: { sessions: [sel] }, showDetail: false, pins: [] };
const bar = (v, W, s = sel) => strip(footer({ ...base, ...v }, W, 1, s)).trimEnd();
// 키 줄에 보이는 칩의 키 글자 (BAR 의 key 와 같은 글자).
const keysOf = (line) => BAR.map((c) => c.key).filter((k) => new RegExp(`(^|\\s)${k.replace(/[?/]/g, '\\$&')}\\s{2}\\S`).test(line));

const STATES = {
  기본: {},
  미리보기: { preview: true },
  정렬묶기: { sort: 'cost', group: 'project' },
  상세열림: { showDetail: true },
  최소배치: { detailToggle: false },
};

test('스냅숏: 80·100·140칸 × ko·en × 상태별 표 키 줄', () => {
  const got = {};
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    for (const [tag, v] of Object.entries(STATES)) for (const W of [80, 100, 140]) got[`${lang} ${tag} ${W}`] = bar(v, W);
  }
  setLang('ko');
  const file = new URL('./keybar.snapshot.json', import.meta.url);
  if (UPDATE) writeFileSync(file, JSON.stringify(got, null, 1) + '\n');
  assert.ok(existsSync(file), '스냅숏 파일이 없다 (UPDATE_KEYBAR_SNAPSHOT=1 로 만든다)');
  assert.deepEqual(got, JSON.parse(readFileSync(file, 'utf8')));
});

test('80x24 실제 화면 키 줄에 d s g ? 가 있다 (ko·en, 기본 상태)', () => {
  const at = Date.now();
  const s = { ...sel, status: 'idle', live: true, phase: { kind: 'idle' }, updatedAt: at, tokens: { total: 1000 }, context: {}, members: [], events: [], turns: [] };
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    const foot = strip(render({ data: { sessions: [s], usage: null, errors: [], at }, selectedId: 's', showDetail: 'auto', frame: 0, pins: [] }, 80, 24).at(-1));
    for (const k of ['d', 's', 'g', '?', 'q']) assert.ok(keysOf(foot).includes(k), `${lang} ${k}: ${foot}`);
  }
  setLang('ko');
});

test('불변식: 40~200칸 어디서나 BAR 순서, 우선순위가 높은 칩이 숨으면 낮은 칩도 숨음, ? q 는 늘, 폭 안', () => {
  const order = BAR.map((c) => c.key);
  const prio = Object.fromEntries(BAR.map((c) => [c.key, c.prio]));
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    for (const v of Object.values(STATES))
      for (let W = 40; W <= 200; W++) {
        const line = bar(v, W);
        const tag = `${lang} ${W} ${JSON.stringify(v)}: ${line}`;
        assert.ok(width(line) <= W, tag);
        const shown = keysOf(line);
        assert.deepEqual(shown, [...shown].sort((a, b) => order.indexOf(a) - order.indexOf(b)), tag);
        assert.ok(shown.includes('?') && shown.includes('q'), tag);
        // 보일 수 있는 칩 (가장 넓은 폭에서 보이는 것) 중 숨은 칩보다 빠지는 순서가 늦은(prio 가 작은) 칩은 숨지 않는다.
        const all = keysOf(bar(v, 400));
        const hidden = all.filter((k) => !shown.includes(k));
        for (const h of hidden) for (const k of shown) if (prio[k] > prio[h]) assert.fail(`${k}(${prio[k]}) 가 ${h}(${prio[h]}) 보다 먼저 빠져야 한다: ${tag}`);
      }
  }
  setLang('ko');
});

test('prio 가 없는 키 줄은 예전처럼 오른쪽부터 뺀다 (파일 목록·diff 키 줄 회귀 방지)', () => {
  const items = [{ k: 'a', t: '하나' }, { k: 'b', t: '둘' }, { k: 'c', t: '셋' }, { k: 'Esc', t: '뒤로', keep: true }];
  // 칩 폭: a 11, b 9, c 9, Esc 13, 앞 공백 1.
  assert.match(strip(hintBar(items, 43)), /a\s+하나\s+b\s+둘\s+c\s+셋\s+Esc/);
  assert.match(strip(hintBar(items, 42)), /a\s+하나\s+b\s+둘\s+Esc/);
  assert.match(strip(hintBar(items, 33)), /a\s+하나\s+Esc/);
});

test('140칸 ko 표 키 줄: ⏎ 상세는 ↑↓ 다음 제자리, ⊘ 읽기전용도 보인다 (#374 리뷰)', () => {
  setLang('ko');
  const line = bar({ showDetail: true }, 140, { ...sel, artifacts: [] });
  assert.match(line, /↑↓\s+선택\s+⏎\s+상세\s+n\s+다음/);
  assert.match(line, /⊘ 읽기전용$/);
});

test('상세(깊이 1): ⏎ 는 고친 파일이나 아티팩트가 있을 때만, [ ] 는 다른 구획도 있을 때만 (#489 전에는 Tab)', () => {
  setLang('ko');
  const d = (s) => bar({ focus: 'detail' }, 140, s);
  const none = { ...sel, files: [], artifacts: [] };
  assert.doesNotMatch(d(none), /⏎|\[ \]|Tab/);
  assert.match(d({ ...sel, artifacts: [] }), /⏎\s+목록/);
  assert.doesNotMatch(d({ ...sel, artifacts: [] }), /\[ \]/);
  assert.match(d({ ...sel, files: [] }), /⏎\s+목록/);
  assert.doesNotMatch(d({ ...sel, files: [] }), /\[ \]/);
  assert.match(d(sel), /⏎\s+목록\s+\[ \]\s+구획/);
  assert.doesNotMatch(d(sel), /Tab/);
});

test('도움말 상세 화면에 PgUp/PgDn·Home/End·p 가 있다 (#374 리뷰)', () => {
  const keys = VIEWS.detail.keys.map((e) => e[0]);
  for (const k of ['PgUp PgDn', 'Home End', 'p']) assert.ok(keys.includes(k), k);
});

test('--help 요약 키 줄은 키 줄에서 늘 남기는 칩(우선순위 0~2)만 같은 순서로', () => {
  assert.equal(keysBrief('ko'), '/ 검색 · ⏎ 상세 · s 정렬 · g 묶기 · d 칸 · ? 키 목록 · q 끝');
  assert.equal(keysBrief('en'), '/ search · ⏎ detail · s sort · g group · d panel · ? keys · q quit');
});

test('첫 실행 토스트·알림 칩·검색어가 겹쳐도 40~200칸에서 폭을 넘지 않고 ? q 칩이 온전하다 (최소 배치 제외)', () => {
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    const firstRun = { key: 'foot.firstRun', until: Date.now() + 60_000, vars: { keys: firstRunKeys(lang) } };
    const states = [{ toast: firstRun }, { toast: firstRun, notify: false }, { toast: firstRun, filter: 'abc' }, { toast: firstRun, filter: 'abc', notify: true, sort: 'cost', group: 'project' }, { filter: 'abc', notify: false }, { toast: firstRun, preview: true }];
    const q = new RegExp(`q\\s{2}${lang === 'ko' ? '끝' : 'quit'}(\\s|$)`);
    for (const v of states)
      for (let W = 40; W <= 200; W++) {
        const line = bar(v, W);
        const tag = `${lang} ${W} ${JSON.stringify({ ...v, toast: Boolean(v.toast) })}: ${line}`;
        assert.ok(width(line) <= W, tag);
        assert.match(line, q, tag);
        assert.match(line, /\?\s{2}\S/, tag);
      }
  }
  setLang('ko');
});
