// 메뉴 탭 (#489): 실시간 화면의 머리줄 아래 탭 줄과, 탭 2~5 의 기능 화면.
//   ⣠⣴⣾  ◆ 1 응답  ⠿ 2 작업 …                        API 오늘 $117 · 7일 $1,589 · 15:08:30   (표와 같은 머리줄)
//    1 세션  2 진행 상황  [3 비용]  4 리소스  5 한도                        24h · API 환산   (탭 줄, 오른쪽은 지금 탭의 보조 정보)
//    (패널 본문: 탭 본문 전체 크기, 양옆 한 칸 여백)
//    [Tab] 탭   [1-5] 탭 바로   [/] 검색   [?] 키   [q] 끝                                    (키 바)
// 탭 1 세션은 지금 세션 표와 그 아래 단계(상세·목록·본문)를 그대로 그린다 (ui.mjs). 탭 2~5 는 overview/ 의 패널 함수를 그린다.
// 탭 줄은 bin 이 view.tabs 를 켠 실시간 화면에서만 붙는다 (--once·파이프·--json·--line·--statusline 출력에는 없다).
// 지금 탭은 view.menu (MENU 중 하나, 기본 'sessions'). 켤 때마다 세션 탭이고 저장하지 않는다.
// 리소스 탭의 PC 표본 이력·aitop 자신·WSL 은 bin 이 view.res 에 넣는다 (reshistory.mjs). 없으면 패널이 '-' 로 그린다.
import { PALETTE } from './theme.mjs';
import { NOW, line } from './draw.mjs';
import { hintBar, toastItem } from './chrome.mjs';
import { header } from './table.mjs';
import { menuSection } from './route.mjs';
import { t } from '../i18n.mjs';
import { MENU, sectionTabs } from './overview/header.mjs';
import { progressAside, progressPanel } from './overview/progress.mjs';
import { costMeta, costPanel } from './overview/cost.mjs';
import { resourcesMeta, resourcesPanel } from './overview/resources.mjs';
import { limitsAside, limitsPanel } from './overview/limits.mjs';

export { MENU };

// 탭 줄이 붙는 화면인지 (실시간 화면만).
export const tabsOn = (view) => view?.tabs === true;
// 지금 탭 id. 모르는 값이면 세션.
export const menuOf = (view) => (MENU.includes(view?.menu) ? view.menu : 'sessions');
// 탭 줄 높이: 탭 줄이 붙으면 1. 키 처리(layout.mjs viewLayout)가 본문 높이를 알 때 쓴다.
export const tabRows = (view) => (tabsOn(view) ? 1 : 0);

// 리소스 패널 데이터: 세션은 수집 결과, PC 표본·이력·aitop 자신·방식은 bin 이 넣은 view.res.
export function resourcesData(view) {
  const r = view.res ?? {};
  return { sys: r.sys ?? null, history: r.history ?? [], sessions: view.data?.sessions ?? [], method: r.method ?? null, self: r.self ?? null, wsl: Boolean(r.wsl ?? view.wsl) };
}

// 지금 탭(2~5)의 보조 정보 조각. room: 들어갈 폭 (진행 상황만 폭에 맞춰 줄인다).
function asideOf(view, id, room, now) {
  const data = view.data;
  if (id === 'progress') return progressAside(data, room);
  if (id === 'cost') return costMeta(data, { costMode: view.costMode });
  if (id === 'resources') return resourcesMeta(resourcesData(view));
  if (id === 'limits') return limitsAside(data, { now });
  return [];
}

// 탭 줄 한 줄. 세션 탭은 오른쪽 글이 없다.
export function tabLine(view, W, now = NOW) {
  const id = menuOf(view);
  const aside = menuSection(view) && view.data ? asideOf(view, id, Math.max(0, Math.floor(W / 2)), now) : [];
  return sectionTabs(W, id, aside);
}

// 탭 2~5 본문 (w x h, 줄마다 line() 결과).
function panelOf(view, id, w, h, now) {
  const data = view.data;
  if (id === 'progress') return progressPanel(data, w, h, { now, frame: view.frame ?? 0, selected: view.selectedId ?? null });
  if (id === 'cost') return costPanel(data, w, h, { costMode: view.costMode, now });
  if (id === 'resources') return resourcesPanel(resourcesData(view), w, h);
  return limitsPanel(data, w, h, { now });
}

// 탭 2~5 의 키 바. 진행 상황만 ↑↓ 고르기와 ⏎ 상세가 있다. 검색어가 걸려 있으면 알린다 (Esc 로 지운다).
export function sectionKeys(view, W) {
  const progress = menuOf(view) === 'progress';
  const search = view.filter ? [{ segs: [{ t: ` /${view.filter} `, fg: PALETTE.onChip, bg: PALETTE.focus, bold: true }, { t: ' ' }], prio: 6 }] : [];
  return hintBar(
    [
      ...toastItem(view),
      { k: 'Tab', t: t('key.tabs'), prio: 2 },
      { k: '1-5', t: t('key.tabJump'), prio: 3 },
      ...(progress ? [{ k: '↑↓', t: t('key.select'), prio: 4 }, { k: '⏎', t: t('key.detail'), prio: 2 }] : []),
      { k: 'n', t: t('foot.next'), prio: 5 },
      { k: '/', t: t('key.search'), prio: 7 },
      ...search,
      { k: '?', t: t('foot.help'), keep: true },
      { k: 'q', t: t('key.quit'), keep: true },
    ],
    W,
    t('foot.readOnly'),
  );
}

// 탭 2~5 화면 (H 줄, 탭 줄은 render 가 머리줄 아래에 끼운다): 머리줄 + 패널 본문(양옆 한 칸 여백) + 키 바.
export function sectionScreen(view, W, H, now = NOW) {
  const id = menuOf(view);
  const bodyH = Math.max(0, H - 2);
  const iw = Math.max(0, W - 2);
  const pad = line([], 1);
  const body = bodyH > 0 && iw > 0 ? panelOf(view, id, iw, bodyH, now).map((l) => pad + l + pad) : [];
  const lines = [header(view, W), ...body];
  // 수집 오류는 표 화면과 같이 키 바 바로 위 줄에 덮어 보인다.
  const errors = view.data?.errors;
  while (lines.length < H - 1) lines.push(line([], W));
  lines.length = Math.max(0, H - 1);
  if (errors?.length && lines.length > 1) lines[lines.length - 1] = line([{ t: ' ! ' + errors.join(' / '), fg: PALETTE.warn }], W);
  lines.push(sectionKeys(view, W));
  return lines;
}
