// 모니터 화면 m (#441, #448): 이 기기에서 실행 중인 AI 세션마다 지난 24시간을 1시간 칸 잔디(GitHub 기여 그래프 방식)로 보인다.
// 순수 함수다: 지금 시각(now)을 인자로 받고, 숫자는 세션 데이터와 bin 이 view.sys 에 넣어 준 수집기(sysstat.mjs) 값만 쓴다.
//   잔디: 세션마다 이미 있는 시간별 토큰 장부(s.activity, sources/common.mjs activitySeries). 상세 칸 '최근 활동 24시간' 막대와 같은 데이터다.
//   view.sys = { latest } (createSysStat 의 latest() 결과). 없으면 숫자 자리는 '-'.
//   view.wsl: WSL 이면 머리 줄에 WSL 을 붙인다 (CPU·RAM 이 WSL 가상 머신의 것이라).
// 배치: 60x12 미만은 숫자 한 줄. 그 위는 머리 줄, PC 한 줄, 세션별 잔디, 범례, 고른 세션 요약.
// 줄은 늘 화면 폭에 딱 맞는다. 좁으면 비용 칸, 도구 칸 순으로 빼고, 그래도 안 되면 최근 12시간만. 넓으면 이름 칸만 넓어진다.
// 그린 세션 순서를 view.monitorIds 에, 한 쪽 줄 수를 view.monitorPage 에 남긴다 (keys.mjs 가 쓴다).
import { fmtElapsed, fmtTokens, pad, width } from '../text.mjs';
import { PALETTE } from './theme.mjs';
import { clock, costOf, filledCells, glyph, line, money, toolElapsed } from './draw.mjs';
import { glyphs } from './glyphs.mjs';
import { layoutOf } from './layout.mjs';
import { ACT_MS, activitySeries } from '../sources/common.mjs';
import { callsYou, isStopped } from '../attention.mjs';
import { phaseText, t } from '../i18n.mjs';

// 85% 이상은 주의 색 (컨텍스트 게이지와 같은 기준).
export const WARN_AT = 0.85;
// 잔디 단계 수 (0 은 빈 칸이라 따로).
export const HEAT_LEVELS = 4;
// 세션 줄 칸: 앞(선택 표시 1 + 상태 기호 1 + 공백 1), 도구, 오늘 토큰('  354k'), 오늘 비용('  ~$12,345' 까지, 앞 두 칸 띄움).
// 오늘 토큰·비용과 그 위 제목('오늘 토큰 · 비용')은 모두 줄 오른쪽 끝에 맞춘다.
const LEAD = 3;
const TOOL_W = 8;
const TOK_W = 6;
const COST_W = 10;
// 이름 칸이 이보다 좁아지면 비용 → 도구 → 24시간 순으로 뺀다.
export const NAME_MIN = 12;
// 세션 줄이 이만큼(세션이 더 적으면 그 수만큼) 들어가지 않으면 빈 줄 → 범례 → 고른 세션 요약 순으로 뺀다.
const ROWS_MIN = 3;
// 시각 눈금 간격(시간).
const TICK_HOURS = 3;

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

// 초당 바이트: 1.2MB/s, 84KB/s.
export function fmtRate(n) {
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n >= MB) return `${(n / MB).toFixed(1)}MB/s`;
  if (n >= KB) return `${Math.round(n / KB)}KB/s`;
  return `${Math.round(n)}B/s`;
}

const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '-');
const warnFg = (v, fg = PALETTE.text) => (Number.isFinite(v) && v >= WARN_AT ? PALETTE.caution : fg);
const two = (n) => String(n).padStart(2, '0');

// 화면에 둘 세션: 이 기기에서 실행 중인 세션 (원격 세션은 시간별 장부를 받지 않는다). 받은 순서(collect 의 정렬) 그대로.
// 팀원(서브에이전트)은 따로 줄을 두지 않는다: 팀원 토큰은 이미 부모 세션 장부에 더해져 있다 (claude.mjs sessionTotals).
export const monitorSessions = (sessions) => (sessions ?? []).filter((s) => s.live && !s.host);

// 상태 묶음: 머리 줄 수와 범례가 쓴다. 응답 대기, 멈춤, 작업 중, 그 밖(쉼).
export function stateOf(s) {
  if (callsYou(s) || s.status === 'waiting') return 'wait';
  if (isStopped(s)) return 'stop';
  if (s.status === 'busy' || s.status === 'shell') return 'work';
  return 'idle';
}

// 로컬 자정.
const midnight = (now) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

// 세션 한 줄의 숫자. series: 오래된 칸 → 지금 칸, n 칸. 장부가 없는 세션(Gemini CLI 처럼 토큰을 모르는 것)은 known=false.
// 오늘 토큰: 로컬 자정 뒤에 끝나는 칸의 합. 오늘 비용: 세션 비용을 오늘 토큰 몫으로 나눈 추정 (시간별 비용 장부는 없다).
// busiest: 보이는 칸 중 가장 많이 쓴 칸 { at(칸 시작 ms), v }. 쓴 칸이 없으면 null.
export function sessionStats(s, now, n = 24, costMode = 'api') {
  const known = s.activity != null && typeof s.activity === 'object';
  const all = known ? activitySeries(s.activity, now) : Array(24).fill(0);
  const series = all.slice(-n).map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const last = Math.floor(now / ACT_MS) * ACT_MS;
  const from = midnight(now);
  let today = 0;
  all.forEach((x, i) => {
    const start = last - (all.length - 1 - i) * ACT_MS;
    if (start + ACT_MS > from && Number.isFinite(x) && x > 0) today += x;
  });
  const total = s.tokens?.total;
  const cost = costOf(s, costMode);
  const todayCost = known && cost != null && total > 0 ? (cost * Math.min(1, today / total)) : null;
  let busiest = null;
  series.forEach((v, i) => {
    if (v > 0 && (!busiest || v > busiest.v)) busiest = { at: last - (series.length - 1 - i) * ACT_MS, v };
  });
  return { known, series, today: known ? today : null, todayCost, costUnknown: Boolean(s.costUnknown), busiest };
}

// 세션별 오늘 비용은 추정이라 ~ 를 붙인다 (~$0.29). 세션 비용을 오늘 토큰 몫으로 나눈 값이라 PC 한 줄의 오늘 비용(장부)과 합이 맞지 않을 수 있다.
const estCost = (st) => {
  if (st.todayCost == null) return '-';
  const m = money(st.todayCost, st.costUnknown);
  return m === '-' ? m : `~${m}`;
};

// 진하기: 0 은 빈 칸, 그 밖은 max(화면에 보이는 모든 칸의 최댓값) 기준 1~4.
// 딱 단계 경계인 값이 소수 오차로 한 단계 올라가지 않게 아주 작은 값을 빼고 올림한다 (draw.mjs levelBar 와 같다).
export function heatLevel(v, max) {
  if (!(v > 0) || !(max > 0)) return 0;
  return Math.min(HEAT_LEVELS, Math.max(1, Math.ceil((v / max) * HEAT_LEVELS - 1e-9)));
}

const heatCell = (l) => ({ t: glyphs().heat[l], fg: PALETTE.heat[l] });

// 줄 칸 정하기. 넓으면 이름 칸만 넓어지고, 좁으면 비용 → 도구 → 24시간 순으로 뺀다.
// right: 잔디 오른쪽 칸 폭 (오늘 토큰·비용, 그리고 그 위 눈금 줄 제목 '오늘 토큰 · 비용' 이 들어갈 자리).
// 제목은 눈금 단위('시', 2칸)와 두 칸 띄운 뒤에 선다 (시안: '12시  오늘 토큰 · 비용').
export function monitorColumns(W) {
  const tries = [
    [24, true, true],
    [24, true, false],
    [24, false, false],
    [12, true, true],
    [12, true, false],
    [12, false, false],
  ];
  let c = null;
  for (const [hours, tool, cost] of tries) {
    const label = t(cost ? 'mon.colTokCost' : 'mon.colTok');
    const right = Math.max(TOK_W + (cost ? COST_W : 0), 4 + width(label));
    const name = W - LEAD - (tool ? TOOL_W : 0) - hours * 2 - right;
    c = { hours, tool: tool ? TOOL_W : 0, cost: cost ? COST_W : 0, right, tok: right - (cost ? COST_W : 0), name, label };
    if (name >= NAME_MIN) return c;
  }
  return { ...c, name: Math.max(1, c.name) };
}

// ' ── 제목 ────────── 메타 ─ ' (앞뒤 한 칸). 폭이 모자라면 메타부터 뺀다.
function sectionRule(label, meta, W) {
  const h = glyphs().rule;
  const fg = PALETTE.border;
  const head = [{ t: ` ${h}${h} `, fg }, { t: label, fg: PALETTE.muted, bold: true }, { t: ' ', fg }];
  const tail = [{ t: ` ${meta} `, fg: PALETTE.subtle }, { t: `${h} `, fg }];
  const w = (segs) => segs.reduce((a, x) => a + width(x.t), 0);
  const withMeta = meta && w(head) + w(tail) + 2 <= W;
  const used = w(head) + (withMeta ? w(tail) : 1);
  return line([...head, { t: h.repeat(Math.max(0, W - used)), fg }, ...(withMeta ? tail : [{ t: ' ' }])], W);
}

// 게이지 ▕███       ▏ (색이 없거나 폭이 모호하면 [###.......]). n 이 0 이면 그리지 않는다.
function gauge(v, n) {
  if (!n) return [];
  const P = glyphs().progress;
  const full = Number.isFinite(v) ? filledCells(Math.min(1, Math.max(0, v)), n) : 0;
  return [{ t: P.l, fg: PALETTE.faint }, { t: P.fill.repeat(full), fg: warnFg(v, PALETTE.workTool) }, { t: P.empty.repeat(n - full), fg: PALETTE.faint }, { t: P.r, fg: PALETTE.faint }];
}

// PC 숫자 (머리 줄·PC 한 줄·숫자 한 줄이 같이 쓴다).
function numbers(view) {
  const L = view.sys?.latest ?? {};
  const mem = L.mem && L.mem.total > 0 ? L.mem : null;
  const u = view.data?.usage?.today ?? null;
  const net = view.costMode === 'net';
  return {
    cpu: Number.isFinite(L.cpu) ? L.cpu : null,
    mem,
    memRatio: mem ? mem.used / mem.total : null,
    net: L.caps?.net !== false,
    rx: L.rx,
    tx: L.tx,
    today: u ? { cost: money(net ? u.costNoCache ?? null : u.cost, u.unknown), tok: fmtTokens(u.tokens ?? 0) } : null,
  };
}

const netText = (n) => (n.net ? `↓ ${fmtRate(n.rx)}  ↑ ${fmtRate(n.tx)}` : `${t('mon.net')} -`);
const memText = (n) => (n.mem ? ` ${(n.mem.used / GB).toFixed(1)}/${(n.mem.total / GB).toFixed(1)}G` : '');

// 60x12 미만: 숫자 한 줄.
function numbersLine(n, view) {
  return [
    { t: ' CPU ', fg: PALETTE.muted },
    { t: pct(n.cpu), fg: warnFg(n.cpu), bold: true },
    { t: ' · RAM ', fg: PALETTE.muted },
    { t: pct(n.memRatio), fg: warnFg(n.memRatio), bold: true },
    { t: ` · ${n.net ? `↓${fmtRate(n.rx)} ↑${fmtRate(n.tx)}` : `${t('mon.net')} -`}`, fg: PALETTE.muted },
    ...(n.today ? [{ t: ` · ${t('mon.todayCost', { cost: n.today.cost })}`, fg: PALETTE.money, bold: true }] : []),
    ...(view.wsl ? [{ t: ' · WSL', fg: PALETTE.subtle }] : []),
  ];
}

// PC 한 줄: CPU·RAM 게이지와 %, RAM 사용량, 네트워크 ↓↑, 오늘 비용·토큰. 폭이 모자라면 게이지를 줄이고, RAM 사용량, 오늘 토큰, 네트워크 순으로 뺀다.
function pcLine(n, W) {
  const build = (cells, used, withNet, tok) => [
    { t: ' CPU ', fg: PALETTE.muted },
    ...gauge(n.cpu, cells),
    { t: `${cells ? ' ' : ''}${pct(n.cpu)}`, fg: warnFg(n.cpu), bold: true },
    { t: '   RAM ', fg: PALETTE.muted },
    ...gauge(n.memRatio, cells),
    { t: `${cells ? ' ' : ''}${pct(n.memRatio)}`, fg: warnFg(n.memRatio), bold: true },
    ...(used ? [{ t: memText(n), fg: PALETTE.muted }] : []),
    ...(withNet ? [{ t: `   ${netText(n)}`, fg: PALETTE.text }] : []),
    ...(n.today ? [{ t: `   ${tok ? t('mon.today', n.today) : t('mon.todayCost', n.today)}`, fg: PALETTE.money, bold: true }] : []),
  ];
  const tries = [
    [10, true, true, true],
    [6, true, true, true],
    [6, false, true, true],
    [0, true, true, true],
    [0, false, true, true],
    [0, false, true, false],
    [0, false, false, false],
  ];
  for (const a of tries) {
    const segs = build(...a);
    if (segs.reduce((s, x) => s + width(x.t), 0) <= W) return line(segs, W);
  }
  return line(build(...tries.at(-1)), W);
}

// 머리 줄: ' aitop · 모니터 · WSL' 과 오른쪽에 상태별 수와 시각.
function headLine(rows, view, W, now) {
  const G = glyphs();
  const left = [{ t: ' aitop', fg: PALETTE.focus, bold: true }, { t: ` · ${t('mon.title')}`, fg: PALETTE.muted }, ...(view.wsl ? [{ t: ' · WSL', fg: PALETTE.muted }] : [])];
  const count = (k) => rows.filter((r) => r.state === k).length;
  const stat = (g, fg, key, k, always = true) => {
    const c = count(k);
    return c || always ? [{ t: `${g} `, fg, bold: k === 'wait' || k === 'stop' }, { t: `${t(key)} ${c}  `, fg: PALETTE.text }] : [];
  };
  const counts = [
    ...stat(G.waiting, PALETTE.wait, 'mon.wait', 'wait'),
    ...stat(G.stopped, PALETTE.stop, 'mon.stop', 'stop', false),
    ...stat(G.working, PALETTE.work, 'mon.work', 'work'),
    ...stat(G.idle, PALETTE.idle, 'mon.idle', 'idle'),
  ];
  const time = [{ t: `·  ${clock(now)} `, fg: PALETTE.subtle }];
  const w = (segs) => segs.reduce((a, x) => a + width(x.t), 0);
  for (const right of [[...counts, ...time], time, []]) {
    if (w(left) + w(right) + 1 <= W) return line([...left, { t: ' '.repeat(W - w(left) - w(right)) }, ...right], W);
  }
  return line(left, W);
}

// 시각 눈금 줄: 3시간마다 그 칸의 로컬 시(시), 칸 위치에 맞춘다. 마지막 눈금 뒤에 단위('시'), 오른쪽 칸 위에 '오늘 토큰 · 비용'.
function hourLabels(c, now, W) {
  const lead = LEAD + c.name + c.tool;
  const last = Math.floor(now / ACT_MS) * ACT_MS;
  let out = '';
  let lastCol = -1;
  for (let i = 0; i < c.hours; i++) {
    const h = new Date(last - (c.hours - 1 - i) * ACT_MS).getHours();
    const col = lead + i * 2;
    if (h % TICK_HOURS || col < out.length) continue;
    out = out.padEnd(col) + two(h);
    lastCol = col;
  }
  if (lastCol >= 0) out += t('mon.hourUnit');
  // 단위 뒤 두 칸. 마지막 눈금이 마지막 칸이 아니어도 잔디 오른쪽(두 칸 띄운 자리)보다 앞에 서지 않는다.
  // 제목은 오른쪽 칸 끝(= 값의 오른쪽 끝)에 맞춘다. 단위 뒤에는 늘 두 칸 이상 띄운다 (right 가 4 + 제목 폭 이상이다).
  const end = lead + c.hours * 2 + c.right;
  out += ' '.repeat(Math.max(2, end - width(c.label) - width(out)));
  return line([{ t: out + c.label, fg: PALETTE.subtle }], W);
}

// 세션 한 줄: 선택 표시, 상태 기호, 이름, 도구, 잔디, 오늘 토큰, 오늘 비용.
function sessionLine(r, c, W, selected, frame, max) {
  const { s, st } = r;
  const bg = selected ? PALETTE.bgSelect : undefined;
  const g = glyph(s, frame);
  const cells = st.series.flatMap((v) => [heatCell(heatLevel(v, max)), { t: ' ' }]);
  const tok = st.today == null ? '-' : fmtTokens(st.today);
  const cost = estCost(st);
  const segs = [
    { t: selected ? glyphs().select : ' ', fg: PALETTE.focus, bold: true },
    g,
    { t: ' ' },
    { t: pad(s.name ?? '', c.name - 1) + ' ', fg: PALETTE.text, bold: selected },
    ...(c.tool ? [{ t: pad(s.tool ?? '', c.tool), fg: PALETTE.muted }] : []),
    ...cells,
    { t: pad(tok, c.tok, 'right'), fg: st.today == null ? PALETTE.subtle : PALETTE.text },
    ...(c.cost ? [{ t: pad(cost, c.cost, 'right'), fg: cost === '-' ? PALETTE.subtle : PALETTE.money }] : []),
  ];
  return line(segs, W, bg);
}

// 범례: '적음 ■ ■ ■ ■ ■ 많음      ◆ 대기  ⠿ 작업  ○ 쉼'. 잔디 첫 칸 아래에서 시작하고, 들어가지 않으면 상태 기호 뜻부터 뺀다.
function legendLine(rows, c, W) {
  const G = glyphs();
  const ramp = [{ t: `${t('mon.less')} `, fg: PALETTE.subtle }, ...[0, 1, 2, 3, 4].flatMap((l) => [heatCell(l), { t: ' ' }]), { t: t('mon.more'), fg: PALETTE.subtle }];
  const has = (k) => rows.some((r) => r.state === k);
  const item = (g, fg, key) => [{ t: '  ' }, { t: g, fg, bold: true }, { t: ` ${t(key)}`, fg: PALETTE.subtle }];
  const states = [
    { t: '    ' },
    ...item(G.waiting, PALETTE.wait, 'mon.wait'),
    ...(has('stop') ? item(G.stopped, PALETTE.stop, 'mon.stop') : []),
    ...item(G.working, PALETTE.work, 'mon.work'),
    ...item(G.idle, PALETTE.idle, 'mon.idle'),
  ];
  const w = (segs) => segs.reduce((a, x) => a + width(x.t), 0);
  const lead = LEAD + c.name + c.tool;
  for (const segs of [[...ramp, ...states], ramp]) {
    for (const at of [lead, 1]) if (at + w(segs) <= W) return line([{ t: ' '.repeat(at) }, ...segs], W);
  }
  return line([{ t: ' ' }, ...ramp], W);
}

// 고른 세션 요약: '응답 대기 · approve Bash 12s   오늘 354k 토큰 · $0.29 · 가장 바쁜 시간 10~11시 (82k)'.
// 지속 시간은 작업 중이면 도구 경과 시간(1분 넘은 것만), 그 밖은 그 상태가 된 뒤(waitSince, 없으면 마지막 활동 뒤로) 지난 시간.
function summaryLine(r, W, now, frame) {
  const { s, st } = r;
  const g = glyph(s, frame);
  const working = s.status === 'busy' || s.status === 'shell';
  const from = s.waitSince ?? s.updatedAt;
  const since = working ? toolElapsed(s, now)?.text : Number.isFinite(from) ? fmtElapsed(now - from) : null;
  const state = [phaseText(s.phase) || t('mon.' + r.state), since].filter(Boolean).join(' ');
  const parts = [];
  if (st.today == null) parts.push(t('mon.noTokens'));
  else {
    parts.push(t('mon.sumToday', { tok: fmtTokens(st.today) }) + (st.todayCost == null ? '' : ` · ${estCost(st)}`));
    if (st.busiest) {
      const h = new Date(st.busiest.at).getHours();
      parts.push(t('mon.busiest', { from: two(h), to: two((h + 1) % 24), v: fmtTokens(st.busiest.v) }));
    } else parts.push(t('mon.quiet', { n: st.series.length }));
  }
  return line([{ t: `   ${state}   `, fg: g.fg, bold: r.state === 'wait' }, { t: parts.join(' · '), fg: PALETTE.subtle }], W);
}

// 높이 H 줄 (키 줄 빼고). ui.mjs 가 아래에 키 줄을 붙인다.
export function monitorScreen(view, W, H, now = Date.now()) {
  const n = numbers(view);
  const out = [];
  const fill = () => {
    while (out.length < H) out.push(line([], W));
    return out.slice(0, H);
  };
  if (layoutOf(W, H + 1) === 'min') {
    out.push(line(numbersLine(n, view), W));
    // 세션 줄이 없으니 고르기·Enter 가 할 일이 없다 (keys.mjs monitorKey).
    view.monitorIds = [];
    view.monitorPage = undefined;
    return fill();
  }
  const c = monitorColumns(W);
  const frame = view.frame ?? 0;
  const rows = monitorSessions(view.data?.sessions).map((s) => ({ s, state: stateOf(s), st: sessionStats(s, now, c.hours, view.costMode) }));
  view.monitorIds = rows.map((r) => r.s.id);
  // 빠질 수 있는 줄: 빈 줄(gaps), 범례(legend), 고른 세션 제목·요약(summary). 세션 줄이 ROWS_MIN 만큼 들어가는 첫 모양을 쓴다.
  const shapes = [
    { gaps: true, legend: true, summary: true },
    { gaps: false, legend: true, summary: true },
    { gaps: false, legend: false, summary: true },
    { gaps: false, legend: false, summary: false },
  ];
  const fixedOf = (p) => 4 + (p.gaps ? 3 : 0) + (p.legend ? 1 : 0) + (p.summary && rows.length ? 2 : 0);
  const need = Math.max(1, Math.min(rows.length, ROWS_MIN));
  const shape = shapes.find((p) => H - fixedOf(p) >= need) ?? shapes.at(-1);
  const k = Math.max(1, H - fixedOf(shape));
  view.monitorPage = Math.max(1, k - 1);

  out.push(headLine(rows, view, W, now));
  out.push(pcLine(n, W));
  if (shape.gaps) out.push(line([], W));
  const meta = t('mon.activityMeta', { n: c.hours });
  out.push(sectionRule(t('mon.activity'), meta, W));
  out.push(hourLabels(c, now, W));
  const selAt = Math.max(0, rows.findIndex((r) => r.s.id === view.monitorSel));
  const start = Math.min(Math.max(0, selAt - k + 1), Math.max(0, rows.length - k));
  const shown = rows.slice(start, start + k);
  // 진하기 기준: 화면에 보이는 모든 칸의 최댓값 (세션끼리 견줄 수 있게).
  const max = Math.max(0, ...shown.flatMap((r) => r.st.series));
  if (!rows.length) out.push(line([{ t: `   ${t('mon.empty')}`, fg: PALETTE.subtle, italic: true }], W));
  for (const [i, r] of shown.entries()) out.push(sessionLine(r, c, W, start + i === selAt, frame, max));
  if (shape.gaps) out.push(line([], W));
  if (shape.legend) out.push(legendLine(rows, c, W));
  if (shape.summary && rows.length) {
    if (shape.gaps) out.push(line([], W));
    const r = rows[selAt];
    out.push(sectionRule(r.s.name ?? r.s.tool ?? '', t('mon.picked'), W));
    out.push(summaryLine(r, W, now, frame));
  }
  return fill();
}
