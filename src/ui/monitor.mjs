// 모니터 화면 m (#441): 위에 AI 박동·CPU·RAM·네트워크 심전도 선, 아래에 실행 중인 AI 세션의 CPU·RAM 표.
// 순수 함수다: 숫자는 bin 이 view.sys 에 넣어 준 수집기(sysstat.mjs) 값만 쓰고, 지금 시각(now)을 인자로 받는다.
//   view.sys = { latest, series, procs }  (createSysStat 의 latest()·series()·procs() 결과). 없으면 숫자 자리는 '-'.
//   view.wsl: WSL 이면 머리 줄에 WSL 을 붙인다 (숫자가 WSL 가상 머신의 것이라).
//   s.beats: 세션 기록에서 이미 읽은 답변·도구 호출·도구 결과 줄 [{ at, out }] (sources/common.mjs pushBeat).
// 배치: 60x12 미만은 숫자 한 줄, 좁음(80x24 등)은 그래프 2줄 높이에 표는 상태·세션·CPU·RAM, 보통부터 도구·하위 프로세스 칸,
// 120칸부터 세션 박동 칸을 더한다 (넓혀도 칸이 빠지지 않는다).
// 그린 표의 세션 순서를 view.monitorIds 에, 한 쪽 줄 수를 view.monitorPage 에 남긴다 (keys.mjs 가 쓴다).
import { pad, width } from '../text.mjs';
import { PALETTE } from './theme.mjs';
import { glyph, line, rule } from './draw.mjs';
import { glyphs } from './glyphs.mjs';
import { ecgBeats, ecgSeries } from './ecg.mjs';
import { layoutOf } from './layout.mjs';
import { t } from '../i18n.mjs';

// 그래프 한 바퀴. 수집기는 3분을 들고 있지만, 박동이 겹치지 않고 쓰는 자리가 눈에 띄게 움직이도록 1분으로 쓴다.
export const MONITOR_WINDOW_MS = 60_000;
// 수집 간격(1초)의 1.5배: 마지막 값을 쓰는 자리까지 평평하게 잇는다 (ecg.mjs holdMs).
export const HOLD_MS = 1500;
// 85% 이상은 주의 색 (컨텍스트 게이지와 같은 기준).
export const WARN_AT = 0.85;
// 네트워크 눈금의 바닥 (이보다 작은 흐름은 바닥 근처에 머문다).
const NET_FLOOR_BPS = 64 * 1024;
// 세션 박동 칸 폭과 한 바퀴(박동 하나가 6칸쯤이라 짧게 둔다), 그 칸이 생기는 화면 폭.
const BEAT_COL = 14;
const BEAT_COL_MS = 20_000;
const BEAT_COL_W = 120;
const SUB_COL = 26;

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

// 바이트: 1.2 GB, 420 MB, 12 KB.
export function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n >= GB) return `${(n / GB).toFixed(1)} GB`;
  if (n >= MB) return `${Math.round(n / MB)} MB`;
  if (n >= KB) return `${Math.round(n / KB)} KB`;
  return `${Math.round(n)} B`;
}

// 초당 바이트: 1.2 MB/s, 84 KB/s.
export function fmtRate(n) {
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n >= MB) return `${(n / MB).toFixed(1)} MB/s`;
  if (n >= KB) return `${Math.round(n / KB)} KB/s`;
  return `${Math.round(n)} B/s`;
}

const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '-');
const warnFg = (v, fg = PALETTE.text) => (Number.isFinite(v) && v >= WARN_AT ? PALETTE.caution : fg);

// 박동 크기: 출력 토큰의 로그 비율 (1만 토큰이면 가득, 도구 결과처럼 0 이면 가장 작은 박동).
export const beatSize = (out) => (out > 0 ? Math.min(1, Math.log10(1 + out) / 4) : 0);

// 화면에 둘 세션: 이 기기에서 실행 중인 세션 (원격 세션은 pid 를 읽을 수 없어 뺀다).
export const monitorSessions = (sessions) => (sessions ?? []).filter((s) => s.live && !s.host);

// 모든 실행 중인 세션의 박동을 한 줄로.
export function allBeats(sessions) {
  const out = [];
  for (const s of sessions) for (const b of s.beats ?? []) out.push({ t: b.at, size: beatSize(b.out) });
  return out;
}

// 최근 1분 박동 수 (♥ N/분).
export const beatsPerMin = (beats, now) => beats.filter((b) => b.t <= now && b.t > now - 60_000).length;

// 세션 한 줄의 숫자. cpu 는 PC 전체 대비 0..1 (procs 의 코어 단위를 코어 수로 나눈다), 그래프 CPU 와 같은 기준이라 줄을 더해도 시스템 선을 넘지 않는다.
// pid 를 모르거나 프로세스를 못 찾으면 known=false ('-'). 첫 표본처럼 CPU 를 아직 모르면 cpu=null.
export function sessionUsage(s, sys) {
  const p = Number.isInteger(s.pid) ? sys?.procs?.get?.(s.pid) : null;
  if (!p) return { known: false, cpu: null, rss: null, top: [] };
  const cores = sys?.latest?.cores || 1;
  const per = (c) => (Number.isFinite(c) ? c / cores : null);
  return { known: true, cpu: per(p.cpu), rss: p.rss ?? null, top: (p.top ?? []).map((x) => ({ name: x.name, cpu: per(x.cpu) })) };
}

// CPU 많이 쓰는 순. 재는 중(…)은 그 아래, pid 를 모르는 것(-)은 맨 아래, 같으면 받은 순서(collect 의 정렬)를 지킨다.
const rank = (u) => u.cpu ?? (u.known ? -1 : -2);
export function monitorRows(sessions, sys) {
  return monitorSessions(sessions)
    .map((s, i) => ({ s, i, u: sessionUsage(s, sys) }))
    .sort((a, b) => rank(b.u) - rank(a.u) || a.i - b.i);
}

// 조각 줄의 col 칸을 seg 로 바꾼다 (쓰는 자리 표시). 조각 글자는 모두 1칸(점자·공백)이다.
function overlay(segs, col, seg) {
  const out = [];
  let x = 0;
  for (const s of segs) {
    const chars = [...s.t];
    if (col >= x && col < x + chars.length) {
      const i = col - x;
      if (i) out.push({ ...s, t: chars.slice(0, i).join('') });
      out.push(seg);
      if (i + 1 < chars.length) out.push({ ...s, t: chars.slice(i + 1).join('') });
    } else out.push(s);
    x += chars.length;
  }
  return out;
}

// 그래프 줄들: 왼쪽 한 칸 띄우고, 쓰는 자리 바로 오른쪽(첫 지우개 칸)에 ▌ 를 둔다 (가장 새 점을 가리지 않게).
function graphLines(g, gw) {
  const mark = { t: glyphs().select, fg: PALETTE.focus, bold: true };
  return g.rows.map((segs) => [{ t: ' ' }, ...(g.head == null ? segs : overlay(segs, (g.head + 1) % gw, mark))]);
}

const label = (name, value, fg) => [{ t: name, fg: PALETTE.muted, bold: true }, ...(value != null ? [{ t: ` ${value}`, fg, bold: true }] : [])];

// 숫자들 (그래프 제목과 숫자 한 줄이 같이 쓴다).
function numbers(view, now) {
  const sys = view.sys ?? {};
  const L = sys.latest ?? {};
  const sessions = monitorSessions(view.data?.sessions);
  const beats = allBeats(sessions);
  const mem = L.mem && L.mem.total > 0 ? L.mem : null;
  return {
    sys,
    L,
    sessions,
    beats,
    perMin: beatsPerMin(beats, now),
    working: sessions.filter((s) => s.status === 'busy' || s.status === 'shell').length,
    cpu: Number.isFinite(L.cpu) ? L.cpu : null,
    mem,
    memRatio: mem ? mem.used / mem.total : null,
    net: L.caps?.net !== false,
  };
}

const netText = (n) => (n.net ? `↓ ${fmtRate(n.L.rx)}  ↑ ${fmtRate(n.L.tx)}` : '-');

// 60x12 미만: 숫자 한 줄.
function numbersLine(n, view) {
  const parts = [
    { t: ' CPU ', fg: PALETTE.muted },
    { t: pct(n.cpu), fg: warnFg(n.cpu), bold: true },
    { t: ' · RAM ', fg: PALETTE.muted },
    { t: pct(n.memRatio), fg: warnFg(n.memRatio), bold: true },
    { t: ` · ${n.net ? `↓${fmtRate(n.L.rx)} ↑${fmtRate(n.L.tx)}` : `${t('mon.net')} -`}`, fg: PALETTE.muted },
    { t: ` · ${t('mon.perMin', { n: n.perMin })}`, fg: PALETTE.work, bold: true },
    ...(view.wsl ? [{ t: ' · WSL', fg: PALETTE.subtle }] : []),
  ];
  return parts;
}

// 머리 줄: aitop · 모니터 [· WSL]  ...  ♥ N/분 · AI N개 작업 중
function headLine(n, view, W) {
  const B = PALETTE.bgBand;
  const left = [{ t: ' aitop', fg: PALETTE.focus, bold: true }, { t: ` · ${t('mon.title')}`, fg: PALETTE.text, bold: true }, ...(view.wsl ? [{ t: ' · WSL', fg: PALETTE.caution, bold: true }] : [])];
  const right = [{ t: t('mon.perMin', { n: n.perMin }), fg: PALETTE.work, bold: true }, { t: ` · ${t('mon.working', { n: n.working })} `, fg: PALETTE.text }];
  const lw = left.reduce((a, x) => a + width(x.t), 0);
  const rw = right.reduce((a, x) => a + width(x.t), 0);
  const segs = lw + rw + 2 <= W ? [...left, { t: ' '.repeat(W - lw - rw) }, ...right] : left;
  return line(segs.map((x) => ({ ...x, bg: B })), W, B);
}

// 그래프 네 개 (제목 줄 + gh 줄씩). gh 가 0 이면 제목 줄만.
function graphs(n, W, gh, now) {
  const gw = Math.max(1, W - 1);
  const win = MONITOR_WINDOW_MS;
  const out = [];
  const series = n.sys.series ?? {};
  const head = (segs) => line(rule(segs, null, W), W);
  const draw = (g) => graphLines(g, gw).map((segs) => line(segs, W));

  out.push(head([...label(t('mon.beat'), t('mon.perMin', { n: n.perMin }), PALETTE.work)]));
  if (gh) out.push(...draw(ecgBeats({ beats: n.beats, now, windowMs: win, width: gw, height: gh })));

  out.push(head(label('CPU', pct(n.cpu), warnFg(n.cpu))));
  if (gh) out.push(...draw(ecgSeries({ samples: (series.cpu ?? []).map((p) => ({ t: p.t, v: p.v })), now, windowMs: win, width: gw, height: gh, warnAt: WARN_AT, holdMs: HOLD_MS })));

  const memText = n.mem ? `${(n.mem.used / GB).toFixed(1)} / ${(n.mem.total / GB).toFixed(1)} GB · ${pct(n.memRatio)}` : '-';
  out.push(head(label('RAM', memText, warnFg(n.memRatio))));
  if (gh) out.push(...draw(ecgSeries({ samples: (series.mem ?? []).map((p) => ({ t: p.t, v: p.total > 0 ? p.used / p.total : null })), now, windowMs: win, width: gw, height: gh, warnAt: WARN_AT, holdMs: HOLD_MS })));

  // 네트워크: 받기(위)·보내기(아래). 눈금은 지금 창 안의 가장 큰 값(바닥 64 KB/s)에 맞춘다. 주의 색은 쓰지 않는다.
  out.push(head(label(t('mon.net'), netText(n), PALETTE.text)));
  if (gh) {
    if (!n.net) {
      for (let i = 0; i < gh; i++) out.push(line(i === Math.floor((gh - 1) / 2) ? [{ t: `  ${t('mon.netNone')}`, fg: PALETTE.subtle }] : [], W));
    } else {
      const inWin = (p) => p.t > now - win && p.t <= now;
      const rx = series.rx ?? [];
      const tx = series.tx ?? [];
      const top = Math.max(NET_FLOOR_BPS, ...rx.filter(inWin).map((p) => p.bps), ...tx.filter(inWin).map((p) => p.bps));
      const norm = (arr) => arr.map((p) => ({ t: p.t, v: p.bps / top }));
      const up = gh >= 2 ? Math.ceil(gh / 2) : gh;
      out.push(...draw(ecgSeries({ samples: norm(rx), now, windowMs: win, width: gw, height: up, warnAt: 2, holdMs: HOLD_MS })));
      if (gh - up > 0) out.push(...draw(ecgSeries({ samples: norm(tx), now, windowMs: win, width: gw, height: gh - up, warnAt: 2, holdMs: HOLD_MS })));
    }
  }
  return out;
}

// 표 칸 폭. 좁음은 상태·세션·CPU·RAM 만, 보통부터 도구·하위 프로세스, 120칸부터 박동.
export function monitorColumns(W, lay) {
  const full = lay === 'normal' || lay === 'wide';
  const c = {
    status: Math.max(2, width(t('mon.col.status'))) + 1,
    tool: full ? 8 : 0,
    cpu: 6,
    ram: 9,
    sub: full ? SUB_COL : 0,
    beat: full && W >= BEAT_COL_W ? BEAT_COL : 0,
  };
  // 앞 선택 표시 1칸, 칸 사이 공백은 각 칸 폭에 넣었다 (도구·하위 프로세스·박동은 앞에 2칸).
  const fixed = 1 + c.status + c.tool + c.cpu + c.ram + (c.sub ? c.sub + 2 : 0) + (c.beat ? c.beat + 2 : 0) + 1;
  c.name = Math.max(8, W - fixed);
  return c;
}

function tableHead(c, W) {
  const h = (s, n, a) => pad(s, n, a);
  const segs = [
    { t: ' ' },
    { t: h(t('mon.col.status'), c.status) },
    { t: h(t('mon.col.session'), c.name) },
    ...(c.tool ? [{ t: h(t('mon.col.tool'), c.tool) }] : []),
    { t: h('CPU', c.cpu, 'right') },
    { t: h('RAM', c.ram, 'right') },
    ...(c.sub ? [{ t: '  ' + h(t('mon.col.sub'), c.sub) }] : []),
    ...(c.beat ? [{ t: '  ' + h(t('mon.col.beat'), c.beat) }] : []),
  ];
  return line(segs.map((x) => ({ ...x, fg: PALETTE.subtle, bold: true })), W);
}

function subText(top) {
  return top.filter((x) => x.name).map((x) => `${x.name} ${pct(x.cpu)}`).join(' · ') || '-';
}

function sessionLine(r, c, W, selected, frame, now) {
  const { s, u } = r;
  const bg = selected ? PALETTE.bgSelect : undefined;
  const g = glyph(s, frame);
  const cpuText = !u.known ? '-' : u.cpu == null ? '…' : pct(u.cpu);
  const segs = [
    { t: selected ? glyphs().select : ' ', fg: PALETTE.focus, bold: true },
    { ...g, t: pad(g.t, c.status) },
    { t: pad(s.name ?? '', c.name - 1) + ' ', fg: PALETTE.text, bold: selected },
    ...(c.tool ? [{ t: pad(s.tool ?? '', c.tool), fg: PALETTE.tools?.[s.tool] ?? PALETTE.muted }] : []),
    { t: pad(cpuText, c.cpu, 'right'), fg: u.known ? warnFg(u.cpu) : PALETTE.subtle, bold: Number.isFinite(u.cpu) && u.cpu >= WARN_AT },
    { t: pad(u.known ? fmtBytes(u.rss) : '-', c.ram, 'right'), fg: u.known ? PALETTE.muted : PALETTE.subtle },
    ...(c.sub ? [{ t: '  ' + pad(u.known ? subText(u.top) : '-', c.sub), fg: PALETTE.muted }] : []),
  ];
  if (c.beat) {
    const b = ecgBeats({ beats: (s.beats ?? []).map((x) => ({ t: x.at, size: beatSize(x.out) })), now, windowMs: BEAT_COL_MS, width: c.beat, height: 1, gap: 1 });
    segs.push({ t: '  ' }, ...b.rows[0]);
  }
  return line(segs, W, bg);
}

// 높이 H 줄 (키 줄 빼고). ui.mjs 가 아래에 키 줄을 붙인다.
export function monitorScreen(view, W, H, now = Date.now()) {
  const n = numbers(view, now);
  const lay = layoutOf(W, H + 1);
  const out = [];
  if (lay === 'min') {
    out.push(line(numbersLine(n, view), W));
    // 표가 없으니 고르기·Enter 가 할 일이 없다 (keys.mjs monitorKey).
    view.monitorIds = [];
    view.monitorPage = undefined;
    while (out.length < H) out.push(line([], W));
    return out.slice(0, H);
  }
  // 그래프 높이: 좁음은 2줄, 보통은 남는 자리에 따라 2~4줄. 표(제목·머리·한 줄)가 들어가지 않으면 그래프를 1줄로 줄인다.
  const TABLE_MIN = 3;
  let gh = lay === 'narrow' ? 2 : Math.max(2, Math.min(4, Math.floor((H - 1 - TABLE_MIN - 3 - 4) / 4)));
  if (1 + 4 * (1 + gh) + TABLE_MIN > H) gh = 1;
  out.push(headLine(n, view, W));
  out.push(...graphs(n, W, gh, now));
  const room = H - out.length;
  const rows = monitorRows(n.sessions, n.sys);
  // 표가 들어가지 않으면(60x12 등) 고를 행이 없다: 순서를 비우고 지난 한 쪽 줄 수도 지운다.
  view.monitorIds = room >= TABLE_MIN ? rows.map((r) => r.s.id) : [];
  view.monitorPage = undefined;
  if (room >= TABLE_MIN) {
    const c = monitorColumns(W, lay);
    out.push(line(rule(label(t('mon.sessions', { n: rows.length }), null, PALETTE.text), t('mon.cpuBasis'), W), W));
    out.push(tableHead(c, W));
    const k = room - 2;
    view.monitorPage = Math.max(1, k - 1);
    if (!rows.length) out.push(line([{ t: `   ${t('mon.empty')}`, fg: PALETTE.subtle, italic: true }], W));
    const selAt = Math.max(0, rows.findIndex((r) => r.s.id === view.monitorSel));
    const start = Math.min(Math.max(0, selAt - k + 1), Math.max(0, rows.length - k));
    for (const [i, r] of rows.slice(start, start + k).entries()) out.push(sessionLine(r, c, W, start + i === selAt, view.frame ?? 0, now));
  }
  while (out.length < H) out.push(line([], W));
  return out.slice(0, H);
}
