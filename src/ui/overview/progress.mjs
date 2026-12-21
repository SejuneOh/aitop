// Overview 진행 상황 패널 (#476). 순수 함수만 있다. 실시간 화면의 메뉴 탭 2 진행 상황이 탭 본문 전체 크기로 그린다 (#489, ui/tabs.mjs).
//   ◆ 1 응답  ⠿ 2 작업 중  ○ 3 쉼  ! 0 멈춤  · 4 끝남
//   ── 사람 손이 필요한 세션 ─────────────
//   ◆ fix-login     claude 도구 허락                2m
//   ── 작업 중 ───────────────────────────
//   ⠋ docs-cleanup  도구 실행 · apply_patch        36m
//   ── 최근 사건 ──────────────── 모든 세션 ─
//   15:08 docs-cleanup  • apply_patch README.md
// 사람 손이 필요한 세션: 응답 대기(◆, callsYou) → 오류로 멈춤(!, isStopped) → 프롬프트 캐시 1분 안에 만료(○, cacheState warn) 순.
//   비용 급증(▲)은 세션별 시간당 비용 신호가 지금 수집에 없어서 넣지 않는다 (▲ 는 표에서 '비용이 가장 큰 두 세션' 뜻이라 따로 쓰지도 않는다).
// 최근 사건: 세션 행의 events(글 있는 지시·도구·응답, 세션당 최근 40개)에 series(#461)의 글 없는 사건(대기 시작·오류·작업 끝)을 더해 최신 순.
// 줄이 모자라면 최근 사건 → 작업 중 → 상태 수 줄 순으로 줄이고, 사람 손이 필요한 세션 행은 끝까지 남긴다.
// 그래도 사람 손 행이 다 들어가지 않으면 숨은 수를 구획 제목 오른쪽 +N (한 줄뿐이면 '… +N' 줄)으로 늘 보인다.
// 색이 없어도(NO_COLOR) 상태는 기호와 말이 함께 있어 읽힌다. 선택 행은 ▌ 표시로 갈린다.
import { ellipsis, fmtAgo, width } from '../../text.mjs';
import { PALETTE, PHASE_COLOR } from '../theme.mjs';
import { cacheState, clip, glyph, hhmm, line, rule, segsWidth } from '../draw.mjs';
import { glyphs } from '../glyphs.mjs';
import { t, phaseText } from '../../i18n.mjs';
import { callsYou, isStopped } from '../../attention.mjs';
import { sinceOf } from '../../summary.mjs';
import { stateCounts } from './header.mjs';

const isEnded = (s) => !s.live || s.status === 'ended';
const isWorking = (s) => s.live && (s.status === 'busy' || s.status === 'shell');
const toolColor = (s) => PALETTE.tools[s.tool] ?? PALETTE.muted;

// 상태 수 + 끝난 세션 수. 살아 있는 세션 수는 header.mjs stateCounts 와 같은 규칙이다.
export function progressCounts(sessions = []) {
  return { ...stateCounts(sessions), ended: sessions.filter(isEnded).length };
}

// 제목 오른쪽 보조 정보: '세션 6 · 끝남 4'. room 칸에 안 들어가면 '세션 6', 그것도 안 되면 빈 배열.
export function progressAside(data, room = Infinity) {
  const c = progressCounts(data?.sessions ?? []);
  const live = c.waiting + c.stopped + c.working + c.idle;
  const head = { t: t('ov.progress.sessions', { n: live }), fg: PALETTE.subtle };
  const full = [head, { t: ' · ', fg: PALETTE.faint }, { t: `${t('ov.progress.ended')} ${c.ended}`, fg: PALETTE.subtle }];
  for (const segs of [full, [head]]) if (segsWidth(segs) <= room) return segs;
  return [];
}

// 상태 수 줄. long: '◆ 1 응답  ⠿ 2 작업 중  ○ 3 쉼  ! 0 멈춤  · 4 끝남', short: '◆1 ⠿2 ○3 !0 ·4'. 0 인 칸은 흐리게 둔다 (자리가 흔들리지 않게).
export function countsLine(c, w) {
  const G = glyphs();
  const items = [
    [G.waiting, c.waiting, t('hdr.waiting', null, { short: true }), PALETTE.wait, true],
    [G.working, c.working, t('hdr.working'), PALETTE.work, false],
    [G.idle, c.idle, t('hdr.idle', null, { short: true }), PALETTE.idle, false],
    [G.stopped, c.stopped, t('hdr.stopped'), PALETTE.stop, true],
    [G.ended, c.ended, t('ov.progress.ended'), PALETTE.ended, false],
  ];
  const seg = (g, n, label, fg, bold, long) => ({ t: long ? `${g} ${n} ${label}` : `${g}${n}`, fg: n ? fg : PALETTE.subtle, bold: Boolean(n) && bold });
  for (const [long, gap] of [[true, '  '], [false, ' ']]) {
    const segs = items.flatMap((x, i) => [...(i ? [{ t: gap }] : []), seg(...x, long)]);
    if (segsWidth(segs) <= w) return segs;
  }
  return items.flatMap((x, i) => [...(i ? [{ t: ' ' }] : []), seg(...x, false)]);
}

// 왼쪽 조각과 오른쪽 조각을 한 줄에. 오른쪽이 들어가지 않으면 빼고, 왼쪽은 남은 칸에 맞춰 자른다.
function lr(left, right, w) {
  const rw = right.length ? segsWidth(right) : 0;
  if (!right.length || rw + 4 > w) return clip(left, w);
  const l = clip(left, w - rw - 1);
  return [...l, { t: ' '.repeat(Math.max(1, w - segsWidth(l) - rw)) }, ...right];
}

// 칸 폭 n 에 맞춘 조각. 잘릴 때도 뒤에 한 칸을 비워 다음 칸과 붙지 않게 한다.
const padSeg = (seg, n) => {
  const c = clip([seg], width(seg.t) < n ? n : n - 1)[0] ?? { ...seg, t: '' };
  return { ...c, t: c.t + ' '.repeat(Math.max(0, n - width(c.t))) };
};

// 칸 폭: 이름 14칸, 도구 7칸 (좁으면 이름을 줄이고 도구는 뺀다).
const cols = (w) => ({ name: w >= 40 ? 14 : 10, tool: w >= 48 ? 7 : 0 });

// 사람 손이 필요한 세션 [{ s, kind, glyph, reason, since }] (보일 순서).
export function needList(sessions = [], now = Date.now()) {
  const G = glyphs();
  const live = sessions.filter((s) => s.live && s.status !== 'ended');
  const byOld = (a, b) => (a.since ?? Infinity) - (b.since ?? Infinity);
  const waiting = live
    .filter(callsYou)
    .map((s) => ({ s, kind: 'waiting', glyph: { t: G.waiting, fg: PALETTE.wait, bold: true }, reason: { t: phaseText(s.phase) || t('ov.progress.evWait'), fg: PALETTE.wait }, since: sinceOf(s) }))
    .sort(byOld);
  const stopped = live
    .filter((s) => !callsYou(s) && isStopped(s))
    .map((s) => ({ s, kind: 'stopped', glyph: { t: G.stopped, fg: PALETTE.stop, bold: true }, reason: { t: phaseText(s.phase), fg: PALETTE.stop }, since: Number.isFinite(s.updatedAt) ? s.updatedAt : null }))
    .sort(byOld);
  const cache = live
    .filter((s) => !callsYou(s) && !isStopped(s))
    .map((s) => ({ s, c: cacheState(s, now) }))
    .filter((x) => x.c?.warn)
    .map(({ s, c }) => ({ s, kind: 'cache', glyph: { t: G.idle, fg: PALETTE.idle }, reason: { t: `${c.text} · ${t('ov.progress.cacheSoon')}`, fg: PALETTE.warn }, since: Number.isFinite(s.updatedAt) ? s.updatedAt : null, left: s.cacheExpiresAt - now }))
    .sort((a, b) => a.left - b.left);
  return [...waiting, ...stopped, ...cache];
}

// 지금 지시가 시작된 시각: series·events 의 마지막 지시(prompt). 모르면 null.
function turnStart(s) {
  let at = null;
  for (const list of [s.series, s.events]) for (const e of Array.isArray(list) ? list : []) if (e?.kind === 'prompt' && Number.isFinite(e.at) && (at == null || e.at > at)) at = e.at;
  return at;
}

// 작업 중 세션 [{ s, since }]. 도구가 돌고 있으면 도구 시작 시각, 아니면 지시 시작 시각.
export function workingList(sessions = []) {
  return sessions
    .filter(isWorking)
    .map((s) => ({ s, since: Number.isFinite(s.toolStartedAt) && s.phase?.kind === 'tool' ? s.toolStartedAt : turnStart(s) }))
    .sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity));
}

// 모든 세션의 최근 사건 (최신 먼저) [{ at, s, kind, text }].
// events 는 글이 있는 지시·도구·응답이고, series 에서는 events 에 없는 대기 시작·오류·작업 끝만 가져온다.
const SERIES_ONLY = { wait: 'ov.progress.evWait', error: 'ov.progress.evError', end: 'ov.progress.evEnd' };
export function recentEvents(sessions = [], n = Infinity) {
  const out = [];
  for (const s of sessions) {
    for (const e of Array.isArray(s.events) ? s.events : []) if (Number.isFinite(e?.at) && e.text) out.push({ at: e.at, s, kind: e.kind, text: e.text });
    for (const e of Array.isArray(s.series) ? s.series : []) if (Number.isFinite(e?.at) && SERIES_ONLY[e.kind]) out.push({ at: e.at, s, kind: e.kind, text: t(SERIES_ONLY[e.kind]) });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, n);
}

function eventIcon(kind) {
  const G = glyphs();
  return (
    {
      prompt: { t: '❯', fg: PALETTE.text, bold: true },
      tool: { t: G.event, fg: PALETTE.workTool },
      reply: { t: '↳', fg: PALETTE.muted },
      wait: { t: G.waiting, fg: PALETTE.wait, bold: true },
      error: { t: G.stopped, fg: PALETTE.stop, bold: true },
      end: { t: G.done, fg: PALETTE.done },
    }[kind] ?? { t: G.event, fg: PALETTE.muted }
  );
}

const ago = (now, at) => (Number.isFinite(at) ? [{ t: fmtAgo(now - at), fg: PALETTE.subtle }] : []);
const mark = (on) => (on ? { t: glyphs().select, fg: PALETTE.focus, bold: true } : { t: ' ' });

function needRow(x, w, now, selected) {
  const c = cols(w);
  const sel = x.s.id != null && x.s.id === selected;
  const left = [mark(sel), x.glyph, { t: ' ' }, padSeg({ t: String(x.s.name ?? x.s.id ?? '?'), fg: PALETTE.text, bold: true }, c.name), ...(c.tool ? [padSeg({ t: String(x.s.tool ?? ''), fg: toolColor(x.s) }, c.tool)] : []), x.reason];
  return { segs: lr(left, ago(now, x.since), w), bg: sel ? PALETTE.bgSelect : undefined };
}

// 숨은 사람 손 세션 수만 적는 줄: ' ◆ … +6'. 기호는 가장 급한(첫) 세션의 것.
const moreRow = (x, n) => ({ segs: [mark(false), x.glyph, { t: ' ' }, { t: `${ellipsis()} ${t('ov.progress.more', { n })}`, fg: x.reason.fg, bold: true }] });

function workRow(x, w, now, frame, selected) {
  const c = cols(w);
  const sel = x.s.id != null && x.s.id === selected;
  const k = x.s.phase?.kind;
  const what = { t: phaseText(x.s.phase, { short: true }) || t('phase.working'), fg: k === 'tool' ? PALETTE.workTool : PALETTE.muted };
  const left = [mark(sel), glyph(x.s, frame), { t: ' ' }, padSeg({ t: String(x.s.name ?? x.s.id ?? '?'), fg: PALETTE.text, bold: true }, c.name), what];
  return { segs: lr(left, ago(now, x.since), w), bg: sel ? PALETTE.bgSelect : undefined };
}

function eventRow(e, w) {
  const c = cols(w);
  const icon = eventIcon(e.kind);
  const fg = e.kind === 'wait' ? PALETTE.wait : e.kind === 'error' ? PALETTE.stop : e.kind === 'prompt' ? PALETTE.text : PALETTE.muted;
  return { segs: clip([{ t: `${hhmm(e.at)} `, fg: PALETTE.subtle }, padSeg({ t: String(e.s.name ?? e.s.id ?? '?'), fg: PALETTE.muted }, c.name), icon, { t: ' ' }, { t: e.text, fg }], w) };
}

const head = (key, meta, w) => ({ segs: rule([{ t: t(key), fg: PALETTE.muted, bold: true }], meta, w) });
const quiet = (text) => ({ segs: [{ t: ' ' }, { t: text, fg: PALETTE.subtle, italic: true }] });

// 진행 상황 패널 본문 줄 (line() 결과, h 줄 이하, 줄마다 폭 w).
// data: { sessions, at }. opts: { now(기본 data.at 또는 지금), frame(스피너 프레임), selected(선택한 세션 id) }.
export function progressPanel(data, w, h, opts = {}) {
  if (!(w > 0) || !(h > 0)) return [];
  const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
  const now = opts.now ?? data?.at ?? Date.now();
  const frame = opts.frame ?? 0;
  const selected = opts.selected ?? null;
  const counts = { segs: countsLine(progressCounts(sessions), w) };
  if (!sessions.length) return [counts, quiet(t('ov.progress.empty'))].slice(0, h).map((r) => line(r.segs, w, r.bg));

  const need = needList(sessions, now);
  const work = workingList(sessions);
  const recent = recentEvents(sessions, h);

  // 각 구획에 보일 행 수. 처음엔 모두 보이고, 넘치면 정한 순서로 줄인다.
  const show = { counts: 1, needHead: 1, need: Math.max(1, need.length), workHead: work.length ? 1 : 0, work: work.length, recentHead: recent.length ? 1 : 0, recent: recent.length };
  const total = () => Object.values(show).reduce((a, b) => a + b, 0);
  const cuts = ['recent', 'recentHead', 'work', 'workHead', 'counts'];
  for (const k of cuts) {
    while (total() > h && show[k] > 0) show[k]--;
    // 행이 다 빠진 구획은 제목도 뺀다.
    if (k === 'recent' && !show.recent) show.recentHead = 0;
    if (k === 'work' && !show.work) show.workHead = 0;
  }
  // 사람 손 구획: 행이 모두 들어가면 제목을 빼서라도 행을 다 보인다. 들어가지 않으면 숨은 수가 늘 보이게 한다:
  // 두 줄 이상이면 제목 오른쪽에 +N, 한 줄뿐이면 그 줄이 '… +N' 이다.
  let needMore = null;
  if (total() > h) {
    if (show.need <= h) show.needHead = 0;
    else if (h >= 2) show.need = h - 1;
    else {
      show.needHead = 0;
      show.need = 0;
      needMore = need.length;
    }
  }
  const hiddenNeed = need.length ? need.length - show.need : 0;

  const rows = [];
  if (show.counts) rows.push(counts);
  if (show.needHead) rows.push(head('ov.progress.need', hiddenNeed > 0 ? t('ov.progress.more', { n: hiddenNeed }) : '', w));
  if (!need.length) {
    if (show.need) rows.push(quiet(t('ov.progress.none')));
  } else for (const x of need.slice(0, show.need)) rows.push(needRow(x, w, now, selected));
  if (needMore) rows.push(moreRow(need[0], needMore));
  if (show.workHead) rows.push(head('ov.progress.working', work.length > show.work ? t('ov.progress.more', { n: work.length - show.work }) : '', w));
  for (const x of work.slice(0, show.work)) rows.push(workRow(x, w, now, frame, selected));
  if (show.recentHead) rows.push(head('ov.progress.recent', t('ov.progress.all'), w));
  for (const e of recent.slice(0, show.recent)) rows.push(eventRow(e, w));
  return rows.slice(0, h).map((r) => line(r.segs, w, r.bg));
}

// 진행 상황 탭에서 ↑↓ 로 고를 수 있는 세션 id (보이는 순서: 사람 손이 필요한 세션 → 작업 중). keys.mjs 가 쓴다.
export function pickIds(sessions = [], now = Date.now()) {
  const ids = [...needList(sessions, now), ...workingList(sessions)].map((x) => x.s.id).filter((id) => id != null);
  return [...new Set(ids)];
}
