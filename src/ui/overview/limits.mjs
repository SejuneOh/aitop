// Overview 패널 4: 한도·컨텍스트·토큰 (#479). 순수 함수만 있다. 실시간 화면의 메뉴 탭 5 한도가 탭 본문 전체 크기로 그린다 (#489, ui/tabs.mjs).
//   ── Claude 사용 한도 ───────────── 상태줄 2m 전 ─
//   5시간 ▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃  41%  17:20 초기화
//   7일   ▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃  83%  80% 이상 · 12/21 09:00 초기화
//   ── 컨텍스트 ───────────────── 세션별 · 높은 순 ─
//   fix-login      ▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃▃  82%  164k/200k
//   모름 2개 · gemini, codex
//   ── 토큰 (오늘) ─────────────────────────────────
//   230M · 캐시 적중 94% · 입력 12M · 출력 3.1M
// 데이터는 collect 결과(view.data)의 limits(loadLimits 저장값), sessions, usage 를 읽기만 한다.
// 한도 단계는 표 머리줄(table.mjs limitSegs)과 같다: CAUTION_PCT(80) 이상 주의색, WARN_PCT(95) 이상 경고색, 숫자는 pctText.
// 색이 없어도(NO_COLOR) 단계가 읽히게 주의·경고에는 '80% 이상'·'95% 이상' 글을 붙인다. 기호는 붙이지 않는다
// (▲ 는 표에서 '비용이 가장 큰 세션' 뜻이고, 표 머리줄 한도도 기호 없이 색과 숫자만 쓴다). 컨텍스트 게이지는 표의 CONTEXT 칸과 같은 gauge 다.
import { fmtAgo, fmtTokens, pad, width } from '../../text.mjs';
import { CAUTION_PCT, WARN_PCT, freshLimits, pctLevel, pctText } from '../../limits.mjs';
import { cacheHitRate, dayKey, hitText } from '../../sources/common.mjs';
import { BUDGET_COLOR, PALETTE } from '../theme.mjs';
import { filledCells, gauge, hhmm, line, rule, segsWidth } from '../draw.mjs';
import { glyphs } from '../glyphs.mjs';
import { t } from '../../i18n.mjs';

// 한도 막대 칸 수 (넓을 때). 좁으면 MIN_BAR 까지 줄이고, 그래도 모자라면 덧붙임(초기화 시각 → 단계 글)부터 뺀다.
const MAX_BAR = 16;
const MIN_BAR = 6;
// 컨텍스트 행: 이름 칸 최대 폭, 게이지 칸 수 범위.
const NAME_MAX = 15;
const CTX_MAX = 20;
const CTX_MIN = 6;
const DAY_MS = 86_400_000;

// 초기화 시각: 24시간 안이면 17:20, 그보다 멀면 12/21 09:00.
function resetText(at, now) {
  if (at - now < DAY_MS) return hhmm(at);
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()} ${hhmm(at)}`;
}

// 한도 한 줄의 조각들. win: { pct, resetsAt } 또는 null(이 창 값 없음).
// tails: 막대 뒤에 붙일 덧붙임 후보 (단계 글 · 초기화 시각 → 단계 글 → 없음). 단계 글이 초기화 시각보다 오래 남는다.
function windowParts(label, labW, win, now) {
  const head = [{ t: pad(label, labW) + ' ', fg: PALETTE.subtle }];
  if (!win) return { head, empty: true };
  const level = pctLevel(win.pct);
  const color = BUDGET_COLOR[level] ?? PALETTE.ok;
  const num = { t: ' ' + pad(pctText(win.pct), 4, 'right'), fg: BUDGET_COLOR[level] ?? PALETTE.text, bold: level !== 'ok' };
  const tag = level === 'ok' ? null : { t: t('ov.limits.over', { n: level === 'warn' ? WARN_PCT : CAUTION_PCT }), fg: color, bold: level === 'warn' };
  const reset = { t: t('ov.limits.reset', { t: resetText(win.resetsAt, now) }), fg: PALETTE.subtle };
  const dot = { t: ' · ', fg: PALETTE.faint };
  const tails = [tag ? [tag, dot, reset] : [reset], ...(tag ? [[tag]] : []), []];
  return { head, win, color, num, tails, fixed: segsWidth(head) + segsWidth([num]) };
}
const tailW = (tail) => (tail.length ? segsWidth(tail) + 2 : 0);

// 덧붙임을 하나라도 남기면서 쓸 수 있는 가장 긴 막대 칸 수 (MIN_BAR 미만이면 덧붙임 없이 남는 칸).
function cellsFor(p, w) {
  for (const tail of p.tails) {
    const c = Math.min(MAX_BAR, w - p.fixed - tailW(tail));
    if (c >= MIN_BAR || !tail.length) return Math.max(1, c);
  }
  return 1;
}

// 막대 칸 수 cells 로 그린다. 덧붙임은 들어가는 첫 후보를 쓴다.
function windowLine(p, w, cells) {
  if (p.empty) return line([...p.head, { t: t('ov.limits.noValue'), fg: PALETTE.subtle }], w);
  const tail = p.tails.find((x) => p.fixed + cells + tailW(x) <= w) ?? [];
  const BAR = glyphs().bar;
  const full = filledCells(p.win.pct / 100, cells);
  const bar = [
    { t: BAR.fill.repeat(full), fg: p.color },
    { t: BAR.empty.repeat(cells - full), fg: PALETTE.faint },
  ];
  return line([...p.head, ...bar, p.num, ...(tail.length ? [{ t: '  ' }, ...tail] : [])], w);
}

// 한도 구획 줄 목록 (2~3줄). 상태줄 연동이 없으면 안내 한 줄, 저장값이 있지만 지금 값이 없으면(오래됨·초기화 지남) 그 안내 한 줄.
function limitsBlock(data, w, now) {
  const rec = data?.limits ?? null;
  const fresh = freshLimits(rec, now);
  const meta = rec ? t('ov.limits.linked', { ago: fmtAgo(now - rec.at) }) : null;
  const head = line(rule([{ t: t('ov.limits.title'), fg: PALETTE.text, bold: true }], meta, w), w);
  if (!rec) return [head, line([{ t: t('ov.limits.off'), fg: PALETTE.subtle }], w)];
  if (!fresh) return [head, line([{ t: t('ov.limits.stale', { ago: fmtAgo(now - rec.at) }), fg: PALETTE.subtle }], w)];
  const labels = [t('ov.limits.five'), t('ov.limits.week')];
  const labW = Math.max(...labels.map(width));
  const parts = [windowParts(labels[0], labW, fresh.fiveHour ?? null, now), windowParts(labels[1], labW, fresh.sevenDay ?? null, now)];
  // 두 막대 길이를 맞춘다: 각 줄이 덧붙임을 남기며 쓸 수 있는 칸 수 중 작은 쪽.
  const cells = Math.min(...parts.filter((p) => !p.empty).map((p) => cellsFor(p, w)));
  return [head, ...parts.map((p) => windowLine(p, w, cells))];
}

// 살아 있는 세션을 컨텍스트를 아는 것(높은 순)과 모르는 것(창 크기 0: Gemini, 프로세스만 보이는 Codex·agy)으로 나눈다.
export function contextRows(sessions = []) {
  const live = sessions.filter((s) => s.live);
  const known = live.filter((s) => s.context?.window > 0);
  const unknown = live.filter((s) => !(s.context?.window > 0));
  const ratio = (s) => (s.context.used ?? 0) / s.context.window;
  known.sort((a, b) => ratio(b) - ratio(a) || (b.context.used ?? 0) - (a.context.used ?? 0) || String(a.name ?? '').localeCompare(String(b.name ?? '')));
  return { known, unknown };
}

// 컨텍스트 한 행: 이름 + 게이지(표 CONTEXT 칸과 같은 gauge, 퍼센트 포함) + 쓴 토큰/창 크기. 좁으면 창 크기 → 토큰 순으로 뺀다.
function contextLine(s, w) {
  const nameW = Math.max(4, Math.min(NAME_MAX, Math.floor(w * 0.3)));
  const used = s.context.used ?? 0;
  const name = { t: pad(String(s.name ?? s.id ?? ''), nameW - 1) + ' ', fg: PALETTE.text, bold: true };
  const tails = [`${fmtTokens(used)}/${fmtTokens(s.context.window)}`, fmtTokens(used), ''];
  for (const tail of tails) {
    const tw = tail ? width(tail) + 2 : 0;
    const cells = Math.min(CTX_MAX, w - nameW - 5 - tw);
    if (cells < CTX_MIN && tail) continue;
    return line([name, ...gauge(used, s.context.window, Math.max(1, cells)), ...(tail ? [{ t: '  ' + tail, fg: PALETTE.subtle }] : [])], w);
  }
}

// 컨텍스트 구획 (rows 줄 이하, 머리 가로줄 포함). 자리가 모자라면 마지막 줄에 '외 N개' 를 둔다. 모르는 세션은 한 줄로 모은다.
function contextBlock(data, w, rows) {
  if (rows < 2) return [];
  const head = line(rule([{ t: t('ov.limits.ctx'), fg: PALETTE.text, bold: true }], t('ov.limits.ctxMeta'), w), w);
  const { known, unknown } = contextRows(data?.sessions ?? []);
  if (!known.length && !unknown.length) return [head, line([{ t: t('ov.limits.ctxNone'), fg: PALETTE.subtle }], w)];
  const room = rows - 1;
  const unknownLine = () => {
    const tools = [...new Set(unknown.map((s) => s.tool))].join(', ');
    return line([{ t: t('ov.limits.ctxUnknown', { n: unknown.length, tools }), fg: PALETTE.subtle }], w);
  };
  const need = known.length + (unknown.length ? 1 : 0);
  if (need <= room) return [head, ...known.map((s) => contextLine(s, w)), ...(unknown.length ? [unknownLine()] : [])];
  // 한 줄만 남으면 가장 높은 세션 하나 (없으면 모름 줄).
  if (room === 1) return [head, known.length ? contextLine(known[0], w) : unknownLine()];
  // 넘치면 높은 순으로 room - 1 행, 마지막 줄은 남은 수 (모르는 세션 포함).
  const shown = known.slice(0, room - 1);
  const more = known.length - shown.length;
  const tail = [{ t: t('ov.limits.ctxMore', { n: more + unknown.length }), fg: PALETTE.subtle }];
  return [head, ...shown.map((s) => contextLine(s, w)), line(tail, w)];
}

// 오늘 토큰 내역. 합계는 usage.today.tokens, 입력·출력·캐시는 장부(usage.books)의 오늘 날짜 모델별 벡터
// ([입력, 출력, 캐시 읽기, 캐시 쓰기 5분, 캐시 쓰기 1시간], 보통·fast·long 셋)를 더한다. 벡터가 하나도 없으면 null.
export function todayTokens(usage) {
  if (!usage?.today) return null;
  const key = dayKey(usage.now ?? Date.now());
  const sum = { total: usage.today.tokens ?? 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let vec = false;
  for (const b of usage.books ?? [])
    for (const m of Object.values(b?.days?.[key]?.models ?? {}))
      for (const v of [m.u, m.f, m.l]) {
        if (!Array.isArray(v)) continue;
        vec = true;
        sum.input += v[0] ?? 0;
        sum.output += v[1] ?? 0;
        sum.cacheRead += v[2] ?? 0;
        sum.cacheWrite += (v[3] ?? 0) + (v[4] ?? 0);
      }
  return { ...sum, hit: vec ? cacheHitRate(sum) : null, split: vec };
}

// 토큰 구획 (2줄). 장부가 없으면 '장부 없음', 읽는 중이면 '집계 중'. 좁으면 뒤(출력 → 입력 → 캐시 적중)부터 뺀다.
function tokensBlock(data, w) {
  const head = line(rule([{ t: t('ov.limits.tokens'), fg: PALETTE.text, bold: true }], null, w), w);
  const u = data?.usage;
  if (!u) return [head, line([{ t: t('ov.limits.noLedger'), fg: PALETTE.subtle }], w)];
  if (u.loading != null) return [head, line([{ t: t('hdr.loading'), fg: PALETTE.subtle }], w)];
  const x = todayTokens(u);
  const dot = { t: ' · ', fg: PALETTE.faint };
  const item = (key, v) => [dot, { t: `${t(key)} `, fg: PALETTE.subtle }, { t: v, fg: PALETTE.text }];
  const parts = [[{ t: fmtTokens(x.total), fg: PALETTE.text, bold: true }]];
  const rate = x.hit != null ? hitText(x.hit) : null;
  if (rate) parts.push(item('ov.limits.hit', rate));
  if (x.split) parts.push(item('ov.limits.input', fmtTokens(x.input)), item('ov.limits.output', fmtTokens(x.output)));
  while (parts.length > 1 && segsWidth(parts.flat()) > w) parts.pop();
  return [head, line(parts.flat(), w)];
}

// 패널 본문 줄 목록 (길이 h 이하, 줄마다 폭 w). data: view.data ({ limits, sessions, usage, at }).
// opts.now: 기준 시각 (없으면 data.at, 그것도 없으면 지금).
// 높이 배분: 한도(2~3줄)와 토큰(2줄)을 먼저 두고, 남는 줄을 컨텍스트에 준다 (2줄 미만이면 컨텍스트를 뺀다).
// h 가 한도+토큰보다 작으면 위에서부터 h 줄만 남긴다.
export function limitsPanel(data, w, h, opts = {}) {
  if (!(w > 0) || !(h > 0)) return [];
  const now = opts.now ?? data?.at ?? Date.now();
  const lim = limitsBlock(data, w, now);
  const tok = tokensBlock(data, w);
  const ctx = contextBlock(data, w, h - lim.length - tok.length);
  return [...lim, ...ctx, ...tok].slice(0, h);
}

// 제목 오른쪽 보조 정보 조각: 5h 41% · 7d 83% (표 머리줄과 같은 색 규칙). 한도 값이 없으면 빈 배열.
export function limitsAside(data, opts = {}) {
  const now = opts.now ?? data?.at ?? Date.now();
  const f = freshLimits(data?.limits ?? null, now);
  if (!f) return [];
  const one = (key, win) => {
    if (!win) return [];
    const level = pctLevel(win.pct);
    return [{ t: `${t(key)} `, fg: PALETTE.subtle }, { t: pctText(win.pct), fg: BUDGET_COLOR[level] ?? PALETTE.muted, bold: level !== 'ok' }];
  };
  const a = one('ov.limits.five', f.fiveHour);
  const b = one('ov.limits.week', f.sevenDay);
  return [...a, ...(a.length && b.length ? [{ t: ' · ', fg: PALETTE.faint }] : []), ...b];
}
