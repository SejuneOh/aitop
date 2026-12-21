// Overview 패널 2: 비용 (#477). 순수 함수다. 실시간 화면의 메뉴 탭 3 비용이 탭 본문 전체 크기로 그린다 (#489, ui/tabs.mjs).
// 데이터는 수집 결과(view.data)의 usage 하나다 (claude-ledger.mjs summarize):
//   today·week (cost·costNoCache), lastHour ($/h), hourly (#460 시간 칸 48개), books (최근 7일 기록별 장부), loading.
// 비용 기준(costMode: 'api' | 'net')은 합계·$/h·도구별에 그대로 쓴다. 시간 칸(hourly)과 모델별 몫은 장부가 API 환산 값만
// 모으므로 캐시 제외 기준에서도 API 환산이고, 그때는 그 줄에 'API' 라고 적는다.
// 'Claude' 줄은 Claude Code 와 Cowork 의 합이다: 장부가 Cowork 기록도 tool 'claude' 로 모은다 (claude-ledger.mjs assemble).
// Gemini CLI 는 장부가 없어 프로세스만 보인다 (#458).
import { width } from '../../text.mjs';
import { PALETTE } from '../theme.mjs';
import { glyphs } from '../glyphs.mjs';
import { clip, filledCells, line, money, rule, segsWidth, shortModel } from '../draw.mjs';
import { brailleArea } from '../graph.mjs';
import { progressStep } from '../table.mjs';
import { buildReport } from '../../report.mjs';
import { dayKey } from '../../sources/common.mjs';
import { hasCustomPrices } from '../../pricing.mjs';
import { t } from '../../i18n.mjs';

// 그래프가 보는 시간 수.
export const COST_HOURS = 24;
// 도구별 줄의 장부 도구 이름과 i18n 키. 장부 도구는 claude·codex·agy 셋뿐이다 (report.mjs TOOLS).
const TOOL_ROWS = [
  ['claude', 'ov.cost.tool.claude'],
  ['codex', 'ov.cost.tool.codex'],
  ['agy', 'ov.cost.tool.agy'],
];
// 그래프 높이 범위 (줄).
const GRAPH_MIN = 2;
const GRAPH_MAX = 6;

const finite = (x) => (Number.isFinite(x) ? x : 0);
// 축 눈금용 짧은 금액: 10 이상은 정수, 그 아래는 소수 둘째 자리 (머리줄 usd 와 같다).
const usd = (x) => (x >= 10 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x.toFixed(2)}`);
const modeCost = (x, mode) => (x ? (mode === 'net' ? (x.costNoCache ?? null) : (x.cost ?? null)) : null);

// 패널이 쓰는 숫자를 한곳에서 만든다. 시험과 화면이 같은 값을 보게 내보낸다.
export function costData(data, { costMode = 'api', now } = {}) {
  const u = data?.usage ?? null;
  const at = now ?? u?.now ?? data?.at ?? Date.now();
  const today = u?.today ?? null;
  const loading = u?.loading != null;
  // 오늘 도구별: 장부 books 의 오늘 칸. 캐시 제외 기준이면 날짜 칸의 costNoCache.
  const key = dayKey(at);
  const tools = Object.fromEntries(TOOL_ROWS.map(([tool]) => [tool, { cost: 0, unknown: false }]));
  for (const b of u?.books ?? []) {
    const d = b?.days?.[key];
    if (!d || !tools[b.tool]) continue;
    tools[b.tool].cost += finite(modeCost(d, costMode));
    if (d.unknown) tools[b.tool].unknown = true;
  }
  // 오늘 모델별: buildReport (리포트 --by model --days 1 과 같은 숫자, API 환산).
  const rep = u?.books?.length ? buildReport(u.books, { by: 'model', days: 1, now: at }) : null;
  const models = rep ? rep.columns.map((name) => ({ name, cost: rep.total.items[name].cost, unknown: rep.total.items[name].unpriced })) : [];
  // 시간 칸: 지금 칸까지 최근 24칸 (오래된 칸 → 지금 칸).
  const hours = Array.isArray(u?.hourly) ? u.hourly.slice(-COST_HOURS) : [];
  // 캐시 몫: API 환산 - 캐시 제외 = 캐시 읽기·쓰기에 든 API 환산 금액 (기획서 0절의 '캐시 절약' 식).
  const cache = today && Number.isFinite(today.cost) && Number.isFinite(today.costNoCache) ? Math.max(0, today.cost - today.costNoCache) : null;
  return {
    ledger: Boolean(u),
    loading,
    progress: loading ? progressStep(u.loading) : null,
    today: today ? modeCost(today, costMode) : null,
    todayUnknown: Boolean(today?.unknown),
    week: u?.week ? modeCost(u.week, costMode) : null,
    weekUnknown: Boolean(u?.week?.unknown),
    rate: u?.lastHour && !loading ? modeCost(u.lastHour, costMode) : null,
    cache,
    tools,
    models,
    hours,
    now: at,
  };
}

// 제목 오른쪽 보조 정보: '24h · API 환산' 또는 '24h · 캐시 제외'. 설정 가격(#457)을 쓰면 '·설정가' 를 붙인다.
export function costMeta(data, { costMode = 'api' } = {}) {
  const net = costMode === 'net';
  return [{ t: `${t('ov.cost.span')} · ${t(net ? 'ov.cost.net' : 'ov.cost.api')}${hasCustomPrices() ? t('ov.cost.cfg') : ''}`, fg: net ? PALETTE.focus : PALETTE.subtle }];
}

// 첫 줄: 오늘 $117 ($17/h)  7일 $1,589  캐시 몫 $412. 폭이 모자라면 캐시 몫, $/h 순으로 뺀다. 집계 중이면 끝에 '집계 중 60%'.
function summary(d, w) {
  const today = [{ t: `${t('ov.cost.today')} `, fg: PALETTE.muted }, { t: money(d.today, d.todayUnknown), fg: PALETTE.money, bold: true }];
  const rate = d.rate >= 0.005 ? [{ t: ` (${usd(d.rate)}/h)`, fg: PALETTE.subtle }] : [];
  const week = [{ t: `  ${t('ov.cost.week')} `, fg: PALETTE.muted }, { t: money(d.week, d.weekUnknown), fg: PALETTE.money, bold: true }];
  const cache = d.cache > 0 ? [{ t: `  ${t('ov.cost.cache')} `, fg: PALETTE.muted }, { t: money(d.cache), fg: PALETTE.ok }] : [];
  const load = d.loading ? [{ t: `  ${t('ov.cost.loading', { pct: d.progress })}`, fg: PALETTE.caution }] : [];
  for (const segs of [
    [...today, ...rate, ...week, ...cache, ...load],
    [...today, ...rate, ...week, ...load],
    [...today, ...week, ...load],
    [...today, ...week],
  ])
    if (segsWidth(segs) <= w) return segs;
  return today;
}

// 값 목록(시간 칸 n 개)을 그래프 점 p 개로 늘리거나 줄인다. 늘릴 때는 칸 값을 그대로 이어 붙이고(계단), 줄일 때는 평균.
export function spread(values, p) {
  const n = values.length;
  if (!n || p <= 0) return [];
  return Array.from({ length: p }, (_, i) => {
    const a = Math.floor((i * n) / p);
    const b = Math.max(a + 1, Math.floor(((i + 1) * n) / p));
    let s = 0;
    for (let j = a; j < b; j++) s += finite(values[j]);
    return s / (b - a);
  });
}

// 시간 축 한 줄 (cols 칸): 로컬 시각 0·6·12·18시 자리에 'HH', 오른쪽 끝에 '지금'. 겹치는 눈금은 뺀다.
// hours: 그래프와 같은 시간 칸 (칸 시작 시각 at). tail: 오른쪽 끝 말 앞에 붙일 말 (캐시 제외 기준의 'API').
export function hourAxis(hours, cols, tail = '') {
  if (cols <= 0) return '';
  const now = t('ov.cost.now');
  const end = tail ? `${tail} ${now}` : now;
  const room = cols - width(end) - 1;
  const cells = Array(Math.max(0, room)).fill(' ');
  let free = 0;
  hours.forEach((h, j) => {
    const hr = new Date(h.at).getHours();
    if (hr % 6) return;
    const x = Math.round((j * cols) / hours.length);
    if (x < free || x + 2 > room) return;
    const label = String(hr).padStart(2, '0');
    cells[x] = label[0];
    cells[x + 1] = label[1];
    free = x + 3;
  });
  const left = cells.join('');
  return room >= 0 ? `${left} ${end}` : ' '.repeat(cols);
}

// 24시간 그래프 rows 줄 + 시간 축 한 줄. 왼쪽에 눈금(맨 위 최대 $/h, 맨 아래 0).
function graph(d, w, rows, axis, net) {
  const values = d.hours.map((h) => finite(h.cost));
  const max = Math.max(0, ...values);
  // 맨 위 눈금은 그래프의 최대 $/h. 비었으면 비우고 맨 아래 0 만 둔다.
  const top = max > 0 ? usd(max) : '';
  const yw = Math.max(1, width(top));
  const cols = Math.max(0, w - yw - 1);
  const out = [];
  const g = brailleArea(spread(values, cols * 2), cols, rows, max);
  const empty = !(max > 0);
  const msg = t(d.ledger ? 'ov.cost.noHours' : 'ov.cost.noLedger');
  for (let i = 0; i < rows; i++) {
    const label = i === 0 ? top : i === rows - 1 ? '0' : '';
    const y = { t: `${' '.repeat(yw - width(label))}${label} `, fg: PALETTE.subtle };
    // 비었으면 가운데 줄에 사유를 적는다.
    if (empty && i === Math.floor((rows - 1) / 2)) out.push([y, { t: msg, fg: PALETTE.subtle }]);
    else out.push([y, { t: g[i] ?? '', fg: PALETTE.money }]);
  }
  if (axis) out.push([{ t: ' '.repeat(yw + 1) }, { t: hourAxis(d.hours.length ? d.hours : [], cols, net ? t('ov.cost.apiShort') : ''), fg: PALETTE.faint }]);
  return out;
}

// 도구별 (오늘): 이름 + 막대 + 몫 % + 금액. 막대가 3칸보다 좁으면 막대를 뺀다.
function toolLines(d, w) {
  const BAR = glyphs().bar;
  const rows = TOOL_ROWS.map(([tool, key]) => ({ tool, name: t(key), ...d.tools[tool] }));
  const total = rows.reduce((a, r) => a + r.cost, 0);
  const amounts = rows.map((r) => (d.ledger ? money(r.cost, r.unknown && !(r.cost > 0)) : '-'));
  const gem = t('ov.cost.tool.gemini');
  const nameW = Math.max(...rows.map((r) => width(r.name)), width(gem)) + 1;
  const mw = Math.max(7, ...amounts.map(width));
  const bw = w - nameW - 1 - 4 - 1 - mw;
  const out = rows.map((r, i) => {
    const fg = PALETTE.tools[r.tool] ?? PALETTE.text;
    const share = total > 0 ? r.cost / total : 0;
    const pct = total > 0 ? `${Math.round(share * 100)}%` : '-';
    const full = bw >= 3 && total > 0 ? filledCells(share, bw) : 0;
    const bar = bw >= 3 ? [{ t: BAR.fill.repeat(full), fg }, { t: BAR.empty.repeat(bw - full), fg: PALETTE.faint }, { t: ' ' }] : [];
    return [
      { t: r.name + ' '.repeat(nameW - width(r.name)), fg, bold: true },
      ...bar,
      { t: pct.padStart(4), fg: PALETTE.text },
      { t: ' ' + amounts[i].padStart(mw), fg: PALETTE.money, bold: r.cost > 0 },
    ];
  });
  out.push([{ t: gem + ' '.repeat(nameW - width(gem)), fg: PALETTE.tools.gemini, bold: true }, { t: t('ov.cost.noGemini'), fg: PALETTE.subtle }]);
  return out;
}

// 모델별 (오늘): 'opus-5-5 $70.10  gpt-5.5 $31.60' 를 n 줄에 들어가는 만큼. 장부에 오늘 몫이 없으면 사유 한 줄.
function modelLines(d, w, n) {
  if (!d.models.length) return [[{ t: t(d.ledger ? 'ov.cost.noModels' : 'ov.cost.noLedger'), fg: PALETTE.subtle }]];
  const out = [];
  let cur = [];
  for (const m of d.models) {
    const item = [{ t: `${shortModel(m.name)} `, fg: PALETTE.muted }, { t: money(m.cost, m.unknown), fg: PALETTE.money, bold: true }];
    const gap = cur.length ? [{ t: '  ' }] : [];
    if (segsWidth([...cur, ...gap, ...item]) <= w) {
      cur.push(...gap, ...item);
      continue;
    }
    if (cur.length) out.push(cur);
    if (out.length >= n) return out;
    cur = item;
  }
  if (cur.length && out.length < n) out.push(cur);
  return out;
}

// 패널 본문. w: 안쪽 폭, h: 안쪽 높이 (메뉴 탭 화면이 둘레 여백을 둔다, #489).
// 돌려주는 것: 조각 배열의 배열 (줄마다 [{ t, fg, bold }]), 길이 h 이하. line(segs, w) 로 감싸 그린다.
// 높이가 모자라면 모델별 → Gemini 줄 → 도구별 → 시간 축 순으로 빼고, 그래프는 2~6줄 사이에서 남는 높이를 쓴다.
// opts: { costMode: 'api' | 'net', now }.
export function costSegs(data, w, h, opts = {}) {
  const W = Math.max(0, Math.floor(w) || 0);
  const H = Math.max(0, Math.floor(h) || 0);
  if (!H || !W) return [];
  const net = opts.costMode === 'net';
  const d = costData(data, opts);
  const out = [summary(d, W)];
  if (H === 1) return out.map((segs) => clip(segs, W));
  // 들어갈 구역을 고른다. 고정 줄: 첫 줄 1 + 축 1 + 도구별(머리 1 + 3 + Gemini 1) + 모델별(머리 1 + 1).
  let axis = true;
  let tools = true;
  let gem = true;
  let models = true;
  const fixed = () => 1 + (axis ? 1 : 0) + (tools ? 4 + (gem ? 1 : 0) : 0) + (models ? 2 : 0);
  for (const drop of [() => (models = false), () => (gem = false), () => (tools = false), () => (axis = false)]) {
    if (H - fixed() >= GRAPH_MIN) break;
    drop();
  }
  const rows = Math.max(1, Math.min(GRAPH_MAX, H - fixed()));
  // 그래프가 다 차고도 남으면 모델별을 한 줄 더 쓴다.
  const modelRows = models && H - fixed() > GRAPH_MAX ? 2 : 1;
  out.push(...graph(d, W, rows, axis, net));
  if (tools) {
    out.push(rule([{ t: t('ov.cost.byTool'), fg: PALETTE.muted }], null, W));
    const tl = toolLines(d, W);
    out.push(...(gem ? tl : tl.slice(0, -1)));
  }
  if (models) {
    out.push(rule([{ t: t('ov.cost.byModel'), fg: PALETTE.muted }], net ? t('ov.cost.apiShort') : null, W));
    out.push(...modelLines(d, W, modelRows));
  }
  // 좁은 폭에서 넘치는 줄(이름·금액 등)은 w 에서 자른다.
  return out.slice(0, H).map((segs) => clip(segs, W));
}

// 패널 함수: line() 으로 그린 줄 배열 (ANSI 포함, 줄마다 폭 w). 상자 안에 넣을 때는 costSegs 를 box() 의 rightLines 로 넘겨도 된다.
export const costPanel = (data, w, h, opts = {}) => costSegs(data, w, h, opts).map((segs) => line(segs, Math.max(0, Math.floor(w) || 0)));
