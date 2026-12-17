// 위쪽 화면: 요약 헤더, 도구 줄, 세션 표(팀원 행 포함), 세션이 없을 때의 점검 줄.
import { describe } from '../doctor.mjs';
import { BRAND } from '../brand.mjs';
import { projectBudget } from '../budget.mjs';
import { fmtAgo, fmtElapsed, fmtTokens, pad, truncate, width } from '../text.mjs';
import { memberStalled } from '../sources/common.mjs';
import { BUDGET_COLOR, PALETTE, PHASE_COLOR, RESET, style } from './theme.mjs';
import { NOW, SPIN, cacheState, clock, toolElapsed, costOf, gauge, glyph, levelBar, line, money, segsWidth, shortModel } from './draw.mjs';
import { glyphs } from './glyphs.mjs';
import { phaseText, t } from '../i18n.mjs';
import { NO_FOLDER } from '../order.mjs';
import { callsYou, isStopped } from '../attention.mjs';
import { freshLimits, pctLevel, pctText } from '../limits.mjs';
import { hasCustomPrices } from '../pricing.mjs';

// 검색어가 세션 이름·폴더·모델 중 하나에 들어 있으면 남긴다 (대소문자 무시).
export function filterSessions(sessions, query) {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return sessions;
  return sessions.filter((s) => [s.name, s.project, s.cwd, s.model, s.tool, s.host].some((v) => String(v ?? '').toLowerCase().includes(q)));
}

// 표 폭이 WIDE 이상이면 COST 와 CONTEXT 막대 11칸을 그대로 두고, 폭에 따라 MODEL(104~)·PROJECT(110~) 를 더한다.
// 그보다 좁으면 위에서부터 차례로 시도한다: CONTEXT 막대를 4칸으로 줄이고, 막대 없이 % 만 남긴다.
// 그래도 STATUS 가 12칸이 안 되면 COST 를 빼고, 마지막에 SESSION 을 줄인다.
// cells 는 CONTEXT 막대 칸 수이고 % 는 늘 5칸을 쓴다. 각 단계는 STATUS 가 minStatus 칸 이상 남을 때만 쓴다.
const WIDE = 96;
const NARROW = [
  { cost: true, cells: 4, minName: 14, minStatus: 20 },
  { cost: true, cells: 0, minName: 14, minStatus: 12 },
  { cells: 0, minName: 14, minStatus: 12 },
  { cells: 0, minName: 10, minStatus: 0 },
];

function layout(W, l) {
  const fixed = { mark: 1, glyph: 2, tool: 7, model: l.model ? 10 : 0, tokens: 7, cost: l.cost ? 9 : 0, ctx: l.cells + 5, age: 4 };
  const gaps = 5 + (l.project ? 1 : 0) + (l.cost ? 1 : 0) + (l.model ? 1 : 0);
  const flex = W - Object.values(fixed).reduce((a, b) => a + b, 0) - gaps - 1;
  const name = Math.max(l.minName, Math.min(32, Math.floor(flex * 0.36)));
  const project = l.project ? Math.max(10, Math.min(22, Math.floor(flex * 0.22))) : 0;
  const status = flex - name - project;
  return { ...fixed, cells: l.cells, name, project, status, showProject: Boolean(l.project), showCost: Boolean(l.cost), showModel: Boolean(l.model) };
}

export function columns(W) {
  if (W >= WIDE) return layout(W, { project: W >= 110, model: W >= 104, cost: true, cells: 11, minName: 14 });
  for (const l of NARROW) {
    const c = layout(W, l);
    if (c.status >= l.minStatus) return c;
  }
  // 가장 좁은 단계에서도 모자라면 SESSION 을 줄여 IDLE 이 밀려나지 않게 한다.
  const c = layout(W, NARROW[NARROW.length - 1]);
  const short = Math.max(0, 4 - c.status);
  return { ...c, name: Math.max(1, c.name - short), status: Math.max(4, c.status) };
}

// 헤더의 7일 비용 막대. days: usage.days7 (오래된 날 → 오늘). 7일 중 가장 큰 날을 █ 로 맞춘다.
// 비용이 0 인 날은 ▁ 를 장식 색(faint)으로, 쓴 날은 ▂~█ 로 그린다. 색이 없어도 쓴 날(▂ 이상)과 안 쓴 날(▁)이 갈린다.
// 가격표에 없는 모델만 쓴 날(아는 비용 0)은 쓰지 않은 날과 헷갈리지 않게 가장 낮은 '쓴 날' 막대(▂)를 흐린 색으로 둔다.
export function weekBar(days, costMode = 'api') {
  const bar = levelBar(days.map((d) => costOf(d, costMode)));
  return bar.map((x, i) => (x.t === glyphs().week[0] && days[i].unknown ? { t: glyphs().week[1], fg: PALETTE.muted } : x));
}

export function header(view, W) {
  const { sessions } = view.data;
  const live = sessions.filter((s) => s.live);
  const count = (pred) => live.filter(pred).length;
  const working = count((s) => ['busy', 'shell'].includes(s.status));
  const waiting = count(callsYou);
  const unseen = count((s) => s.unseen);
  // 오류로 멈춘 세션은 status 가 idle 이라도 대기에서 빼고 따로 센다 (#262).
  const stopped = count(isStopped);
  const idle = count((s) => (s.status === 'idle' || s.status === 'live') && !s.unseen && !isStopped(s));
  const B = PALETTE.bgBand;
  const G = glyphs();
  // 0 인 상태는 빼서 오른쪽 사용량 자리를 남긴다. 좁으면 이름을 줄인다.
  const stat = (glyph, n, key, color, bold, narrow) =>
    n
      ? [
          { t: `  ${glyph} `, fg: color, bg: B },
          { t: `${n} ${t(key, null, { short: narrow })}`, fg: bold ? color : PALETTE.text, bg: B, bold },
        ]
      : [];
  // drop: 0 은 모두 보이고, 1 은 세션(live) 수(다른 수의 합)를 빼고, 2 는 ○ 지시 대기까지 뺀다.
  // 빼고 나서 남는 상태 수가 없으면 live 수는 남긴다.
  const leftOf = (narrow, drop = 0) => {
    const others = [
      ...stat(G.working, working, 'hdr.working', PALETTE.work, false, narrow),
      ...stat(G.unseen, unseen, 'hdr.unseen', PALETTE.unseen, true, narrow),
      ...(drop < 2 ? stat(G.idle, idle, 'hdr.idle', PALETTE.idle, false, narrow) : []),
    ];
    const urgent = [...stat(G.waiting, waiting, 'hdr.waiting', PALETTE.wait, true, narrow), ...stat(G.stopped, stopped, 'hdr.stopped', PALETTE.stop, true, narrow)].map((x, i) => (i === 0 ? { ...x, t: x.t.trimStart() } : x));
    const counts = [
      ...(drop < 1 || !others.length ? [{ t: t('hdr.live', { n: live.length }), fg: PALETTE.text, bg: B, bold: true }] : []),
      ...others,
    ].map((x, i) => (i === 0 ? { ...x, t: x.t.trimStart() } : x));
    return [
      { t: ` ${BRAND.logo} `, fg: PALETTE.onChip, bg: PALETTE.focus, bold: true },
      { t: '  ', bg: B },
      // 응답 대기·멈춤은 사람이 할 일이므로 맨 앞에 둔다. 멈춤은 기호(!)와 글자를 함께 써 색이 없어도 갈린다.
      ...(urgent.length ? [...urgent, ...(counts.length ? [{ t: '  ', bg: B }] : [])] : []),
      ...counts,
    ];
  };
  // 오른쪽: 오늘 $52 ($8.40/h ▂▂▃▅▃█) 132M · 7일 $644 ▂▃▅█▁▄▆ 1.2B · 12:42:05. 폭이 모자라면 7일 막대, 토큰 수, API 표시, 스파크라인, 지출 속도, 7일, 오늘 순으로 뺀다 (아래 shapes 참고. 캐시 제외 기준이면 그 표시는 끝까지 남긴다).
  // 하루 예산이 있으면 오늘 $12.30/$50 ($5.00/h) 58.0M · 예상 $45 처럼 붙고, 예상 경고는 시각 다음으로 오래 남는다.
  const u = view.data.usage;
  const dot = { t: ' · ', fg: PALETTE.faint, bg: B };
  const net = view.costMode === 'net';
  // 짧은 달러 표기: 10 이상은 정수, 그 아래는 소수 둘째 자리.
  const usd = (x) => (x >= 10 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x.toFixed(2)}`);
  // 하루 예산은 비용 기준(c 키)과 상관없이 API 정가 환산으로 본다 (--json 과 같은 단계).
  // API 기준이면 오늘 금액 뒤에 /$50 을 붙이고, 캐시 제외 기준이면 '예산 $12.30/$50' 칸을 따로 둔다.
  // 예상이 80% 이상이면 '예상 $45', 100% 이상이면 경고 색과 '!'. 지출 속도와 헷갈리지 않게 · 로 나눈 칸에 둔다.
  const bud = u ? projectBudget(u, view.budgetDay, { now: view.data.at ?? NOW }) : null;
  const ofBudget = bud ? [{ t: `/${Number.isInteger(bud.day) ? `$${bud.day.toLocaleString('en-US')}` : `$${bud.day.toFixed(2)}`}`, fg: PALETTE.muted, bg: B }] : [];
  // 캐시 제외 화면에서 예산 칸 없이 예상만 남으면 캐시 제외 금액으로 읽히지 않게 'API 예상' 이라고 적는다.
  const projOf = (label) => (bud && bud.level !== 'ok' ? { t: `${label} ${usd(bud.projected)}${bud.level === 'warn' ? '!' : ''}`, fg: BUDGET_COLOR[bud.level], bg: B, bold: true } : null);
  const projSeg = projOf(t('hdr.proj'));
  const projApi = net ? projOf(t('hdr.projApi')) : projSeg;
  // budget: 'full' | 'proj' (아래 right 참고). 오늘 칸 뒤에 붙는 예산 칸.
  const budgetPart = (budget) => {
    if (!bud) return [];
    if (budget === 'full' && net) return [dot, { t: `${t('hdr.budget')} `, fg: PALETTE.muted, bg: B }, { t: money(bud.spent, bud.unknown), fg: PALETTE.money, bg: B }, ...ofBudget, ...(projSeg ? [{ t: ' ', bg: B }, projSeg] : [])];
    return projApi ? [dot, projApi] : [];
  };
  const period = (label, p, tok, rate = [], extra = []) => [
    { t: `${label} `, fg: PALETTE.muted, bg: B },
    { t: money(net ? p.costNoCache ?? null : p.cost, p.unknown), fg: PALETTE.money, bg: B, bold: true },
    ...extra,
    ...rate,
    ...(tok ? [{ t: ` ${fmtTokens(p.tokens)}`, fg: PALETTE.subtle, bg: B }] : []),
  ];
  // 지출 속도: 최근 1시간 비용(5분 칸 근사)을 시간당으로. 0 이거나 아직 집계 중이면 숨긴다.
  // 폭이 모자라면 7일 막대 → 토큰 수 → API 표시 → 스파크라인 → 지출 속도 순으로 뺀다 (폭을 넓혀도 속도가 사라지지 않게, 아래 shapes).
  const hour = u?.lastHour && u.loading == null ? (net ? u.lastHour.costNoCache : u.lastHour.cost) : null;
  const rateText = hour >= 0.005 ? usd(hour) : null;
  const rate = rateText ? [{ t: ` (${rateText}/h)`, fg: PALETTE.muted, bg: B }] : null;
  // 지출 속도 스파크라인: 최근 1시간 10분 칸 6개를 괄호 안 숫자 뒤에 ($3.00/h ▂▂▂▃▅█). 6칸 합이 숫자와 같다 (#390).
  // 숫자가 보일 때만 붙고, 폭이 모자라면 숫자보다 먼저 뺀다. 그리는 법은 7일 막대와 같다 (가격 모름 칸은 흐린 ▂).
  const bins = u?.lastHourBins?.length ? u.lastHourBins : null;
  const spark = rate && bins ? [{ t: ` (${rateText}/h `, fg: PALETTE.muted, bg: B }, ...weekBar(bins, view.costMode).map((x) => ({ ...x, bg: B })), { t: ')', fg: PALETTE.muted, bg: B }] : null;
  // bar: 7일 금액 뒤의 날짜별 막대. 집계 중이거나 날짜별 값이 없으면 넣지 않는다.
  const bar = u?.loading == null && u?.days7?.length ? [{ t: ' ', bg: B }, ...weekBar(u.days7, view.costMode).map((x) => ({ ...x, bg: B }))] : null;
  const week = (tok, withBar = false) => period(t('hdr.week'), u.week, tok, [], withBar && bar ? bar : []);
  // 장부를 못 읽었으면 화면에 있는 세션(모든 도구)의 누적 토큰이라도 보인다.
  const fallback = [{ t: `${glyphs().sum} ${fmtTokens(sessions.reduce((a, s) => a + (s.host ? 0 : (s.tokens?.total ?? 0)), 0))} tok`, fg: PALETTE.muted, bg: B }];
  const clockSeg = { t: clock(view.data.at), fg: PALETTE.muted, bg: B };
  // 비용은 API 정가 환산이다 (구독 요금제의 실제 청구액이 아님). 폭이 되면 그렇다고 적는다.
  // 설정 파일 prices(#457)로 단가를 바꿨으면 이 표시 뒤에 작은 표지를 붙인다 (긴 이름 '·설정가', 짧은 이름 '*').
  const cfgLong = hasCustomPrices() ? t('hdr.cfgPrice') : '';
  const cfgShort = hasCustomPrices() ? '*' : '';
  const api = { t: `${t(net ? 'hdr.netLong' : 'hdr.apiLong')}${cfgLong}  `, fg: net ? PALETTE.focus : PALETTE.subtle, bg: B };
  const apiShort = { t: `${t(net ? 'hdr.netShort' : 'hdr.apiShort')}${cfgShort} `, fg: net ? PALETTE.focus : PALETTE.subtle, bg: B };
  // 오른쪽 한 줄의 구성. 위에서부터 차례로 시도한다.
  // api: 'long' | 'short' | null, tok: 토큰 수, week: 7일 칸, bar: 7일 막대, budget: 'full'(/$50 와 예상) | 'proj'(예상만) | 'only'(오늘 금액 없이 예상만).
  // clock: false 면 시각을 뺀다 (캐시 제외 기준에서 오늘 비용을 지킬 때만 쓴다).
  // spark: 지출 속도 괄호 안에 스파크라인을 넣는다 (rate 와 같이 쓴다).
  const right = ({ api: a = null, rate: withRate = false, spark: withSpark = false, tok = false, week: withWeek = false, bar: withBar = false, budget = 'full', clock = true }) => {
    const label = a === 'long' ? [api] : a === 'short' ? [apiShort] : [];
    const today = budget === 'only' ? [projApi] : [...period(t('hdr.today'), u.today, tok, withRate ? (withSpark ? spark : rate) : [], budget === 'full' && !net ? ofBudget : []), ...budgetPart(budget)];
    return [...label, ...today, ...(withWeek ? [dot, ...week(tok, withBar)] : []), ...(clock ? [dot, clockSeg] : [])];
  };
  // 토큰 수보다 지출 속도를 남긴다 (#390 D1). 폭을 넓혔을 때 한 번 보인 속도·스파크라인이 사라지지 않게,
  // 스파크라인이 있는 모양을 모두 먼저, 그다음 속도만 있는 모양, 마지막에 속도 없는 모양을 대 본다.
  // 같은 무리 안에서는 7일 막대 → 토큰 수 → API 표시(긴 이름 → 짧은 이름) 순으로 뺀다. 그래서 줄일 때 빠지는 순서는
  // 7일 막대 → 토큰 수 → API 표시 → 스파크라인 → 지출 속도다. 스파크라인을 막대보다 먼저 빼면 폭을 한 칸 넓혔을 때
  // 막대 있는 모양이 들어가며 스파크라인이 사라지므로(폭 단조가 깨짐) 이 순서로 둔다.
  const withRate = (extra) => [
    ...(bar ? [{ api: 'long', tok: true, week: true, bar: true, ...extra }] : []),
    { api: 'long', tok: true, week: true, ...extra },
    { api: 'long', week: true, ...extra },
    { api: 'short', week: true, ...extra },
    { week: true, ...extra },
  ];
  const shapes = [
    ...(spark ? withRate({ rate: true, spark: true }) : []),
    ...(rate ? withRate({ rate: true }) : []),
    ...(bar ? [{ api: 'long', tok: true, week: true, bar: true }] : []),
    { api: 'long', tok: true, week: true },
    { tok: true, week: true },
    { api: 'long', week: true },
    { api: 'short', week: true },
    { week: true },
    { api: 'short' },
    {},
    // 예산이 있을 때만: /$50 을 빼고, 그다음 오늘 금액을 빼서 예상 경고를 시각 바로 앞까지 지킨다.
    ...(bud ? [{ api: 'short', budget: 'proj' }, { budget: 'proj' }] : []),
    // 캐시 제외 화면에서도 'API 예상' 은 기준이 드러나므로 캐시 제외 표시 없이 남길 수 있다.
    ...(projSeg ? [{ api: 'short', budget: 'only' }, { budget: 'only' }] : []),
  ];
  // 7일 장부를 처음 읽는 동안은 오늘·7일·1시간·막대 자리를 진행 줄 하나로 둔다 (집계 중 ▕███░░░░░░░▏ 30%). 좁으면 막대를 뺀다.
  const loading = u?.loading != null ? progressSegs(u.loading, B) : null;
  const rights = loading ? [[...loading.full, dot, clockSeg], [...loading.short, dot, clockSeg], [clockSeg]] : u ? [...shapes.filter((o) => !net || o.api || o.budget === 'only').map(right), [clockSeg]] : [[...fallback, dot, clockSeg], [clockSeg]];
  // 사용량 숫자가 상태 이름보다 중요하므로, 이름을 먼저 줄이고 그래도 모자라면 오른쪽을 줄인다.
  // 시각만 남기 전에는 live 수와 ○ 대기를 먼저 빼서 오늘 비용을 지킨다.
  const fit = (r, narrow, drop) => {
    const left = leftOf(narrow, drop);
    const right = [...r, { t: ' ', bg: B }];
    return segsWidth(left) + segsWidth(right) + 2 <= W ? line([...left, { t: ' '.repeat(W - segsWidth(left) - segsWidth(right)), bg: B }, ...right], W, B) : null;
  };
  const kept = rights.slice(0, -1);
  // 캐시 제외 기준은 '캐시제외' 표시 때문에 9칸이 더 든다. 시각만 남기기 전에 시각을 빼고 '캐시제외 오늘 $5.20' 을 남긴다.
  const bare = u && net && !loading ? [right({ api: 'short', clock: false })] : [];
  const tries = [
    ...kept.flatMap((r) => [[r, false, 0], [r, true, 0]]),
    ...[1, 2].flatMap((drop) => kept.map((r) => [r, true, drop])),
    ...[0, 1, 2].flatMap((drop) => bare.map((r) => [r, true, drop])),
    ...[0, 1, 2].map((drop) => [rights.at(-1), true, drop]),
  ];
  for (const [r, narrow, drop] of tries) {
    const out = fit(r, narrow, drop);
    if (out) return out;
  }
  return line(leftOf(true, 2), W, B);
}

// 집계 진행률은 10% 단위로만 올린다 (다시 그리는 횟수를 줄인다). 막대는 10칸이라 한 칸이 10% 다.
export const progressStep = (r) => Math.min(100, Math.max(0, Math.floor((Number(r) || 0) * 10) * 10));

// 헤더 진행 줄의 조각. full: 글·막대·%, short: 글·% 만.
export function progressSegs(r, bg) {
  const pct = progressStep(r);
  const P = glyphs().progress;
  const filled = pct / 10;
  const label = { t: `${t('hdr.loading')} `, fg: PALETTE.subtle, bg };
  const num = { t: `${pct}%`, fg: PALETTE.muted, bg };
  return {
    full: [label, { t: P.l, fg: PALETTE.faint, bg }, { t: P.fill.repeat(filled), fg: PALETTE.focus, bg }, { t: P.empty.repeat(10 - filled), fg: PALETTE.faint, bg }, { t: P.r + ' ', fg: PALETTE.faint, bg }, num],
    short: [label, num],
  };
}

// 폭이 모자랄 때 도구 이름 대신 쓰는 짧은 이름.
export const TOOL_SHORT = { claude: 'cla', cowork: 'cwk', codex: 'cdx', gemini: 'gem' };

// Claude 한도 조각 (#332): ' · 5h 23% · 7d 41%'. 80% 이상은 예산과 같은 주의색, 95% 이상은 경고색.
function limitSegs(limits) {
  if (!limits) return [];
  const one = (label, w) => (w ? [{ t: ' · ', fg: PALETTE.muted }, { t: `${label} `, fg: PALETTE.muted }, { t: pctText(w.pct), fg: BUDGET_COLOR[pctLevel(w.pct)] ?? PALETTE.text, bold: pctLevel(w.pct) !== 'ok' }] : []);
  return [...one('5h', limits.fiveHour), ...one('7d', limits.sevenDay)];
}

// 도구 하나의 조각. level 0 은 다 보이고, 1 은 토큰 수를 빼고(한도가 있을 때만 쓰는 단계), 2 부터 미설치 글·한도를 빼고, 3 은 이름을 줄인다.
function toolPart(p, level, showEnded) {
  const name = level >= 3 ? TOOL_SHORT[p.tool] : p.tool;
  const extra = level < 2;
  const tok = level < 1;
  const lim = extra ? limitSegs(p.limits) : [];
  // 세션이 없는 도구는 이름만 흐리게 둔다.
  if (!p.live) {
    // 종료 세션을 함께 볼 때는 그 도구의 누적 토큰을 흐리게 남긴다. 기록 폴더가 없으면 미설치로 보인다.
    const more = !extra ? [] : p.missing ? [{ t: ` ${t('tools.missing')}`, fg: PALETTE.subtle, italic: true }] : showEnded && p.count && tok ? [{ t: ` · ${fmtTokens(p.tok)}`, fg: PALETTE.subtle }] : [];
    // 실행 중 표시(▍) 자리를 비우지 않아 조각 사이가 고르게 2칸이다.
    return [{ t: name, fg: PALETTE.subtle }, ...more, ...lim];
  }
  const tc = PALETTE.tools[p.tool];
  return [{ t: glyphs().tool, fg: tc }, { t: name, fg: tc, bold: true }, { t: ` ${p.live}`, fg: PALETTE.text }, ...(tok ? [{ t: ` · ${fmtTokens(p.tok)}`, fg: PALETTE.muted }] : []), ...lim];
}

// 이 기간 동안 세션이 없는 도구는 도구 줄에서 숨긴다 (설정 파일 hideIdleTools 로 끈다).
export const IDLE_TOOL_MS = 7 * 86_400_000;

// 도구의 마지막 사용 시각: 화면의 세션과 기록 폴더(--doctor 점검)의 가장 새 기록. Gemini 탭에는 agy 기록도 들어간다.
// 실행 중인 프로세스가 있으면 지금 쓰는 것으로 본다. 그 도구의 점검 결과가 아직 없으면 null (모름).
export function toolLastUsed(data, tool, now) {
  const checks = data.tools?.tools;
  if (!checks) return null;
  const found = (tool === 'gemini' ? [checks.gemini, checks.agy] : [checks[tool]]).filter(Boolean);
  if (!found.length) return null;
  if (found.some((t) => t.running > 0)) return now;
  const times = [...data.sessions.filter((s) => s.tool === tool).map((s) => s.updatedAt), ...found.map((t) => t.lastAt)].filter((t) => Number.isFinite(t));
  return times.length ? Math.max(...times) : 0;
}

// 도구 줄: 도구마다 실행 중 세션 수와 누적 토큰. 실행 중 세션도 없고 7일 동안 쓰지 않은 도구는 숨기고 끝에
// '미설치: codex  7일 미사용: gemini' 처럼 미설치(기록 폴더 없음)와 미사용을 나눠 적는다 (자리가 모자라면 '미설치: 1  7일 미사용: 1').
// 숨기면 줄에 남는 도구가 하나도 없을 때는 숨기지 않고 예전처럼 흐리게 (미설치 포함) 다 보인다.
// 조각 사이 간격은 2칸. 폭이 모자라면 토큰 수 → 이름 순으로 줄이고, 그래도 넘치면 세션이 없는 도구부터 빼고 +N 으로 뺀 수를 적는다.
// 아주 좁으면 실행 중인 도구가 숨김 표시보다 먼저 남고, 숨김 표시는 중간에서 자르지 않고 뺀다.
export function toolStrip(view, W) {
  const now = view.data.at ?? NOW;
  // Cowork(#304)는 claude 와 따로 센다. 앱 폴더를 찾았거나(--doctor 점검에 있음) 세션이 있을 때만 줄에 넣는다.
  const hasCowork = Boolean(view.data.tools?.tools?.cowork) || view.data.sessions.some((s) => s.tool === 'cowork');
  const all = ['claude', ...(hasCowork ? ['cowork'] : []), 'codex', 'gemini'].map((tool) => {
    const list = view.data.sessions.filter((s) => s.tool === tool);
    const live = list.filter((s) => s.live).length;
    const last = toolLastUsed(view.data, tool, now);
    // Claude 한도 (#332): --statusline 이 저장한 값 중 아직 유효한 것. 한도가 있으면 쉬는 Claude 도 숨기지 않는다.
    const limits = tool === 'claude' ? freshLimits(view.data.limits, now) : null;
    return {
      tool,
      count: list.length,
      live,
      tok: list.reduce((a, s) => a + (s.tokens?.total ?? 0), 0),
      missing: view.data.tools?.tools?.[tool]?.state === 'missing',
      // 실행 중 세션이 있는 도구는 늘 보인다. 마지막 사용을 모르면(점검 전) 숨기지 않는다.
      idle: view.hideIdleTools !== false && !live && !limits && last != null && now - last >= IDLE_TOOL_MS,
      limits,
    };
  });
  const visible = all.filter((p) => !p.idle);
  const parts = visible.length ? visible : all;
  const hidden = all.filter((p) => !parts.includes(p));
  // 숨김 표시: 미설치와 미사용을 나눠 도구 이름을 적고, 자리가 모자라면 개수만 적는다.
  const groups = [['tools.hiddenMissing', hidden.filter((p) => p.missing)], ['tools.hiddenIdle', hidden.filter((p) => !p.missing)]].filter(([, g]) => g.length);
  const note = (named) => groups.map(([key, g]) => ({ t: t(key, { list: named ? g.map((p) => p.tool).join(' ') : g.length }), fg: PALETTE.subtle }));
  const notes = hidden.length ? [note(true), note(false)] : [[]];
  const plus = (n) => (n ? [{ t: `+${n}`, fg: PALETTE.subtle }] : []);
  const build = (shown, level, tail = []) => {
    const gap = { t: '  ' };
    const end = tail.flatMap((x, i) => [...(i ? [{ t: '  ' }] : []), x]);
    return [{ t: ' ' }, ...shown.flatMap((p, i) => [...(i ? [gap] : []), ...toolPart(p, level, view.showEnded)]), ...(end.length ? [...(shown.length ? [gap] : []), ...end] : [])];
  };
  const fits = (x) => segsWidth(x) <= W;
  let segs = null;
  // 한도가 있을 때만 토큰 수를 먼저 빼는 단계(1)를 넣는다. 없으면 예전과 같다.
  for (const level of all.some((p) => p.limits) ? [0, 1, 2, 3] : [0, 2, 3]) {
    for (const note of notes) {
      const s = build(parts, level, note);
      if (fits(s)) {
        segs = s;
        break;
      }
    }
    if (segs) break;
  }
  if (!segs) {
    // 실행 중인 도구를 먼저 남기고, 들어가는 만큼만 원래 순서대로 보인다.
    // 앞 차례 도구가 안 들어가면 거기서 멈춘다 (실행 중인 도구 대신 쉬는 도구가 남지 않게).
    const order = [...parts.filter((p) => p.live), ...parts.filter((p) => !p.live)];
    const greedy = (note) => {
      let kept = [];
      for (const p of order) {
        const next = parts.filter((x) => x === p || kept.includes(x));
        if (!fits(build(next, 3, [...plus(parts.length - next.length), ...note]))) break;
        kept = next;
      }
      return { kept, segs: build(kept, 3, [...plus(parts.length - kept.length), ...note]) };
    };
    // 숨김 표시(개수)를 넣었을 때 실행 중인 도구가 덜 남거나 줄에 안 들어가면 숨김 표시를 뺀다.
    const liveOf = (r) => r.kept.filter((p) => p.live).length;
    const bare = greedy([]);
    const noted = hidden.length ? greedy(notes.at(-1)) : bare;
    segs = fits(noted.segs) && liveOf(noted) >= liveOf(bare) ? noted.segs : bare.segs;
  }
  // 종료 세션 표시는 다 들어갈 때만 붙인다 (잘린 조각이 남지 않게).
  const ended = [{ t: '  ' }, { t: t('tools.ended'), fg: PALETTE.subtle, italic: true }];
  if (view.showEnded && segsWidth(segs) + segsWidth(ended) <= W) segs.push(...ended);
  return line(segs, W);
}

export function tableHeader(c, W) {
  const h = (t, n, align) => ({ t: pad(t, n, align) + ' ', fg: PALETTE.subtle });
  const segs = [{ t: ' '.repeat(c.mark + c.glyph) }, h('TOOL', c.tool)];
  if (c.showModel) segs.push(h('MODEL', c.model));
  segs.push(h('SESSION', c.name));
  if (c.showProject) segs.push(h('PROJECT', c.project));
  segs.push(h('STATUS', c.status), h('TOKENS', c.tokens, 'right'));
  if (c.showCost) segs.push(h('COST', c.cost, 'right'));
  segs.push(h(c.cells ? 'CONTEXT' : 'CTX', c.ctx, c.cells ? 'left' : 'right'), h('IDLE', c.age, 'right'));
  return line(segs, W);
}

// 표에서는 세션 이름과 상태가 먼저 보이도록 나머지 열은 흐리게 둔다.
// hot: 화면에서 비용이 가장 큰 세션들. 그 비용만 돈 색으로 칠한다.
// pinned: p 로 고정한 세션. SESSION 칸 앞에 고정 기호(glyphs().pin)를 붙여 색이 없어도 보이게 한다.
export function sessionRow(s, c, W, selected, frame, hot, costMode = 'api', pinned = false) {
  const waiting = s.status === 'waiting';
  const bg = selected ? PALETTE.bgSelect : waiting ? PALETTE.bgWait : undefined;
  // IDLE: 마지막 활동 후 지난 시간. 지금 일하고 있는 세션은 'now'.
  const working = s.status === 'busy' || s.status === 'shell';
  const idle = working ? 'now' : fmtAgo(NOW - (s.updatedAt ?? 0));
  const ended = s.status === 'ended';
  const tc = PALETTE.tools[s.tool];
  const g = glyph(s, frame);
  // 다음 지시를 기다리는 세션은 상태 글자만 흐리게 한다.
  const pc = s.phase?.kind === 'idle' ? PALETTE.subtle : PHASE_COLOR[s.phase?.kind] ?? PALETTE.muted;
  // 아직 토큰을 하나도 쓰지 않은 세션은 숫자 칸을 비운다. 기다리는 중이면 '아직 지시 없음'.
  const blank = s.lazy || !(s.tokens?.total > 0);
  // 기록을 아직 다 읽지 못한 세션은 덜 찬 숫자 대신 … 를 둔다 (다 읽은 뒤의 0 은 그대로 0).
  const partial = Boolean(s.loading);
  const status = blank && !partial && s.tool !== 'gemini' && (s.status === 'idle' || s.status === 'live') ? t('phase.noPrompt') : statusText(s.phase);
  const segs = [
    { t: selected ? glyphs().select : ' ', fg: PALETTE.focus, bold: true },
    { ...g, t: g.t + ' ' },
    { t: pad(s.tool, c.tool) + ' ', fg: ended ? PALETTE.ended : tc },
  ];
  if (c.showModel) segs.push({ t: pad(shortModel(s.model), c.model) + ' ', fg: ended ? PALETTE.ended : PALETTE.muted });
  // 좁아도 고정 표시는 남기고 이름 칸을 먼저 줄인다 (이름 칸이 2칸 이하면 기호만).
  const mark = glyphs().pin;
  const pin = pinned ? [{ t: c.name >= width(mark) + 2 ? `${mark} ` : mark, fg: ended ? PALETTE.ended : PALETTE.focus, bold: true }] : [];
  // 부모 세션을 못 찾은 claude -p 실행(cron 등)은 이름 앞에 '자동'(auto) 글자를 흐리게 붙인다. 색이 없어도 글자로 구분된다 (#286).
  const autoMark = t('session.auto');
  const auto = s.auto && c.name - segsWidth(pin) >= width(autoMark) + 4 ? [{ t: `${autoMark} `, fg: PALETTE.subtle, italic: true }] : [];
  segs.push(...pin, ...auto, { t: pad(s.name ?? '', c.name - segsWidth(pin) - segsWidth(auto)) + ' ', fg: ended ? PALETTE.ended : PALETTE.text, bold: selected });
  if (c.showProject) segs.push({ t: pad(s.project ?? '', c.project) + ' ', fg: ended ? PALETTE.ended : PALETTE.muted });
  segs.push(
    ...statusCell(status, cacheState(s) ?? toolElapsed(s), c.status, { fg: pc, bold: s.status === 'waiting' }, briefStatus(s), status === statusText(s.phase) ? toolTarget(s.phase) : null),
    { t: pad(partial ? '…' : blank ? '' : fmtTokens(s.tokens.total), c.tokens, 'right') + ' ', fg: ended ? PALETTE.ended : partial ? PALETTE.subtle : PALETTE.muted },
  );
  if (c.showCost) segs.push(partial ? { t: pad('…', c.cost, 'right') + ' ', fg: PALETTE.subtle } : { t: pad(blank ? '' : (hot?.has(s.id) ? glyphs().hot : '') + money(costOf(s, costMode), s.costUnknown), c.cost, 'right') + ' ', fg: s.cost == null || ended ? PALETTE.subtle : hot?.has(s.id) ? PALETTE.money : PALETTE.muted, bold: Boolean(hot?.has(s.id)) });
  segs.push(...(partial ? pendingGauge(c.cells) : gauge(s.context?.used ?? 0, s.context?.window ?? 0, c.cells)), { t: ' ' }, { t: pad(idle, c.age, 'right'), fg: waiting ? PALETTE.wait : PALETTE.subtle });
  // 종료 행은 밝기 말고도 기울임꼴로 구분한다 (색이 없으면 · 글리프와 '종료' 글자로 구분된다).
  return line(ended ? segs.map((x) => ({ ...x, italic: true })) : segs, W, bg);
}

// 세션 행의 STATUS 칸 (뒤 공백 포함). 덧붙일 짧은 글(tag)이 있으면 상태 글 뒤에 ' · 캐시 3:12' 처럼 붙인다.
// tag 는 기다리는 세션의 캐시 남은 시간(cacheState) 또는 작업 중 세션의 도구 경과 시간(toolElapsed)이다. 두 상태가 달라 함께 붙지 않는다.
// 덧붙인 글이 먼저 빠지는 정보다: 다 들어가면 그대로, 상태 글을 TAG_STATUS_MIN 칸까지 줄여 들어가면 줄여서 붙이고, 아니면 뺀다.
// 경고 단계의 덧붙임(tag.warn: 캐시 1분 미만, 도구 10분 이상)은 거꾸로 상태 글보다 오래 남는다 (#264).
// 그때 상태 글은 짧은 문구(brief, 예: '지시 대기')로 바꾸고, 그래도 넘치면 줄이고, 4칸도 안 남으면 덧붙임만 둔다.
// target: 도구 실행 중이면 동사('도구 실행')를 뺀 대상('Bash $ npm test'). 칸이 모자라면 동사부터 빼고 대상과 덧붙임을 남긴다 (#293).
const TAG_STATUS_MIN = 12;
// 경고 덧붙임 앞에 남길 상태 글의 최소 칸. 이보다 좁으면 '지…' 처럼 줄임표만 남으므로 덧붙임만 둔다.
const WARN_HEAD_MIN = 4;
export function statusCell(status, tag, w, look, brief = null, target = null) {
  const plain = [{ t: pad(status, w) + ' ', ...look }];
  // 대상은 상태 글보다 짧을 때만 쓴다.
  const tgt = target && width(target) < width(status) ? target : null;
  if (!tag) return width(status) > w && tgt ? [{ t: pad(tgt, w) + ' ', ...look }] : plain;
  const tagSeg = { t: tag.text, fg: tag.fg, bold: tag.bold, dim: tag.dim };
  const withHead = (text, sep = ' · ') => {
    const room = w - width(sep) - width(tag.text);
    const head = truncate(text, room);
    return [{ t: head, ...look }, { t: sep, fg: PALETTE.subtle }, tagSeg, { t: ' '.repeat(Math.max(0, room - width(head))) + ' ' }];
  };
  const room = w - width(' · ') - width(tag.text);
  if (room >= width(status)) return withHead(status);
  if (tag.warn) {
    // 경고 단계: 원문을 자르기보다 짧은 문구를 먼저 쓴다. · 와 함께 들어가지 않으면 사이를 한 칸으로 줄여 본다.
    const head = tgt ?? (brief && width(brief) < width(status) ? brief : status);
    if (room >= width(head)) return withHead(head);
    if (room + width(' · ') - 1 >= width(head)) return withHead(head, ' ');
    // 줄임표만 남을 만큼 좁으면 상태 글을 빼고 덧붙임만 둔다.
    if (room >= WARN_HEAD_MIN) return withHead(head);
    return [{ ...tagSeg, t: pad(truncate(tag.text, w), w) + ' ' }];
  }
  // 대상이 있으면 동사를 빼고 대상(줄여서라도)과 덧붙임을 남긴다. 4칸도 안 남으면 대상만.
  if (tgt) return room >= WARN_HEAD_MIN ? withHead(tgt) : [{ t: pad(tgt, w) + ' ', ...look }];
  if (room >= Math.min(width(status), TAG_STATUS_MIN)) return withHead(status);
  return plain;
}

// 도구 실행 상태 글에서 동사를 뺀 대상: 'Bash $ npm test' (팀원 수가 있으면 뒤에 붙인다). 도구 실행이 아니면 null.
export function toolTarget(phase) {
  if (phase?.kind !== 'tool' || phase.msg || !phase.args?.what) return null;
  const full = statusText(phase);
  // '도구 실행 · Bash' 에서 '도구 실행 · ' 를 뗀다. 문구 모양이 다르면 쓰지 않는다.
  const verb = statusText({ kind: 'tool', args: { what: '\0' } }).split('\0')[0];
  return verb && full.startsWith(verb) ? full.slice(verb.length) : null;
}

// 경고 덧붙임 앞에 둘 짧은 상태 글. 다음 지시 대기만 짧은 문구가 따로 있고, 나머지는 상태 글을 줄여 쓴다.
const briefStatus = (s) => (s.phase?.kind === 'idle' && s.status === 'idle' ? t('status.idleBrief') : null);

// 기록을 읽는 중인 세션의 CONTEXT 칸: 빈 막대와 … (gauge 와 같은 폭).
const pendingGauge = (cells) => [{ t: glyphs().bar.empty.repeat(cells), fg: PALETTE.faint }, { t: pad('…', 5, 'right'), fg: PALETTE.subtle }];

// 표의 STATUS 칸 글. 응답 대기는 ◆ 와 행 색으로 이미 보이므로 무엇을 허락해 달라는지만 적고, 요청 내용이 없으면 '응답 대기' 를 남긴다.
// 상세 창은 phaseText 의 긴 문구 전체를 보인다.
export const statusText = (phase) => phaseText(phase, { short: true });

// 메인 세션 아래에 붙는 팀원(서브에이전트) 행. 끝나면 잠깐 "완료"로 보였다가 사라진다.
// parentModel: 부모와 같은 모델이면 모델 칸을 비운다. costMode: 'api' | 'net'. parentStatus: 부모 세션 상태 (응답 대기면 멈춘 듯을 붙이지 않는다).
// 경과 시간은 초 단위로 바뀌지만 타이머를 따로 두지 않는다. 작업 중인 팀원이 있으면 ui.mjs animating() 이 이미 참이라
// 스피너 틱(120ms)마다 다시 그리고 있고, 그 틱에 실려 바뀐다. 끝난 팀원(done)은 경과 시간을 그리지 않아 틱을 붙잡지 않는다.
export function memberRow(m, last, c, W, frame, parentModel, costMode = 'api', parentStatus = null) {
  const done = m.status === 'done';
  // 팀원 스피너는 팀원 단계색(작업 중·도구 실행)을, 하는 일 글은 흐린 글자색을 쓴다. 팀원만의 색은 두지 않는다 (#388).
  const g = done ? { t: glyphs().done, fg: PALETTE.subtle } : { t: SPIN[(frame + 3) % SPIN.length], fg: PHASE_COLOR[m.phase?.kind] ?? PALETTE.work, bold: true };
  const branch = last ? glyphs().memberLast : glyphs().member;
  const segs = [
    { t: ' '.repeat(c.mark + c.glyph) },
    { t: pad('  ' + branch, c.tool) + ' ', fg: PALETTE.border },
  ];
  // 같은 타입의 팀원이 여럿이어도 구분되도록, 하는 일(description)을 앞에 두고 타입은 흐리게 붙인다.
  // 팀원 행은 PROJECT 칸이 비므로 그 자리까지 하는 일 글을 이어 쓴다. general-purpose 타입은 정보가 없어 붙이지 않는다.
  const nameW = c.name - 2 + (c.showProject ? c.project + 1 : 0);
  // 이 세션이 띄운 claude -p 실행(m.sdk)은 이름 앞에 -p 를 붙여 서브에이전트와 글자로 구분한다 (#286). 타입 덧붙임은 없다.
  const suffix = m.task && m.name !== 'general-purpose' && !m.sdk ? ` · ${m.name}` : '';
  const label = truncate((m.sdk ? `${t('member.sdk')} ` : '') + (m.task || m.name), nameW);
  const showSuffix = suffix && nameW - width(label) >= width(suffix);
  const started = m.started !== false;
  const sameModel = parentModel && shortModel(m.model) === shortModel(parentModel);
  if (c.showModel) segs.push({ t: pad(started && !sameModel ? shortModel(m.model) : '', c.model) + ' ', fg: PALETTE.subtle });
  segs.push(
    { ...g, t: g.t + ' ' },
    { t: label, fg: done ? PALETTE.subtle : PALETTE.muted },
    { t: pad(showSuffix ? suffix : '', nameW - width(label)) + ' ', fg: PALETTE.subtle },
  );
  // 팀원 행은 CONTEXT·IDLE 칸이 비므로 그 자리(둘 사이 공백 포함)에 작업 중 경과 시간과 '멈춘 듯' 을 오른쪽 맞춤으로 둔다.
  // 두 칸은 폭과 상관없이 늘 있는 열이라, 좁아지면 이름·STATUS 가 먼저 줄고 경과 시간은 남는다 (세션 행의 IDLE 과 같은 규칙).
  // '멈춘 듯' 은 글자로 적어 색이 없어도 구분되고, 흐린 색으로만 둔다. 놓는 곳은 위에서부터 들어가는 첫 자리다:
  // 끝 칸에 '멈춘 듯 3m12s' → STATUS 칸 앞 (CTX 5칸만 남는 폭) → STATUS 칸도 그보다 좁으면 경과 시간 뒤에 '?' 하나 (3m12s?).
  // 경과 시간 앞에는 glyphs().elapsed(◷, SAFE 세트는 ~)를 붙여 세션 행 IDLE(마지막 활동 후)과 구분한다 (#265).
  const tailW = c.ctx + 1 + c.age;
  const elapsed = !done && Number.isFinite(m.startedAt) ? glyphs().elapsed + fmtElapsed(NOW - m.startedAt) : '';
  const stalled = !done && memberStalled(m, NOW, parentStatus) ? t('member.stalled') : '';
  const both = stalled && elapsed ? width(stalled) + 1 + width(elapsed) <= tailW : Boolean(stalled);
  const before = stalled && !both && c.status >= width(stalled) + 1;
  const quest = stalled && !both && !before;
  const inStatus = before ? [{ t: `${stalled} `, fg: PALETTE.subtle, italic: true }] : [];
  segs.push(
    ...inStatus,
    { t: pad(statusText(m.phase), Math.max(0, c.status - segsWidth(inStatus))) + ' ', fg: done ? PALETTE.subtle : PHASE_COLOR[m.phase?.kind] ?? PALETTE.muted },
    { t: pad(m.loading ? '…' : started ? fmtTokens(m.tokens ?? 0) : '', c.tokens, 'right') + ' ', fg: done || m.loading ? PALETTE.subtle : PALETTE.muted },
  );
  if (c.showCost) segs.push({ t: pad(m.loading ? '…' : started ? money(costOf(m, costMode), m.costUnknown) : '', c.cost, 'right') + ' ', fg: done || m.loading ? PALETTE.subtle : PALETTE.muted });
  const mark = stalled && both ? [{ t: stalled, fg: PALETTE.subtle, italic: true }, ...(elapsed ? [{ t: ' ' }] : [])] : [];
  const time = elapsed ? [{ t: elapsed, fg: PALETTE.subtle }, ...(quest ? [{ t: '?', fg: PALETTE.subtle, italic: true }] : [])] : [];
  if (mark.length || time.length) segs.push({ t: ' '.repeat(Math.max(0, tailW - segsWidth([...mark, ...time]))) }, ...mark, ...time);
  // 끝난 팀원은 종료 행처럼 기울임꼴로 둔다.
  return line(done ? segs.map((x) => ({ ...x, italic: true })) : segs, W);
}

// 세션이 없을 때: aitop --doctor 와 같은 도구별 점검 줄과 종료 세션 보기 안내.
// 색 이름만 두고 그릴 때 PALETTE 에서 읽는다. 실행 중 테마를 바꿔도 따라간다 (#389).
export const MARK_TOKEN = { ok: 'ok', missing: 'warn', limited: 'muted' };

export function emptyLines(view, W) {
  const tools = Object.values(view.data.tools?.tools ?? {});
  // 프로세스는 실행 중인데 읽을 기록이 없으면 그 사실과 다음 할 일을 첫 줄에 적는다 (실행 1 과 '세션 없음' 이 엇갈리지 않게).
  const running = tools.filter((r) => r.running > 0 && !r.records).map((r) => r.tool);
  const head = running.length
    ? [line([{ t: `   ${t('empty.procs', { list: running.join(' ') })}`, fg: PALETTE.muted, italic: true }], W), line([{ t: `   → ${t('empty.procsHint')}`, fg: PALETTE.subtle }], W)]
    : [line([{ t: `   ${t(view.showEnded ? 'empty.none24' : 'empty.none')}`, fg: PALETTE.muted, italic: true }], W)];
  const out = [...head, line([], W)];
  const pathW = Math.max(0, ...tools.map((r) => width(r.path)));
  for (const r of tools) {
    const d = describe(r, NOW);
    // 일부 지원(○)은 폭이 모호한 글자라 기호 세트를 따른다.
    const mark = r.state === 'limited' ? glyphs().idle : d.mark;
    out.push(line([{ t: `   ${mark} `, fg: PALETTE[MARK_TOKEN[r.state]], bold: true }, { t: pad(r.tool, 7), fg: PALETTE.tools[r.tool], bold: true }, { t: pad(d.state, 10), fg: PALETTE.text }, { t: pad(d.path, pathW + 2), fg: PALETTE.muted }, { t: d.detail, fg: PALETTE.subtle }], W));
    if (d.hint) out.push(line([{ t: `            → ${d.hint}`, fg: PALETTE.subtle }], W));
  }
  if (!view.showEnded) out.push(line([], W), line([{ t: `   ${t('empty.show')}`, fg: PALETTE.subtle }, { t: 'e', fg: PALETTE.text, bold: true }, { t: t('empty.or'), fg: PALETTE.subtle }, { t: 'aitop --all', fg: PALETTE.text }], W));
  return out;
}

// 화면에 보이는 세션 중 비용이 가장 큰 두 개 (0 보다 클 때만).
export function topCost(sessions, costMode = 'api') {
  const v = (s) => costOf(s, costMode) ?? 0;
  const top = sessions.filter((s) => v(s) > 0 && s.status !== 'ended').sort((a, b) => v(b) - v(a)).slice(0, 2);
  return new Set(top.map((s) => s.id));
}

// 표를 둥근 상자로 감싼다. 안쪽 줄은 이미 폭 W-4 로 그려져 있다.
export function tableBox(inner, W, count) {
  const e = glyphs().edge.normal;
  const ln = (t) => style({ fg: PALETTE.border }) + t + RESET;
  const title = ` ${t('table.title', { n: count })} `;
  const top = line([{ t: e.tl + e.h, fg: PALETTE.border }, { t: title, fg: PALETTE.muted }, { t: e.h.repeat(Math.max(0, W - 3 - width(title))) + e.tr, fg: PALETTE.border }], W);
  return [top, ...inner.map((l) => ln(`${e.v} `) + l + ln(` ${e.v}`)), line([{ t: e.bl + e.h.repeat(W - 2) + e.br, fg: PALETTE.border }], W)];
}

// 이 높이 이상이면 세션 표를 상자로 감싼다 (상자 테두리에 두 줄이 든다).
export const TABLE_BOX_H = 30;

// 묶음 이름. 응답 대기·고정·폴더 없음 묶음은 order.mjs 가 ko 이름을 붙이므로 화면에서 지금 언어로 바꾼다.
const groupName = (g) => (g.waiting ? t('group.waiting') : g.pinned ? t('group.pinned') : g.name === NO_FOLDER ? t('group.noFolder') : g.name);

// 묶기(g) 화면의 묶음 머리 한 줄: 이름 · 세션 수 · 묶음 비용. 세션 행보다 한 단계 흐리게 둔다.
export function groupRow(g, W) {
  return line([
    { t: `  ${glyphs().group} `, fg: PALETTE.subtle },
    { t: groupName(g), fg: PALETTE.muted, bold: true },
    { t: `  ${t('group.count', { n: g.count })}`, fg: PALETTE.subtle },
    ...(g.cost > 0 || g.unknown ? [{ t: ' · ', fg: PALETTE.subtle }, { t: money(g.cost, g.unknown), fg: PALETTE.muted }] : []),
  ], W);
}

// 원격 구분 줄 (#308): '── dev · 3 세션 · 10초 전 ──', 실패하면 '── dev · 연결 안 됨 (시간 초과) ──', 첫 결과 전에는 '── dev · 연결 중… ──'.
// r 은 remote.mjs 폴러의 상태({ name, ok, error, pending, at }), n 은 이 구획에 보이는 세션 수.
// 폭이 모자라면 호스트 이름을 먼저 줄이고 상태 글은 남긴다.
export function remoteAgo(at, now = NOW) {
  if (!at) return '';
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  return sec < 60 ? t('remote.secAgo', { n: sec }) : t('remote.minAgo', { n: Math.floor(sec / 60) });
}

export function remoteRow(r, n, W) {
  const h = glyphs().rule;
  const down = !r.ok && !r.pending;
  // 잠깐 끊겨 직전 세션을 남겨 둔 동안(n > 0)은 실패 뒤에 그 세션을 받은 시각을 붙인다.
  const ago = r.at ? ` · ${remoteAgo(r.at)}` : '';
  const state = !r.ok && r.pending ? t('remote.pending') : down ? `${t('remote.down', { why: t(`remote.err.${r.error ?? 'unreachable'}`) })}${n ? ago : ''}` : `${t('remote.count', { n })}${ago}`;
  const tail = ` · ${state} `;
  const room = Math.max(1, W - 3 - width(tail) - 2);
  const name = truncate(r.name, room);
  return line([
    { t: `${h}${h} `, fg: PALETTE.border },
    { t: name, fg: PALETTE.muted, bold: true },
    { t: tail, fg: down ? PALETTE.warn : PALETTE.subtle },
    { t: h.repeat(Math.max(0, W - 3 - width(name) - width(tail))), fg: PALETTE.border },
  ], W);
}
