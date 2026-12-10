// 변경 파일을 지시(사용자 프롬프트) 단위로 나눈다. 편집이 어느 지시 뒤에 있는지로 정한다.
// 서브에이전트 편집은 서브에이전트가 시작한 시각(turnAt)으로 나누므로, 그 서브에이전트를 부른 지시에 들어간다.

// lock·빌드 결과처럼 사람이 볼 일이 적은 파일은 목록 끝에 흐리게 둔다.
const NOISE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock)$|\.min\.(js|css)$|(^|\/)(dist|build|out|coverage)\//;

export const isNoiseFile = (path) => NOISE.test(path);

// 편집 기록이 없는 파일(예전 캐시 등)은 마지막 편집 한 번에 세션 합계가 몰린 것으로 본다.
const logOf = (f) => f.log ?? [{ at: f.at, add: f.add, del: f.del, created: f.created, count: f.edits }];
const turnAt = (x) => x.turnAt ?? x.at;

// 화면은 초당 여러 번 그리므로, 파일·지시 목록이 그대로면 계산을 다시 하지 않는다.
const memo = new WeakMap();
function cached(s) {
  let c = memo.get(s);
  if (!c || c.files$ !== s.files || c.turns$ !== s.turns || c.turnsLen !== s.turns?.length) {
    memo.set(s, (c = { files$: s.files, turns$: s.turns, turnsLen: s.turns?.length, tabs: null, files: new Map() }));
  }
  return c;
}

// 탭: [이번 지시] → 편집이 있었던 이전 지시들(최신부터) → [전체].
export function turnTabs(s) {
  const c = cached(s);
  if (c.tabs) return c.tabs;
  const turns = s.turns ?? [];
  const times = (s.files ?? []).flatMap((f) => logOf(f).map(turnAt));
  const last = turns.at(-1);
  const tabs = [{ key: 'now', label: '이번 지시', from: last?.at ?? 0, to: Infinity, turn: last ?? null }];
  for (let i = turns.length - 2; i >= 0; i--) {
    const from = turns[i].at;
    const to = turns[i + 1].at;
    if (times.some((t) => t >= from && t < to)) tabs.push({ key: turns[i].n, label: `T${turns[i].n}`, from, to, turn: turns[i] });
  }
  tabs.push({ key: 'all', label: '전체', from: 0, to: Infinity, turn: null });
  return (c.tabs = tabs);
}

export function currentTab(s, key) {
  const tabs = turnTabs(s);
  return tabs.find((t) => t.key === key) ?? tabs[0];
}

// 고른 탭에 들어가는 파일. 편집 횟수·줄 수·새 파일 여부·마지막 시각·변경 조각을 그 탭 기준으로 다시 센다.
export function filesForTab(s, tab) {
  const c = cached(s);
  if (c.files.has(tab.key)) return c.files.get(tab.key);
  const inTab = (x) => turnAt(x) >= tab.from && turnAt(x) < tab.to;
  const out = [];
  for (const f of s.files ?? []) {
    if (tab.key === 'all') {
      out.push({ ...f, noise: isNoiseFile(f.path) });
      continue;
    }
    const log = logOf(f).filter(inTab);
    if (!log.length) continue;
    const hunks = f.hunks.filter(inTab);
    const kept = new Set(hunks.map((h) => h.at));
    out.push({
      ...f,
      edits: log.reduce((a, e) => a + (e.count ?? 1), 0),
      add: log.reduce((a, e) => a + e.add, 0),
      del: log.reduce((a, e) => a + e.del, 0),
      created: log.some((e) => e.created),
      at: Math.max(...log.map((e) => e.at)),
      hunks,
      dropped: f.hidden ? 0 : log.filter((e) => !kept.has(e.at)).length,
      noise: isNoiseFile(f.path),
    });
  }
  out.sort((a, b) => Number(a.noise) - Number(b.noise) || b.at - a.at);
  c.files.set(tab.key, out);
  return out;
}

export function visibleFiles(s, key) {
  return s ? filesForTab(s, currentTab(s, key)) : [];
}

// 지시별 비용 (#403). 지시 i 의 메인 몫 = 다음 지시 직전 누적(c) - 이 지시 직전 누적, 마지막 지시는 지금 누적까지.
// 서브에이전트·claude -p 실행(parts)은 시작 시각 이전의 마지막 지시에 넣는다. 첫 지시보다 앞선 몫(지시 50개 밖으로 밀린 것 포함)은 before.
// mode 'net' 이면 캐시 제외(cn·costNoCache), 아니면 API 환산. before + 지시별 합이 세션 비용과 같다.
// 지시에 c 가 없거나(다른 경로로 채운 지시), 세션 비용을 모르거나, 나눈 합이 세션 비용과 맞지 않으면 null.
export function turnCosts(s, mode = 'api') {
  const c = cached(s);
  const net = mode === 'net';
  const total = net ? s.costNoCache : s.cost;
  const k = net ? 'net' : 'api';
  const hit = c.costs?.[k];
  if (hit && hit.tc$ === s.turnCost && hit.total === total) return hit.value;
  const value = computeTurnCosts(s.turns ?? [], s.turnCost, total, net);
  c.costs = { ...c.costs, [k]: { tc$: s.turnCost, total, value } };
  return value;
}

function computeTurnCosts(turns, tc, total, net) {
  const key = net ? 'cn' : 'c';
  if (!tc || total == null || !turns.length || turns.some((t) => !Number.isFinite(t[key]))) return null;
  const main = net ? tc.mainNoCache : tc.main;
  if (!Number.isFinite(main)) return null;
  const out = turns.map((t, i) => ({ n: t.n, at: t.at, cost: (turns[i + 1]?.[key] ?? main) - t[key] }));
  let before = turns[0][key];
  for (const p of tc.parts ?? []) {
    const v = net ? p.costNoCache : p.cost;
    if (!Number.isFinite(v)) continue;
    // 시작 시각을 모르는 몫(아직 첫 줄이 없는 서브에이전트)은 마지막 지시에 넣는다.
    const at = Number.isFinite(p.at) ? p.at : Infinity;
    let k = -1;
    for (let i = 0; i < turns.length && turns[i].at <= at; i++) k = i;
    if (k < 0) before += v;
    else out[k].cost += v;
  }
  // 나눈 합이 세션 비용과 다르면(재료에 빠진 몫이 있음) 틀린 숫자를 보이지 않는다.
  const sum = out.reduce((a, x) => a + x.cost, before);
  if (Math.abs(sum - total) > 1e-6 * Math.max(1, Math.abs(total))) return null;
  return { before, turns: out };
}
