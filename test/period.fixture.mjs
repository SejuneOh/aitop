// 기간 보기 r (#392) 시험용 가짜 장부와 화면 상태. 실제 사용자 데이터는 읽지 않는다.
// books 는 collectLedger 가 usage.books 로 넘기는 모양 [{ tool, days }] 이고, 숫자는 설계 시안(4.4)과 같다.
import { lastDays } from '../src/sources/common.mjs';
import { buildReport } from '../src/report.mjs';

export const AT = Date.parse('2026-10-30T05:00:00Z');

// 도구마다 오늘부터 거꾸로 7일의 [토큰, 비용].
const PER = {
  claude: [[9.8e6, 7.1], [14.2e6, 11.4], [6.1e6, 4.2], [0, 0], [11.9e6, 8.8], [3.3e6, 2.1], [7.7e6, 5.6]],
  codex: [[1.2e6, 1.05], [0, 0], [2.4e6, 2.2], [0, 0], [0.8e6, 0.6], [0, 0], [1.1e6, 0.9]],
  agy: [[0.4e6, 0.35], [0.2e6, 0.12], [0, 0], [0, 0], [0.3e6, 0.21], [0, 0], [0, 0]],
};

export function fakeBooks(at = AT) {
  const dates = lastDays(7, at);
  return Object.entries(PER).map(([tool, v]) => ({
    tool,
    days: Object.fromEntries(v.map(([n, c], i) => [dates[i], { tokens: n, cost: c, costNoCache: c / 2, unknown: false, models: {} }]).filter(([, d]) => d.tokens > 0)),
  }));
}

// 헤더 값도 같은 장부에서 만든다 (화면 머리 줄의 7일 합계가 기간 표 합계와 같게).
export function fakeUsage(books = fakeBooks(), at = AT, extra = {}) {
  const r = buildReport(books, { by: 'tool', days: 7, now: at });
  const days7 = [...r.rows].reverse().map((x) => ({ date: x.date, cost: x.cost, costNoCache: x.cost / 2, unknown: false }));
  return {
    today: { cost: r.rows[0].cost, costNoCache: r.rows[0].cost / 2, tokens: r.rows[0].tokens, unknown: false },
    week: { cost: r.total.cost, costNoCache: r.total.cost / 2, tokens: r.total.tokens, unknown: false },
    lastHour: { cost: 3, costNoCache: 1.5 },
    lastHourBins: [0.2, 0.3, 0.4, 0.5, 0.6, 1].map((c) => ({ cost: c, costNoCache: c / 2 })),
    recentToday: null,
    days7,
    loading: null,
    books,
    now: at,
    ...extra,
  };
}

export const SESSION = { tool: 'claude', id: 'a', name: 'demo', cwd: '/work/demo', status: 'busy', live: true, phase: { kind: 'think' }, tokens: { total: 1000 }, context: {}, members: [], events: [], turns: [], files: [{ path: '/work/demo/a.mjs', turn: 1 }], artifacts: [], updatedAt: AT, startedAt: AT - 60_000 };

export const periodView = (extra = {}, usage = fakeUsage()) => ({ data: { sessions: [SESSION], usage, errors: [], at: AT }, selectedId: 'a', showDetail: 'auto', detailBy: { narrow: null, normal: null }, frame: 0, filter: '', pins: [], costMode: 'api', sort: 'default', group: 'none', ready: true, period: true, ...extra });
