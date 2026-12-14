// 선택한 세션 상세 패널: 왼쪽 요약, 오른쪽 변경 파일·지시 탭·diff·최근 활동. 100칸 미만에서는 요약을 위쪽 두 줄로 접는다.
import { ellipsis, fmtAgo, fmtTokens, pad, truncate, truncateLeft, width } from '../text.mjs';
import { currentTab, filesForTab, turnCosts, turnTabs } from '../turns.mjs';
import { isAbsolute, relative } from 'node:path';
import { PALETTE, PHASE_COLOR } from './theme.mjs';
import { NOW, box, cacheState, clock, fill, gauge, glyph, hhmm, levelBar, money, rule, segsWidth, tilde } from './draw.mjs';
import { ACT_MS, activitySeries, cacheHitRate, hitText } from '../sources/common.mjs';
import { glyphs } from './glyphs.mjs';
import { STRINGS, phaseText, t as tr } from '../i18n.mjs';
import { resumeCmd } from '../resume.mjs';
import { artifactLink, audienceKind } from '../sources/artifacts.mjs';
import { sectionOf } from './layout.mjs';
import { bodyScreen } from './body-view.mjs';
import { MAIN_AGENT } from '../sources/files.mjs';
import { whereText } from '../where.mjs';
import { whyText } from '../why.mjs';

// 탭 이름: 이번 지시·전체 탭은 turns.mjs 가 ko 이름을 붙이므로 지금 언어로 바꾼다. 지시 탭(T5)은 그대로.
const tabLabel = (tab, short = false) => (tab.key === 'now' ? tr('detail.tabNow', null, { short }) : tab.key === 'all' ? tr('detail.tabAll') : tab.label);

// 세션 폴더 기준 상대 경로. 폴더 밖이면 ~ 로 줄인다.
export function relPath(cwd, p) {
  if (cwd && isAbsolute(p)) {
    const r = relative(cwd, p);
    if (r && !r.startsWith('..') && !isAbsolute(r)) return r;
  }
  return tilde(p);
}

// 오른쪽 칸 여백: 구획 안 내용은 1칸 들여 쓰고, 배경 띠 안은 좌우 2칸, 항목 사이 3칸.
export const INDENT = { t: ' ' };

export const BAND_PAD = 2;

export const BAND_LEFT = { t: ' '.repeat(BAND_PAD) };

export const GAP = '   ';

// 오른쪽 칸 안쪽 줄 수가 이만큼이면 빈 줄 여백을 둔다 (목록·diff 공통).
export const ROOMY = 16;

// ▸ src/ui.mjs   편집 ×3   새 파일   14:02. 파일 이름은 진하게, 폴더는 흐리게.
// 줄 수는 편집마다 더한 값이라 git diff 처럼 읽히지 않게 목록에는 넣지 않는다. 좁으면 시각, 새 파일 표시 순으로 뺀다.
export function fileRow(f, cwd, w, selected) {
  const tail = [{ t: `${GAP}${tr('detail.edits', { n: f.edits })}`, fg: PALETTE.muted }, ...(f.created ? [{ t: `${GAP}${tr('detail.newFile')}`, fg: PALETTE.focus }] : []), { t: `${GAP}${hhmm(f.at)}`, fg: PALETTE.subtle }];
  const tailW = () => tail.reduce((a, x) => a + width(x.t), 0);
  while (tail.length > 1 && w - 2 * BAND_PAD - tailW() < 12) tail.pop();
  const pathW = Math.max(1, w - 2 * BAND_PAD - tailW());
  const path = truncateLeft(relPath(cwd, f.path), pathW);
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  const quiet = f.hidden || f.noise;
  return fill(
    [
      { t: pad(selected ? '▸' : '', BAND_PAD), fg: PALETTE.focus, bold: true },
      { t: path.slice(0, cut), fg: PALETTE.muted },
      { t: pad(path.slice(cut), pathW - width(path.slice(0, cut))), fg: quiet ? PALETTE.muted : PALETTE.text, bold: !quiet },
      ...tail,
    ],
    w,
    selected ? PALETTE.bgSelect : PALETTE.bgBand,
  );
}

// 변경 조각을 고친 순서의 역순(최신 먼저)으로, 조각마다 시각 · 누가 · 위치 머리를 달아 보인다.
// 같은 파일을 여러 번 고치면 줄 번호 기준이 매번 달라져 하나의 diff 로 합칠 수 없다.
export function diffBody(f, w) {
  if (f.hidden) return [[INDENT, { t: tr('detail.hidden'), fg: PALETTE.subtle, italic: true }]];
  // 원격 세션(#308)은 파일 통계만 받고 변경 내용은 가져오지 않는다.
  if (f.remote) return [[INDENT, { t: tr('detail.remoteDiff'), fg: PALETTE.subtle, italic: true }]];
  if (!f.hunks.length) return [[INDENT, { t: tr(f.deleted ? 'detail.deleted' : 'detail.noHunks'), fg: PALETTE.subtle, italic: true }]];
  const nums = w >= 50;
  const textW = w - 1 - (nums ? 5 : 0);
  const out = [];
  for (const h of f.hunks) {
    const head = h.unnumbered ? `@@ ${h.context ?? ''}`.trimEnd() : `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`;
    // 소스가 붙인 메인 키(MAIN_AGENT, 예전 데이터의 '메인' 도)는 지금 언어로 바꾸고, 팀원 이름은 그대로 둔다.
    const who = h.agent == null || h.agent === MAIN_AGENT || h.agent === STRINGS.ko['detail.main'] ? tr('detail.main') : h.agent;
    out.push([{ t: `${clock(h.at)} · ${who} · ${head}`, fg: PALETTE.code, dim: true }]);
    let n = h.newStart;
    for (const l of h.lines) {
      const k = l[0];
      // 줄 번호를 모르는 변경(Codex)은 번호 칸을 비운다.
      const no = { t: pad(k === '-' || h.unnumbered ? '' : String(n), 4, 'right') + ' ', fg: PALETTE.subtle };
      if (k !== '-') n++;
      const seg = k === '+' ? { fg: PALETTE.diffAdd, bg: PALETTE.diffAddBg } : k === '-' ? { fg: PALETTE.diffDel, bg: PALETTE.diffDelBg } : { fg: PALETTE.muted };
      out.push([...(nums ? [no] : []), { ...seg, t: pad(l, textW) }]);
    }
    if (h.cut) out.push([{ t: tr('detail.cut', { n: h.cut }), fg: PALETTE.subtle, italic: true }]);
  }
  if (f.dropped) out.push([{ t: tr('detail.dropped', { n: f.dropped }), fg: PALETTE.subtle, italic: true }]);
  return out.map((r) => [INDENT, ...r]);
}

// diff 전체 보기 (#374): 본문 공통 틀(body-view.mjs) 안에 '‹ 경로 · 편집 ×N ─ 2/4 · 40%' 머리 가로줄과 변경 조각.
// 안쪽이 넉넉하면(ROOMY 줄 이상) 머리 아래 빈 줄 하나를 둔다.
export function diffScreen(s, files, f, W, H, view) {
  const inner = Math.max(1, W - 4);
  const head = (pos, w, rows) => {
    const meta = `${files.indexOf(f) + 1}/${files.length}${pos ? ` · ${pos}` : ''}`;
    // 좁으면 편집 수를 줄이거나 빼고, 파일 위치와 스크롤 위치는 남긴다.
    const room = w - 10 - width(meta);
    const stats = [tr('detail.diffStats', { e: f.edits, a: f.add, d: f.del }), ` · ×${f.edits}`, ''].find((x) => room - width(x) >= 12) ?? '';
    const name = truncateLeft(relPath(s.cwd, f.path), Math.max(8, room - width(stats)));
    const label = [{ t: '‹ ', fg: PALETTE.focus, bold: true }, { t: name, fg: PALETTE.text, bold: true }, { t: stats, fg: PALETTE.subtle }];
    return [rule(label, meta, w, PALETTE.focus), ...(rows >= ROOMY ? [[]] : [])];
  };
  const title = [{ t: `${tr('view.diff')} · `, fg: PALETTE.focus, bold: true }, { t: s.name ?? s.tool ?? '', fg: PALETTE.text, bold: true }];
  return bodyScreen({ title, head, body: diffBody(f, inner), W, H, view, scrollKey: 'diffScroll', pageKey: 'diffPage' });
}

// 사용자 입력(❯)만 진하게 두고 나머지 본문은 흐리게. 파일 목록에 들어가 있으면(dim) 전부 흐리게.
export function activity(s, n, dim = false) {
  const tc = PALETTE.tools[s.tool];
  const icon = { prompt: { t: '❯ ', fg: tc, bold: true }, tool: { t: `${glyphs().event} `, fg: PALETTE.code }, reply: { t: '↳ ', fg: PALETTE.muted } };
  // 기록 줄 순서와 시각이 어긋날 때가 있어(병렬 도구 호출 등) 시각 순으로 다시 정렬한다. 같은 시각이면 기록 순서를 지킨다.
  // n 이 0 이하면 slice(-0) 이 전부를 돌려주므로 따로 막는다.
  if (n <= 0) return [];
  const events = [...(s.events ?? [])].sort((a, b) => a.at - b.at).slice(-n);
  if (!events.length) return [[INDENT, { t: tr('detail.noActivity'), fg: PALETTE.subtle, italic: true }]];
  const rows = events.map((e) => [INDENT, { t: clock(e.at) + '  ', fg: PALETTE.subtle }, icon[e.kind], { t: e.text, fg: e.kind === 'prompt' ? PALETTE.text : PALETTE.muted, bold: e.kind === 'prompt' }]);
  return dim ? rows.map((r) => r.map((x) => ({ ...x, fg: PALETTE.subtle, bold: false }))) : rows;
}

// 최근 활동 가로줄 뒤에 붙는 시간별 토큰 막대: '── 최근 활동  ▁▁▃█▂ 24시간 · 최대 400k/시간 ──'. 한 칸이 1시간이고 오른쪽 끝이 지금이다.
// 그래프 옆에는 늘 숫자를 둔다: 보이는 칸 중 가장 큰 시간의 토큰 수(막대의 █ 높이)를 붙인다 (#390).
// 24칸이 들어가지 않으면 최근 12시간, 그것도 안 되면 막대 없이 숫자만(24시간 최대 400k/시간), 그것도 안 되면 뺀다.
// 24시간 안에 토큰이 하나도 없으면 그리지 않는다.
// 0 인 시간은 ▁, 쓴 시간은 ▂ 이상이라 색이 없어도(NO_COLOR) 갈린다. dim 이면(파일 목록에 들어가 있으면) 제목처럼 흐리게.
// n: 막대 칸 수 (숫자만이면 0). 눈금 줄(activityScale)이 막대 칸 위치를 맞출 때 쓴다.
function sparkFit(s, room, dim) {
  const all = activitySeries(s.activity, NOW);
  if (!all.some((x) => x > 0)) return { n: 0, segs: [] };
  const fg = dim ? PALETTE.faint : PALETTE.subtle;
  const peak = (v) => fmtTokens(Math.max(...v));
  for (const n of [24, 12]) {
    const v = all.slice(-n);
    // 보이는 칸이 모두 0 이면(12칸에 든 시간에 쓴 것이 없으면) '최대 0/시간' 은 뜻이 없어 빼고 기간만 둔다.
    const tail = { t: tr('detail.hours', { n }) + (v.some((x) => x > 0) ? tr('detail.hoursMax', { v: peak(v) }) : ''), fg };
    const bar = levelBar(v).map((x) => (dim ? { ...x, fg: PALETTE.faint } : x));
    const segs = [{ t: '  ' }, ...bar, tail];
    if (segsWidth(segs) <= room) return { n, segs };
  }
  const only = [{ t: '  ' }, { t: tr('detail.hoursMaxOnly', { n: all.length, v: peak(all) }), fg }];
  return segsWidth(only) <= room ? { n: 0, segs: only } : { n: 0, segs: [] };
}

export const activitySpark = (s, room, dim = false) => sparkFit(s, room, dim).segs;

// 24시간 막대 아래 눈금 줄: 막대 칸 위치에 맞춰 6시간마다 그 칸의 로컬 시각(시)을 적는다 ('06    12    18    00').
// at: 막대 첫 칸의 열, n: 막대 칸 수, w: 줄 폭. 숫자와 공백만 써서 모호 폭 글자가 없다.
export function activityScale(at, n, w) {
  const last = Math.floor(NOW / ACT_MS) * ACT_MS;
  let out = '';
  for (let i = 0; i < n; i++) {
    const h = new Date(last - (n - 1 - i) * ACT_MS).getHours();
    const col = at + i;
    if (h % 6 || col < width(out) || col + 2 > w) continue;
    out = out.padEnd(col) + String(h).padStart(2, '0');
  }
  return out ? [{ t: out, fg: PALETTE.subtle }] : [];
}

// ‹이번 지시›  T5  T3  전체. 색을 꺼도 보이게 고른 탭은 ‹ › 로 감싼다. 폭이 모자라면 가운데 지시 탭부터 줄인다.
// 이전 지시 탭은 3개까지만 보이고 나머지는 … +N 으로 접는다. 고른 탭이 들어가게 창을 옮긴다.
export const TAB_WINDOW = 3;

// 숨긴 탭 수는 숨긴 쪽에 따로 붙인다: 이번 지시  … +2  T4  T3  ‹T2›  … +1  전체.
// 폭이 모자라면 가운데 탭 → … +N → '이번 지시' 이름 → 고르지 않은 양끝 탭 순으로 줄여, 고른 탭은 늘 남긴다.
export function tabsLine(tabs, tab, w) {
  const seg = (x, short) => (x.key === tab.key ? { t: `‹${tabLabel(x)}›`, fg: PALETTE.text, bg: PALETTE.bgTab, bold: true } : { t: tabLabel(x, short), fg: PALETTE.muted });
  const turns = tabs.slice(1, -1);
  const at = turns.findIndex((t) => t.key === tab.key);
  const start = at >= TAB_WINDOW ? at - TAB_WINDOW + 1 : 0;
  let shown = turns.slice(start, start + TAB_WINDOW);
  let ends = [tabs[0], tabs.at(-1)];
  let marks = true;
  let short = false;
  const build = () => {
    const first = turns.indexOf(shown[0]);
    const before = shown.length ? first : 0;
    const after = turns.length - before - shown.length;
    const parts = [];
    if (ends.includes(tabs[0])) parts.push(seg(tabs[0], short));
    if (marks && before) parts.push({ t: `… +${before}`, fg: PALETTE.subtle });
    parts.push(...shown.map((t) => seg(t, short)));
    if (marks && after) parts.push({ t: `… +${after}`, fg: PALETTE.subtle });
    if (ends.includes(tabs.at(-1))) parts.push(seg(tabs.at(-1), short));
    return parts.flatMap((x) => [x, { t: '  ' }]);
  };
  const fits = () => segsWidth(build()) <= w;
  while (!fits() && shown.some((t) => t.key !== tab.key)) shown.splice(shown.findIndex((t) => t.key !== tab.key), 1);
  if (!fits()) marks = false;
  if (!fits()) short = true;
  for (const end of [tabs[0], tabs.at(-1)]) if (!fits() && end.key !== tab.key) ends = ends.filter((t) => t !== end);
  return build();
}

// 탭 아래 설명: 지시면 시각과 첫 줄, 전체면 편집 수.
// 지시별 비용을 알면(#403) 그 지시의 비용을 끝에 붙인다. 설명 전체가 room 칸에 들어갈 때만 붙여, 지시 글을 밀어내지 않는다.
export function tabNote(tab, files, s = null, view = null, room = Infinity) {
  if (tab.key === 'all') return [{ t: tr('detail.allNote', { n: files.reduce((a, f) => a + f.edits, 0) }), fg: PALETTE.subtle, italic: true }];
  const p = tab.turn;
  const edits = files.reduce((a, f) => a + f.edits, 0);
  const out = [{ t: p ? `${hhmm(p.at)} "${p.text}"` : tr('detail.noTurn'), fg: PALETTE.subtle, italic: true }, ...(edits ? [{ t: tr('detail.editCount', { n: edits }), fg: PALETTE.muted }] : [])];
  const tc = p && s ? turnCosts(s, view?.costMode)?.turns.find((x) => x.n === p.n) : null;
  const cost = tc ? { t: tr('detail.tabCost', { v: money(Math.max(0, tc.cost), s.costUnknown) }), fg: PALETTE.muted } : null;
  return cost && segsWidth(out) + width(cost.t) <= room ? [...out, cost] : out;
}

// 지시별 비용 막대 (#403): 최근 지시부터 들어가는 만큼. vals 는 오래된 것부터. 음수 비용은 levelBar 가 0 으로 본다 (글자도 0 으로 보인다).
const turnBar = (vals, n) => levelBar(vals.slice(-n));
// 좁은 화면 요약 줄의 막대 칸 수.
const TURN_BAR_NARROW = 6;

// 넓은 화면 막대의 최대 칸 수. 막대가 다 찬 뒤 남는 칸에 최대·이전을 붙인다.
const TURN_BAR_MAX = 12;

// 넓은 화면 왼쪽 칸의 '지시별' 줄: 막대 + 최대 · 이번 (· 이전). 지시별 비용을 모르거나 막대가 4칸도 안 되면 null.
// 폭이 늘면 줄어드는 것이 없게: 막대를 먼저 (이번과 함께) TURN_BAR_MAX 칸 또는 지시 수까지 채우고,
// 막대가 다 찬 뒤 남는 칸에 최대, 그다음 이전을 붙인다. 막대의 █ 가 '최대' 와 같다 (최대는 막대에 보인 지시 중에서).
// 비용이 음수인 지시(같은 message.id 가 지시 경계 뒤에 작은 값으로 다시 온 경우)는 0 으로 보인다.
export function turnCostLine(s, w, view) {
  const head = [INDENT, { t: pad(tr('detail.perTurn'), 9), fg: PALETTE.muted }];
  const tc = turnCosts(s, view?.costMode);
  if (!tc) return null;
  const vals = tc.turns.map((x) => x.cost);
  const m = (v) => money(Math.max(0, v), s.costUnknown);
  const sep = { t: ' · ', fg: PALETTE.subtle };
  const now = { t: tr('detail.turnNow', { v: m(vals.at(-1)) }), fg: PALETTE.money };
  const room = w - segsWidth(head) - 1 - width(now.t);
  if (room < 4) return null;
  const full = Math.min(vals.length, TURN_BAR_MAX);
  const n = Math.min(full, room);
  const parts = [now];
  if (n === full) {
    // 지시가 하나뿐이면 최대가 이번과 같으므로 두지 않는다. 앞 것이 들어가야 다음 것을 본다 (최대 → 이전).
    const extras = [vals.length > 1 && { t: tr('detail.turnMax', { v: m(Math.max(...vals.slice(-n))) }), fg: PALETTE.muted, first: true }, tc.before > 0 && { t: tr('detail.turnBefore', { v: m(tc.before) }), fg: PALETTE.subtle }].filter(Boolean);
    let left = room - n;
    for (const { first, ...x } of extras) {
      if (left < width(sep.t) + width(x.t)) break;
      left -= width(sep.t) + width(x.t);
      if (first) parts.unshift(x, sep);
      else parts.push(sep, x);
    }
  }
  return [...head, ...turnBar(vals, n), { t: ' ' }, ...parts];
}

// 허락을 기다리는 요청을 폭에 맞춰 여러 줄로 나눈다. 명령은 띄어쓰기와 상관없이 글자 단위로 끊어 빠짐없이 보인다.
export const REQUEST_LINES = 6;
// 넓음 배치(#391)의 상세 칸에서 상태 글(도구 대상 $ 명령, 응답 대기 요청 등)을 줄바꿈해 보이는 최대 줄 수.
export const PHASE_LINES = 3;

export function wrapText(text, w) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let cur = '';
    let cw = 0;
    for (const ch of para) {
      const k = width(ch);
      if (cw + k > w && cur) {
        out.push(cur);
        cur = '';
        cw = 0;
      }
      cur += ch;
      cw += k;
    }
    out.push(cur);
  }
  return out;
}

// 이어 열기 명령 줄바꿈: 공백·/·\ 뒤에서 끊어 경로 조각과 세션 id 가 폭이 허락하면 한 줄에 온전히 남는다 (&& 는 앞 공백에서 끊긴다).
// 한 조각이 폭보다 길면 지금 줄에 이어 붙이며 그 조각만 글자 단위로 끊는다. 요청 내용은 wrapText 로 글자 단위를 유지한다 (#293).
export function wrapCommand(text, w) {
  const out = [];
  let cur = '';
  for (const piece of String(text).match(/[^ /\\]*[ /\\]|[^ /\\]+/g) ?? []) {
    if (width((cur + piece).trimEnd()) <= w) {
      cur += piece;
      continue;
    }
    // 새 줄에 온전히 들어가면 줄을 바꾼다.
    if (width(piece.trimEnd()) <= w) {
      if (cur.trimEnd()) out.push(cur.trimEnd());
      cur = piece;
      continue;
    }
    // 폭보다 긴 조각: 지금 줄 남은 칸부터 글자 단위로 채운다.
    for (const ch of piece) {
      if (cur && width((cur + ch).trimEnd()) > w) {
        out.push(cur.trimEnd());
        cur = '';
      }
      if (cur || ch !== ' ') cur += ch;
    }
  }
  if (cur.trimEnd() || !out.length) out.push(cur.trimEnd());
  return out;
}

// ── 요청 ── 구획: 응답 대기 중이고 요청 내용을 알 때만. 최대 max 줄, 넘치면 마지막 줄 끝을 … 로 바꾼다.
export function requestBlock(s, w, max = REQUEST_LINES) {
  if (s.status !== 'waiting' || !s.waitDetail || max < 1) return [];
  const textW = Math.max(1, w - width(INDENT.t));
  let lines = wrapText(s.waitDetail, textW);
  if (lines.length > max) {
    lines = lines.slice(0, max);
    const last = [...lines[max - 1]];
    const mark = ellipsis(textW);
    while (last.length && width(last.join('')) + width(mark) > textW) last.pop();
    lines[max - 1] = last.join('') + mark;
  }
  return [rule([{ t: tr('detail.request'), fg: PALETTE.wait, bold: true }], '', w), ...lines.map((l) => [INDENT, { t: l, fg: PALETTE.text }])];
}

// ── 아티팩트 N ── 구획 (#305): Artifact 도구로 게시한 것이 있을 때만. 한 줄에 제목 · v1→v3 · 시각 · 링크 · 바로 수정 · 공개(조직 공유).
// 버전(seq)을 모르면 버전 칸을 뺀다.
// 최근 순으로 max-1 줄까지 보이고, 넘치면 가로줄 끝에 +N 을 붙인다.
export const ARTIFACT_LINES = 4;
const TITLE_MIN = 12;

// 링크 글: 주소 전체(https:// 뺌)가 들어가면 그대로, 아니면 claude.ai/… 뒤에 마지막 조각 끝 8자.
function linkLabel(url, full) {
  const bare = url.replace(/^https:\/\//, '');
  if (full) return bare;
  const last = bare.split(/[/?#]/).filter(Boolean).at(-1) ?? '';
  return `claude.ai/…${last.slice(-8)}`;
}

// selected: 목록에 들어가(v) 고른 줄. 들여 쓰기 자리에 ▸ 를 두고 배경을 칠해 폭은 그대로다.
export function artifactRow(a, w, selected = false) {
  const textW = Math.max(1, w - width(INDENT.t));
  const sep = { t: ' · ', fg: PALETTE.subtle };
  const url = artifactLink(a.url);
  const ver = a.to == null ? null : a.from != null && a.from !== a.to ? `v${a.from}→v${a.to}` : `v${a.to}`;
  const tags = [a.edits && { t: tr('detail.artEdits'), fg: PALETTE.muted }, audienceKind(a.audience) && { t: tr(audienceKind(a.audience) === 'org' ? 'detail.artOrg' : 'detail.artPublic'), fg: PALETTE.caution, bold: true }].filter(Boolean);
  const link = (full) => (url ? [sep, { t: linkLabel(url, full), fg: PALETTE.subtle, link: url }] : []);
  const title = a.title || (url ? linkLabel(url, false) : '-');
  const head = [...(ver ? [sep, { t: ver, fg: PALETTE.muted }] : [])];
  const time = Number.isFinite(a.at) ? [sep, { t: hhmm(a.at), fg: PALETTE.subtle }] : [];
  const tagSegs = tags.flatMap((x) => [sep, x]);
  // 자리가 모자라면 주소 전체 → 표시(바로 수정·공개) → 시각 → 버전 순으로 줄이고, 짧은 링크는 끝까지 남긴다.
  const options = [
    [...head, ...time, ...link(true), ...tagSegs],
    [...head, ...time, ...link(false), ...tagSegs],
    [...head, ...time, ...link(false)],
    [...head, ...link(false)],
    [...link(false)],
    [],
  ];
  // 주소 전체는 제목이 잘리지 않을 때만 쓴다. 나머지는 제목이 TITLE_MIN 칸(짧으면 제 길이)을 얻는 첫 모양.
  const want = (k) => (k === 0 ? width(title) : Math.min(width(title), TITLE_MIN));
  const rest = options.find((o, k) => textW - segsWidth(o) >= want(k)) ?? [];
  const titleW = Math.max(1, textW - segsWidth(rest));
  const row = [selected ? { t: '▸', fg: PALETTE.focus, bold: true } : INDENT, { t: truncate(title, titleW), fg: PALETTE.text, bold: true }, ...rest];
  return selected ? fill(row, w, PALETTE.bgSelect) : row;
}

// view.focus 가 'artifacts' 면 고른 줄(view.artifactId)이 보이게 창을 옮기고, 구획 왼쪽에 ▌ 막대를 세운다 (변경 파일 목록과 같은 모양).
// 목록에 들어가 있지 않으면 가로줄 끝에 들어가는 키(v)를 알린다. lit: 상세(깊이 1)에서 고른 구획이라 가로줄만 강조한다 (#374).
export function artifactBlock(s, w, max = ARTIFACT_LINES + 1, view = null, lit = false) {
  const list = s.artifacts ?? [];
  if (!list.length || max < 2) return [];
  const focused = view?.focus === 'artifacts';
  const gutter = focused ? [{ t: glyphs().select, fg: PALETTE.focus }] : [];
  const inner = w - segsWidth(gutter);
  const slots = max - 1;
  // PgUp·PgDn 한 번에 옮길 줄 수 (keys.mjs 가 쓴다).
  if (focused) view.listPage = Math.max(1, slots - 1);
  const sel = focused ? list.findIndex((a) => a.id === view.artifactId) : -1;
  const start = sel >= slots ? sel - slots + 1 : 0;
  const shown = list.slice(start, start + slots);
  const more = list.length - shown.length;
  const meta = [more ? `+${more}` : '', focused ? '' : 'v'].filter(Boolean).join(' · ');
  const hot = focused || lit;
  const head = rule([{ t: tr('detail.artifacts', { n: list.length }), fg: hot ? PALETTE.focus : PALETTE.text, bold: true }], meta, inner, hot ? PALETTE.focus : PALETTE.border);
  return [head, ...shown.map((a, k) => artifactRow(a, inner, start + k === sel))].map((r) => [...gutter, ...r]);
}

// 오른쪽 칸: 고친 파일이 없으면 최근 활동만, 있으면 위쪽 절반까지 변경 파일 구획(배경 띠). diff 는 전체 보기 틀(diffScreen)이 그린다 (#374).
// 머리는 안쪽 줄 수에 따라: 16 이상 가로줄+탭+지시, 11~15 가로줄+탭(지시는 탭 줄 오른쪽), 10 이하 가로줄만.
// lit: 상세(깊이 1)에서 고른 구획. 아래 호출은 아티팩트를 비운 세션을 넘기므로 맨 처음 호출에서 한 번만 정한다.
// take: 최근 활동에서만 덜어 낼 줄 수 (좁은 화면의 '왜' 한 줄, #419). 구획 배치는 rows 그대로 정한다.
export function rightColumn(s, w, rows, view, lit = view?.focus === 'detail' ? sectionOf(view, s) : null, take = 0) {
  // --show-requests 를 켰고 응답 대기 중이면 요청 내용을 맨 위에 두고, 아래 구획에는 적어도 4줄을 남긴다.
  const req = view?.showRequests ? requestBlock(s, w, Math.min(REQUEST_LINES, rows - 5)) : [];
  if (req.length) return [...req, ...rightColumn({ ...s, waitDetail: null }, w, rows - req.length, view, lit, take)];
  // 아티팩트 구획은 맨 위에 둔다. 아래 구획(변경 파일·최근 활동)에 적어도 6줄을 남긴다.
  const art = artifactBlock(s, w, Math.min(ARTIFACT_LINES + 1, rows - 6), view, lit === 'artifacts');
  if (art.length) return [...art, ...rightColumn({ ...s, waitDetail: null, artifacts: [] }, w, rows - art.length, view, lit, take)];
  const all = s.files ?? [];
  const focused = view?.focus === 'files';
  // 가로줄 끝에 '─' 두 칸은 남긴다 (── 3칸 + 최근 활동 이름(한국어 9칸) + 막대 + ' ─' 2칸).
  const activityName = tr('detail.activity');
  // 넉넉한 높이(ROOMY 줄 이상)이고 목록에 들어가 있지 않을 때만 막대 아래에 눈금 줄을 하나 둔다 (활동 한 줄을 쓴다).
  const activityHead = () => {
    const sp = sparkFit(s, w - 3 - width(activityName) - 2, focused);
    const head = [rule([{ t: activityName, fg: focused ? PALETTE.muted : PALETTE.text, bold: true }, ...sp.segs], '', w)];
    const scale = rows >= ROOMY && !focused && sp.n ? activityScale(3 + width(activityName) + 2, sp.n, w) : [];
    return scale.length ? [...head, scale] : head;
  };
  if (!all.length) {
    const head = activityHead();
    return [...head, ...activity(s, rows - take - head.length)];
  }
  const tab = currentTab(s, view?.tab);
  const files = filesForTab(s, tab);
  // 이번 지시에 고친 파일이 없으면 한 줄로 접고 남는 줄을 최근 활동에 준다. 목록에 들어가면(f) 다시 펼친다.
  if (!files.length && !focused) {
    const folded = rule([{ t: tr('detail.files'), fg: PALETTE.text, bold: true }, { t: tr('detail.tabNone', { tab: tabLabel(tab) }), fg: PALETTE.muted }], tr('detail.allFiles', { n: all.length }), w, lit === 'files' ? PALETTE.focus : PALETTE.border);
    const head = activityHead();
    return [folded, ...head, ...activity(s, rows - take - 1 - head.length)];
  }

  // 목록에 들어가 있으면 구획 왼쪽에 ▌ 막대를 세우고 가로줄을 강조색으로 바꾼다.
  const gutter = focused ? [{ t: glyphs().select, fg: PALETTE.focus }] : [];
  const inner = w - segsWidth(gutter);
  const tier = rows >= ROOMY ? 3 : rows >= 11 ? 2 : 1;
  const hot = focused || lit === 'files';
  const label = [{ t: tr('detail.files'), fg: hot ? PALETTE.focus : PALETTE.text, bold: true }, ...(tier === 1 ? [{ t: ` · ${tabLabel(tab)}`, fg: PALETTE.muted }] : [])];
  // git diff 가 아니라 Edit/Write 기록이고 Bash 로 바꾼 파일은 빠진다는 것을 화면에서 바로 알 수 있게 한다.
  const meta = `${tr('detail.filesMeta', { n: files.length })}${focused ? '' : ' · f'}`;
  const head = [rule(label, meta, inner, hot ? PALETTE.focus : PALETTE.border)];
  // 11~15 줄에서는 지시 문장이 탭에 밀려 사라지지 않게 그 자리를 먼저 남긴다.
  // 탭 자리는 비용(#403)을 뺀 설명으로 잡는다. 비용은 탭을 하나도 줄이지 않은 폭 + 설명 전체와 함께 들어갈 때만 붙인다.
  // 그려진 탭 폭은 넓힐수록 … +N 등이 되살아나 길어질 수 있으므로, 폭과 상관없는 펼친 탭 폭으로 재야 넓혀도 비용이 사라지지 않는다.
  const note = tabNote(tab, files);
  const noteW = tier === 2 ? Math.min(note.reduce((a, x) => a + width(x.t), 0), Math.floor(inner / 2)) + 1 : 0;
  if (tier >= 2) {
    const all = turnTabs(s);
    const tabs = tabsLine(all, tab, inner - 1 - noteW);
    head.push([INDENT, ...tabs, ...(tier === 2 ? [{ t: ' ' }, ...tabNote(tab, files, s, view, inner - 1 - segsWidth(tabsLine(all, tab, Infinity)) - 1)] : [])]);
  }
  if (tier === 3) head.push([INDENT, ...tabNote(tab, files, s, view, inner - 1)]);

  // 넉넉하면(tier 3) 지시 문장과 목록 사이, 목록과 최근 활동 사이에 빈 줄을 하나씩 둔다.
  // 목록은 칸의 절반까지만 쓰므로 빈 줄을 넣어도 최근 활동은 6줄 넘게 남는다.
  const gap = tier === 3 ? 1 : 0;
  const selIdx = focused ? files.findIndex((f) => f.path === view.filePath) : -1;
  const listRows = Math.max(1, Math.ceil(rows / 2) - head.length - gap);
  const overflow = files.length > listRows;
  const slots = overflow ? listRows - 1 : listRows;
  if (focused) view.listPage = Math.max(1, slots - 1);
  const start = selIdx >= slots ? selIdx - slots + 1 : 0;
  const shown = files.slice(start, start + slots);
  const list = [];
  if (!files.length) list.push(fill([BAND_LEFT, { t: tr('detail.noFiles'), fg: PALETTE.subtle, italic: true }, { t: `${GAP}${focused ? '←/→' : `${tr('detail.fThen')} ←/→`} ${tr('detail.otherPrompts')}`, fg: PALETTE.subtle }], inner, PALETTE.bgBand));
  shown.forEach((f, k) => list.push(fileRow(f, s.cwd, inner, start + k === selIdx)));
  if (overflow) list.push(fill([BAND_LEFT, { t: tr('detail.moreFiles', { n: files.length - shown.length }), fg: PALETTE.muted }], inner, PALETTE.bgBand));
  const block = [...head, ...(gap ? [[]] : []), ...list, ...(gap ? [[]] : [])];
  const R = block.map((segs) => [...gutter, ...segs]);
  const act = activityHead();
  R.push(...act, ...activity(s, rows - take - R.length - act.length, focused));
  return R;
}

// 이 폭보다 좁으면 왼쪽 칸을 위쪽 요약 두 줄로 접고, 변경 파일·최근 활동이 안쪽 전체 폭을 쓴다.
export const NARROW_W = 100;

const FOLDER_MIN = 28;

// 조각 묶음을 폭에 맞춘다. 넘치면 drop 값이 큰 묶음부터 빼고, 그래도 넘치면 fill 이 뒤를 자른다.
function fitGroups(groups, w) {
  const kept = groups.filter((g) => g);
  const total = () => kept.reduce((a, g) => a + segsWidth(g.segs), 0);
  while (total() > w) {
    const i = kept.reduce((best, g, k) => ((g.drop ?? 0) > (kept[best].drop ?? 0) ? k : best), 0);
    if (!kept[i].drop) break;
    kept.splice(i, 1);
  }
  return kept.flatMap((g) => g.segs);
}

// Codex 세션이 열린 곳 (#306): 앱 · IDE · CLI. originator 가 이미 아는 값이 아니면 괄호로 원래 값을 덧붙인다.
const KNOWN_ORIGINATORS = new Set(['codex_cli_rs', 'codex_vscode', 'codex_exec']);
function originText(s) {
  if (s.tool !== 'codex' || !s.origin) return '';
  const label = s.origin === 'app' ? tr('detail.app') : s.origin === 'ide' ? 'IDE' : 'CLI';
  return s.originator && !KNOWN_ORIGINATORS.has(s.originator) ? `${label} (${s.originator})` : label;
}

// 종류 칸의 글: 종류 뒤에 Antigravity 앱(#303)은 '앱', Cowork(#304)는 실행 방식(local-agent), Codex 는 열린 곳(#306)을 붙인다.
function kindText(s) {
  const extra = s.source === 'app' ? tr('detail.app') : s.tool === 'cowork' && s.entrypoint ? s.entrypoint : originText(s);
  return `${s.kind ?? '-'}${extra ? ` · ${extra}` : ''}`;
}

// 좁은 화면의 요약 두 줄.
// 1줄: 상태 · 폴더 · 브랜치 · 종류 · 시작.
// 2줄: 571k +서브2 (입력 90.3k·출력 18.4k·캐시 463k·적중 80%) · $0.17 · ctx 5% · pid 218093. 캐시는 읽기와 쓰기를 더한 값이다.
// 적중은 프롬프트 캐시 적중률(#334)로, 80칸에서도 보이게 토큰 내역 괄호 안에 짧게 둔다.
// 폭이 모자라면 pid → 토큰 내역 → 서브에이전트 수 → ctx 순으로 뺀다. 첫 줄의 위치(#420)는 무엇보다 먼저 뺀다.
// fullPhase: 넓음 배치(#391)의 상세 칸. 상태 글이 첫 줄에 다 들어가지 않으면 PHASE_LINES 줄까지 줄바꿈해 따로 두고,
// 폴더·브랜치 등은 그 아래 줄로 내린다. 다 들어가면 지금 모양 그대로다.
// inlineWhere: 거짓이면 첫 줄 끝에 위치를 붙이지 않는다 (넓음 배치가 위치를 따로 한 줄로 둘 때).
export function summaryLines(s, w, frame, view, fullPhase = false, inlineWhere = true) {
  const g = glyph(s, frame);
  const phaseFg = PHASE_COLOR[s.phase?.kind] ?? PALETTE.text;
  const text = phaseText(s.phase) || s.status;
  const sep = { t: ' · ', fg: PALETTE.subtle };
  // 상태 글이 폴더 최소 폭(FOLDER_MIN)과 함께 첫 줄에 들어가지 않을 때만 줄바꿈한다.
  const pathW = s.cwd ? 3 + Math.min(width(tilde(s.cwd)), FOLDER_MIN) : 0;
  const wrapPhase = fullPhase && width(g.t) + 1 + width(text) + pathW > w;
  const phaseRows = wrapPhase ? phaseWrap(text, w - 2) : null;
  const phase = phaseRows ? [{ t: '  ' }] : [{ ...g, t: g.t + ' ' }, { t: text, fg: phaseFg, bold: true }];
  const cache = cacheState(s);
  const optional = [
    s.branch && [sep, { t: s.branch, fg: PALETTE.subtle }],
    // Cowork(#304)는 실행 방식(local-agent), Codex(#306)는 열린 곳을 붙인다 (kindText).
    s.kind && [sep, { t: kindText(s), fg: PALETTE.subtle }],
    s.startedAt && [sep, { t: tr('detail.startedAgo', { at: hhmm(s.startedAt), ago: fmtAgo(NOW - s.startedAt) }), fg: PALETTE.subtle }],
    // 캐시 남은 시간은 표의 STATUS 칸과 같은 짧은 글로, 가장 먼저 뺀다.
    cache && [sep, { t: cache.text, fg: cache.fg, bold: cache.bold }],
  ].filter(Boolean);
  // 폴더가 FOLDER_MIN 칸(짧으면 제 길이)을 얻을 때까지 시작 → 종류 → 브랜치 순으로 뺀다. 폴더는 왼쪽부터 줄여 끝 이름을 남긴다.
  const path = tilde(s.cwd ?? '');
  const want = Math.min(width(path), FOLDER_MIN);
  const room = (k) => w - segsWidth(phase) - (path && !phaseRows ? 3 : 0) - optional.slice(0, k).reduce((a, x) => a + segsWidth(x), 0);
  let k = optional.length;
  while (k > 0 && room(k) < want) k--;
  // 터미널 위치 (#420): 짧은 글, 색 없음, 맨 끝. 다른 덧붙임이 다 들어가고 폴더도 다 보일 때만 붙여 가장 먼저 빠진다
  // (폴더를 줄여 가며 붙이지 않으므로, 넓어지다 위치가 붙는 순간에도 폴더 글이 줄지 않는다).
  const whereSegs = s.where && inlineWhere ? [sep, { t: whereText(s.where, true) }] : null;
  if (whereSegs && k === optional.length && room(k) - segsWidth(whereSegs) >= width(path)) {
    optional.push(whereSegs);
    k++;
  }
  // 상태 글을 따로 줄바꿈했으면 폴더 줄은 들여 쓴 칸 뒤에 앞 구분점 없이 둔다.
  const folder = path ? [...(phaseRows ? [] : [sep]), { t: truncateLeft(path, Math.max(1, room(k))), fg: PALETTE.muted }] : [];
  const first = [...phase, ...folder, ...optional.slice(0, k).flat()];
  const head = phaseRows ? phaseRows.map((l, i) => [i ? { t: '  ' } : { ...g, t: g.t + ' ' }, { t: l, fg: phaseFg, bold: true }]) : [];

  const t = s.tokens ?? {};
  const net = view?.costMode === 'net';
  const total = { segs: [{ t: fmtTokens(t.total), fg: PALETTE.text, bold: true }] };
  // 프롬프트 캐시 적중률 (#334). 토큰 내역을 모르는 도구(분모 0)는 붙이지 않는다.
  const rate = hitText(cacheHitRate(t));
  const hit = rate ? `·${tr('detail.cacheHitShort', { r: rate })}` : '';
  const parts = { segs: [{ t: ' (', fg: PALETTE.subtle }, { t: tr('detail.tokenParts', { i: fmtTokens(t.input), o: fmtTokens(t.output), c: fmtTokens((t.cacheRead ?? 0) + (t.cacheWrite ?? 0)) }) + hit, fg: PALETTE.subtle }, { t: ')', fg: PALETTE.subtle }], drop: 3 };
  const sub = t.subCount ? { segs: [{ t: tr('detail.sub', { n: t.subCount }), fg: PALETTE.muted }], drop: 2 } : null;
  const cost = s.cost != null ? { segs: [sep, ...(net ? [{ t: tr('detail.netTag'), fg: PALETTE.muted }] : []), { t: money(net ? s.costNoCache : s.cost, s.costUnknown), fg: PALETTE.money, bold: true }] } : null;
  let ctx = null;
  if (s.context?.window) {
    const r = Math.min(1, Math.max(0, s.context.used / s.context.window || 0));
    const hot = r >= 0.85;
    ctx = { segs: [sep, { t: 'ctx ', fg: PALETTE.subtle }, { t: `${Math.round(r * 100)}%`, fg: hot ? PALETTE.warn : PALETTE.muted }], drop: 1 };
  }
  const pid = s.pid ? { segs: [sep, { t: `pid ${s.pid}`, fg: PALETTE.subtle }], drop: 4 } : null;
  // 지시별 비용 (#403): '이번 $0.05 ▂▅█▃' (최근 지시 TURN_BAR_NARROW 개까지). 가장 먼저 뺀다. 모르면 두지 않는다.
  const tc = s.cost != null ? turnCosts(s, view?.costMode) : null;
  const vals = tc?.turns.map((x) => x.cost) ?? [];
  const turn = vals.length ? { segs: [sep, { t: tr('detail.turnNow', { v: money(Math.max(0, vals.at(-1)), s.costUnknown) }), fg: PALETTE.muted }, { t: ' ' }, ...turnBar(vals, TURN_BAR_NARROW)], drop: 5 } : null;
  // 둘째 줄은 상태 글자 아래에 맞춰 2칸 들여 쓴다.
  const second = fitGroups([total, sub, parts, cost, turn, ctx, pid], w - 2);
  return [...head, first, [{ t: '  ' }, ...second]];
}

// 상태 글을 폭 w 로 글자 단위 줄바꿈한다. PHASE_LINES 를 넘으면 마지막 줄 끝을 … 로 바꾼다.
function phaseWrap(text, w) {
  let lines = wrapText(text, Math.max(1, w));
  if (lines.length > PHASE_LINES) {
    lines = lines.slice(0, PHASE_LINES);
    const last = [...lines[PHASE_LINES - 1]];
    const mark = ellipsis(w);
    while (last.length && width(last.join('')) + width(mark) > w) last.pop();
    lines[PHASE_LINES - 1] = last.join('') + mark;
  }
  return lines;
}

// 좁은 배치(#373)에서 상세 패널을 접었을 때 키 줄 바로 위에 두는 미리보기 두 줄.
// 1줄: ── 이름 · 폴더 · 브랜치 ───── d 상세 ─. 폭이 모자라면 브랜치 → 폴더 순으로 뺀다.
// 2줄: 상태 · 캐시 · 비용 · ctx · 파일 N · 아티팩트 N. 아티팩트 → 파일 → 캐시 → ctx 순으로 뺀다.
// 응답 대기면 --show-requests 를 켰을 때만 남는 폭에 요청 첫 줄을 붙인다 (요청 본문은 그 옵션 없이 내보내지 않는다).
export function previewLines(s, w, frame, view) {
  const sep = { t: ' · ', fg: PALETTE.subtle };
  const meta = tr('preview.open');
  // rule 의 머리(── ) 3칸, 라벨 뒤 ' ─' 2칸, 메타 꼬리(' d 상세 ─') 를 뺀 폭이 라벨 자리다.
  const labelW = Math.max(1, w - 5 - (width(meta) + 3));
  const name = { segs: [{ t: truncate(s.name ?? s.tool ?? '', Math.max(1, labelW)), fg: PALETTE.text, bold: true }] };
  const path = tilde(s.cwd ?? '');
  const room = labelW - segsWidth(name.segs) - 3;
  const folder = path && room >= 8 ? { segs: [sep, { t: truncateLeft(path, Math.min(width(path), room)), fg: PALETTE.muted }], drop: 1 } : null;
  const branch = s.branch ? { segs: [sep, { t: s.branch, fg: PALETTE.subtle }], drop: 2 } : null;
  const first = rule(fitGroups([name, folder, branch], labelW), meta, w);

  const g = glyph(s, frame);
  const phase = { segs: [{ ...g, t: g.t + ' ' }, { t: phaseText(s.phase) || s.status, fg: PHASE_COLOR[s.phase?.kind] ?? PALETTE.text, bold: true }] };
  const cache = cacheState(s);
  const cacheG = cache ? { segs: [sep, { t: cache.text, fg: cache.fg, bold: cache.bold }], drop: 2 } : null;
  const net = view?.costMode === 'net';
  const cost = s.cost != null ? { segs: [sep, { t: money(net ? s.costNoCache : s.cost, s.costUnknown), fg: PALETTE.money, bold: true }] } : null;
  let ctx = null;
  if (s.context?.window) {
    const r = Math.min(1, Math.max(0, s.context.used / s.context.window || 0));
    const hot = r >= 0.85;
    ctx = { segs: [sep, { t: 'ctx ', fg: PALETTE.subtle }, { t: `${hot ? '!' : ''}${Math.round(r * 100)}%`, fg: hot ? PALETTE.warn : PALETTE.muted, bold: hot }], drop: 1 };
  }
  const nFiles = s.files?.length ?? 0;
  const nArts = s.artifacts?.length ?? 0;
  const files = nFiles ? { segs: [sep, { t: tr('preview.files', { n: nFiles }), fg: PALETTE.subtle }], drop: 3 } : null;
  const arts = nArts ? { segs: [sep, { t: tr('preview.artifacts', { n: nArts }), fg: PALETTE.subtle }], drop: 4 } : null;
  const waiting = s.status === 'waiting';
  // 대기 중에는 파일·아티팩트 수 대신 요청 글에 자리를 준다.
  const second = fitGroups(waiting ? [phase, cacheG, cost, ctx] : [phase, cacheG, cost, ctx, files, arts], w - 1);
  const req = waiting && view?.showRequests && s.waitDetail ? String(s.waitDetail).split('\n').find((l) => l.trim())?.trim() : '';
  const left = w - 1 - segsWidth(second) - 3;
  const quote = req && left >= 8 ? [sep, { t: truncate(req, left), fg: PALETTE.text }] : [];
  return [first, [{ t: ' ' }, ...second, ...quote]];
}

// 이어 열기 명령의 꼬리: 도구별 이어 여는 부분 ('claude --resume <id>', 'codex resume <id>', 'agy --conversation <id>').
const RESUME_TAIL = /(?:^| )((?:claude|codex|agy) \S+ \S+)$/;

// 글 가운데를 … 로 줄이는 함수를 만든다. 돌려준 함수(k)는 폭 k 안에 앞(cd 경로 머리)과 끝(&& 앞)을 남긴다.
// 글자 폭은 한 번만 재 두고, k 마다 앞과 끝을 번갈아 한 글자씩 채운다 (O(k)).
function middleCutter(text) {
  const chars = [...text];
  const ws = chars.map((ch) => width(ch));
  const total = ws.reduce((a, b) => a + b, 0);
  return (k) => {
    if (total <= k) return text;
    const mark = ellipsis(k);
    const budget = k - width(mark);
    let used = 0;
    let i = 0;
    let j = chars.length - 1;
    for (let turn = 0; i <= j; turn++) {
      const front = turn % 2 === 0;
      const cw = front ? ws[i] : ws[j];
      if (used + cw > budget) break;
      used += cw;
      if (front) i++;
      else j--;
    }
    return chars.slice(0, i).join('') + mark + chars.slice(j + 1).join('');
  };
}

// 폭 k 를 위에서부터 줄여 가며 make(k) 가 room 줄 안에 들어가는 첫 결과. 없으면 null.
// room 줄에는 폭 room*(w+1) 넘는 글이 들어갈 수 없으므로(줄 끝 공백 하나씩만 빠진다) 거기서부터 센다.
function fitLines(make, from, w, room) {
  for (let k = Math.min(from, room * (w + 1) + 2); k >= 2; k--) {
    const lines = wrapCommand(make(k), w);
    if (lines.length <= room) return lines;
  }
  return null;
}

// 앞부분이 'cd <경로> && 변수=<값>' 이면 경로와 값만 줄여 && 와 변수 이름이 남게 한다 (변수가 없으면 앞부분 전체를 줄인다).
const CD_HEAD = /^(cd )('(?:[^']|'\\'')*'|\S+)( && [A-Za-z_][A-Za-z0-9_]*=)('(?:[^']|'\\'')*'|\S+)$/;

// 경로와 값에 폭 k 를 반씩 나눠 준다. 한쪽이 짧으면 남는 칸은 다른 쪽이 쓴다.
function envHead(cd) {
  const [, pre, path, mid, value] = cd;
  const cutPath = middleCutter(path);
  const cutValue = middleCutter(value);
  const pw = width(path);
  const vw = width(value);
  const fixed = width(pre) + width(mid);
  return {
    from: fixed + pw + vw,
    make: (k) => {
      const room = k - fixed;
      const p = Math.min(pw, Math.max(2, room - Math.min(vw, Math.ceil(room / 2))));
      const v = room - p;
      return pre + cutPath(Math.max(2, p)) + mid + cutValue(Math.max(2, v));
    },
  };
}

// 마지막 줄 끝을 … 로 바꾼다.
function cutLast(lines, w) {
  const mark = ellipsis(w);
  const last = [...lines.at(-1)];
  while (last.length && width(last.join('')) + width(mark) > w) last.pop();
  return [...lines.slice(0, -1), last.join('') + mark];
}

// 이어 열기 명령을 폭에 맞춰 max 줄로 나눈다. 한 줄에 들어가면 그대로 둔다.
// 아니면 꼬리(도구 이름·옵션·세션 id)를 마지막 줄(들)에 두고, 앞부분(cd 경로, CLAUDE_CONFIG_DIR=…)은 남은 줄에 넣되 넘치면 가운데를 … 로 줄인다.
// 세션 id 는 폭이 id 보다 좁을 때만 글자 단위로 끊긴다.
// 꼬리만으로도 넘치면 마지막 줄 끝을 … 로 바꾼다. 화면만 줄이고 복사(y)에는 명령 전체가 들어간다.
export function resumeLines(cmd, w, max) {
  if (!cmd || max < 1) return [];
  w = Math.max(1, w);
  if (width(cmd) <= w) return [cmd];
  const m = RESUME_TAIL.exec(cmd);
  if (!m) {
    const all = wrapCommand(cmd, w);
    return all.length <= max ? all : cutLast(all.slice(0, max), w);
  }
  const tail = wrapCommand(m[1], w);
  if (tail.length > max) return cutLast(tail.slice(0, max), w);
  const room = max - tail.length;
  const head = cmd.slice(0, m.index + m[0].length - m[1].length).trimEnd();
  // 앞부분을 남은 줄에 들어갈 때까지 가운데부터 줄인다. 남은 줄이 없으면 꼬리만.
  if (room > 0 && head) {
    const cd = CD_HEAD.exec(head);
    if (cd) {
      const { from, make } = envHead(cd);
      const lines = fitLines(make, from, w, room);
      if (lines) return [...lines, ...tail];
    }
    const lines = fitLines(middleCutter(head), width(head), w, room);
    if (lines) return [...lines, ...tail];
  }
  return tail;
}

// 좁은 화면의 셋째 요약 줄: '이어 열기 y  …/repo && claude --resume <id>'. 한 줄을 넘으면 앞을 잘라 세션 id 를 남긴다.
export function resumeSummary(s, w) {
  const cmd = resumeCmd(s);
  if (!cmd) return null;
  const head = [{ t: '  ' }, { t: tr('detail.resume'), fg: PALETTE.muted }, { t: ' y  ', fg: PALETTE.subtle }];
  const room = w - segsWidth(head);
  if (room < 8) return null;
  return [...head, { t: truncateLeft(cmd, room), fg: PALETTE.text }];
}

// 위치 글(#420)을 room 칸에 맞춘다: 전체 → 탭 이름 뺌 → 짧은 글 → 자르기. 넓어지면 글이 줄지 않는다.
function whereFit(w, room) {
  const text = [whereText(w), whereText({ ...w, tab: null })].find((x) => width(x) <= room) ?? whereText(w, true);
  return truncate(text, room);
}

// 넓음 배치(#391) 상세 칸의 위치 줄: '  위치  zellij sincere-magpie · pane 18'. 색 없음. 자리가 모자라면 null.
function whereSummary(s, w) {
  const head = [{ t: '  ' }, { t: tr('detail.where'), fg: PALETTE.muted }, { t: '  ' }];
  const room = w - segsWidth(head);
  return room >= 8 ? [...head, { t: whereFit(s.where, room) }] : null;
}

// 좁은 화면(100칸 미만)에서 '왜' 한 줄을 두는 상세 패널 높이 (테두리 안 ROOMY 줄 이상).
// 80x24 의 상세는 세션이 하나뿐이어도 17줄이라 두지 않는다.
export const WHY_MIN_H = ROOMY + 2;

// '왜: 3분째 · 상태 파일 기준'. 상태 글 아래 2칸 들여 쓰고 흐리게 둔다. 폭이 모자라면 끝을 자른다. 쓸 것이 없으면 null.
export function whyLine(s, w, view) {
  const text = whyText(s, NOW, { showRequests: Boolean(view?.showRequests) });
  if (!text) return null;
  const label = `${tr('detail.why')}: `;
  const room = w - 2 - width(label);
  if (room < 4) return null;
  return [{ t: '  ' }, { t: label, fg: PALETTE.muted }, { t: truncate(text, room), fg: PALETTE.subtle }];
}

// opts.wide: 넓음 배치(#391)의 오른쪽 상세 칸. 상태 글 전체를 줄바꿈해 보인다 (--show-requests 요청 구획이 보일 때는 그쪽에 맡긴다).
export function detail(s, W, H, frame, view, opts = {}) {
  const tc = PALETTE.tools[s.tool];
  // 제목: 세션 이름은 진하게, 도구·모델은 도구 색으로.
  // 원격 세션(#308)은 제목 끝에 '@ 호스트' 를 붙인다.
  const title = [{ t: s.name ?? s.tool, fg: PALETTE.text, bold: true }, { t: `  ${s.tool}${s.model ? ' · ' + s.model : ''}`, fg: tc }, ...(s.host ? [{ t: `  @ ${s.host}`, fg: PALETTE.muted }] : [])];
  if (W < NARROW_W) {
    const inner = W - 4;
    // 셋째 줄(이어 열기)은 오른쪽 칸이 넉넉할(ROOMY 줄 이상 남을) 때만 둔다. 낮은 화면의 구획 배치는 그대로다.
    const resume = H - 5 >= ROOMY ? resumeSummary(s, inner) : null;
    const asked = view?.showRequests && s.status === 'waiting' && s.waitDetail;
    const full = Boolean(opts.wide) && !asked;
    // 넓음 배치는 위치를 따로 한 줄로 둔다 (#420). 이어 열기 줄까지 둔 뒤에도 오른쪽 칸이 ROOMY 줄 넘게 남을 때만이라 가장 먼저 빠진다.
    const plain = opts.wide && s.where ? summaryLines(s, inner, frame, view, full, false) : null;
    const own = plain && H - 2 - plain.length - (resume ? 1 : 0) - 1 >= ROOMY ? whereSummary(s, inner) : null;
    // '왜' 한 줄(#419)은 높이 WHY_MIN_H 이상일 때만 상태 줄 아래에 두고, 그 한 줄은 최근 활동에서 가져온다.
    // 넓음 배치(230칸 이상)의 오른쪽 상세 칸도 이 길을 타서 활동 한 줄을 내준다. 의도한 것이다 (#419, 12-14 사용자 결정).
    // 위치 줄(넓음 배치, #420)이 자리를 못 얻으면 왜 줄을 먼저 뺀다 (왜 줄이 가장 먼저 빠진다).
    const why = H >= WHY_MIN_H && (!plain || own) ? whyLine(s, inner, view) : null;
    const sum = own ? plain : summaryLines(s, inner, frame, view, full);
    const top = [...(why ? [...sum.slice(0, -1), why, sum.at(-1)] : sum), ...(own ? [own] : []), ...(resume ? [resume] : [])];
    const R = rightColumn(s, inner, H - 2 - top.length + (why ? 1 : 0), view, undefined, why ? 1 : 0);
    return box(title, W, H, null, [...top, ...R], 0, tc, Boolean(view?.focus));
  }
  const leftW = Math.min(46, Math.max(30, Math.floor((W - 4) * 0.38)));
  const L = [];
  // 왼쪽 칸도 오른쪽 칸처럼 라벨 가로줄로 나누고 내용은 1칸 들여 쓴다.
  const section = (name) => L.push(rule([{ t: name, fg: PALETTE.text, bold: true }], '', leftW));
  const kv = (k, v, fg = PALETTE.text) => L.push([INDENT, { t: pad(k, 9), fg: PALETTE.muted }, { t: v ?? '-', fg }]);
  const more = (segs) => L.push([INDENT, { t: ' '.repeat(9) }, ...segs]);

  const g = glyph(s, frame);
  L.push([{ ...g, t: g.t + ' ' }, { t: phaseText(s.phase) || s.status, fg: PHASE_COLOR[s.phase?.kind] ?? PALETTE.text, bold: true }]);
  const cache = cacheState(s);
  if (cache) L.push([{ t: '  ' }, { t: cache.expired ? tr('detail.cacheExpired', { ttl: cache.ttl }) : tr('detail.cacheLeft', { t: cache.left, ttl: cache.ttl }), fg: cache.expired ? PALETTE.subtle : cache.fg, bold: cache.bold }]);
  section(tr('detail.session'));
  if (s.host) kv(tr('detail.host'), s.host);
  kv(tr('detail.folder'), tilde(s.cwd));
  if (s.branch) kv(tr('detail.branch'), s.branch);
  // 위치 줄(#420)은 브랜치 다음 자리지만, 다른 줄을 다 둔 뒤 남는 줄이 있을 때만 끼운다 (가장 먼저 빠진다).
  const whereRow = s.where ? L.length : -1;
  kv(tr('detail.model'), s.model ?? '-');
  // Antigravity 데스크톱 앱의 대화는 종류 뒤에 짧게 '앱' 을 붙인다 (#303, 표에는 열을 만들지 않는다). Codex 는 열린 곳(#306).
  kv(tr('detail.kind'), `${kindText(s)}${s.pid ? ` · pid ${s.pid}` : ''}`);
  if (s.startedAt) kv(tr('detail.started'), tr('detail.ago', { at: clock(s.startedAt), ago: fmtAgo(NOW - s.startedAt) }));

  // 합계 = 메인 + 서브 = 입력 + 출력 + 캐시 읽기 + 캐시 쓰기 가 화면에서 그대로 맞아떨어지게 보인다.
  const t = s.tokens ?? {};
  section(tr('detail.tokens'));
  // 프롬프트 캐시 적중률 (#334): 메인과 서브에이전트를 더한 토큰에서. 숫자만 보이고 높낮이는 따지지 않는다.
  // 줄을 늘리면 낮은 화면에서 비용 줄이 밀려나므로 합계 줄 끝에 붙인다 (왼쪽 칸은 100칸 화면에서도 36칸이라 들어간다).
  const rate = hitText(cacheHitRate(t));
  if (rate) L.push([INDENT, { t: pad(tr('detail.total'), 9), fg: PALETTE.muted }, { t: fmtTokens(t.total), fg: PALETTE.text }, { t: ` · ${tr('detail.cacheHit', { r: rate })}`, fg: PALETTE.subtle }]);
  else kv(tr('detail.total'), fmtTokens(t.total));
  if (t.subCount) more([{ t: tr('detail.mainSub', { m: fmtTokens(t.main), n: t.subCount, s: fmtTokens(t.sub) }), fg: PALETTE.subtle }]);
  more([{ t: tr('detail.inOut', { i: fmtTokens(t.input), o: fmtTokens(t.output) }), fg: PALETTE.subtle }]);
  more([{ t: tr('detail.cache', { r: fmtTokens(t.cacheRead), w: fmtTokens(t.cacheWrite) }), fg: PALETTE.subtle }]);
  if (s.cost != null) section(tr('detail.cost'));
  else if (s.context?.window) section(tr('detail.context'));
  if (s.cost != null) {
    const net = view?.costMode === 'net';
    L.push([INDENT, { t: pad(tr(net ? 'detail.netLabel' : 'detail.apiLabel'), 9), fg: PALETTE.muted }, { t: money(net ? s.costNoCache : s.cost, s.costUnknown), fg: PALETTE.money, bold: true }]);
    more([{ t: net ? tr('detail.apiValue', { v: money(s.cost, s.costUnknown) }) : tr('detail.netValue', { v: money(s.costNoCache, s.costUnknown) }), fg: PALETTE.subtle }, ...(s.costUnknown ? [{ t: tr('detail.unpriced'), fg: PALETTE.subtle }] : [])]);
  }
  // 지시별 비용 줄(#403)은 비용 줄 바로 아래 자리지만, 다른 줄(컨텍스트·이어 열기)을 다 둔 뒤 남는 줄이 있을 때만 끼운다.
  const turnRow = s.cost != null ? L.length : -1;
  if (s.context?.window) {
    L.push([INDENT, { t: pad(tr('detail.context'), 9), fg: PALETTE.muted }, { t: pad(`${fmtTokens(s.context.used)}/${fmtTokens(s.context.window)}`, 11) + ' ', fg: PALETTE.text }, ...gauge(s.context.used, s.context.window, Math.max(4, leftW - width(INDENT.t) - 26))]);
  }

  // 이어 열기: 다른 터미널에서 이 세션을 이어 여는 명령. y 로 복사한다. 맨 아래에 두고, 남는 줄(가로줄 + 적어도 1줄)이 있을 때만 최대 3줄.
  const cmd = resumeCmd(s);
  const room = H - 2 - L.length;
  if (cmd && room >= 2) {
    L.push(rule([{ t: tr('detail.resume'), fg: PALETTE.text, bold: true }], 'y', leftW));
    for (const l of resumeLines(cmd, leftW - width(INDENT.t), Math.min(3, room - 1))) L.push([INDENT, { t: l, fg: PALETTE.muted }]);
  }
  if (turnRow >= 0 && L.length < H - 2) {
    const line = turnCostLine(s, leftW, view);
    if (line) L.splice(turnRow, 0, line);
  }
  // 지시별 비용 줄보다 위 자리라 그 줄을 끼운 뒤에 넣는다. 색 없음.
  // 전체 글이 넘치면 탭 이름을 빼고, 그래도 넘치면 짧은 글, 그래도 넘치면 자른다.
  if (whereRow >= 0 && L.length < H - 2) {
    L.splice(whereRow, 0, [INDENT, { t: pad(tr('detail.where'), 9), fg: PALETTE.muted }, { t: whereFit(s.where, leftW - width(INDENT.t) - 9) }]);
  }

  // '왜' 한 줄(#419): 상태·캐시 줄 바로 아래. 다른 줄을 다 둔 뒤 남는 줄이 있을 때만 끼워 가장 먼저 빠진다.
  const why = L.length < H - 2 ? whyLine(s, leftW, view) : null;
  if (why) L.splice(cache ? 2 : 1, 0, why);

  const R = rightColumn(s, W - leftW - 7, H - 2, view);
  return box(title, W, H, L, R, leftW, tc, Boolean(view?.focus));
}
