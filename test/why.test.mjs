// 상세 패널 '왜' 한 줄 (#419): 도구 × 상태별 문구, 근삿값, --show-requests 없으면 인용 없음, aitop 을 다시 켜도 '언제부터' 유지,
// 원격 허용 목록, 화면 자리(넓은 상세에서 가장 먼저 빠짐, 좁은 화면은 높이 WHY_MIN_H 이상에서만, 폭 단조, ko·en).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClaudeHome, assistant, user, usage } from './fixture.mjs';
import { at, session } from './detail-fixture.mjs';

const fx = makeClaudeHome();
const { whyText, whyOf } = await import('../src/why.mjs');
const { setLang } = await import('../src/i18n.mjs');
const { createBudget } = await import('../src/tail.mjs');
const { toJson } = await import('../src/json.mjs');
const { cleanSession } = await import('../src/remote.mjs');
const { setNow } = await import('../src/ui/draw.mjs');
const { detail, WHY_MIN_H } = await import('../src/ui/detail.mjs');
const { summarize } = await import('../src/summary.mjs');

const NOW = at;
const min = (m) => NOW - m * 60_000;
const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const base = { live: true, updatedAt: min(7) };
const waiting = (tool, extra = {}) => ({ ...base, tool, status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, waitDetail: 'npm test\n--watch', ...extra });
const STATES = {
  waiting: (tool) => waiting(tool, tool === 'codex' ? {} : { waitSince: min(3) }),
  stopped: (tool) => ({ ...base, tool, status: 'idle', phase: { kind: 'stopped', msg: 'stopAuth' }, stopReason: { kind: 'auth' } }),
  tool: (tool) => ({ ...base, tool, status: 'busy', phase: { kind: 'tool', args: { what: 'Bash' } }, toolStartedAt: min(2) }),
  think: (tool) => ({ ...base, tool, status: 'busy', phase: { kind: 'think' } }),
  guessed: (tool) => ({ ...base, tool, status: 'busy', statusGuessed: true, phase: { kind: 'think' } }),
  idle: (tool) => ({ ...base, tool, status: 'idle', phase: { kind: 'idle' } }),
};
// 도구별 기대 문구 (ko). Codex 는 대기 시작을 적지 않아 근삿값이다.
const EXPECT = {
  claude: { waiting: '3분째 · 상태 파일 기준', stopped: '마지막 기록 줄이 API 오류 · 약 7분째', tool: '', think: '', guessed: '상태 추측 (기록 수정 시각 기준)', idle: '약 7분째' },
  codex: { waiting: '약 7분째', stopped: '마지막 기록 줄이 API 오류 · 약 7분째', tool: '', think: '', guessed: '상태 추측 (기록 수정 시각 기준)', idle: '약 7분째' },
  gemini: { waiting: '3분째 · 대화 기록 기준', stopped: '마지막 기록 줄이 API 오류 · 약 7분째', tool: '', think: '', guessed: '상태 추측 (기록 수정 시각 기준)', idle: '약 7분째' },
  cowork: { waiting: '3분째 · 허락 요청 기록 기준', stopped: '마지막 기록 줄이 API 오류 · 약 7분째', tool: '', think: '', guessed: '상태 추측 (기록 수정 시각 기준)', idle: '약 7분째' },
};

test('도구(Claude, Codex, Antigravity, Cowork) × 상태(대기·멈춤·도구 실행·생각·추측·다음 지시 대기)별 문구', () => {
  for (const [tool, row] of Object.entries(EXPECT)) {
    for (const [state, want] of Object.entries(row)) assert.equal(whyText(STATES[state](tool), NOW), want, `${tool} ${state}`);
  }
});

test('상태 줄과 겹치는 말(도구 이름, 대기 사유, 멈춘 이유)은 다시 쓰지 않는다', () => {
  for (const tool of Object.keys(EXPECT)) {
    for (const state of Object.keys(STATES)) {
      const text = whyText(STATES[state](tool), NOW);
      assert.doesNotMatch(text, /Bash|로그인 필요|응답 대기|다음 지시 대기/, `${tool} ${state}: ${text}`);
    }
  }
});

test('근삿값: waitSince 가 없거나 null 이면 updatedAt 을 쓰고 "약" 을 붙인다. 둘 다 없으면 시간을 뺀다', () => {
  assert.equal(whyText(waiting('claude'), NOW), '약 7분째');
  assert.equal(whyText(waiting('gemini', { waitSince: null }), NOW), '약 7분째');
  assert.deepEqual(whyOf(waiting('claude', { waitSince: min(3) })), { key: null, since: min(3), approx: false, parts: ['why.statusFile'], quote: null });
  assert.equal(whyText(waiting('claude', { updatedAt: null }), NOW), '');
  assert.equal(whyText({ ...STATES.idle('codex'), phase: { kind: 'idle', msg: 'firstInput' } }, NOW), '', 'aitop 이 본 시각뿐인 첫 입력 대기는 시간을 두지 않는다');
  assert.equal(whyText({ ...STATES.idle('claude'), live: false, status: 'ended' }, NOW), '', '끝난 세션은 없다');
  // 단위: 초·분·시간·일, 미래 시각은 0초.
  const at = (ms) => whyText(waiting('claude', { waitSince: NOW - ms }), NOW).split(' · ')[0];
  assert.deepEqual([at(5_000), at(61_000), at(2 * 3600_000 + 59 * 60_000), at(3 * 86400_000), at(-5_000)], ['5초째', '1분째', '2시간째', '3일째', '0초째']);
});

test('도구 실행 중에는 상태 줄이 이미 경과 시간을 보이므로 왜 한 줄을 두지 않는다 (toolStartedAt 을 쓰지 않는다)', () => {
  for (const tool of Object.keys(EXPECT)) {
    const s = { ...STATES.tool(tool), toolStartedAt: min(11) };
    assert.equal(whyOf(s), null, tool);
    assert.equal(whyText(s, NOW), '', tool);
  }
});

test('최근 활동: n 이 0 이하면 빈 목록 (slice(-0) 이 전부를 돌려주지 않게)', async () => {
  const { activity } = await import('../src/ui/detail.mjs');
  const s = { ...session(), events };
  assert.deepEqual(activity(s, 0), []);
  assert.deepEqual(activity(s, -2), []);
  assert.equal(activity(s, 3).length, 3);
});

test('요청 글은 --show-requests 일 때만 따옴표로 첫 줄을 붙인다', () => {
  const s = STATES.waiting('claude');
  assert.equal(whyText(s, NOW), '3분째 · 상태 파일 기준');
  assert.equal(whyText(s, NOW, { showRequests: false }), '3분째 · 상태 파일 기준');
  assert.equal(whyText(s, NOW, { showRequests: true }), '3분째 · 상태 파일 기준 · "npm test"');
  const long = whyText({ ...s, waitDetail: 'x'.repeat(200) }, NOW, { showRequests: true });
  assert.ok(long.length < 100 && long.endsWith('…"'), long);
});

test('en 문구', () => {
  setLang('en');
  try {
    assert.equal(whyText(STATES.waiting('claude'), NOW, { showRequests: true }), 'for 3m · per status file · "npm test"');
    assert.equal(whyText(STATES.waiting('codex'), NOW), 'for about 7m');
    assert.equal(whyText(STATES.stopped('claude'), NOW), 'last log line is an API error · for about 7m');
    assert.equal(whyText(STATES.guessed('claude'), NOW), 'status guessed (from log modified time)');
  } finally {
    setLang('ko');
  }
});

test('Claude 대기 시작은 세션 파일의 statusUpdatedAt 이라 aitop 을 다시 켜도 바뀌지 않는다', async () => {
  const T = Date.now() - 3 * 60_000;
  fx.session({ sessionId: 'why00000-1', status: 'waiting', waitingFor: 'approve Bash', statusUpdatedAt: T });
  fx.transcript('why00000-1', [user('테스트 돌려 줘'), assistant('m1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }], usage(10, 5))]);
  const first = await import('../src/sources/claude.mjs');
  const s1 = first.collectClaude({ showEnded: false, budget: createBudget() }).find((s) => s.id === 'why00000-1');
  assert.equal(s1.status, 'waiting');
  assert.equal(s1.waitSince, T);
  assert.equal(whyText(s1, T + 3 * 60_000), '3분째 · 상태 파일 기준');
  // 다시 켠 aitop: 모듈 상태(tracker·캐시)가 비어 있는 새 인스턴스로 5분 뒤에 모아도 시작 시각은 그대로다.
  const again = await import('../src/sources/claude.mjs?restart');
  const s2 = again.collectClaude({ showEnded: false, budget: createBudget(), now: T + 5 * 60_000 }).find((s) => s.id === 'why00000-1');
  assert.equal(s2.waitSince, T);
  assert.equal(whyText(s2, T + 5 * 60_000), '5분째 · 상태 파일 기준');
  // 상태를 적지 않은(추측한) 세션에는 waitSince 를 두지 않는다.
  fx.session({ sessionId: 'why00000-1', status: undefined, statusUpdatedAt: T });
  const s3 = again.collectClaude({ showEnded: false, budget: createBudget() }).find((s) => s.id === 'why00000-1');
  assert.equal('waitSince' in s3, false);
});

test('Claude 에 waitSince 가 붙어도 --line 요약(다른 도구 몫)은 그대로다', () => {
  const s = { ...STATES.waiting('claude'), name: 'c' };
  assert.deepEqual(summarize([s], NOW).waitTop, []);
});

test('--json 과 --remote: waitSince·statusGuessed 를 내보내고 받는다. waitDetail 은 그대로 받지 않는다', () => {
  const s = { ...session(), ...STATES.waiting('claude'), id: 'r1', statusGuessed: false };
  const [j] = toJson({ sessions: [s, { ...session(), id: 'r2', statusGuessed: true }], at: NOW }).sessions;
  assert.equal(j.waitSince, new Date(min(3)).toISOString());
  const round = cleanSession(JSON.parse(JSON.stringify(j)), 'dev');
  assert.equal(round.waitSince, min(3));
  assert.equal(round.statusGuessed, false);
  assert.equal(round.waitDetail, undefined);
  assert.equal(whyText(round, NOW), '3분째 · 상태 파일 기준');
  const j2 = toJson({ sessions: [{ ...session(), id: 'r2', statusGuessed: true }], at: NOW }).sessions[0];
  assert.equal(j2.waitSince, null);
  const g = cleanSession(JSON.parse(JSON.stringify(j2)), 'dev');
  assert.equal(g.statusGuessed, true);
  assert.equal('waitSince' in g, false, '시각이 없으면 두지 않아 updatedAt 근삿값으로 간다');
  // 예전 aitop 의 출력(필드 없음)도 받는다.
  const old = { ...j };
  delete old.waitSince;
  delete old.statusGuessed;
  assert.equal(whyText(cleanSession(old, 'dev'), NOW), `약 ${Math.floor((NOW - Date.parse(old.updatedAt)) / 60_000)}분째`);
});

// ── 화면 ─────────────────────────────────────────────

// 최근 활동이 칸을 다 채우도록 기록 줄을 넉넉히 둔다.
const events = Array.from({ length: 40 }, (_, i) => ({ at: at - (40 - i) * 30_000, kind: 'tool', text: `Read f${i}.mjs` }));
const wait = () => ({ ...session(), events, status: 'waiting', phase: { kind: 'waiting', args: { what: 'Bash' } }, waitingFor: 'Bash', waitDetail: 'npm test', waitSince: min(3), cacheExpiresAt: null });
const draw = (s, W, H, view = { tab: 'now' }) => {
  setNow(at);
  return detail(s, W, H, 0, view).map(strip);
};
const whyRow = (lines) => lines.findIndex((l) => /[│ ] {3}(왜|Why): /.test(l));

test('넓은 상세: 상태 줄 바로 아래에 두고, 줄이 모자라면 가장 먼저 빠진다 (다른 줄은 그대로)', () => {
  for (const H of [10, 12, 14, 16, 18, 20, 24, 40]) {
    const lines = draw(wait(), 140, H);
    const without = draw({ ...wait(), live: false }, 140, H);
    const left = (ls) => ls.map((l) => l.split('│')[1] ?? '').filter((l) => l.trim() && !/ {3}왜: /.test(l));
    assert.deepEqual(left(lines), left(without), `H=${H}: 다른 왼쪽 줄은 그대로`);
    const i = whyRow(lines);
    if (i >= 0) assert.match(lines[i - 1], /◆ 응답 대기 · Bash/, `H=${H}: 상태 줄 바로 아래`);
  }
  assert.ok(whyRow(draw(wait(), 140, 40)) > 0, '넉넉하면 보인다');
  assert.equal(whyRow(draw(wait(), 140, 12)), -1, '낮으면 먼저 빠진다');
});

test('좁은 화면: 높이 WHY_MIN_H 이상에서만 두고, 그 한 줄은 최근 활동에서 가져온다. 80x24 의 상세(17줄 이하)에는 없다', () => {
  assert.ok(WHY_MIN_H > 17);
  for (const H of [12, 14, 16, 17]) assert.equal(whyRow(draw(wait(), 80, H)), -1, `H=${H}`);
  for (const H of [WHY_MIN_H, 20, 24, 30]) {
    const lines = draw(wait(), 80, H);
    const without = draw({ ...wait(), live: false }, 80, H);
    const i = whyRow(lines);
    assert.equal(i, 2, `H=${H}: 상태 줄 바로 아래`);
    assert.equal(lines.length, without.length);
    // 활동 줄(시각으로 시작)만 하나 줄고, 나머지 줄은 그대로다.
    const act = (ls) => ls.filter((l) => /│ {2}\d\d:\d\d:\d\d {2}/.test(l));
    assert.equal(act(lines).length, act(without).length - 1, `H=${H}`);
    const rest = (ls) => ls.filter((l) => !/│ {2}\d\d:\d\d:\d\d {2}/.test(l) && !/ {3}왜: /.test(l)).map((l) => l.replace(/ +│$/, ''));
    assert.deepEqual(rest(lines).slice(1), rest(without).slice(1), `H=${H}: 다른 줄은 그대로`);
  }
});

test('폭을 넓혀도 줄거나 사라지지 않는다 (ko·en, 좁은·넓은 상세)', () => {
  for (const lang of ['ko', 'en']) {
    setLang(lang);
    try {
      let prev = -1;
      for (let W = 60; W <= 200; W++) {
        // 100칸에서 왼쪽 칸 배치로 바뀌므로 그 경계에서는 다시 잰다 (두 배치 모두 보인다).
        if (W === 100) prev = 1;
        const lines = draw(wait(), W, 30, { tab: 'now', showRequests: true });
        const i = whyRow(lines);
        const text = i < 0 ? '' : lines[i].split('│')[1].trim().replace(/…$/, '');
        const n = text.length;
        assert.ok(n >= prev, `${lang} W=${W}: ${text}`);
        prev = n;
      }
      assert.ok(prev > 10);
    } finally {
      setLang('ko');
    }
  }
});

// why-screen.snapshot.json: 대기·멈춤·추측 세션을 고른 140x40(넓은 상세)·80x30·80x24 화면. 다시 만들려면 UPDATE_WHY_SNAPSHOT=1.
test('화면 스냅숏: 140x40·80x30 에는 왜 한 줄이 있고 80x24 에는 없다', async () => {
  const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
  const { render } = await import('../src/ui.mjs');
  const { _setLinks } = await import('../src/ui/theme.mjs');
  const { setAmbiguous } = await import('../src/text.mjs');
  setAmbiguous('narrow');
  _setLinks(false);
  const SNAP = new URL('./why-screen.snapshot.json', import.meta.url);
  const sess = {
    wait: { ...wait(), id: 'wait', name: 'wait' },
    stop: { ...session(), id: 'stop', name: 'stop', status: 'idle', phase: { kind: 'stopped', msg: 'stopAuth' }, stopReason: { kind: 'auth' }, waitSince: min(14) },
    guess: { ...session(), id: 'guess', name: 'guess', status: 'busy', statusGuessed: true },
  };
  const list = Object.values(sess);
  const realNow = Date.now;
  Date.now = () => at;
  const got = {};
  try {
    for (const lang of ['ko', 'en']) {
      setLang(lang);
      for (const id of Object.keys(sess)) {
        for (const [W, H] of [[140, 40], [80, 30], [80, 24]]) {
          if (lang === 'en' && W !== 140) continue;
          const v = { data: { sessions: list, usage: null, errors: [], at, tools: { tools: {} } }, selectedId: id, showDetail: true, detailBy: { narrow: true, normal: true, wide: true }, frame: 0, tab: 'now', filter: '', pins: [] };
          setNow(at);
          // Windows 는 경로를 \ 로 보인다. 스냅숏은 / 로 적었으므로 / 로 바꾼다 (english-screen.test.mjs 의 px 와 같다).
          got[`${lang}-${id}-${W}x${H}`] = render(v, W, H).map(strip).map((l) => l.replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '').trimEnd()).map((l) => (process.platform === 'win32' ? l.replace(/\\/g, '/') : l));
        }
      }
    }
  } finally {
    Date.now = realNow;
    setLang('ko');
  }
  for (const [k, lines] of Object.entries(got)) {
    const has = lines.some((l) => /(왜|Why): /.test(l));
    assert.equal(has, !k.endsWith('80x24'), k);
  }
  if (process.env.UPDATE_WHY_SNAPSHOT === '1' || !existsSync(SNAP)) writeFileSync(SNAP, JSON.stringify(got, null, 2) + '\n');
  assert.deepEqual(got, JSON.parse(readFileSync(SNAP, 'utf8')));
});

test('위치 줄과 함께: 높이가 모자라면 왜 줄이 위치 줄보다 먼저 빠진다 (80칸, 240칸 넓음 배치 상세 칸, H 16~24)', async () => {
  const { wideSplit } = await import('../src/ui/layout.mjs');
  const s = { ...wait(), where: { mux: 'zellij', session: 'sincere-magpie', pane: '18', tab: null } };
  const has = (lines, re) => lines.some((l) => re.test(l));
  const cases = [
    [80, {}],
    [wideSplit(240).right, { wide: true }],
  ];
  for (const [W, opts] of cases) {
    let seenWhy = false;
    for (let H = 16; H <= 24; H++) {
      setNow(at);
      const lines = detail(s, W, H, 0, { tab: 'now' }, opts).map(strip);
      const why = has(lines, / {3}왜: /);
      const where = has(lines, /sincere-magpie/);
      // 80칸(넓음 배치 아님)은 위치가 첫 줄 끝 묶음이라 폭으로만 정해지고 높이와 상관없다 (#420).
      if (!opts.wide) assert.equal(where, has(detail(s, W, 12, 0, { tab: 'now' }).map(strip), /sincere-magpie/), `W=${W} H=${H}: 위치는 높이와 상관없다`);
      else if (why) assert.ok(where, `W=${W} H=${H}: 왜 줄이 있으면 위치도 있다`);
      else if (where) assert.ok(H < WHY_MIN_H || lines.some((l) => /│ {2}위치 /.test(l)), `W=${W} H=${H}`);
      // 한 번 보이면 높여도 사라지지 않는다.
      if (seenWhy) assert.ok(why, `W=${W} H=${H}: 높이에 단조`);
      seenWhy ||= why;
    }
    assert.ok(seenWhy, `W=${W}: H 24 에서는 보인다`);
  }
});
