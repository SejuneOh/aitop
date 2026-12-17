// 날짜별 사용량 장부: 최근 7일 안에 바뀐 Claude 기록(서브에이전트 포함)에서 사용량만 날짜별·모델별로 모은다.
// 기간 리포트(--report)는 같은 장부를 최근 N일(최대 30일) 안에 바뀐 기록까지 넓혀 읽는다 (collectDaily).
// Antigravity CLI(agy)·Codex CLI 사용량은 agy-ledger.mjs·codex-ledger.mjs 가 같은 모양으로 모으고, 여기서 함께 더한다.
// 세션 화면과 상관없이 끝난 세션까지 세야 해서, 세션 tracker 와 따로 가볍게 읽고 캐시도 따로 둔다.
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { JsonlTail } from '../tail.mjs';
import { loadCache, markDirty } from '../cache.mjs';
import { claudeCost, claudeLong, claudeVec } from '../pricing.mjs';
import { dayKey, lastDays, addSlot, addModel, addHour, hourlyOf, hoursMissing, lastHourOf, lastHourBinsOf, recentTodayOf, recentDays, KEEP_DAYS } from './common.mjs';
import { collectAgyLedger } from './agy-ledger.mjs';
import { collectCodexLedger } from './codex-ledger.mjs';
import { debugIo } from '../log.mjs';
import { foldArchive, foldHi } from '../monthly.mjs';
import { attachProjects } from './projects.mjs';
import { claudeProjectRoots, dedupeBy } from './dirs.mjs';
import { coworkLedgerFiles } from './cowork.mjs';

export { dayKey };

// 2: 모델 몫에 사용량 벡터(u, f), 날짜 400일 보관 (#164). 이름을 바꾸면 장부만 다시 센다.
const KIND = 'ledger2';
const DAYS = 7;
const LIST_TTL_MS = 30_000;
const RECENT_IDS = 64;
const LOADING_MIN_BYTES = 4 * 1024 * 1024;

export class UsageTracker {
  constructor(path) {
    this.tail = new JsonlTail(path);
    this.tail.onReset = () => {
      this.recent = new Map();
      this.days = {};
      this.slots = {};
      this.hours = {};
    };
    this.recent = new Map();
    this.days = {};
    // 지출 속도용 5분 칸 (common.mjs addSlot).
    this.slots = {};
    // 시간 단위 비용 칸 (common.mjs addHour, #460).
    this.hours = {};
    let c = loadCache(path, KIND);
    // #460 전의 캐시에는 시간 칸이 없다. 최근 48시간 안에 바뀐 기록이면 버리고 다시 읽는다.
    if (c && hoursMissing(c, mtimeOf(path))) c = null;
    if (c) {
      this.tail.offset = c.offset;
      this.days = c.days ?? {};
      this.slots = c.slots ?? {};
      this.hours = c.hours ?? {};
      this.recent = new Map(c.recent ?? []);
    }
  }

  update(budget) {
    const n = this.tail.read((x) => this.apply(x), budget);
    if (n) markDirty(this.tail.path, () => this.snapshot(), KIND);
    return n;
  }

  get pending() {
    return Math.max(0, this.tail.size - this.tail.offset);
  }

  snapshot() {
    return { offset: this.tail.lineOffset, days: recentDays(this.days), slots: this.slots, hours: this.hours, recent: [...this.recent] };
  }

  // 같은 message.id 가 여러 줄로 반복되므로 직전 값과의 차이만, 그 줄의 날짜와 5분 칸에 더한다.
  apply(x) {
    const m = x.message;
    if (x.type !== 'assistant' || !m?.usage || !m.id) return;
    const u = m.usage;
    const n = (o, k) => o?.[k] ?? 0;
    const tokensOf = (o) => n(o, 'input_tokens') + n(o, 'output_tokens') + n(o, 'cache_read_input_tokens') + n(o, 'cache_creation_input_tokens');
    const prev = this.recent.get(m.id);
    const cost = claudeCost(m.model, u);
    const at = Date.parse(x.timestamp) || Date.now();
    const day = (this.days[dayKey(at)] ??= { tokens: 0, cost: 0, costNoCache: 0, unknown: false });
    const dCost = (cost?.total ?? 0) - (prev?.cost ?? 0);
    const dNoCache = (cost?.noCache ?? 0) - (prev?.costNoCache ?? 0);
    const unknown = !cost && tokensOf(u) > 0;
    const dTokens = tokensOf(u) - tokensOf(prev?.u);
    day.tokens += dTokens;
    day.cost += dCost;
    const vec = claudeVec(u);
    const was = claudeVec(prev?.u);
    const long = claudeLong(m.model, u);
    // 같은 응답의 직전 줄이 다른 갈래(보통·긴 요청)에 들어갔으면 그 몫을 빼고 이번 값을 통째로 새 갈래에 더한다.
    if (prev && claudeLong(m.model, prev.u) !== long) {
      addModel(day, m.model, 0, 0, false, was.map((x) => -x), prev.u.speed === 'fast', !long);
      addModel(day, m.model, dTokens, dCost, unknown, vec, u.speed === 'fast', long);
    } else addModel(day, m.model, dTokens, dCost, unknown, vec.map((x, i) => x - was[i]), u.speed === 'fast', long);
    day.costNoCache = (day.costNoCache ?? 0) + (cost?.noCache ?? 0) - (prev?.costNoCache ?? 0);
    if (unknown) day.unknown = true;
    addSlot(this.slots, at, dCost, dNoCache, unknown);
    addHour(this.hours, at, m.model, dTokens, dCost, unknown);
    this.recent.delete(m.id);
    this.recent.set(m.id, { u, cost: cost?.total ?? 0, costNoCache: cost?.noCache ?? 0 });
    if (this.recent.size > RECENT_IDS) this.recent.delete(this.recent.keys().next().value);
  }
}

const mtimeOf = (p) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return NaN;
  }
};

let listed = { at: 0, files: [], days: 0 };

// 최근 days 일(평소 7일) 안에 바뀐 메인 기록과 서브에이전트 기록. 설정 폴더가 여럿이면 모두 본다.
// 같은 기록(projects/ 아래 같은 상대 경로)이 두 폴더에 있으면 더 최근에 바뀐 하나만 센다.
// now: days 일 범위를 재는 기준 시각 (장부를 부른 쪽의 now). 목록 재사용(LIST_TTL_MS)은 벽시계로 본다 (#394).
function recentFiles(days = DAYS, now = Date.now()) {
  if (listed.days === days && Date.now() - listed.at < LIST_TTL_MS) return listed.files;
  const scan = startScan(days, now);
  while (scan.jobs.length) scan.jobs.shift()();
  return finishScan(scan);
}

// 목록 만들기를 작은 일(설정 폴더 읽기, 프로젝트 폴더 하나, Cowork)로 나눈다. 나눠 읽기(stepLedger)는 이것을 여러 번에 나눠 한다 (#462).
function startScan(days, now) {
  const cutoff = now - days * 86400_000;
  const found = [];
  const jobs = [];
  const scan = { days, found, jobs };
  for (const root of claudeProjectRoots()) {
    const add = (p, key) => {
      try {
        const st = statSync(p);
        // size: 나눠 읽기의 첫 바퀴에서 아직 다루지 않은 기록도 '집계 중' 진행률에 들게 남긴다 (syncTrackers).
        if (st.mtimeMs >= cutoff) found.push({ key, path: p, mtime: st.mtimeMs, size: st.size });
      } catch {}
    };
    jobs.push(() => {
      let dirs = [];
      try {
        dirs = readdirSync(root);
      } catch (e) {
        debugIo('ledger', 'claude projects read failed', e, root);
      }
      // 프로젝트 폴더마다 일 하나. 폴더 차례대로 찾은 기록을 넣도록 Cowork 일 앞에 끼운다.
      const dirJobs = dirs.map((dir) => () => {
        let names = [];
        try {
          names = readdirSync(join(root, dir));
        } catch (e) {
          debugIo('ledger', 'claude project folder read failed', e, dir);
          return;
        }
        for (const n of names) {
          const p = join(root, dir, n);
          if (n.endsWith('.jsonl')) add(p, `${dir}/${n}`);
          else if (existsSync(join(p, 'subagents'))) {
            try {
              for (const s of readdirSync(join(p, 'subagents'))) if (s.endsWith('.jsonl')) add(join(p, 'subagents', s), `${dir}/${n}/${s}`);
            } catch {}
          }
        }
      });
      jobs.unshift(...dirJobs);
    });
  }
  // Claude Desktop Cowork 기록도 Claude 몫으로 함께 센다 (#304). key 가 같은 모양이라 ~/.claude/projects 에도 같은 기록이 있으면 한 번만.
  // audit.jsonl 의 total_cost_usd 는 쓰지 않는다 (기록의 사용량으로만 센다).
  jobs.push(() => {
    try {
      found.push(...coworkLedgerFiles(days, now));
    } catch (e) {
      debugIo('ledger', 'cowork files failed', e);
    }
  });
  return scan;
}

function finishScan(scan) {
  const files = dedupeBy(scan.found).map((f) => f.path);
  const sizes = new Map(scan.found.filter((f) => f.size != null).map((f) => [f.path, f.size]));
  listed = { at: Date.now(), files, days: scan.days, sizes };
  return files;
}

const trackers = new Map();

// 목록에서 빠진 기록의 장부를 버리고, 새 기록의 장부를 만든다.
// prefill (나눠 읽기, #462): 새 장부에 목록에서 본 크기를 넣어 둔다. 기록의 크기는 처음 읽을 때(update) 알게 되는데,
// 나눠 읽으면 바퀴 뒤쪽 기록은 한참 뒤에 읽혀 그동안 남은 바이트(pending)가 0 으로 보이고 '집계 중' 이 빠진다.
// 목록에 크기가 없는 기록(Cowork)만 여기서 stat 한다.
function syncTrackers(files, prefill = false) {
  const keep = new Set(files);
  for (const p of trackers.keys()) if (!keep.has(p)) trackers.delete(p);
  for (const p of files) {
    if (trackers.has(p)) continue;
    const t = new UsageTracker(p);
    trackers.set(p, t);
    if (!prefill) continue;
    let size = listed.sizes?.get(p);
    if (size == null) {
      try {
        size = statSync(p).size;
      } catch {}
    }
    if (size != null) t.tail.size = size;
  }
}

// agy·Codex 장부를 읽는다. 돌려주는 값은 assemble 이 Claude 장부와 합친다.
function readOthers({ budget, now, days }) {
  return [
    ['agy', collectAgyLedger({ budget, now, days })],
    ['codex', collectCodexLedger({ budget, now, days })],
  ];
}

// 지금 장부들(Claude 기록 장부 전부 + agy·Codex 결과 others)을 하나로 모은다. 읽지는 않는다.
// books 는 기록마다 { tool, days }. 더하는 순서는 장부를 만든 순서다 (한 번에 읽든 나눠 읽든 합계가 같게).
function assemble(others) {
  let pending = 0;
  let size = 0;
  // 아직 목록에 넣지 못했거나 이번 실행에서 확인을 마치지 못한 기록 수와 그 바탕이 되는 기록 수 (agy 앱 폴더, #356).
  let waiting = 0;
  let count = trackers.size;
  const books = [];
  const slots = [];
  const hours = [];
  for (const [p, t] of trackers) {
    pending += t.pending;
    size += t.tail.size;
    // path: 리포트 --by project 가 기록 파일에서 프로젝트를 찾을 때 쓴다 (projects.mjs).
    books.push({ tool: 'claude', path: p, days: t.days });
    slots.push(t.slots);
    // 시간 단위 비용 칸 (#460). 도구별로 나눠 보이도록 도구 이름을 붙인다.
    hours.push({ tool: 'claude', hours: t.hours });
  }
  for (const [tool, o] of others) {
    pending += o.pending;
    size += o.size;
    waiting += (o.unlisted ?? 0) + (o.unsettled ?? 0);
    count += o.paths.length + (o.unlisted ?? 0);
    // cwd: 장부가 읽으면서 기억한 작업 폴더 (Codex 압축 기록의 프로젝트를 찾을 때 쓴다, projects.mjs).
    books.push(...o.days.map((d, i) => ({ tool, path: o.paths[i], days: d, ...(o.stale?.[i] ? { staleFrom: o.stale[i] } : {}), ...(o.cwds?.[i] ? { cwd: o.cwds[i] } : {}) })));
    slots.push(...o.slots);
    hours.push(...o.hours.map((h) => ({ tool, hours: h })));
  }
  return { books, slots, hours, pending, size, waiting, count };
}

// 최근 days 일 안에 바뀐 기록(Claude + agy + Codex)을 한 번에 읽는다.
function gather({ budget, now, days = DAYS }) {
  const files = recentFiles(days, now);
  syncTrackers(files);
  for (const p of files) trackers.get(p).update(budget);
  const others = readOthers({ budget, now, days });
  return assemble(others);
}

// 기간 리포트용: 최근 days 일(최대 KEEP_DAYS) 안에 바뀐 기록의 날짜별·모델별 장부.
// 평소 화면(collectLedger)은 7일 안에 바뀐 기록만 보므로, 이 함수를 부를 때만 더 오래된 기록을 읽는다.
export function collectDaily({ budget, now = Date.now(), days = KEEP_DAYS } = {}) {
  return collectSpan({ budget, now, days: Math.min(KEEP_DAYS, days) });
}

// 최근 days 일(상한 없음) 안에 바뀐 기록의 장부. 월별 리포트가 보관함을 처음 채울 때 1년치까지 넓혀 읽는다.
export function collectSpan({ budget, now = Date.now(), days = KEEP_DAYS } = {}) {
  const { books, pending, size } = gather({ budget, now, days: Math.max(DAYS, days) });
  return { books, pending, size };
}

// 남은 Claude 기록 중 가장 오래된 수정 시각(ms, 없으면 null). Claude Code 는 수정 시각이 오래된 기록부터 지우므로,
// 이 시각이 든 날까지는 지워진 기록이 있었을 수 있다 (월별 리포트가 '일부' 를 가를 때 쓴다).
// 설정 폴더가 여럿이면 폴더마다 따로 지우므로, 폴더별 가장 오래된 시각 중 가장 늦은 것이 경계다 (기록 없는 폴더는 빼고).
// 전체에서 가장 오래된 시각을 쓰면, 오래된 기록이 남은 폴더 하나 때문에 다른 폴더에서 이미 지워진 날까지 '빠짐없음' 으로
// 잘못 접힌다. 늦은 쪽을 쓰면 빠짐없는 날을 '일부' 로 더 보일 수는 있어도 모자란 합계를 완성본으로 남기지는 않는다.
export function oldestClaudeMtime() {
  let edge = null;
  for (const root of claudeProjectRoots()) {
    let oldest = null;
    let dirs = [];
    try {
      dirs = readdirSync(root);
    } catch {}
    for (const dir of dirs) {
      let names = [];
      try {
        names = readdirSync(join(root, dir));
      } catch {
        continue;
      }
      for (const n of names) {
        if (!n.endsWith('.jsonl')) continue;
        try {
          const m = statSync(join(root, dir, n)).mtimeMs;
          if (oldest == null || m < oldest) oldest = m;
        } catch {}
      }
    }
    if (oldest != null && (edge == null || oldest > edge)) edge = oldest;
  }
  return edge;
}

// 평소 화면이 하루 한 번 지난 날을 월별 보관함(monthly.mjs)에 접는다. 7일 안에 바뀐 기록을 다 읽었을 때만
// (한도 소진 없음, 남은 바이트 없음. 갱신이 실패한 agy 기록이 있으면 monthly.mjs foldArchive 가 그 날들을 미룬다):
// 어떤 날 D 에 쓴 기록은 D 이후에 바뀌었으니, 7일 창 안의 날(lo~그제)은 이 장부에 빠짐없이 들어 있다.
// 이미 접었으면 보관함 파일만 읽고 끝난다. 실패(다른 aitop 이 먼저 씀 등)면 10분 뒤 다시 해 본다.
let folded = { hi: null, retry: 0 };
const FOLD_RETRY_MS = 10 * 60_000;
function foldLedger(books, now) {
  const hi = foldHi(now);
  if (folded.hi === hi || now < folded.retry) return;
  const r = foldArchive(books, { lo: lastDays(DAYS, now).at(-1), hi, now, attach: attachProjects });
  if (r === 'busy' || r === 'error') folded = { hi: null, retry: now + FOLD_RETRY_MS };
  else folded = { hi, retry: 0 };
}

// 오늘·최근 7일·최근 1시간 합계 (Claude + agy + Codex). 아직 다 읽지 못했으면 loading 에 진행률(0~1).
// fold: 지난 날을 월별 보관함에 접을지 (평소 켠다).
export function collectLedger({ budget, now = Date.now(), fold = true } = {}) {
  const g = gather({ budget, now });
  // 캐시 값으로 보이지만 이번 실행에서 아직 확인하지 않은 agy 앱 기록이 있으면(unverified) 접지 않는다 (#362).
  if (fold && !budget?.exhausted && !budget?.unverified && !g.pending && !g.waiting) foldLedger(g.books, now);
  return summarize(g, now);
}

// 실시간 화면용 나눠 읽기 (#462). collectLedger 를 한 번에 하면 기록 수백 개의 stat 과 읽기가 갱신 한 번을 수백 ms 막는다.
// stepLedger 는 한 번에 시간 한도(budget) 안에서 할 만큼만 하고, 다음 부름에서 이어 간다. 한 바퀴(pass)는
// agy·Codex 장부를 읽은 뒤 Claude 기록을 목록 순서대로 하나씩 갱신한다. 기록 하나를 읽다 한도에 걸리면 그 기록에서 이어 읽는다.
// 매번 지금까지의 장부로 합계를 낸다 (덜 읽은 동안의 '집계 중' 규칙은 collectLedger 와 같다).
// 한 바퀴를 끝까지 돌면 collectLedger 를 한 번 부른 것과 같은 장부·합계가 된다. 지난 날 접기도 한 바퀴를 깨끗이 끝냈을 때만 한다.
let pass = { files: null, i: 0, others: null, othersDone: false, codex: false, clean: true, scan: null };
// 시간 한도는 읽은 바이트가 없어도 본다 (stat 만 하는 기록이 수백 개라 그것만으로 한도를 넘는다).
const spent = (b) => b.left <= 0 || Date.now() >= (b.deadline ?? Infinity);

export function stepLedger({ budget, now = Date.now(), fold = true } = {}) {
  if (!pass.files) {
    // 목록을 다시 만들 때가 됐으면(LIST_TTL_MS) 폴더 훑기도 한도 안에서 나눠 하고, 다 훑은 뒤 바퀴를 시작한다.
    // 처음 만드는 목록은 한 번에 만든다 (첫 화면의 값이 비지 않게).
    const stale = !(listed.days === DAYS && Date.now() - listed.at < LIST_TTL_MS);
    if (stale && listed.days === DAYS && pass.others) {
      pass.scan ??= startScan(DAYS, now);
      for (let n = 0; pass.scan.jobs.length && (n === 0 || !spent(budget)); n++) pass.scan.jobs.shift()();
      if (pass.scan.jobs.length) return { usage: summarize(assemble(pass.others), now), done: false };
      finishScan(pass.scan);
      pass.scan = null;
    }
    pass.files = recentFiles(DAYS, now);
    syncTrackers(pass.files, true);
    pass.i = 0;
    pass.othersDone = false;
    pass.codex = false;
    pass.clean = true;
  }
  let first = true;
  if (!pass.othersDone) {
    // agy 는 CLI 기록 확인이 한도를 넘으면 다음 부름에서 이어 간다 (split). Codex 는 가벼워 한 번에 읽고, 읽기 한도에 걸렸으면
    // 다음 부름에서 다시 읽는다 (그 전까지는 지난 값).
    const agy = collectAgyLedger({ budget, now, days: DAYS, split: true });
    let codex = pass.others?.[1]?.[1];
    if (!pass.codex || !codex) {
      const was = budget.exhausted;
      budget.exhausted = false;
      codex = collectCodexLedger({ budget, now, days: DAYS });
      pass.codex = !budget.exhausted;
      budget.exhausted ||= was;
    }
    pass.others = [
      ['agy', agy],
      ['codex', codex],
    ];
    pass.othersDone = agy.cliDone && pass.codex;
    first = false;
    // 캐시 값으로 보이지만 이번 실행에서 아직 확인하지 않은 agy 앱 기록이 있으면(unverified) 접지 않는다 (#362).
    if (budget.exhausted || budget.unverified) pass.clean = false;
  }
  // 한 번에 적어도 기록 하나는 갱신한다 (한도가 아주 작아도 한 바퀴가 끝나게). agy 를 이어 읽는 중이면 Claude 기록은 다음 부름에 본다.
  if (!pass.othersDone) return { usage: summarize(assemble(pass.others), now), done: false };
  while (pass.i < pass.files.length && (first || !spent(budget))) {
    first = false;
    const t = trackers.get(pass.files[pass.i]);
    t?.update(budget);
    if (t && t.pending > 0 && spent(budget)) {
      pass.clean = false;
      break;
    }
    pass.i++;
  }
  const done = pass.i >= pass.files.length;
  const g = assemble(pass.others);
  if (done) {
    if (fold && pass.clean && !g.pending && !g.waiting) foldLedger(g.books, now);
    pass.files = null;
  }
  return { usage: summarize(g, now), done };
}

// 모은 장부(assemble 결과)로 화면·--json 이 쓰는 합계를 만든다.
function summarize(g, now) {
  const { pending, size, waiting, count } = g;
  const books = g.books.map((b) => b.days);
  const slots = g.slots;
  const sum = (keys) => {
    const out = { tokens: 0, cost: 0, costNoCache: 0, unknown: false };
    for (const days of books)
      for (const k of keys) {
        const d = days[k];
        if (!d) continue;
        out.tokens += d.tokens;
        out.cost += d.cost;
        out.costNoCache += d.costNoCache ?? 0;
        out.unknown ||= d.unknown;
      }
    return out;
  };
  return {
    today: sum([dayKey(now)]),
    week: sum(lastDays(DAYS, now)),
    // 7일 막대용 날짜별 비용. 오래된 날부터 오늘까지 (읽을 때 날짜별 합계에서 만든다).
    days7: lastDays(DAYS, now).reverse().map((date) => {
      const d = sum([date]);
      return { date, cost: d.cost, costNoCache: d.costNoCache, unknown: d.unknown };
    }),
    lastHour: lastHourOf(slots, now),
    // 헤더 지출 스파크라인용 10분 칸 6개 (오래된 칸 → 지금 칸). 합이 lastHour 와 같다 (#390).
    lastHourBins: lastHourBinsOf(slots, now),
    recentToday: recentTodayOf(slots, now),
    // 비용 패널 24시간 그래프용 로컬 1시간 칸 48개 (오래된 칸 → 지금 칸, #460). 칸마다 도구별·모델별 몫.
    // 날짜별 장부와 같은 줄에서 같은 값으로 세므로, 오늘 칸을 더하면 today 와 같다. 화면에는 아직 쓰지 않는다 (M1).
    hourly: hourlyOf(g.hours, now),
    // 살아 있는 세션은 계속 조금씩 늘어나므로, 많이 밀렸을 때만 '집계 중' 으로 본다.
    // 앱 폴더 기록을 아직 목록에 다 넣지 못했거나 확인하지 못했으면(waiting) 크기와 상관없이 '집계 중' 으로 본다 (#356).
    loading: (pending > LOADING_MIN_BYTES && size) || waiting ? Math.min(size ? 1 - pending / size : 1, count ? 1 - waiting / count : 1) : null,
    // 기간 보기(r, #392)용 기록별 장부 [{ tool, days }]. 리포트의 buildReport 에 그대로 넣어 --report --days 7 과 같은 숫자를 낸다.
    // 새로 읽지 않고 이번에 모은 books 에서 최근 7일 날짜만 남긴다 (buildReport 는 그 밖의 날을 보지 않는다). 그 7일에 값이 없는 기록은 뺀다.
    // 하루 값은 장부 내부 객체를 그대로 가리키므로 다음 수집이 바꿀 수 있다 (collect 결과의 다른 배열과 같다).
    books: weekBooks(g.books, now),
    // 장부를 센 기준 시각. 기간 보기가 같은 날짜 창(오늘·7일)을 잡게 한다 (수집 중 자정을 넘겨도 헤더와 하루 어긋나지 않게).
    now,
  };
}

// books 에서 도구 이름과 최근 7일 날짜 값만 남긴 평범한 객체 배열 (structuredClone 가능, #394).
function weekBooks(books, now) {
  const dates = lastDays(DAYS, now);
  const out = [];
  for (const b of books) {
    const days = {};
    for (const k of dates) if (b.days?.[k]) days[k] = b.days[k];
    if (Object.keys(days).length) out.push({ tool: b.tool, days });
  }
  return out;
}

export const _test = {
  lastDays,
  resetFold: () => (folded = { hi: null, retry: 0 }),
  // 나눠 읽기와 장부를 처음으로 (다시 켠 것처럼. 캐시는 그대로).
  // 목록 재사용 시간이 지난 것처럼 한다 (다음 바퀴가 폴더를 다시 훑는다).
  relist: () => (listed.at = 0),
  resetStep: () => ((pass = { files: null, i: 0, others: null, othersDone: false, codex: false, clean: true, scan: null }), trackers.clear(), (listed = { at: 0, files: [], days: 0 })),
};
