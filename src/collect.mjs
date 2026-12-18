import { collectClaude } from './sources/claude.mjs';
import { collectCodex } from './sources/codex.mjs';
import { collectGemini } from './sources/gemini.mjs';
import { collectAgy } from './sources/antigravity.mjs';
import { collectCowork } from './sources/cowork.mjs';
import { collectLedger } from './sources/claude-ledger.mjs';
import { createBudget } from './tail.mjs';
import { loadLimits } from './limits.mjs';
import { perfNow, timed } from './prof.mjs';
import { attachWhere } from './where.mjs';
import { attachSeries } from './series.mjs';

// 벽시계. now 를 주지 않았을 때의 기준 시각과 data.at 에 쓴다. 시험에서 _setWallClock 으로 바꿔 끼운다.
const realWall = () => Date.now();
let wall = realWall;

// 시험용: 벽시계를 바꾸고 이전 것을 돌려준다. 인자가 없으면 실제 시계로 되돌린다.
export function _setWallClock(fn) {
  const prev = wall;
  wall = fn ?? realWall;
  return prev;
}

const RANK = { waiting: 0, busy: 1, shell: 2, live: 3, idle: 4, ended: 5 };

// 상태 순서가 먼저다. 같은 상태 안에서는 갱신마다 자리가 바뀌지 않도록 바뀌지 않는 값으로 줄 세운다:
// 늦게 시작한 세션이 위, 시작 시각이 없으면 아래, 그다음 도구·id 순.
// 종료 세션은 더 바뀌지 않으므로 최근에 끝난 세션이 위로 오게 마지막 활동 시각으로 줄 세운다.
export function bySession(a, b) {
  const at = (s) => (s.status === 'ended' ? s.updatedAt : s.startedAt) ?? -Infinity;
  return (
    (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) ||
    at(b) - at(a) ||
    String(a.tool ?? '').localeCompare(String(b.tool ?? '')) ||
    String(a.id ?? '').localeCompare(String(b.id ?? ''))
  );
}

// budgetBytes·budgetMs: 이번 갱신에서 세션 기록을 읽을 최대 바이트와 시간. 실시간 화면은 작게 잡아 큰 기록을 여러 번에 나눠 읽는다.
// 돌려주는 more 가 true 면 한도 때문에 덜 읽은 기록이 있다.
// 도구마다, 그리고 날짜별 사용량 장부에 한도를 따로 줘서 서로의 읽기를 막지 않게 한다.
// tabs: 참이면 Zellij 탭 이름을 뒤에서 비동기로 갱신한다 (#420, where.mjs).
// prof: AITOP_PROF (#372) 가 켜졌을 때만 참. 수집원별 읽은 바이트·남은 한도를 data.prof 로 붙인다 (수집원에는 넘기지 않는다).
// now: 이번 수집의 기준 시각(ms). 상태 판정·최근 범위·장부 날짜를 모두 이 시각으로 정한다 (#394).
//   data.at 은 now 를 줬으면 그 값, 아니면 예전처럼 수집을 마친 시각이다 (읽은 기록의 시각보다 앞서지 않게).
//   읽기 한도의 마감과 목록 캐시의 유효 시간은 벽시계 그대로다 (결과 값이 아니라 언제 다시 읽을지를 정한다).
// 결과는 평범한 데이터다 (structuredClone 가능). 다만 행의 events·turns·activity 는 수집원 내부 배열을 그대로 가리키므로
// 다음 collect() 가 그 배열을 바꾼다. 결과는 다음 수집 전까지만 그대로라고 보고, 오래 둘 값이면 복사해서 쓴다.
// ledger: 7일 장부를 여기서 읽지 않고 이 함수가 주는 마지막 값을 쓴다 (#462). 실시간 화면은 장부를 갱신 밖에서 나눠 읽는다 (ledger-run.mjs).
//   이때 sessionsMore 와 more 는 같다 (장부의 덜 읽음은 장부 쪽이 따로 안다).
export function collect({ budgetBytes = Infinity, budgetMs = Infinity, prof = false, now: given, tabs = false, ledger = null, ...opts } = {}) {
  const now = given ?? wall();
  const t0 = prof ? perfNow() : 0;
  // 이름별 읽기 한도. 'usage' 는 장부, 나머지는 도구별 세션 기록이다.
  const budgets = {};
  const budgetOf = (name, bytes, ms) => (budgets[name] = createBudget(bytes, ms));
  // 남은 시간 한도를 재려고 수집원마다 끝난 시각을 둔다.
  const endedAt = {};
  const sessions = [];
  const errors = [];
  for (const [tool, fn] of [['claude', collectClaude], ['cowork', collectCowork], ['codex', collectCodex], ['gemini', collectGemini], ['agy', collectAgy]]) {
    try {
      sessions.push(...timed(tool, () => fn({ ...opts, now, budget: budgetOf(tool, budgetBytes, budgetMs) })));
    } catch (err) {
      errors.push(`${tool}: ${err.message}`);
    }
    if (prof) endedAt[tool] = Date.now();
  }
  // 장부는 세션 화면보다 덜 급하니 한 번 갱신에 세션 한도의 1/3 만 읽는다 (처음 한 번 다 읽은 뒤에는 캐시와 새 줄만 읽는다).
  let usage = null;
  if (ledger) usage = ledger();
  else {
    try {
      usage = timed('usage', () => collectLedger({ now, budget: budgetOf('usage', budgetBytes / 3, budgetMs / 2) }));
    } catch (err) {
      errors.push(`usage: ${err.message}`);
    }
    if (prof) endedAt.usage = Date.now();
  }
  sessions.sort(bySession);
  // 살아 있는 세션의 최근 40분 사건 시계열 (#461, 레인용). 읽은 기록에서 쌓인 것과 응답 대기 표본을 합친다.
  timed('series', () => attachSeries(sessions, now));
  // 터미널 위치 (#420, /proc 읽기라 측정은 procs 에 넣는다). tabs: 실시간 화면만 Zellij 탭 이름을 뒤에서 갱신한다 (한 번 출력은 명령을 띄우지 않는다).
  timed('procs', () => attachWhere(sessions, { tabs }));
  // --statusline 이 저장한 Claude 한도 (#332). 작은 파일 하나라 갱신마다 읽는다. 만료 검사는 보이는 쪽(freshLimits)이 한다.
  const limits = timed('limits', () => loadLimits({ now }));
  // sessionsMore: 세션 기록(장부 빼고)만 덜 읽었는지. 시작할 때의 준비 완료는 이 값으로 정한다 (7일 장부는 헤더 진행 줄로만 보인다).
  const data = { sessions, usage, limits, errors, at: given ?? wall(), more: Object.values(budgets).some((b) => b.exhausted), sessionsMore: Object.entries(budgets).some(([name, b]) => name !== 'usage' && b.exhausted) };
  if (prof) {
    const out = {};
    for (const [name, b] of Object.entries(budgets)) out[name] = { read: b.read, left: b.left, deadline: b.deadline, exhausted: b.exhausted, endedAt: endedAt[name] ?? data.at };
    data.prof = { ms: perfNow() - t0, budgets: out };
  }
  return data;
}
