// 화면 경로(route) 스택 (#453). 맨 아래는 늘 대시보드(지금은 세션 표)이고, 들어갈 때마다 한 칸씩 위에 쌓는다.
// 지금은 기존 화면 이름을 경로로 쓴다:
//   dashboard → detail → files → diff        (상세 → 변경 파일 목록 → diff 본문)
//   dashboard → detail → artifacts → artifact (상세 → 아티팩트 목록 → 원본)
//   그 위에 덮이는 화면: monitor(m), period(r), help(?)
// 그리기(ui.mjs)와 키 처리(keys.mjs)는 맨 위 경로(top)의 name 으로 갈린다.
// 화면 상태의 원본은 아직 view 의 칸들(focus·monitor·period·help)이고, routeOf 가 그 칸들로 스택을 만든다.
// 키가 push·pop 으로 스택을 직접 바꾸는 것은 단계 이동(M2)에서 한다. 스택은 바꾸지 않고 새 배열을 돌려준다.
// 아무 모듈도 불러오지 않는다 (help.mjs 가 bin 이 색·테마를 정하기 전에 부른다).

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
  for (const name of LEVELS[view.focus] ?? []) stack = push(stack, node(name, view));
  if (view.monitor) stack = push(stack, { name: 'monitor' });
  if (view.period) stack = push(stack, { name: 'period' });
  if (view.help) stack = push(stack, { name: 'help' });
  return stack;
}

// 지금 보이는 화면의 이름 (맨 위 경로).
export const screenOf = (view) => top(routeOf(view)).name;
