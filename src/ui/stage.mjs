// 설정 layout 의 모양 (#454): { "full": [폭, 높이], "mini": [폭, 높이] }. config.mjs checkLayout 이 검사한다.
// #489 부터 화면은 메뉴 탭(ui/tabs.mjs)이라 화면 크기 단계를 쓰지 않는다. 설정은 오류 없이 받아 두고 --doctor 에 쓰지 않는 설정이라고 알린다.
// 아무 모듈도 불러오지 않는다 (config.mjs 가 불러오고, config.mjs 는 테마를 고르는 화면 모듈을 불러오지 않는다).

// 기본 기준값 [폭, 높이]. --print-config 가 받은 값과 합쳐 보인다.
export const LAYOUT_DEFAULT = Object.freeze({ full: Object.freeze([100, 30]), mini: Object.freeze([60, 16]) });
export const LAYOUT_FIELDS = Object.freeze(Object.keys(LAYOUT_DEFAULT));
// 기준값 한 칸이 받는 범위 (터미널 칸 수).
export const LAYOUT_MAX = 1000;

// 설정 layout(검사를 통과한 항목만, 없으면 null)을 기본값과 합친 기준값.
export const layoutLimits = (layoutCfg) => ({ ...LAYOUT_DEFAULT, ...(layoutCfg ?? {}) });
