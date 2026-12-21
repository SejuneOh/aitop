// 화면 그리기: 상단 요약 바 → 세션 표(팀원 트리 포함) → 선택한 세션 상세 → 단축키 바.
// 실시간 화면은 머리줄 아래에 메뉴 탭 줄을 둔다 (#489, ui/tabs.mjs). 탭 1 세션이 이 화면이고, 탭 2~5 는 기능 패널 화면이다.
import { width } from './text.mjs';
import { BRAND } from './brand.mjs';
import { PALETTE } from './ui/theme.mjs';
import { NOW, glyphMoves, line, setNow } from './ui/draw.mjs';
import { glyphs } from './ui/glyphs.mjs';
import { TABLE_BOX_H, columns, emptyLines, filterSessions, groupRow, header, memberRow, remoteRow, sessionRow, tableBox, tableHeader, toolStrip, topCost } from './ui/table.mjs';
import { detail, diffScreen, previewLines } from './ui/detail.mjs';
import { currentTab, filesForTab } from './turns.mjs';
import { artifactScreen } from './ui/artifact-view.mjs';
import { footer, help } from './ui/chrome.mjs';
import { periodScreen } from './ui/period.mjs';
import { monitorScreen, monitorSessions } from './ui/monitor.mjs';
import { DETAIL_ROWS, detailOpen, layoutOf, tableWindow, wideSplit } from './ui/layout.mjs';
import { screenOf } from './ui/route.mjs';
import { sectionScreen, tabLine, tabsOn } from './ui/tabs.mjs';
import { arrange } from './order.mjs';
import { callsYou, isStopped, markUnseen } from './attention.mjs';
import { t } from './i18n.mjs';

export { PALETTE, style } from './ui/theme.mjs';
export { money } from './ui/draw.mjs';
export { filterSessions } from './ui/table.mjs';
export { detailOpen, layoutOf } from './ui/layout.mjs';

// 프레임마다 바뀌는 표시(세션 스피너, 일하는 팀원 스피너)가 화면에 있는지.
// 표에서 가려진 세션까지 셈에 넣으므로, 실제보다 조금 더 자주 그릴 수는 있어도 덜 그리지는 않는다.
export function animating(view) {
  if (!view.data) return false;
  const at = screenOf(view);
  if (at === 'help' || at === 'period') return false;
  // 모니터(#448)는 검색어와 상관없이 이 기기의 실행 중 세션을 모두 보이고, 팀원 줄이 없다. 시계는 bin 이 1초마다 따로 그린다.
  if (at === 'monitor') return monitorSessions(view.data.sessions).some(glyphMoves);
  return filterSessions(markUnseen(view.data.sessions, view.unseen), view.filter).some((s) => glyphMoves(s) || (s.members ?? []).some((m) => m.status !== 'done'));
}

// 터미널이 아닌 곳(파이프·파일)으로 내는 --once 용 (#292). render 결과에서 맨 아래 키 안내 줄과,
// 화면 높이를 맞추려고 채운 빈 줄(끝의 빈 줄, 상세 상자 아래쪽의 테두리만 있는 줄)과 줄 끝 공백을 뺀다.
// 테두리 글자는 지금 기호 세트(AITOP_AMBIGUOUS=wide 면 ASCII)에서 고른다.
// 색 코드와 OSC 8 링크 머리·꼬리 (#305).
const ANSI = /\x1b\[[0-9;]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g;
const plain = (l) => l.replace(ANSI, '');
// 줄 끝의 공백과 색 코드를 지운다. 색 코드가 있던 줄은 끝에 초기화(ESC[0m)를 붙여 색이 다음 줄로 번지지 않게 한다.
const trimEnd = (l) => {
  const cut = l.replace(/(?:\s|\x1b\[[0-9;]*m)+$/, '');
  return cut !== l && /\x1b\[/.test(l) && /\x1b\[/.test(cut) ? cut + '\x1b[0m' : cut;
};
export function pipeLines(lines) {
  const E = Object.values(glyphs().edge);
  const vert = new Set(E.map((e) => e.v));
  const filler = (l) => [...plain(l)].every((ch) => /\s/.test(ch) || vert.has(ch));
  const isBottom = (l) => E.some((e) => plain(l).startsWith(e.bl + e.h));
  const out = lines.slice(0, -1);
  while (out.length && !plain(out.at(-1)).trim()) out.pop();
  // 마지막 줄이 상자 아래 테두리면 그 바로 위의 빈 칸 줄들을 지운다.
  const bottom = out.length - 1;
  if (bottom >= 1 && isBottom(out[bottom])) {
    let top = bottom;
    while (top > 1 && filler(out[top - 1])) top--;
    out.splice(top, bottom - top);
  }
  return out.map(trimEnd);
}

// 로딩 중(준비 완료 전이거나 7일 집계 중)에는 경과 시간(IDLE 등)을 데이터를 받은 시각에 맞춰, 스피너 프레임마다 숫자가 따로 바뀌지 않게 한다.
const settling = (view) => view.data && (view.ready === false || view.data.usage?.loading != null);

// 깊이 3 의 전체 보기 화면 (경로 diff·artifact). 본문이 아니거나 보던 파일·원본을 못 찾으면 null.
function bodyFor(view, at, W, H) {
  if (at !== 'diff' && at !== 'artifact') return null;
  const s = view.data.sessions.find((x) => x.id === view.selectedId);
  if (at === 'artifact' && view.artDoc) return artifactScreen(view.artDoc, s?.artifacts?.find((x) => x.id === view.artifactId) ?? null, W, H, view);
  if (at !== 'diff' || !s?.files?.length) return null;
  const files = filesForTab(s, currentTab(s, view.tab));
  const f = files.find((x) => x.path === view.filePath);
  return f ? diffScreen(s, files, f, W, H, view) : null;
}

// 화면용 데이터: 수집 결과(view.data)에 화면 상태를 덧씌운다 (#394). 확인 전 표시(view.unseen)와 도구 점검 결과(view.tools).
// 덧씌울 것이 없으면 수집 결과 그대로다. 수집 결과에 이미 들어 있는 값(시험 픽스처의 unseen·tools)도 그대로 그린다.
let screen = { data: null, sessions: null, tools: null, out: null };
function screenData(view) {
  const data = view.data;
  const sessions = markUnseen(data.sessions, view.unseen);
  const tools = view.tools ?? data.tools;
  if (sessions === data.sessions && tools === data.tools) return data;
  if (screen.data === data && screen.sessions === sessions && screen.tools === tools) return screen.out;
  screen = { data, sessions, tools, out: { ...data, sessions, tools } };
  return screen.out;
}

// now: 그리는 시각(ms). 경과 시간·남은 시간을 이 시각에 맞춰 센다. 주지 않으면 지금 (#394).
// 그리는 동안만 view.data 를 화면용 데이터로 바꿔 끼운다. 그리기가 view 의 다른 칸(tablePage·helpScroll 등)을 적으므로
// view 를 복사하지 않고 그 자리에서 바꿨다가 돌려놓는다. 수집 결과는 바뀌지 않는다.
// 실시간 화면(view.tabs, #489)은 한 줄 작은 화면을 그리고 머리줄 바로 아래에 메뉴 탭 줄을 끼운다 (덮이는 화면 위에서도).
// 데이터를 받기 전(로딩 화면)과 두 줄도 안 되는 화면은 끼우지 않는다.
export function render(view, W, H, now = Date.now()) {
  const data = view.data;
  const tabs = tabsOn(view) && Boolean(data) && H >= 3;
  const draw = () => {
    if (!tabs) return drawScreen(view, W, H, now);
    const lines = drawScreen(view, W, H - 1, now);
    lines.splice(1, 0, tabLine(view, W));
    return lines;
  };
  if (!data) return draw();
  view.data = screenData(view);
  try {
    return draw();
  } finally {
    view.data = data;
  }
}

function drawScreen(view, W, H, now) {
  setNow(settling(view) && view.data.at ? view.data.at : now);
  const lines = [];
  if (!view.data) {
    // 첫 수집은 동기로 돌아 이 화면이 다시 그려지지 않으므로 움직이지 않는 로고를 둔다.
    const msg = `${BRAND.logo}  ${t('ui.loading')}`;
    for (let i = 0; i < H; i++) lines.push(i === Math.floor(H / 2) ? line([{ t: ' '.repeat(Math.max(0, Math.floor((W - width(msg)) / 2))) }, { t: msg, fg: PALETTE.focus }], W) : line([], W));
    return lines;
  }
  const { errors } = view.data;
  // 원격(#308) 상태 목록. 원격을 켜지 않았으면 비어 있고 화면은 예전과 같다.
  const remotes = view.data.remotes ?? [];
  const { sessions, groups, hosts } = arrange(filterSessions(view.data.sessions, view.filter), { ...view, remotes });
  const boxed = H >= TABLE_BOX_H && W >= 60;
  // 그릴 화면은 맨 위 경로가 정한다 (#453): help · monitor · period · diff · artifact, 메뉴 탭 2~5 는 section (#489),
  // 그 밖(dashboard · detail · files · artifacts)은 표와 상세.
  const at = screenOf(view);
  if (at === 'help') {
    lines.push(header(view, W), ...help(W, Math.max(3, H - 2), view, detailOpen(view, W, H)));
    lines.length = H - 1;
    lines.push(footer({ ...view, showDetail: detailOpen(view, W, H) }, W, sessions.length));
    return lines;
  }
  // 모니터(#441)는 머리 줄부터 키 줄 위까지 전체를 쓴다. 도움말이 위에 열리면 도움말이 먼저 그려진다.
  if (at === 'monitor') {
    lines.push(...monitorScreen(view, W, Math.max(1, H - 1), now));
    lines.length = H - 1;
    lines.push(footer(view, W, sessions.length));
    return lines;
  }
  // 기간 보기(#392)도 도움말과 같은 모달 상자다. 도움말이 위에 열리면 도움말이 먼저 그려진다.
  if (at === 'period') {
    lines.push(header(view, W), ...periodScreen(view, W, Math.max(3, H - 2)));
    lines.length = H - 1;
    lines.push(footer(view, W, sessions.length));
    return lines;
  }
  // 메뉴 탭 2~5 (#489): 패널 하나를 탭 본문 전체 크기로.
  if (at === 'section') return sectionScreen(view, W, H, NOW);
  // 본문(diff·아티팩트 원본, #374)은 머리 줄과 키 줄 사이 전체를 쓴다. 보던 것을 못 찾으면 표를 그리고 다음 fixFocus 가 깊이를 맞춘다.
  const body = bodyFor(view, at, W, Math.max(3, H - 2));
  if (body) {
    lines.push(header(view, W), ...body);
    lines.length = H - 1;
    lines.push(footer(view, W, sessions.length));
    return lines;
  }
  const sel = sessions.find((s) => s.id === view.selectedId) ?? sessions[0];
  const open = detailOpen(view, W, H);
  const wantDetail = open && Boolean(sel);
  // 넓음 배치(#391)에서 상세가 열렸으면 표는 왼쪽 상자(LW), 상세는 오른쪽 상자로 나란히 둔다. 넓음은 늘 상자다.
  const split = wantDetail && layoutOf(W, H) === 'wide' ? wideSplit(W) : null;
  const LW = split ? split.left : W;
  const TW = boxed ? LW - 4 : LW;
  const c = columns(TW);
  lines.push(header(view, W), toolStrip(view, W));
  if (!boxed) lines.push(line([], W));
  const table = [tableHeader(c, TW)];

  const rows = [];
  const pushSession = (s) => {
    rows.push({ s });
    s.members.forEach((m, i) => rows.push({ s, m, last: i === s.members.length - 1 }));
  };
  const pushPart = (part) => {
    if (part.groups) {
      for (const g of part.groups) {
        rows.push({ g });
        g.sessions.forEach(pushSession);
      }
    } else part.sessions.forEach(pushSession);
  };
  // 로컬 세션이 맨 위, 그 아래 원격마다 구분 줄 하나와 그 원격의 세션 (구획 안의 정렬·묶기는 arrange 가 정한다).
  pushPart({ groups, sessions: hosts ? sessions.filter((s) => !s.host) : sessions });
  const parts = new Map((hosts ?? []).map((h) => [h.host, h]));
  const names = [...new Set([...remotes.map((r) => r.name), ...parts.keys()])];
  for (const name of names) {
    const part = parts.get(name) ?? { sessions: [], groups: null };
    rows.push({ remote: remotes.find((r) => r.name === name) ?? { name, ok: true, at: null }, n: part.sessions.length });
    pushPart(part);
  }
  // 좁은 배치(#373)에서 상세를 접었으면 키 줄 바로 위에 미리보기 두 줄을 둔다. 최소 배치는 표만.
  const preview = !wantDetail && sel && layoutOf(W, H) === 'narrow' ? 2 : 0;
  // 표 줄을 먼저 확보하고 상세는 남는 자리(최소 DETAIL_ROWS)를 쓴다. 상세 앞에는 빈 줄 하나.
  let minDetail = wantDetail ? DETAIL_ROWS : 0;
  const used = lines.length + table.length + (boxed ? 2 : 0);
  // 표 아래: 빈 줄 + 상세, 또는 미리보기, 또는 (예전과 같은) 여백 한 줄. 마지막 1 은 키 줄.
  // 넓음에서 나눴으면 표 아래에는 오류 줄 자리만 둔다 (두 상자 아래 테두리를 오류 줄이 덮지 않게).
  const below = split ? (errors?.length ? 1 : 0) : wantDetail ? minDetail + 1 : preview || 1;
  let room = Math.max(1, Math.min(Math.max(1, rows.length), H - used - below - 1));
  // 표가 다 들어가지 않으면 마지막 줄에 몇 개가 가려졌는지 알린다.
  // 고른 세션 한 줄밖에 안 남으면 상세 패널에서 한 줄을 가져와 그 알림 줄을 둔다.
  // 화면 자체가 표 두 줄(맨 아래 키 줄 제외)을 못 담으면 알림 없이 고른 세션 행만 남긴다.
  if (rows.length > room && room < 2 && H - used - 1 >= 2) {
    room = 2;
    minDetail = Math.max(0, minDetail - 1);
  }
  const clipped = rows.length > room && room > 1;
  const shown = clipped ? room - 1 : room;
  const selRow = Math.max(0, rows.findIndex((r) => r.s && !r.m && r.s === sel));
  const lastOfSel = selRow + (sel?.members.length ?? 0);
  const isSession = (r) => r.s && !r.m;
  // 고른 세션이 든 창에 더해, 창 밖으로 밀린 대기·멈춤 세션 행도 남긴다 (#373).
  const visible = tableWindow(rows, selRow, lastOfSel, shown).map((i) => rows[i]);
  // PgUp·PgDn 한 번에 옮길 세션 수: 보인 세션 행에서 하나를 겹쳐 남긴다 (keys.mjs 가 쓴다).
  view.tablePage = Math.max(1, visible.filter(isSession).length - 1);
  // 준비 완료 전에는 값이 커지는 대로 ▲ 가 옮겨 다니므로 붙이지 않는다.
  const hot = view.ready === false ? null : topCost(visible.filter(isSession).map((r) => r.s), view.costMode);
  if (!sessions.length) table.push(...(view.filter ? [line([{ t: `   ${t('ui.noMatch', { q: view.filter })}`, fg: PALETTE.muted, italic: true }], TW)] : emptyLines(view, TW)));
  for (const r of visible) table.push(r.remote ? remoteRow(r.remote, r.n, TW) : r.g ? groupRow(r.g, TW) : r.m ? memberRow(r.m, r.last, c, TW, view.frame, r.s.model, view.costMode, r.s.status) : sessionRow(r.s, c, TW, r.s === sel, view.frame, hot, view.costMode, Boolean(view.pins?.includes(r.s.id))));
  if (clipped) {
    const onScreen = new Set(visible.filter(isSession).map((r) => r.s));
    const hidden = sessions.filter((s) => !onScreen.has(s));
    // 가려진 대기·멈춤 수는 괄호 하나에 모으고 0 인 항목은 뺀다: (대기 1 · 멈춤 2).
    const waitingHidden = hidden.filter(callsYou).length;
    const stoppedHidden = hidden.filter(isStopped).length;
    const attn = [waitingHidden && t('ui.moreWaiting', { n: waitingHidden }), stoppedHidden && t('ui.moreStopped', { n: stoppedHidden })].filter(Boolean);
    table.push(line([{ t: `   ${t('ui.more', { n: hidden.length })}`, fg: PALETTE.muted }, ...(attn.length ? [{ t: ` (${attn.join(' · ')})`, fg: PALETTE.wait, bold: true }] : []), { t: t('ui.moveHint'), fg: PALETTE.subtle }], TW));
  }
  if (split) {
    // 두 상자는 머리 두 줄과 키 줄(오류가 있으면 오류 줄까지) 사이를 채운다. 표 상자는 상세 상자 아래 끝까지 빈 줄로 늘린다.
    const boxH = H - lines.length - 1 - (errors?.length ? 1 : 0);
    while (table.length < boxH - 2) table.push(line([], TW));
    const left = tableBox(table, LW, sessions.length);
    const right = detail(sel, split.right, boxH, view.frame, view, { wide: true });
    for (let i = 0; i < boxH; i++) lines.push(left[i] + ' ' + (right[i] ?? line([], split.right)));
    if (errors?.length) lines.push(line([], W));
  } else {
    lines.push(...(boxed ? tableBox(table, W, sessions.length) : table));
    if (wantDetail) {
      lines.push(line([], W));
      lines.push(...detail(sel, W, Math.max(minDetail, H - lines.length - 1), view.frame, view));
    } else if (preview) {
      // 세션 수가 바뀌어도 자리가 흔들리지 않게 빈 줄로 채운 뒤 키 줄 바로 위에 둔다.
      while (lines.length < H - 1 - preview) lines.push(line([], W));
      lines.push(...previewLines(sel, W, view.frame, view).map((l) => line(l, W)));
    }
  }
  if (errors?.length) lines[lines.length - 1] = line([{ t: ' ! ' + errors.join(' / '), fg: PALETTE.warn }], W);
  while (lines.length < H - 1) lines.push(line([], W));
  lines.length = H - 1;
  // 최소 배치는 상세를 열 수 없으므로 상세로 들어가는 안내(⏎ d f v)를 숨긴다 (#373, #374).
  lines.push(footer({ ...view, showDetail: open, detailToggle: layoutOf(W, H) !== 'min', preview: Boolean(preview) }, W, sessions.length, sel));
  return lines;
}
