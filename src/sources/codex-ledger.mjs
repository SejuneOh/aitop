// 날짜별 사용량 장부의 Codex CLI 몫: 최근 7일 안에 바뀐 rollout-*.jsonl 의 token_count 를 날짜와 5분 칸에 나눠 모은다.
// token_count 는 세션 누적값(total_token_usage)이라, 같은 파일의 직전 누적값과의 차이만 그 줄의 시각에 더한다.
// 같은 누적값이 되풀이되면 차이가 0 이라 두 번 세지 않고, 누적값이 줄었으면 새 카운터가 시작된 것으로 보고 새 누적값을 그대로 더한다.
// 가격은 그 줄 앞의 마지막 turn_context 모델로 매긴다. 기록은 읽기만 하고, 어디까지 읽었는지는 캐시에 둔다.
// 7일 넘게 쉬어 Codex 가 압축한 rollout-*.jsonl.zst 도 같은 기록으로 센다 (zstd.mjs). 한 번 다 풀어 읽으면 바뀔 때까지 다시 풀지 않는다.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { JsonlTail } from '../tail.mjs';
import { loadCache, markDirty } from '../cache.mjs';
import { codexCost } from '../pricing.mjs';
import { allDayDirs } from './codex.mjs';
import { dedupeBy } from './dirs.mjs';
import { dayKey, addSlot, addModel, addHour, hoursMissing, recentDays } from './common.mjs';
import { debugIo } from '../log.mjs';
import { plainName, rolloutNames } from '../zstd.mjs';

// 2: 사용량 벡터, 날짜 400일 보관 (#164).
const KIND = 'codex-ledger2';
const DAYS = 7;
const LIST_TTL_MS = 30_000;

// total_token_usage 를 codexCost 가 받는 모양으로 바꾼다 (input 은 캐시 제외).
export function tokensOf(t) {
  const cached = t.cached_input_tokens ?? 0;
  return { input: (t.input_tokens ?? 0) - cached, cacheRead: cached, output: t.output_tokens ?? 0 };
}

// 직전 누적값 prev 에서 cur 까지 늘어난 양. 어느 값이든 줄었으면 새 카운터로 보고 cur 전체를 돌려준다.
export function deltaOf(prev, cur) {
  if (!prev || cur.input < prev.input || cur.cacheRead < prev.cacheRead || cur.output < prev.output) return { ...cur };
  return { input: cur.input - prev.input, cacheRead: cur.cacheRead - prev.cacheRead, output: cur.output - prev.output };
}

export class CodexBook {
  constructor(path) {
    this.tail = new JsonlTail(path);
    this.tail.onReset = () => this.clear();
    this.clear();
    let c = loadCache(path, KIND);
    // #460 전의 캐시에는 시간 칸이 없다. 최근 48시간 안에 바뀐 기록이면 버리고 다시 읽는다.
    if (c && hoursMissing(c, mtimeOf(path))) c = null;
    if (c) {
      this.tail.offset = c.offset;
      this.model = c.model ?? null;
      this.last = c.last ?? null;
      this.days = c.days ?? {};
      this.slots = c.slots ?? {};
      this.hours = c.hours ?? {};
      this.cwd = c.cwd ?? null;
      this.metaCwd = c.metaCwd ?? null;
    }
  }

  clear() {
    this.model = null;
    this.last = null;
    this.days = {};
    // 지출 속도용 5분 칸 (common.mjs addSlot).
    this.slots = {};
    // 시간 단위 비용 칸 (common.mjs addHour, #460).
    this.hours = {};
    // 리포트 --by project 용 작업 폴더: 첫 turn_context.cwd, 없으면 session_meta.cwd (projects.mjs codexProject 와 같은 규칙).
    // 압축 기록은 앞부분만 읽을 수 없어 장부가 읽으면서 기억해 둔다.
    this.cwd = null;
    this.metaCwd = null;
  }

  get pending() {
    return Math.max(0, this.tail.size - this.tail.offset);
  }

  update(budget) {
    const n = this.tail.read((x) => this.apply(x), budget);
    if (n) markDirty(this.tail.path, () => this.snapshot(), KIND);
    return n;
  }

  snapshot() {
    return { offset: this.tail.lineOffset, model: this.model, last: this.last, days: recentDays(this.days), slots: this.slots, hours: this.hours, cwd: this.cwd, metaCwd: this.metaCwd };
  }

  apply(x) {
    const p = x.payload ?? {};
    if (x.type === 'session_meta' && typeof p.cwd === 'string') this.metaCwd ??= p.cwd;
    if (x.type === 'turn_context') {
      this.model = p.model ?? this.model;
      if (typeof p.cwd === 'string') this.cwd ??= p.cwd;
      return;
    }
    if (x.type !== 'event_msg' || p.type !== 'token_count' || !p.info?.total_token_usage) return;
    const cur = tokensOf(p.info.total_token_usage);
    const d = deltaOf(this.last, cur);
    this.last = cur;
    const tokens = d.input + d.cacheRead + d.output;
    if (tokens <= 0) return;
    const cost = codexCost(this.model, d);
    const at = Date.parse(x.timestamp) || Date.now();
    const day = (this.days[dayKey(at)] ??= { tokens: 0, cost: 0, costNoCache: 0, unknown: false });
    day.tokens += tokens;
    day.cost += cost?.total ?? 0;
    day.costNoCache += cost?.noCache ?? 0;
    addModel(day, this.model, tokens, cost?.total ?? 0, !cost, [d.input, d.output, d.cacheRead, 0, 0]);
    if (!cost) day.unknown = true;
    addSlot(this.slots, at, cost?.total ?? 0, cost?.noCache ?? 0, !cost);
    addHour(this.hours, at, this.model, tokens, cost?.total ?? 0, !cost);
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

// 며칠 전에 시작했거나 다시 이어 쓴 세션도 시작한 날짜 폴더에 쓰므로, 모든 날짜 폴더에서 days 일 안에 바뀐 기록을 고른다.
// 오래전에 시작해 최근까지 이어 쓴 세션도 빠지지 않아야 월별 보관함에 빠짐없이 접힌다 (목록은 30초 동안 다시 쓴다).
// now: days 일 범위를 재는 기준 시각. 목록 재사용(LIST_TTL_MS)은 벽시계로 본다 (#394).
function recentFiles(days = DAYS, now = Date.now()) {
  if (listed.days === days && Date.now() - listed.at < LIST_TTL_MS) return listed.files;
  const cutoff = now - days * 86400_000;
  const found = [];
  for (const dir of allDayDirs()) {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch (e) {
      debugIo('ledger', 'codex day folder read failed', e, dir);
    }
    // 같은 이름의 .jsonl 과 .jsonl.zst 가 함께 있으면 .jsonl 만, 홈끼리는 .zst 를 뗀 이름으로 하나로 센다.
    for (const n of rolloutNames(names)) {
      const p = join(dir, n);
      try {
        const mtime = statSync(p).mtimeMs;
        if (mtime >= cutoff) found.push({ key: plainName(n), path: p, mtime });
      } catch {}
    }
  }
  // Codex 홈이 여럿이고 같은 rollout 이 두 곳에 있으면 더 최근 쪽 하나만 센다.
  const files = dedupeBy(found).map((f) => f.path);
  listed = { at: Date.now(), files, days };
  return files;
}

const books = new Map();

// 기록마다 날짜별 합계(days)와 5분 칸(slots), 아직 읽지 않은 크기(pending)·전체 크기(size).
// days: 최근 며칠 안에 바뀐 기록을 볼지 (평소 7일, 리포트는 더 길게).
export function collectCodexLedger({ budget, days = DAYS, now = Date.now() } = {}) {
  const out = { days: [], slots: [], hours: [], paths: [], cwds: [], pending: 0, size: 0 };
  const files = recentFiles(days, now);
  const keep = new Set(files);
  for (const p of books.keys()) if (!keep.has(p)) books.delete(p);
  for (const p of files) {
    let b = books.get(p);
    if (!b) books.set(p, (b = new CodexBook(p)));
    b.update(budget);
    out.pending += b.pending;
    out.size += b.tail.size;
    out.days.push(b.days);
    out.paths.push(p);
    out.cwds.push(b.cwd ?? b.metaCwd ?? null);
    out.slots.push(b.slots);
    out.hours.push(b.hours);
  }
  return out;
}

export const _test = { reset: () => ((listed = { at: 0, files: [], days: 0 }), books.clear()) };
