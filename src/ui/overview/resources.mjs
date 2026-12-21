// Overview 패널 3 컴퓨터 리소스 (#478): PC 전체 CPU·RAM·망과 에이전트 세션별 CPU·메모리.
// 순수 함수다: 수집은 하지 않고 부르는 쪽(메뉴 탭 4 리소스, #489 ui/tabs.mjs)이 넘긴 값만 그린다. 줄은 draw.mjs line() 결과라 늘 폭 w 에 딱 맞는다.
//
// 쓰는 법:
//   resourcesPanel(data, w, h, opts) → 줄 목록 (길이 h 이하)
//   resourcesMeta(data) → 제목 오른쪽 보조 정보 조각 ('WSL · 1초')
// data:
//   sys:      createSysStat().latest() 결과 { cpu(0..1), mem: { used, total }, rx, tx, cores, caps: { net } }. 없으면 숫자 자리는 '-'.
//   history:  (선택) PC 표본 이력 [{ t, cpu(0..1), mem(0..1) }] 오래된 것 → 최근. sysstat 은 마지막 값만 두므로 이력은 부르는 쪽이 모은다.
//             없거나 비었으면 그래프 줄을 그리지 않는다 (지어내지 않는다).
//   sessions: view.data.sessions. 이 기기의 살아 있는 세션 중 pid 가 있는 것만 본다. 세션별 값은 procstat.mjs 가 붙인 s.resources
//             { cpu(%, 한 코어 = 100, 첫 표본이면 null), rss(바이트), procs, shared(같은 pid 를 쓰는 세션 수), at }.
//   method:   procStat.method ('proc' · 'ps' · null). null 이면 세션별 칸에 '지원 안 함' 한 줄.
//   self:     (선택) aitop 자신 { pid, cpu, rss }. 세션별 칸 마지막에 흐린 줄로.
//   wsl:      WSL 이면 true (보조 정보에 WSL).
// opts: { rows } 세션별 줄 최대 수 (기본은 높이가 허락하는 만큼).
//
// 세션별 '지난 몇 분' 스파크라인은 없다: procstat 은 마지막 표본만 두고 세션별 이력을 모으지 않는다.
// 높이가 모자라면 빈 줄 → 아래 설명 → 그래프 둘째 CPU 줄 → RAM 그래프 → CPU 그래프 → 세션 칸 머리줄 순으로 뺀다.
import { pad, width } from '../../text.mjs';
import { PALETTE } from '../theme.mjs';
import { filledCells, line, rule } from '../draw.mjs';
import { glyphs } from '../glyphs.mjs';
import { brailleArea } from '../graph.mjs';
import { fmtRate } from '../monitor.mjs';
import { TOOL_SHORT } from '../table.mjs';
import { t } from '../../i18n.mjs';

// 80% 이상은 주의 색 (기호와 숫자가 같이 있어 색 없이도 읽힌다).
export const RES_WARN_AT = 0.8;
// 그래프 줄 앞 이름 칸 폭 ('CPU ', '5분 ').
const LABEL_W = 5;
// 세션 칸 열 폭.
const PID_W = 7;
const CPU_W = 6;
const MEM_W = 7;
const SHARE_W = 7;
const NAME_MIN = 8;

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

const SHORT = { ...TOOL_SHORT, antigravity: 'agy' };
const toolShort = (tool) => SHORT[tool] ?? String(tool ?? '?').slice(0, 3);

const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '-');
const warnFg = (v, fg = PALETTE.text) => (Number.isFinite(v) && v >= RES_WARN_AT ? PALETTE.caution : fg);

// 메모리 바이트: 612M, 1.2G, 88K.
export function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n >= GB) return `${(n / GB).toFixed(1)}G`;
  if (n >= MB) return `${Math.round(n / MB)}M`;
  return `${Math.max(0, Math.round(n / KB))}K`;
}

// 세션 CPU (%, 한 코어 = 100). 첫 표본처럼 모르면 '-'.
const cpuText = (v) => (Number.isFinite(v) ? `${Math.round(v)}%` : '-');

// 게이지 ▕███░░░▏ (NO_COLOR·폭이 모호하면 [###...]). n 이 0 이면 그리지 않는다.
function gauge(v, n) {
  if (!n) return [];
  const P = glyphs().progress;
  const full = Number.isFinite(v) ? filledCells(Math.min(1, Math.max(0, v)), n) : 0;
  return [{ t: P.l, fg: PALETTE.faint }, { t: P.fill.repeat(full), fg: warnFg(v, PALETTE.work) }, { t: P.empty.repeat(n - full), fg: PALETTE.faint }, { t: P.r, fg: PALETTE.faint }];
}

const segW = (segs) => segs.reduce((a, x) => a + width(x.t ?? ''), 0);

// PC 숫자.
function pcNumbers(sys) {
  const L = sys ?? {};
  const mem = L.mem && L.mem.total > 0 ? L.mem : null;
  return {
    cpu: Number.isFinite(L.cpu) ? L.cpu : null,
    cores: Number.isInteger(L.cores) && L.cores > 0 ? L.cores : null,
    mem,
    memRatio: mem ? mem.used / mem.total : null,
    net: L.caps?.net !== false,
    rx: L.rx,
    tx: L.tx,
  };
}

// 첫 줄: CPU 게이지·%·코어 수, RAM 게이지·%·사용량. 좁으면 게이지를 줄이고 코어 수, 사용량 순으로 뺀다.
function pcLine(n, w) {
  const build = (cells, cores, used) => [
    { t: 'CPU ', fg: PALETTE.subtle },
    ...gauge(n.cpu, cells),
    { t: `${cells ? ' ' : ''}${pct(n.cpu)}`, fg: warnFg(n.cpu), bold: true },
    ...(cores && n.cores ? [{ t: ` ${t('ov.res.cores', { n: n.cores })}`, fg: PALETTE.subtle }] : []),
    { t: '  RAM ', fg: PALETTE.subtle },
    ...gauge(n.memRatio, cells),
    { t: `${cells ? ' ' : ''}${pct(n.memRatio)}`, fg: warnFg(n.memRatio), bold: true },
    ...(used && n.mem ? [{ t: ` ${fmtBytes(n.mem.used)}`, fg: PALETTE.subtle }] : []),
  ];
  const tries = [[10, true, true], [8, true, true], [6, true, true], [6, false, true], [4, false, true], [4, false, false], [0, false, false]];
  for (const [c, k, u] of tries) {
    const s = build(c, k, u);
    if (segW(s) <= w) return s;
  }
  return build(0, false, false);
}

// 그래프가 덮는 시간 (보이는 표본의 처음과 끝 시각 차이).
function spanText(hist) {
  if (hist.length < 2) return '';
  const a = hist[0]?.t;
  const b = hist[hist.length - 1]?.t;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return '';
  const s = Math.round((b - a) / 1000);
  return s < 60 ? t('ov.res.spanSec', { n: s }) : t('ov.res.span', { n: Math.round(s / 60) });
}

// 그래프 줄: CPU 2줄(둘째 줄 이름 칸에 덮는 시간), RAM 1줄. cpuRows 0..2, ram true/false.
function graphLines(history, w, cpuRows, ram) {
  const cols = Math.max(0, w - LABEL_W);
  const hist = (Array.isArray(history) ? history : []).filter((x) => x && typeof x === 'object').slice(-cols * 2);
  if (!cols || !hist.length) return [];
  const out = [];
  const label = (s) => ({ t: pad(s, LABEL_W), fg: PALETTE.subtle });
  if (cpuRows > 0) {
    const g = brailleArea(hist.map((x) => (Number.isFinite(x.cpu) ? x.cpu : 0)), cols, cpuRows, 1);
    const span = spanText(hist);
    g.forEach((r, i) => out.push([label(i === 0 ? 'CPU' : span), { t: r, fg: PALETTE.work }]));
  }
  if (ram) {
    const [r] = brailleArea(hist.map((x) => (Number.isFinite(x.mem) ? x.mem : 0)), cols, 1, 1);
    out.push([label('RAM'), { t: r, fg: PALETTE.workTool }]);
  }
  return out;
}

// 이 기기에서 살아 있고 pid 가 있는 세션 (원격·종료·pid 모르는 세션은 프로세스를 잴 수 없다).
const procSessions = (sessions) => (sessions ?? []).filter((s) => s && s.live && !s.host && Number.isInteger(s.pid));

// 에이전트 프로세스 수: 서로 다른 pid 수 (Codex app-server 처럼 여러 세션이 한 프로세스면 하나). 도구별로도.
export function agentCounts(sessions) {
  const byTool = new Map();
  const all = new Set();
  for (const s of procSessions(sessions)) {
    all.add(s.pid);
    const k = s.tool ?? '?';
    if (!byTool.has(k)) byTool.set(k, new Set());
    byTool.get(k).add(s.pid);
  }
  const tools = [...byTool].map(([tool, pids]) => ({ tool, n: pids.size })).sort((a, b) => b.n - a.n || String(a.tool).localeCompare(String(b.tool)));
  return { total: all.size, tools };
}

// 망·에이전트 줄. 좁으면 도구별 수부터 뺀다.
function netLine(n, sessions, w) {
  const c = agentCounts(sessions);
  const net = n.net ? `↓${fmtRate(n.rx)} ↑${fmtRate(n.tx)}` : '-';
  const tools = c.tools.map((x) => `${toolShort(x.tool)} ${x.n}`).join(' · ');
  const build = (withTools) => [
    { t: `${t('ov.res.net')} `, fg: PALETTE.subtle },
    { t: net, fg: PALETTE.text },
    { t: `  ${t('ov.res.agents')} `, fg: PALETTE.subtle },
    { t: String(c.total), fg: PALETTE.text, bold: true },
    ...(withTools && tools ? [{ t: ` (${tools})`, fg: PALETTE.subtle }] : []),
  ];
  const full = build(true);
  return segW(full) <= w ? full : build(false);
}

// 세션별 줄 데이터: CPU 높은 순 (모르는 값은 뒤로), 같으면 메모리 큰 순, 그다음 이름.
export function topSessions(sessions) {
  const rank = (v) => (Number.isFinite(v) ? v : -1);
  return procSessions(sessions)
    .map((s) => ({ name: s.name || s.tool || '?', pid: s.pid, cpu: s.resources?.cpu ?? null, rss: s.resources?.rss ?? null, shared: s.resources?.shared ?? 1 }))
    .sort((a, b) => rank(b.cpu) - rank(a.cpu) || rank(b.rss) - rank(a.rss) || a.name.localeCompare(b.name));
}

// 세션 칸 열 배치. 좁으면 PID → 공유 순으로 뺀다.
function columns(w) {
  for (const [pid, share] of [[true, true], [false, true], [false, false]]) {
    const name = w - (pid ? PID_W : 0) - CPU_W - MEM_W - (share ? SHARE_W : 0);
    if (name >= NAME_MIN) return { name, pid, share };
  }
  return { name: Math.max(1, w - CPU_W - MEM_W), pid: false, share: false };
}

function headRow(c) {
  return [
    { t: pad(t('ov.res.colSession'), c.name), fg: PALETTE.subtle },
    ...(c.pid ? [{ t: pad('PID', PID_W, 'right'), fg: PALETTE.subtle }] : []),
    { t: pad('CPU', CPU_W, 'right'), fg: PALETTE.subtle },
    { t: pad(t('ov.res.colMem'), MEM_W, 'right'), fg: PALETTE.subtle },
  ];
}

function sessionRow(r, c, self = false) {
  const fg = self ? PALETTE.subtle : PALETTE.text;
  const shared = r.shared > 1;
  return [
    { t: pad(r.name, c.name - 1) + ' ', fg, bold: !self },
    ...(c.pid ? [{ t: pad(String(r.pid ?? '-'), PID_W, 'right'), fg: self ? PALETTE.subtle : PALETTE.muted }] : []),
    { t: pad(cpuText(r.cpu), CPU_W, 'right'), fg },
    { t: pad(fmtBytes(r.rss), MEM_W, 'right'), fg },
    // 공유: 같은 프로세스를 쓰는 세션이 여럿이면 값이 그 세션들 몫을 합친 것이다.
    ...(c.share && shared ? [{ t: pad(t('ov.res.shared', { n: r.shared }), SHARE_W, 'right'), fg: PALETTE.caution }] : []),
  ];
}

// 제목 오른쪽 보조 정보: 'WSL · 1초' (WSL 이면 CPU·RAM 이 WSL 가상 머신의 것이라).
export function resourcesMeta(data) {
  return [{ t: [data?.wsl ? 'WSL' : null, t('ov.res.every')].filter(Boolean).join(' · '), fg: PALETTE.subtle }];
}

export function resourcesPanel(data, w, h, opts = {}) {
  const W = Math.max(0, Math.floor(w) || 0);
  const H = Math.max(0, Math.floor(h) || 0);
  if (!W || !H) return [];
  const d = data ?? {};
  const n = pcNumbers(d.sys);
  const supported = d.method != null;
  const rows = supported ? topSessions(d.sessions) : [];
  const self = supported && d.self && typeof d.self === 'object' ? { name: t('ov.res.self'), pid: d.self.pid, cpu: d.self.cpu ?? null, rss: d.self.rss ?? null, shared: 1 } : null;
  const hasHist = Array.isArray(d.history) && d.history.length > 0;
  const c = columns(W);

  // 세션 칸 본문: 지원 안 함 / 세션 없음 / 줄들 (aitop 자신은 마지막).
  const msg = !supported ? t('ov.res.unsupported') : rows.length === 0 ? t('ov.res.none') : null;
  const bodyAll = msg ? [[{ t: msg, fg: PALETTE.muted }]] : rows.map((r) => sessionRow(r, c));
  const maxRows = Number.isInteger(opts.rows) && opts.rows > 0 ? opts.rows : Infinity;

  // 높이 맞추기: 빼는 순서대로 하나씩 꺼 본다.
  const want = { blank: true, note: true, cpuRows: hasHist ? 2 : 0, ram: hasHist, head: !msg };
  const steps = [() => (want.blank = false), () => (want.note = false), () => (want.cpuRows = Math.min(want.cpuRows, 1)), () => (want.ram = false), () => (want.cpuRows = 0), () => (want.head = false)];
  const fixed = () => 2 + want.cpuRows + (want.ram ? 1 : 0) + 1 + (want.head ? 1 : 0) + (want.blank ? 1 : 0) + (want.note ? 1 : 0);
  // 세션 줄은 최소 2줄(있으면 aitop 자신 포함)은 남긴다.
  const minBody = Math.min(2, bodyAll.length + (self && !msg ? 1 : 0));
  for (const step of steps) {
    if (H - fixed() >= minBody) break;
    step();
  }
  const room = Math.max(0, H - fixed());
  const selfRow = self && !msg && room > 0 ? [sessionRow(self, c, true)] : [];
  const body = bodyAll.slice(0, Math.max(0, Math.min(maxRows, room - selfRow.length)));
  // 빈 줄은 세션 줄을 다 보이고도 남을 때만.
  if (want.blank && body.length < bodyAll.length) want.blank = false;

  const out = [
    pcLine(n, W),
    ...graphLines(d.history, W, want.cpuRows, want.ram),
    netLine(n, d.sessions, W),
    rule([{ t: t('ov.res.top'), fg: PALETTE.text, bold: true }], supported && !msg ? t('ov.res.topMeta') : null, W),
    ...(want.head ? [headRow(c)] : []),
    ...body,
    ...selfRow,
  ];
  if (want.note) {
    if (want.blank) out.push([]);
    out.push([{ t: t('ov.res.note'), fg: PALETTE.subtle }]);
  }
  return out.slice(0, H).map((segs) => line(segs, W));
}
