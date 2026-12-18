// 화면 경로(route) 스택 (#453). 맨 아래는 늘 대시보드이고, 들어갈 때마다 한 칸씩 위에 쌓는다.
// 대시보드는 실시간 화면이 dashboard 크기(stage.mjs overviewOn)면 Overview 2x2 (#480), 아니면 지금 세션 표다.
// 지금은 기존 화면 이름을 경로로 쓴다:
//   dashboard → table                         (Overview 에서 연 세션 표, view.table. Esc 로 대시보드로)
//   dashboard → detail → files → diff        (상세 → 변경 파일 목록 → diff 본문)
//   dashboard → detail → artifacts → artifact (상세 → 아티팩트 목록 → 원본)
//   그 위에 덮이는 화면: monitor(m), period(r), help(?)
// 그리기(ui.mjs)와 키 처리(keys.mjs)는 맨 위 경로(top)의 name 으로 갈린다.
// 화면 상태의 원본은 아직 view 의 칸들(focus·monitor·period·help)이고, routeOf 가 그 칸들로 스택을 만든다.
// 키가 push·pop 으로 스택을 직접 바꾸는 것은 단계 이동(M2)에서 한다. 스택은 바꾸지 않고 새 배열을 돌려준다.
// stage.mjs 말고는 아무 모듈도 불러오지 않는다 (help.mjs 가 bin 이 색·테마를 정하기 전에 부른다. stage.mjs 도 불러오는 모듈이 없다).
import { overviewOn } from './stage.mjs';

export const ROOT = Object.freeze({ name: 'dashboard' });

// 위에 하나 쌓는다.
export const push = (stack, route) => [...stack, route];
// 맨 위 하나를 뺀다. 대시보드(맨 아래)는 빼지 않는다.
export const pop = (stack) => (stack.length > 1 ? stack.slice(0, -1) : stack);
// 맨 위 하나를 바꾼다. 비어 있으면 쌓는다.
export const replace = (stack, route) => [...stack.slice(0, -1), route];
// 맨 위 경로. 비어 있으면 대시보드.
export const top = (stack) => stack.at(-1) ?? ROOT;

// 상세 깊이(view.focus)별로 대시보드 위에 쌓이는 경로 이름 (#374 의 깊이 1~3).
const LEVELS = {
  detail: ['detail'],
  files: ['detail', 'files'],
  artifacts: ['detail', 'artifacts'],
  diff: ['detail', 'files', 'diff'],
  artifact: ['detail', 'artifacts', 'artifact'],
};

function node(name, view) {
  const id = view.selectedId ?? null;
  if (name === 'diff') return { name, id, path: view.filePath ?? null };
  if (name === 'artifact') return { name, id, artifactId: view.artifactId ?? null };
  return { name, id };
}

// 지금 화면 상태(view)를 경로 스택으로. 덮이는 화면은 모니터 → 기간 보기 → 도움말 순으로 쌓는다
// (키 처리·키 줄·도움말 맥락이 보는 순서. 모니터와 기간 보기는 서로의 위에서 열 수 없다).
export function routeOf(view) {
  let stack = [ROOT];
  if (view.table) stack = push(stack, { name: 'table' });
  for (const name of LEVELS[view.focus] ?? []) stack = push(stack, node(name, view));
  if (view.monitor) stack = push(stack, { name: 'monitor' });
  if (view.period) stack = push(stack, { name: 'period' });
  if (view.help) stack = push(stack, { name: 'help' });
  return stack;
}

// 지금 보이는 화면의 이름 (맨 위 경로).
export const screenOf = (view) => top(routeOf(view)).name;

// 지금 Overview 대시보드가 보이는지: 맨 위가 대시보드이고 대시보드 크기일 때 (#480). W·H 는 overviewOn 과 같다.
export const atOverview = (view, W, H) => screenOf(view) === 'dashboard' && overviewOn(view, W, H);
