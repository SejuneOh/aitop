// Overview 머리줄(경로)과 메뉴 탭 줄 (#474, #489). 순수 함수만 있다.
//   머리줄: ⣠⣴⣾ Overview › 진행 상황 › fix-login   ◆ 1 응답  ⠿ 2 작업 중  ○ 3 쉼      API 환산 · 오늘 $117 · 7일 $1,589 · 15:08
//   탭 줄:  [1 세션]  2 진행 상황  3 비용  4 리소스  5 한도      (실시간 화면의 메뉴 탭, ui/tabs.mjs 가 머리줄 아래에 붙인다)
// 경로는 route.mjs(#453)의 스택에서 만든다. 맨 아래(dashboard)는 'Overview', 그 위만 있으면 '대시보드' 를 붙인다.
// 단계 이동(M2)에서 쌓을 경로 모양: { name: 'section', section: 'progress' }, { name: 'session', id }. 지금 스택의 detail 은 session 과 같게 본다.
// 폭이 모자라면 아래 TRIES 순서로 줄인다. 색이 없어도(NO_COLOR) 지금 섹션은 [ ] 로, 경로 끝은 › 뒤 자리로 갈린다.
import { ellipsis } from '../../text.mjs';
import { BRAND } from '../../brand.mjs';
import { PALETTE } from '../theme.mjs';
import { costOf, hhmm, line, money, segsWidth } from '../draw.mjs';
import { glyphs } from '../glyphs.mjs';
import { t } from '../../i18n.mjs';
import { callsYou, isStopped } from '../../attention.mjs';
import { MENU_IDS } from '../route.mjs';

// 기능 섹션 (패널 하나씩). 메뉴 탭은 맨 앞에 세션 탭을 더한 MENU 순서가 곧 탭 번호(1~5)다 (#489).
export const MENU = MENU_IDS;
export const SECTIONS = Object.freeze(MENU.slice(1));

// 경로에 넣지 않는 덮개 화면. 도움말은 단계가 아니라 키 목록이다.
const SKIP = new Set(['help']);

// 살아 있는 세션의 상태 수. 표 머리줄(table.mjs header)과 같은 규칙으로 세고, 확인 전(unseen)은 쉼에 넣는다
// (Overview 머리줄은 ◆ ! ⠿ ○ 넷만 보이므로 합이 살아 있는 세션 수와 맞게).
export function stateCounts(sessions = []) {
  const live = sessions.filter((s) => s.live);
  const n = (pred) => live.filter(pred).length;
  return {
    waiting: n(callsYou),
    stopped: n(isStopped),
    working: n((s) => ['busy', 'shell'].includes(s.status)),
    idle: n((s) => (s.status === 'idle' || s.status === 'live') && !isStopped(s)),
  };
}

// 경로 한 칸의 글. long 은 다 보일 때, short 는 줄일 때 (없으면 long).
function labelOf(r, nameOf) {
  if (r.name === 'section') return { long: t(`sec.${r.section}`), short: t(`sec.${r.section}`, null, { short: true }) };
  if (r.name === 'session' || r.name === 'detail') {
    const name = (r.id != null && nameOf?.(r.id)) || r.title || r.id || '?';
    return { long: String(name) };
  }
  const v = t(`view.${r.name}`);
  return { long: v === `view.${r.name}` ? r.name : v };
}

// 스택 → 경로 칸 목록 [{ long, short? }]. nameOf(id): 세션 id → 이름 (없으면 id 를 그대로 쓴다).
export function crumbs(stack = [], { nameOf } = {}) {
  const rest = stack.slice(1).filter((r) => !SKIP.has(r.name));
  return [{ long: t('ov.root') }, ...(rest.length ? rest.map((r) => labelOf(r, nameOf)) : [{ long: t('ov.dashboard') }])];
}

// 경로 조각. form: 'full'(모두 긴 이름) | 'short'(마지막 칸 말고는 짧은 이름) | 'tail'(… › 마지막 칸).
// 앞 칸은 흐린 색, 마지막 칸만 굵게.
export function crumbSegs(list, form = 'full', bg) {
  const last = list.length - 1;
  const sep = { t: ' › ', fg: PALETTE.subtle, bg };
  const end = { t: list[last].long, fg: PALETTE.text, bg, bold: true };
  if (form === 'tail') return last > 0 ? [{ t: ellipsis(), fg: PALETTE.subtle, bg }, sep, end] : [end];
  const head = list.slice(0, last).flatMap((c) => [{ t: form === 'short' ? (c.short ?? c.long) : c.long, fg: PALETTE.subtle, bg }, sep]);
  return [...head, end];
}

// 상태 수 조각. form: 'long'(◆ 1 응답  ⠿ 2 작업 중  ○ 3 쉼) | 'short'(◆1 ⠿2 ○3) | 'none'. 0 인 상태는 뺀다.
export function countSegs(c, form = 'long', bg) {
  if (form === 'none') return [];
  const G = glyphs();
  const items = [
    [G.waiting, c.waiting, t('hdr.waiting', null, { short: true }), PALETTE.wait, true],
    [G.stopped, c.stopped, t('hdr.stopped'), PALETTE.stop, true],
    [G.working, c.working, t('hdr.working'), PALETTE.work, false],
    [G.idle, c.idle, t('hdr.idle', null, { short: true }), PALETTE.idle, false],
  ].filter((x) => x[1] > 0);
  const gap = form === 'long' ? '  ' : ' ';
  return items.flatMap(([g, n, label, fg, bold], i) => [
    ...(i ? [{ t: gap, bg }] : []),
    form === 'long' ? { t: `${g} ${n} ${label}`, fg, bg, bold } : { t: `${g}${n}`, fg, bg, bold },
  ]);
}

// 오른쪽 비용 칩 조각. form: 'full'(기준 · 오늘 · 7일 · 시각) | 'week'(오늘 · 7일 · 시각) | 'today'(오늘 · 시각) | 'cost'(오늘) | 'none'.
// 장부를 아직 읽는 중이거나 없으면 오늘·7일 자리에 '집계 중' 또는 아무것도 두지 않고 시각만 남긴다.
export function costSegs(data, costMode = 'api', form = 'full', bg) {
  if (form === 'none') return [];
  const u = data?.usage;
  const dot = { t: ' · ', fg: PALETTE.faint, bg };
  const at = data?.at != null ? [{ t: hhmm(data.at), fg: PALETTE.subtle, bg }] : [];
  const tail = (list) => [...list, ...(list.length && at.length ? [dot] : []), ...at];
  if (!u || u.loading != null) {
    if (form === 'cost') return u ? [{ t: t('hdr.loading'), fg: PALETTE.subtle, bg }] : [];
    return tail(u && form !== 'today' ? [{ t: t('hdr.loading'), fg: PALETTE.subtle, bg }] : []);
  }
  const net = costMode === 'net';
  const chip = (key, p) => [
    { t: `${t(key)} `, fg: PALETTE.muted, bg },
    { t: money(costOf(p, costMode), p?.unknown), fg: PALETTE.money, bg, bold: true },
  ];
  const basis = { t: t(net ? 'hdr.netLong' : 'hdr.apiLong'), fg: net ? PALETTE.focus : PALETTE.subtle, bg };
  const today = chip('hdr.today', u.today);
  const week = u.week ? [dot, ...chip('hdr.week', u.week)] : [];
  if (form === 'cost') return today;
  if (form === 'today') return tail(today);
  if (form === 'week') return tail([...today, ...week]);
  return tail([basis, dot, ...today, ...week]);
}

// 줄이는 순서: 비용 기준 → 상태 수를 짧게 → 경로 앞 칸을 짧게 → 7일 → 경로를 끝 칸만 → 시각 → 오늘 → 상태 수.
const TRIES = [
  ['full', 'long', 'full'],
  ['full', 'long', 'week'],
  ['full', 'short', 'week'],
  ['short', 'short', 'week'],
  ['short', 'short', 'today'],
  ['tail', 'short', 'today'],
  ['tail', 'short', 'cost'],
  ['tail', 'short', 'none'],
  ['tail', 'none', 'none'],
];

// 머리줄 한 줄 (bgBand 띠). view: { data: { sessions, usage, at }, costMode }. stack: route.mjs 스택 (없으면 대시보드).
// 넘겨 받은 칸만 읽고 view 를 바꾸지 않는다. 끝까지 넘치면 line 이 오른쪽을 자른다.
export function pathHeader(view, W, stack = []) {
  const B = PALETTE.bgBand;
  const sessions = view?.data?.sessions ?? [];
  const nameOf = (id) => sessions.find((s) => s.id === id)?.name;
  const list = crumbs(stack, { nameOf });
  const counts = stateCounts(sessions);
  const logo = [{ t: ` ${BRAND.logo} `, fg: PALETTE.onChip, bg: PALETTE.focus, bold: true }, { t: ' ', bg: B }];
  const build = ([cf, nf, rf]) => {
    const cnt = countSegs(counts, nf, B);
    const left = [...logo, ...crumbSegs(list, cf, B), ...(cnt.length ? [{ t: '   ', bg: B }, ...cnt] : [])];
    const right = costSegs(view?.data, view?.costMode, rf, B);
    const rw = right.length ? segsWidth(right) + 1 : 0;
    const room = W - segsWidth(left) - rw;
    if (room < (right.length ? 2 : 0)) return null;
    return [...left, { t: ' '.repeat(room), bg: B }, ...right, ...(right.length ? [{ t: ' ', bg: B }] : [])];
  };
  for (const f of TRIES) {
    const segs = build(f);
    if (segs) return line(segs, W, B);
  }
  return line([...logo, ...crumbSegs(list, 'tail', B)], W, B);
}

// 메뉴 탭 줄 (#489). current: 지금 탭 id(MENU 중 하나) 또는 번호(0~4), 없으면 강조 없이 그린다.
// right: 오른쪽 끝 흐린 글(문자열) 또는 조각 배열. 들어갈 때만 붙인다.
// 지금 탭은 [1 세션] 처럼 괄호로 감싸 색이 없어도 갈린다.
// 줄이는 순서: 긴 이름 → 짧은 이름 → 지금 탭만 이름, 나머지는 번호 → 지금 탭만.
export function sectionTabs(W, current = null, right = '') {
  const k = typeof current === 'number' ? current : MENU.indexOf(current);
  const name = (id, short) => t(`sec.${id}`, null, { short });
  const tab = (id, i, label) => (i === k ? { t: `[${label}]`, fg: PALETTE.focus, bold: true } : { t: label, fg: PALETTE.subtle });
  const forms = [
    MENU.map((id, i) => tab(id, i, `${i + 1} ${name(id, false)}`)),
    MENU.map((id, i) => tab(id, i, `${i + 1} ${name(id, true)}`)),
    MENU.map((id, i) => tab(id, i, i === k ? `${i + 1} ${name(id, true)}` : `${i + 1}`)),
    ...(k >= 0 ? [[tab(MENU[k], k, `${k + 1} ${name(MENU[k], true)}`)]] : []),
  ];
  const segsOf = (tabs, gap) => [{ t: ' ' }, ...tabs.flatMap((x, i) => [...(i ? [{ t: gap }] : []), x])];
  const side = Array.isArray(right) ? (right.length ? [...right, { t: ' ' }] : []) : right ? [{ t: `${right} `, fg: PALETTE.subtle }] : [];
  for (const [n, tabs] of forms.entries()) {
    const segs = segsOf(tabs, n < 2 ? '  ' : ' ');
    const used = segsWidth(segs);
    if (used > W) continue;
    if (side.length && used + segsWidth(side) + 2 <= W) return line([...segs, { t: ' '.repeat(W - used - segsWidth(side)) }, ...side], W);
    return line(segs, W);
  }
  return line(segsOf(forms.at(-1), ' '), W);
}
