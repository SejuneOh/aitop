// 화면 크기 단계 (#454, v2 결정 Q4): 화면 크기로 Overview 를 어떤 모양으로 그릴지 고른다.
//   dashboard: 섹션 4개를 2x2 로 (기본 100x30 이상)
//   mini:      미니멀 요약 (기본 60x16 이상)
//   pick:      섹션 고르기 (그보다 작을 때)
// 기준값은 설정 layout ({ "full": [폭, 높이], "mini": [폭, 높이] }) 으로 덮어쓴다. 설정 검사는 config.mjs checkLayout.
// 아직 화면 그리기에는 쓰지 않는다 (새 단계 화면은 M1·M3).
// 아무 모듈도 불러오지 않는다 (config.mjs 가 불러오고, config.mjs 는 테마를 고르는 화면 모듈을 불러오지 않는다).

export const STAGES = Object.freeze(['dashboard', 'mini', 'pick']);
// 기본 기준값 [폭, 높이]. full 은 2x2 대시보드, mini 는 미니멀 요약의 가장 작은 크기.
export const LAYOUT_DEFAULT = Object.freeze({ full: Object.freeze([100, 30]), mini: Object.freeze([60, 16]) });
export const LAYOUT_FIELDS = Object.freeze(Object.keys(LAYOUT_DEFAULT));
// 기준값 한 칸이 받는 범위 (터미널 칸 수).
export const LAYOUT_MAX = 1000;

const fits = (cols, rows, [w, h]) => cols >= w && rows >= h;

// 설정 layout(검사를 통과한 항목만, 없으면 null)을 기본값과 합친 기준값.
export const layoutLimits = (layoutCfg) => ({ ...LAYOUT_DEFAULT, ...(layoutCfg ?? {}) });

// 폭 cols, 높이 rows 화면의 단계. 폭과 높이가 모두 기준 이상이어야 그 단계다.
export function sizeStage(cols, rows, layoutCfg = null) {
  const lim = layoutLimits(layoutCfg);
  if (fits(cols, rows, lim.full)) return 'dashboard';
  if (fits(cols, rows, lim.mini)) return 'mini';
  return 'pick';
}
