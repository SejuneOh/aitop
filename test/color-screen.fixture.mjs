// 색 스냅숏(test/color-screen.test.mjs)용 고정 화면. 팔레트는 import 때 굳으므로 자식 프로세스로 돌린다 (#388).
// 환경 변수 AITOP_THEME, AITOP_COLOR_BLIND 를 그대로 따르고, 화면마다 줄을 색 조각으로 풀어 JSON 한 덩어리로 낸다.
// 팔레트 키 이름을 부르지 않는다: 그래야 색 이름을 바꾸기 전·후 코드에 같은 픽스처를 그대로 돌릴 수 있다.
process.env.TZ = 'UTC';
const { setLang } = await import('../src/i18n.mjs');
const { render } = await import('../src/ui.mjs');
const { setNow } = await import('../src/ui/draw.mjs');
const { _setLinks, setTheme } = await import('../src/ui/theme.mjs');
const { session, ROOT } = await import('./detail-fixture.mjs');

setLang('ko');
_setLinks(false);
// AITOP_SET_THEME=<팔레트 이름>(예: light-cb) 이면 시작 팔레트로 모듈을 다 불러온 뒤 실행 중에 그 팔레트로 바꿔서 그린다 (#389).
if (process.env.AITOP_SET_THEME) {
  const [theme, cb] = process.env.AITOP_SET_THEME.split('-');
  setTheme(theme, cb === 'cb');
}
const at = Date.parse('2026-10-30T05:00:00Z');
// 그릴 때 시계를 다시 읽으므로 지금 시각을 고정한다.
Date.now = () => at;
setNow(at);

// SGR 을 풀어 {글자색 배경색 굵게·흐림·기울임}글 조각으로 적는다. 같은 모양이 이어지면 합친다.
// 색은 hex 로 적어 토큰 이름과 무관하다. 줄 끝의 색 없는 공백은 뺀다.
const hex = (r, g, b) => '#' + [r, g, b].map((x) => Number(x).toString(16).padStart(2, '0')).join('');
function runs(l) {
  const out = [];
  let st = { fg: '.', bg: '.', b: '', d: '', i: '' };
  const push = (t) => {
    if (!t) return;
    const key = `{${st.fg} ${st.bg} ${st.b + st.d + st.i || '.'}}`;
    if (out.length && out.at(-1).key === key) out.at(-1).t += t;
    else out.push({ key, t });
  };
  const re = /\x1b\[([0-9;]*)m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g;
  let last = 0;
  for (const m of l.matchAll(re)) {
    push(l.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] == null) continue;
    const p = m[1].split(';').map(Number);
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === 0) st = { fg: '.', bg: '.', b: '', d: '', i: '' };
      else if (c === 1) st.b = 'b';
      else if (c === 2) st.d = 'd';
      else if (c === 3) st.i = 'i';
      else if ((c === 38 || c === 48) && p[i + 1] === 2) {
        st[c === 38 ? 'fg' : 'bg'] = hex(p[i + 2], p[i + 3], p[i + 4]);
        i += 4;
      }
    }
  }
  push(l.slice(last));
  const plainEnd = out.length && out.at(-1).key === '{. . .}';
  if (plainEnd) out.at(-1).t = out.at(-1).t.trimEnd();
  return out.filter((r) => r.t).map((r) => r.key + r.t).join('');
}

const min = (m) => at - m * 60_000;
const base = session();
const sess = (id, extra = {}) => ({ ...base, id, name: id, files: [], events: [], turns: [], members: [], artifacts: [], ...extra });
// 팀원: 생각 중(일하는 중), 팀원 기다림(team), 끝남.
const members = [
  { id: 'm1', name: 'Explore', task: '코드 찾기', model: 'claude-haiku-5-5', status: 'busy', started: true, phase: { kind: 'think' }, tokens: 1200, cost: 0.01, startedAt: at - 192_000, lastActivityAt: at - 10_000 },
  { id: 'm2', name: 'Plan', task: '계획 세우기', model: 'claude-haiku-5-5', status: 'busy', started: true, phase: { kind: 'tool', args: { what: 'Grep' } }, tokens: 900, cost: 0.01, startedAt: at - 90_000, lastActivityAt: at - 5_000 },
  { id: 'm3', name: 'Review', task: '검토', model: 'claude-haiku-5-5', status: 'done', started: true, phase: { kind: 'done' }, tokens: 500, cost: 0.002, startedAt: at - 300_000, lastActivityAt: at - 100_000 },
];
const artifacts = [
  { id: 'a1', title: '보고서', url: 'https://claude.ai/artifact/abc307', from: 1, to: 2, at: min(3), audience: 'public', edits: true },
  { id: 'a2', title: '팀 문서', url: 'https://claude.ai/artifact/def308', from: 1, to: 1, at: min(2), audience: 'org', edits: false },
];
const ctx = (used) => ({ used, window: 1000 });
const sessions = [
  sess('wait', { status: 'waiting', phase: { kind: 'waiting', args: { what: '도구 허락' } }, waitDetail: 'rm -rf build', context: ctx(590), cost: 1, cacheExpiresAt: at + 30_000, cacheTtl: 300 }),
  sess('unseen', { status: 'idle', unseen: true, phase: { kind: 'unseen' }, context: ctx(600), cost: 2 }),
  sess('tool', { status: 'busy', phase: { kind: 'tool', args: { what: 'Bash' } }, toolStartedAt: at - 11 * 60_000, context: ctx(840), cost: 30, where: { mux: 'zellij', session: 'sincere-magpie', pane: '18', tab: null }, files: base.files, events: base.events, turns: base.turns, artifacts }),
  sess('team', { status: 'busy', phase: { kind: 'team', args: { n: 3 } }, context: ctx(850), cost: 5, members }),
  sess('think', { status: 'busy', phase: { kind: 'think' }, context: ctx(100), cost: 0.3, auto: true }),
  sess('idle', { status: 'idle', phase: { kind: 'idle' }, context: ctx(200), cost: 3, cacheExpiresAt: at - 1000, cacheTtl: 3600 }),
  sess('stop', { status: 'idle', phase: { kind: 'stopped', msg: 'stopApi' }, context: ctx(1000), cost: 40 }),
  sess('live', { tool: 'gemini', model: 'gemini-3-pro', status: 'live', phase: { kind: 'idle' }, context: ctx(100), cost: 0.5 }),
  sess('cdx', { tool: 'codex', model: 'gpt-5.1-codex', status: 'idle', phase: { kind: 'idle' }, context: ctx(300), cost: 0.2, costNoCache: 0.1 }),
  sess('old', { status: 'ended', live: false, phase: { kind: 'ended' }, context: ctx(50), cost: 0.1 }),
];
const usage = (extra = {}) => ({ today: { cost: 8.5, costNoCache: 4.1, tokens: 1e6 }, week: { cost: 50, costNoCache: 20, tokens: 1e7 }, lastHour: { cost: 3, costNoCache: 1 }, days7: [1, 2, 0, 4, 5, 6, 7].map((c) => ({ cost: c, costNoCache: c / 2 })), ...extra });
const tools = { tools: {
  claude: { tool: 'claude', state: 'ok', path: '~/.claude', records: 3, lastAt: at, running: 1 },
  codex: { tool: 'codex', state: 'missing', path: '~/.codex', running: 0, hint: '...' },
  gemini: { tool: 'gemini', state: 'limited', found: false, path: '~/.gemini', running: 0, hint: '...' },
} };
const limits = { at, fiveHour: { pct: 85, resetsAt: at + 2 * 3600_000 }, sevenDay: { pct: 97, resetsAt: at + 3 * 86_400_000 } };
const data = (extra = {}) => ({ sessions, usage: usage(), errors: [], at, tools, limits, ...extra });
const view = (extra = {}) => ({ data: data(), selectedId: 'tool', showDetail: false, frame: 0, tab: 'now', budgetDay: 10, pins: ['idle', 'old'], showEnded: true, ...extra });

const HTML = `<html><head><title>보고서</title></head><body><h1>제목 하나</h1><p>문단 <b>굵게</b> 와 <code>코드</code>.</p>
<blockquote>인용한 글</blockquote><pre><code>const a = 1;</code></pre><ul><li>목록 하나</li><li>목록 둘</li></ul>
<table><tr><th>이름</th><th>값</th></tr><tr><td>가</td><td>1</td></tr></table><hr><p><a href="https://x.test">링크</a></p></body></html>`;
const artView = (doc) => view({ focus: 'artifact', artifactId: 'a1', artDoc: doc, artScroll: 0, showDetail: true });
// 테마 토스트(#389)는 바꾼 테마 이름을, 위치 토스트(#420)는 위치 글을 vars 로 받는다. 다른 토스트에는 vars 가 없어 그대로다.
const toast = (key) => view({ toast: { key, until: at + 1000, ...(key === 'foot.themeSet' ? { vars: { v: 'light' } } : key.startsWith('foot.where') ? { vars: { where: 'zellij sincere-magpie · pane 18' } } : {}) } });

const SCREENS = {
  table: [view(), 140, 30],
  tableNet: [view({ costMode: 'net', selectedId: 'wait', data: data({ usage: usage({ loading: 0.3 }), errors: ['기록 하나를 읽지 못함'], remotes: [{ name: 'box', ok: false, error: 'unreachable', at: min(2) }] }) }), 140, 30],
  tableClip: [view({ selectedId: 'old' }), 120, 12],
  detail: [view({ showDetail: true, focus: 'files', filePath: `${ROOT}/src/ui/draw.mjs` }), 140, 44],
  detailStop: [view({ showDetail: true, selectedId: 'stop' }), 140, 34],
  detailArt: [view({ showDetail: true, focus: 'artifacts', section: 'artifacts', artifactId: 'a1', tab: 'all' }), 140, 44],
  requests: [view({ selectedId: 'wait', showRequests: true, showDetail: true }), 120, 40],
  diff: [view({ focus: 'diff', filePath: `${ROOT}/src/ui/draw.mjs` }), 120, 20],
  artRecord: [artView({ kind: 'record', path: '/tmp/a/보고서.html', text: HTML, cut: true, changed: true }), 120, 30],
  artLocal: [artView({ kind: 'local', path: '/tmp/a/보고서.html', text: HTML, cut: false, changed: false }), 120, 8],
  artNone: [artView({ kind: 'none', path: null, text: '', cut: false, changed: false }), 120, 8],
  help: [view({ help: true }), 140, 40],
  empty: [view({ data: data({ sessions: [] }), showEnded: false }), 120, 20],
  searching: [view({ searching: true, filter: 'to' }), 140, 12],
  // 넓음 배치(#391): 표 상자와 상세 상자가 나란히. 새 색 토큰 없이 같은 테두리·포커스 색을 쓴다.
  wide: [view({ showDetail: true }), 230, 40],
  // 위치 줄(#420): 색 없음. 80x24 에서는 가장 먼저 빠지고 140x40 에서는 폴더·브랜치 다음에 보인다.
  where80: [view({ showDetail: true }), 80, 24],
  where140: [view({ showDetail: true }), 140, 40],
};
const TOASTS = ['foot.copied', 'foot.notifyOn', 'foot.copyNone', 'foot.tooSmall', 'foot.notifyNone', 'foot.notifyHint', 'foot.notifyOff', 'foot.firstRun', 'foot.themeSet', 'foot.themeNoColor', 'foot.where', 'foot.whereCopied', 'foot.whereNone'];

const out = {};
// Windows 는 경로를 \ 로 이어 붙이고 보인다 (english-screen.test.mjs 의 px 와 같은 방식). 스냅숏은 / 로 적었으므로 / 로 바꾼다.
const px = (l) => (process.platform === 'win32' ? l.replace(/\\/g, '/') : l);
for (const [name, [v, W, H]] of Object.entries(SCREENS)) out[name] = render(v, W, H).map(runs).map(px);
out.toast = Object.fromEntries(TOASTS.map((k) => [k, runs(render(toast(k), 140, 12).at(-1))]));
console.log(JSON.stringify(out));
