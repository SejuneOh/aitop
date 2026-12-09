// 넓음 배치 (#391): W≥WIDE_W(표 열이 모두 제 폭에 닿고 상세 하한이 남는 폭) 이고 H≥30 이면 상세를 표 오른쪽 칸에 둔다.
// 판정 경계, 창 크기에 따른 전환, d 배치별 기억, 대기·멈춤 행 밀림 방지, 오류 줄, 표 열 단조, WIDE_W·WIDE_W+40 ko·en 스냅숏.
// 스냅숏을 다시 만들려면 UPDATE_WIDE_SNAPSHOT=1 로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { at, session } from './detail-fixture.mjs';
import { setLang } from '../src/i18n.mjs';
import { render, pipeLines } from '../src/ui.mjs';
import { setNow } from '../src/ui/draw.mjs';
import { _setLinks } from '../src/ui/theme.mjs';
import { setAmbiguous, width } from '../src/text.mjs';
import { STATUS_FULL, TABLE_FULL, WIDE_W, layoutOf, viewDetailOpen, wideSplit } from '../src/ui/layout.mjs';
import { KEY, onKey } from '../src/keys.mjs';

// 넓음 경계 폭 (지금 표 열 규칙으로 230).
const W0 = WIDE_W;
const SNAP = new URL('./wide-layout.snapshot.json', import.meta.url);
const UPDATE = process.env.UPDATE_WIDE_SNAPSHOT === '1';
// Windows 는 경로를 \ 로 이어 붙이고 보인다. 스냅숏은 / 로 적었다.
const px = (l) => (process.platform === 'win32' ? l.replace(/\\/g, '/') : l);
const strip = (l) => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '');

setAmbiguous('narrow');
_setLinks(false);
// 그릴 때 시계를 다시 읽으므로 지금 시각을 고정한다.
Date.now = () => at;
setNow(at);

const min = (m) => at - m * 60_000;
const base = session();
const sess = (id, extra = {}) => ({ ...base, id, name: id, files: [], events: [], turns: [], members: [], artifacts: [], ...extra });
const ctx = (used) => ({ used, window: 1000 });
const members = [
  { id: 'm1', name: 'Explore', task: '코드 찾기', model: 'claude-haiku-5-5', status: 'busy', started: true, phase: { kind: 'think' }, tokens: 1200, cost: 0.01, startedAt: at - 192_000, lastActivityAt: at - 10_000 },
  { id: 'm3', name: 'Review', task: '검토', model: 'claude-haiku-5-5', status: 'done', started: true, phase: { kind: 'done' }, tokens: 500, cost: 0.002, startedAt: at - 300_000, lastActivityAt: at - 100_000 },
];
const artifacts = [
  { id: 'a1', title: '보고서', url: 'https://claude.ai/artifact/abc307', from: 1, to: 2, at: min(3), audience: 'public', edits: true },
  { id: 'a2', title: '팀 문서', url: 'https://claude.ai/artifact/def308', from: 1, to: 1, at: min(2), audience: 'org', edits: false },
];
// 시간당 토큰: 24시간 동안 여섯 시간마다 같은 모양.
const hour = Math.floor(at / 3600_000) * 3600_000;
const activity = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [hour - i * 3600_000, [400e3, 90e3, 0, 40e3, 120e3, 0][i % 6]]));
const TOOL_ID = '7f3c2a10-4b5e-4c6d-9e8f-0a1b2c3d4e5f';
const sessions = [
  sess('wait', { status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, waitDetail: 'rm -rf build', context: ctx(590), cost: 1, project: 'aitop' }),
  sess('tool', { id: TOOL_ID, activity, status: 'busy', phase: { kind: 'tool', args: { what: 'Bash' } }, toolStartedAt: at - 11 * 60_000, context: ctx(840), cost: 30, files: base.files, events: base.events, turns: base.turns, artifacts, project: 'aitop' }),
  sess('team', { status: 'busy', phase: { kind: 'team', args: { n: 2 } }, context: ctx(850), cost: 5, members, project: 'auto-uploader' }),
  sess('think', { status: 'busy', phase: { kind: 'think' }, context: ctx(100), cost: 0.3, project: 'aitop' }),
  sess('idle', { status: 'idle', phase: { kind: 'idle' }, context: ctx(200), cost: 3, project: 'notes' }),
  sess('stop', { status: 'idle', phase: { kind: 'stopped', msg: 'stopApi' }, context: ctx(1000), cost: 40, project: 'aitop' }),
  sess('live', { tool: 'gemini', model: 'gemini-3-pro', status: 'live', phase: { kind: 'idle' }, context: ctx(100), cost: 0.5, project: 'site' }),
  sess('cdx', { tool: 'codex', model: 'gpt-5.1-codex', status: 'idle', phase: { kind: 'idle' }, context: ctx(300), cost: 0.2, costNoCache: 0.1, project: 'api' }),
];
const usage = { today: { cost: 8.5, costNoCache: 4.1, tokens: 1e6 }, week: { cost: 50, costNoCache: 20, tokens: 1e7 }, lastHour: { cost: 3, costNoCache: 1 }, lastHourBins: [0.2, 0.3, 0.4, 0.5, 0.6, 1].map((c) => ({ cost: c, costNoCache: c / 2 })), days7: [1, 2, 0, 4, 5, 6, 7].map((c) => ({ cost: c, costNoCache: c / 2 })) };
const view = (extra = {}) => ({ data: { sessions, usage, errors: [], at, tools: { tools: {} } }, selectedId: TOOL_ID, showDetail: 'auto', detailBy: { narrow: null, normal: null, wide: null }, frame: 0, tab: 'now', filter: '', pins: [], ...extra });
const draw = (v, W, H, lang = 'ko') => {
  setLang(lang);
  try {
    return render(v, W, H).map(strip).map(px);
  } finally {
    setLang('ko');
  }
};
// 두 상자가 나란히 있는 줄: 왼쪽 상자 오른쪽 테두리 + 빈 칸 + 오른쪽 상자 왼쪽 테두리.
const SIDE = /[│╮╯] [│╭╰]/;
const split = (lines) => lines.slice(2, -1).some((l) => SIDE.test(l));

test('넓음 판정: WIDE_W-1↔WIDE_W 칸, 29↔30 줄 경계. 160칸은 보통', () => {
  assert.equal(W0, TABLE_FULL + 4 + 1 + 60);
  assert.equal(layoutOf(W0 - 1, 40), 'normal');
  assert.equal(layoutOf(W0, 40), 'wide');
  assert.equal(layoutOf(W0, 29), 'narrow');
  assert.equal(layoutOf(W0, 30), 'wide');
  assert.equal(layoutOf(160, 40), 'normal');
  assert.equal(split(draw(view(), 160, 40)), false, '160 은 상세가 표 아래');
  assert.equal(split(draw(view(), W0 - 1, 40)), false, 'WIDE_W-1 은 상세가 표 아래');
  assert.equal(split(draw(view(), W0, 40)), true, 'WIDE_W 는 상세가 표 오른쪽');
  assert.equal(split(draw(view(), W0, 29)), false, 'WIDE_Wx29 는 좁음 (상세 접힘)');
  assert.equal(split(draw(view(), W0, 30)), true);
});

test('넓음 폭 규칙: 표 LW 는 TABLE_FULL+4 를 먼저, 상세 RW 는 나머지(60~90)', () => {
  for (const [W, l, r] of [[W0, TABLE_FULL + 4, 60], [W0 + 15, TABLE_FULL + 4, 75], [W0 + 30, TABLE_FULL + 4, 90], [W0 + 50, TABLE_FULL + 24, 90]]) {
    assert.deepEqual(wideSplit(W), { left: l, right: r }, `W=${W}`);
    const lines = draw(view(), W, 40);
    const top = lines[2];
    // 표 상자 위 테두리 끝(╮)이 LW 번째 칸, 그다음 빈 칸, 상세 상자 위 테두리가 그 뒤 RW 칸.
    assert.equal(width(top.slice(0, top.indexOf('╮') + 1)), l, `W=${W} 표 상자 폭`);
    assert.equal(width(top), W, `W=${W} 줄 폭`);
  }
});

test('넓음 화면은 모든 줄이 화면 폭이고, 두 상자 아래 테두리가 키 줄 바로 위에 맞는다', () => {
  for (const [W, H] of [[W0, 30], [W0, 40], [W0 + 40, 50], [W0 + 70, 60]]) {
    for (const lang of ['ko', 'en']) {
      const lines = draw(view(), W, H, lang);
      assert.equal(lines.length, H);
      for (const l of lines) assert.equal(width(l), W, `${W}x${H} ${lang}: ${l}`);
      assert.match(lines.at(-2), /^╰─+╯ ╰─+╯$/, `${W}x${H} ${lang}`);
      assert.match(lines[2], /^╭─ .*╮ ╭─ .*╮$/);
    }
  }
});

test('창 크기가 바뀌면 다음 그리기에서 배치가 바뀌고, d 는 넓음에만 기억된다', () => {
  const v = view({ cols: W0, rows: 40 });
  const act = { notice() {}, quit() {}, refresh() {}, move() {}, next() {} };
  assert.equal(viewDetailOpen(v), true, '넓음 기본은 열림');
  assert.equal(split(draw(v, W0, 40)), true);
  onKey(v, 'd', act);
  assert.deepEqual(v.detailBy, { narrow: null, normal: null, wide: false }, '넓음에서 닫은 것은 넓음에만');
  assert.equal(split(draw(v, W0, 40)), false);
  assert.ok(!draw(v, W0, 40).some((l) => l.includes(' tool  claude · claude-opus-5-5')), '닫으면 상세 상자가 없다');
  // WIDE_W-1 로 줄이면 보통의 기본값(열림)을 따른다.
  Object.assign(v, { cols: W0 - 1, rows: 40 });
  assert.equal(viewDetailOpen(v), true);
  assert.ok(draw(v, W0 - 1, 40).some((l) => l.includes(' tool  claude · claude-opus-5-5')), '보통은 상세가 표 아래');
  onKey(v, 'd', act);
  assert.deepEqual(v.detailBy, { narrow: null, normal: false, wide: false });
  // 다시 넓히고 d 로 열면 넓음만 바뀐다.
  Object.assign(v, { cols: W0 + 40, rows: 50 });
  onKey(v, 'd', act);
  assert.deepEqual(v.detailBy, { narrow: null, normal: false, wide: true });
  assert.equal(split(draw(v, W0 + 40, 50)), true);
  assert.equal(split(draw(v, W0 - 1, 40)), false);
});

test('넓음에서 접혀 있어도 Enter 는 잠깐 열어(detailPeek) 상세로 들어가고, Esc 는 표로 돌아온다', () => {
  const v = view({ cols: W0, rows: 40, detailBy: { narrow: null, normal: null, wide: false } });
  const act = { notice() {}, quit() {}, refresh() {}, move() {}, next() {} };
  assert.equal(split(draw(v, W0, 40)), false);
  onKey(v, KEY.enter, act);
  assert.equal(v.focus, 'detail');
  assert.equal(split(draw(v, W0, 40)), true);
  onKey(v, KEY.esc, act);
  assert.equal(v.focus, null);
  assert.equal(v.detailBy.wide, false, 'd 로 고른 값은 그대로');
});

test('넓음에서도 창 밖의 대기·멈춤 세션 행은 밀려나지 않는다 (#376)', () => {
  // 표 칸(30줄이면 24행)보다 세션이 많고, 맨 앞은 멈춤·맨 끝은 대기, 고른 세션은 가운데.
  const many = Array.from({ length: 60 }, (_, i) => sess(`s${String(i).padStart(2, '0')}`, { status: 'idle', phase: { kind: 'idle' }, context: ctx(100), cost: 0.1 }));
  many[0] = sess('s00', { status: 'idle', phase: { kind: 'stopped', msg: 'stopApi' }, context: ctx(100), cost: 0.1 });
  many[59] = sess('s59', { status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, context: ctx(100), cost: 0.1 });
  const v = view({ data: { sessions: many, usage, errors: [], at, tools: { tools: {} } }, selectedId: 's30' });
  const lines = draw(v, W0, 30);
  assert.equal(split(lines), true);
  const left = lines.map((l) => l.slice(0, l.indexOf('╮ ╭') >= 0 ? l.indexOf('╮ ╭') : l.indexOf('│ │') >= 0 ? l.indexOf('│ │') : l.length));
  for (const id of ['s00', 's30', 's59']) assert.ok(left.some((l) => new RegExp(`\\s${id}\\s`).test(l)), `${id} 가 표에 있다`);
  assert.ok(left.some((l) => /… \+\d+ 세션/.test(l)), '가려진 수 알림 줄');
});

test('넓음에서 오류 줄은 두 상자 아래, 키 줄 바로 위 한 줄을 쓴다', () => {
  const v = view({ data: { sessions, usage, errors: ['기록 하나를 읽지 못함'], at, tools: { tools: {} } } });
  const lines = draw(v, W0, 40);
  assert.match(lines.at(-2), /^ ! 기록 하나를 읽지 못함/);
  assert.match(lines.at(-3), /^╰─+╯ ╰─+╯$/, '두 상자 아래 테두리는 덮이지 않는다');
});

test('--once (파이프) 출력: 넓음에서 두 상자 아래의 빈 줄을 줄이고 아래 테두리는 남긴다', () => {
  const out = pipeLines(render(view(), W0, 40)).map(strip);
  assert.match(out.at(-1), /^╰─+╯ ╰─+╯$/);
  assert.ok(out.length < 39);
});

test('넓음 스냅숏: WIDE_Wx40·(WIDE_W+40)x50 ko·en, 보통 159x40·(WIDE_W-1)x40 ko', () => {
  const got = {
    [`ko-${W0}x40`]: draw(view(), W0, 40, 'ko'),
    [`en-${W0}x40`]: draw(view(), W0, 40, 'en'),
    [`ko-${W0 + 40}x50`]: draw(view(), W0 + 40, 50, 'ko'),
    [`en-${W0 + 40}x50`]: draw(view(), W0 + 40, 50, 'en'),
    'ko-159x40': draw(view(), 159, 40, 'ko'),
    [`ko-${W0 - 1}x40`]: draw(view(), W0 - 1, 40, 'ko'),
  };
  if (UPDATE) writeFileSync(SNAP, JSON.stringify(got, null, 1) + '\n');
  assert.ok(existsSync(SNAP), '스냅숏 파일이 없다 (UPDATE_WIDE_SNAPSHOT=1 로 만든다)');
  const snap = JSON.parse(readFileSync(SNAP, 'utf8'));
  assert.deepEqual(Object.keys(got), Object.keys(snap));
  for (const k of Object.keys(got)) assert.deepEqual(got[k], snap[k], k);
});

// 리뷰 반영: 넓음으로 바뀌어도 표 열이 빠지면 안 된다. STATUS 는 넓음에서 STATUS_FULL 칸으로 줄고, 고른 행의 전체 글은 상세 칸에 둔다.
// 화면의 표 머리 줄(왼쪽 상자 안)에서 열 이름과 STATUS 칸 폭(STATUS 머리 시작부터 TOKENS 머리 앞 빈 칸 전까지)을 읽는다.
// STATUS 는 남는 폭을 다 받으므로, 다른 열이 모두 제 폭에 닿은 뒤(STATUS_FULL)의 여분은 빈 칸이라 STATUS_FULL 까지만 견준다.
const HEADS = ['TOOL', 'MODEL', 'SESSION', 'PROJECT', 'STATUS', 'TOKENS', 'COST', 'CONTEXT', 'CTX', 'IDLE'];
function tableHead(lines) {
  const h = lines.find((l) => /\bSTATUS\b/.test(l) && /\bTOKENS\b/.test(l));
  const left = h.slice(0, h.indexOf('│', 1) + 1);
  const cols = HEADS.filter((x) => new RegExp(`\\b${x}\\b`).test(left));
  // TOKENS 는 7칸 오른쪽 맞춤이라 머리 글 앞에 빈 칸 하나가 붙는다.
  const status = width(left.slice(left.indexOf('STATUS'), left.indexOf('TOKENS') - 1)) - 1;
  return { cols, status };
}

test('폭을 1칸씩 늘려도 STATUS 밖의 표 열은 줄지 않고 STATUS 는 넓음에서 STATUS_FULL(46칸)까지만 남는다, 고른 행의 전체 글은 상세에 (ko·en, 세션 1·5개)', () => {
  for (const lang of ['ko', 'en']) {
    for (const n of [1, 5]) {
      const v = view({ data: { sessions: sessions.slice(0, n), usage, errors: [], at, tools: { tools: {} } }, selectedId: sessions[0].id });
      let prev = null;
      for (let W = 100; W <= 260; W++) {
        const cur = tableHead(draw(v, W, 40, lang));
        if (prev) {
          for (const c of prev.cols) assert.ok(cur.cols.includes(c), `${lang} n=${n} W=${W}: ${c} 열이 빠졌다 (${cur.cols.join(' ')})`);
          // 열이 하나 더 들어온 폭(보통 배치의 MODEL 104·PROJECT 110)에서는 STATUS 가 그 열에 자리를 내주므로 견주지 않는다.
          // SESSION·PROJECT 폭을 비율로 내림해 나누므로 보통 배치에서도 STATUS 가 1칸 오르내린다. 그 1칸은 봐준다.
          if (cur.cols.length === prev.cols.length) assert.ok(Math.min(cur.status, STATUS_FULL) >= Math.min(prev.status, STATUS_FULL) - 1, `${lang} n=${n} W=${W}: STATUS ${prev.status} → ${cur.status}`);
        }
        prev = cur;
      }
    }
  }
});

// 리뷰 반영: 넓음에서 STATUS 가 46칸으로 줄어 잘리는 글을 고른 행의 상세 칸 윗부분에 줄바꿈해 다 보인다.
test('넓음에서 긴 응답 대기 요청·$ 명령 행을 고르면 상세 칸에 상태 글 전체가 보인다', () => {
  const rsync = 'rsync -avz --delete ./dist/ deploy@example.test:/srv/www/site/html';
  assert.equal(rsync.length, 66);
  const cmd = '$ cd /home/dev/project && COLUMNS=230 LINES=40 NO_COLOR=1 node bin/aitop.mjs --once --all | tee /tmp/aitop-wide-check.txt';
  const list = [
    sess('w', { status: 'waiting', phase: { kind: 'waiting', args: { what: rsync } }, context: ctx(100), cost: 1 }),
    sess('t', { status: 'busy', phase: { kind: 'tool', args: { what: cmd } }, context: ctx(100), cost: 1 }),
  ];
  // 오른쪽 상세 칸 안쪽 글만 이어 붙인다 (줄 끝 공백·테두리·들여쓰기를 걷어 낸다).
  const rightText = (lines) => lines.slice(3, 9).map((l) => l.slice(l.lastIndexOf('│ │') + 3).replace(/│$/, '').trim()).join('');
  for (const [id, want] of [['w', rsync], ['t', cmd]]) {
    const v = view({ data: { sessions: list, usage, errors: [], at, tools: { tools: {} } }, selectedId: id });
    const lines = draw(v, W0, 40);
    const row = lines.find((l) => new RegExp(`\\s${id}\\s`).test(l.slice(0, TABLE_FULL + 4)));
    assert.ok(!row.slice(0, TABLE_FULL + 4).includes(want), `${id}: 표 STATUS 칸에서는 잘린다`);
    assert.ok(rightText(lines).replace(/ /g, '').includes(want.replace(/ /g, '')), `${id}: 상세 칸에 전체 글\n${lines.slice(2, 9).join('\n')}`);
  }
  // 보통 배치(W0-1)는 표 STATUS 칸이 넓어 행에 전체 글이 보인다 (상세 모양은 기존 스냅숏이 지킨다).
  const v = view({ data: { sessions: list, usage, errors: [], at, tools: { tools: {} } }, selectedId: 'w', showDetail: true });
  assert.ok(draw(v, W0 - 1, 40).some((l) => l.includes(rsync)));
  // --show-requests 로 요청 구획이 보이면 상태 글은 줄바꿈하지 않는다 (같은 글이 두 번 나오지 않게).
  const asked = [sess('w', { status: 'waiting', phase: { kind: 'waiting', args: { what: rsync } }, waitDetail: rsync, context: ctx(100), cost: 1 })];
  const lines = draw(view({ data: { sessions: asked, usage, errors: [], at, tools: { tools: {} } }, selectedId: 'w', showRequests: true }), W0, 40);
  assert.equal(lines.filter((l) => l.includes('site/html')).length, 1, '요청 구획에만 끝부분이 보인다');
});

// #394 화면 데이터: 넓음 배치도 render 가 덧씌운 확인 전(unseen) 표시를 표 행과 오른쪽 상세 칸에 같이 보인다.
test('넓음 배치에서 view.unseen 으로 덧씌운 확인 전 상태가 표 행과 상세 칸에 보인다 (#394)', () => {
  const v = view({ selectedId: 'idle', unseen: new Set(['idle']) });
  const lines = draw(v, W0, 40);
  assert.ok(lines.some((l) => /\sidle\s.*완료 · 확인 전.*│ │/.test(l)), '표 행');
  assert.ok(lines.some((l) => /│ │ \S+ 완료 · 확인 전/.test(l)), '상세 칸 첫 줄');
  assert.equal(v.data.sessions.find((s) => s.id === 'idle').phase.kind, 'idle', '수집 결과는 그대로');
});
