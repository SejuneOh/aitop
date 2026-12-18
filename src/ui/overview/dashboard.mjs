// Overview 대시보드 (#480, M1 의 끝): 머리줄 경로 + 패널 4개 2x2 + 키 바. 실시간 화면이 dashboard 크기(stage.mjs overviewOn)일 때 시작 화면이다.
//   ⣠⣴⣾ Overview › 대시보드   ◆ 1 응답  ⠿ 2 작업 중  ○ 3 쉼          API 환산 · 오늘 $117 · 7일 $1,589 · 15:08
//   ┏━ 1 진행 상황 ━━━━━━━━━━ 세션 6 · 끝남 4 ━┓ ╭─ 2 비용 ─────────────── 24h · API 환산 ─╮
//   ┃ (progressPanel)                           ┃ │ (costPanel)                             │
//   ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ ╰─────────────────────────────────────────╯
//   ╭─ 3 컴퓨터 리소스 ─────────── WSL · 1초 ─╮ ╭─ 4 한도 · 컨텍스트 · 토큰 ─── 5h 41% · 7d 83% ─╮
//   ...
//   1-4 섹션 열기  Tab 포커스  ↑↓ 행  ⏎ 들어가기  n 할 일  / 거르기  ? 키  q 끝
// 배치: 남는 폭·높이는 왼쪽·위 상자에 먼저 준다 (120x36 이면 60·59 폭 x 17 높이, 상자 사이 한 칸).
// 포커스 상자(view.panel, 0~3)만 굵은 테두리(EDGE.heavy)와 강조색이다. 색이 없어도 테두리 모양으로 갈린다.
// 패널 본문은 각 패널 모듈(progress·cost·resources·limits)의 순수 함수가 그린다. 여기서는 자리만 나눈다.
// 리소스 패널의 PC 표본 이력·aitop 자신·WSL 은 bin 이 view.res 에 넣는다 (reshistory.mjs). 없으면 패널이 '-' 로 그린다.
import { NO_COLOR, PALETTE } from '../theme.mjs';
import { glyphs } from '../glyphs.mjs';
import { NOW, line, segsWidth } from '../draw.mjs';
import { hintBar, toastItem } from '../chrome.mjs';
import { routeOf } from '../route.mjs';
import { t } from '../../i18n.mjs';
import { SECTIONS, pathHeader } from './header.mjs';
import { needList, progressAside, progressPanel, workingList } from './progress.mjs';
import { costMeta, costPanel } from './cost.mjs';
import { resourcesMeta, resourcesPanel } from './resources.mjs';
import { limitsAside, limitsPanel } from './limits.mjs';

export const PANELS = SECTIONS;
// 상자 사이 빈 칸 수.
const GAP = 1;

// 화면 W x H 의 상자 자리: 머리줄 1, 키 바 1 을 뺀 나머지를 2x2 로. 남는 칸은 왼쪽·위에.
export function dashboardGrid(W, H) {
  const bodyH = Math.max(0, H - 2);
  const left = Math.ceil((W - GAP) / 2);
  const top = Math.ceil(bodyH / 2);
  return { cols: [left, Math.max(0, W - GAP - left)], rows: [top, bodyH - top] };
}

// 패널 제목. 진행 상황·비용·리소스는 섹션 이름, 한도는 목업대로 '한도 · 컨텍스트 · 토큰'.
const titleOf = (id) => (id === 'limits' ? t('ov.panel.limits') : t(`sec.${id}`));

// 상자 하나 (줄 목록, 길이 h, 줄마다 폭 w). body: 안쪽 폭 w-4 의 line() 결과 줄들. aside: 오른쪽 보조 정보 조각 또는 (room) => 조각.
export function panelBox({ n, title, aside, body, w, h, focused = false }) {
  if (!(w > 0) || !(h > 0)) return [];
  const E = glyphs().edge;
  const e = focused ? E.heavy : E.normal;
  const fg = focused ? PALETTE.focus : PALETTE.border;
  const iw = Math.max(0, w - 4);
  // 번호 칩: 색이 있으면 칩 배경, 없으면 숫자만 (테두리 모양이 포커스를 가른다).
  const chip = NO_COLOR ? { t: String(n), bold: true } : { t: ` ${n} `, fg: PALETTE.onChip, bg: focused ? PALETTE.focus : PALETTE.chipBg, bold: true };
  const head = [{ t: `${e.tl}${e.h} `, fg }, chip, { t: ' ' }, { t: title, fg: PALETTE.text, bold: true }, { t: ' ' }];
  const tail = [{ t: e.h + e.tr, fg }];
  // 제목 뒤 가로줄 한 칸은 남기고, 보조 정보는 앞뒤 공백까지 들어갈 때만 붙인다.
  const room = w - segsWidth(head) - segsWidth(tail) - 1;
  let side = typeof aside === 'function' ? aside(Math.max(0, room - 2)) : (aside ?? []);
  if (!side.length || segsWidth(side) + 2 > room) side = [];
  const sideW = side.length ? segsWidth(side) + 2 : 0;
  const fill = { t: e.h.repeat(Math.max(0, w - segsWidth(head) - segsWidth(tail) - sideW)), fg };
  const out = [line([...head, fill, ...(side.length ? [{ t: ' ' }, ...side, { t: ' ' }] : []), ...tail], w)];
  const lft = line([{ t: `${e.v} `, fg }], 2);
  const rgt = line([{ t: ` ${e.v}`, fg }], 2);
  const blank = line([], iw);
  for (let i = 0; i < h - 2; i++) out.push(lft + (body[i] ?? blank) + rgt);
  if (h >= 2) out.push(line([{ t: e.bl + e.h.repeat(Math.max(0, w - 2)) + e.br, fg }], w));
  return out.slice(0, h);
}

// 리소스 패널 데이터: 세션은 수집 결과, PC 표본·이력·aitop 자신·방식은 bin 이 넣은 view.res.
export function resourcesData(view) {
  const r = view.res ?? {};
  return { sys: r.sys ?? null, history: r.history ?? [], sessions: view.data?.sessions ?? [], method: r.method ?? null, self: r.self ?? null, wsl: Boolean(r.wsl ?? view.wsl) };
}

// 패널 i 의 제목 보조 정보와 본문. iw·ih: 안쪽 크기.
function panelOf(view, id, iw, ih, now, focused) {
  const data = view.data;
  if (id === 'progress') return { aside: (room) => progressAside(data, room), body: progressPanel(data, iw, ih, { now, frame: view.frame ?? 0, selected: focused ? view.selectedId : null }) };
  if (id === 'cost') return { aside: costMeta(data, { costMode: view.costMode }), body: costPanel(data, iw, ih, { costMode: view.costMode, now }) };
  if (id === 'resources') {
    const rd = resourcesData(view);
    return { aside: resourcesMeta(rd), body: resourcesPanel(rd, iw, ih) };
  }
  return { aside: limitsAside(data, { now }), body: limitsPanel(data, iw, ih, { now }) };
}

// 키 바 (#480). 섹션 전체 화면(M2) 전까지 1-4·⏎ 는 지금 화면(세션 표·기간 보기·모니터)을 연다 (keys.mjs overviewKey).
// ':' 명령 입력은 아직 없어 칩으로 안내하지 않는다 (누르면 토스트로 알린다).
export function dashboardKeys(view, W) {
  const toast = toastItem(view);
  const search = view.filter ? [{ segs: [{ t: ` /${view.filter} `, fg: PALETTE.onChip, bg: PALETTE.focus, bold: true }, { t: ' ' }], prio: 4 }] : [];
  return hintBar(
    [
      ...toast,
      { k: '1-4', t: t('ov.key.sections'), prio: 2 },
      { k: 'Tab', t: t('ov.key.focus'), prio: 3 },
      { k: '↑↓', t: t('ov.key.rows'), prio: 5 },
      { k: '⏎', t: t('ov.key.enter'), prio: 2 },
      { k: 'n', t: t('ov.key.next'), prio: 4 },
      { k: '/', t: t('ov.key.filter'), prio: 6 },
      ...search,
      { k: '?', t: t('foot.help'), keep: true },
      { k: 'q', t: t('key.quit'), keep: true },
    ],
    W,
    t('foot.readOnly'),
  );
}

// 대시보드 화면 전체 (H 줄). now: 그리는 시각 (ui.mjs 가 setNow 로 맞춘 값).
export function dashboardScreen(view, W, H, now = NOW) {
  const { cols, rows } = dashboardGrid(W, H);
  const focus = Math.min(3, Math.max(0, view.panel ?? 0));
  const boxes = PANELS.map((id, i) => {
    const w = cols[i % 2];
    const h = rows[i < 2 ? 0 : 1];
    const focused = i === focus;
    const { aside, body } = panelOf(view, id, Math.max(0, w - 4), Math.max(0, h - 2), now, focused);
    return panelBox({ n: i + 1, title: titleOf(id), aside, body, w, h, focused });
  });
  const gap = ' '.repeat(GAP);
  const lines = [pathHeader(view, W, routeOf(view))];
  for (const [a, b] of [
    [boxes[0], boxes[1]],
    [boxes[2], boxes[3]],
  ])
    for (let i = 0; i < a.length; i++) lines.push(a[i] + gap + (b[i] ?? ' '.repeat(cols[1])));
  // 수집 오류는 표 화면과 같이 키 바 바로 위 줄에 덮어 보인다.
  const errors = view.data?.errors;
  if (errors?.length && lines.length > 1) lines[lines.length - 1] = line([{ t: ' ! ' + errors.join(' / '), fg: PALETTE.warn }], W);
  while (lines.length < H - 1) lines.push(line([], W));
  lines.length = Math.max(0, H - 1);
  lines.push(dashboardKeys(view, W));
  return lines;
}

// 진행 상황 패널에서 ↑↓ 로 고를 수 있는 세션 id (보이는 순서: 사람 손이 필요한 세션 → 작업 중). keys.mjs 가 쓴다.
export function pickIds(sessions = [], now = NOW) {
  const ids = [...needList(sessions, now), ...workingList(sessions)].map((x) => x.s.id).filter((id) => id != null);
  return [...new Set(ids)];
}
