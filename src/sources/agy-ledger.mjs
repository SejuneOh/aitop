// 날짜별 사용량 장부의 Antigravity CLI(agy) 몫: 최근 7일 안에 바뀐 conversations/<id>.db 의 gen_metadata 를
// 호출 시각(호출 직전 단계의 만든 시각)의 날짜와 가격으로 나눠 모은다. 서브에이전트도 대화 기록이 따로 있어 함께 센다.
// 세션 화면과 상관없이 끝난 대화까지 세야 해서 토큰만 가볍게 따로 읽고(진행 기록은 읽지 않는다), 어디까지 읽었는지는 캐시에 둔다.
// 기록은 늘 immutable 로 열어 agy 폴더에 아무것도 만들거나 고치지 않는다.
import { readdirSync, statSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { agyRoots, readCalls, sigOf, sigStat, maxIdx, APP_TTL_MS, settledAt, cachedAppWal } from './antigravity.mjs';
import { openReadOnly, loadSqlite } from '../sqlite.mjs';
import { loadCache, markDirty } from '../cache.mjs';
import { dayKey, addSlot, addModel, addHour, copyHours, hoursMissing, recentDays } from './common.mjs';
import { debugIo } from '../log.mjs';
import { bump } from '../prof.mjs';

// 2: 사용량 벡터, 날짜 400일 보관 (#164). 끝까지 읽은 서명(sig)은 #362 에서 더했다 (없으면 다시 읽어 예전 캐시와 맞는다).
const KIND = 'agy-ledger2';
// 앱 폴더 기록마다 마지막으로 본 수정 시각·크기 (#362). 다시 켰을 때 첫 목록이 기록마다 stat 하지 않게 남긴다.
const LIST_KIND = 'agy-app-list';
// 수정 시각만 바뀌었을 때 목록 캐시를 다시 쓰는 최소 간격. 이름이 늘거나 줄면 바로 쓴다.
const LIST_SAVE_MS = 5 * 60_000;
const DAYS = 7;
const LIST_TTL_MS = 30_000;
// 한 번 갱신에서 TTL 이 끝난 앱 기록을 시간 한도와 상관없이 다시 확인하는 최소 개수 (#326).
// 다른 장부가 시간을 다 써도 확인이 조금씩은 앞으로 가게 한다.
const MIN_APP_CHECKS = 4;
// 한 번 갱신에서 처음 보는 앱 기록 이름을 시간 한도와 상관없이 stat 하는 최소 개수 (#356). 목록이 조금씩은 앞으로 가게 한다.
const MIN_LIST_STATS = 16;
// 그 가운데 쓰는 중이라 앞당겨 보는 기록의 최대 수. 나머지 몫은 오래 확인하지 않은 순서라 -wal 이 많아도 굶는 기록이 없다.
const BUSY_FIRST = 2;
// 앱 기록을 다시 확인하는 간격을 쓰는 흔적의 나이에 따라 늘린다 (#385). WSL 의 /mnt/c 앱 폴더에는 7일 안의 기록이 수천 개라
// 모두 APP_TTL_MS 마다 보면 확인이 늘 밀려 장부가 갱신마다 시간 한도를 다 썼다. 쓰는 흔적은 수정 시각과 -wal 을 마지막으로 본 때 가운데 늦은 것이다.
// 쓰는 중이거나 HOT_MS 안이면 APP_TTL_MS, 그 뒤는 [나이 상한, 간격] 차례, 그 밖은 APP_CAP_MS.
const HOT_MS = 2 * 60_000;
const TTL_STEPS = [
  [HOT_MS, APP_TTL_MS],
  [3600_000, 60_000],
  [86400_000, 5 * 60_000],
];
// 가장 긴 재확인 간격. 꺼 두었던 앱이 -wal 없이 쓴 기록도 이 안에는 잡힌다 (7일 밖으로 본 옛 기록 다시 보기에도 쓴다).
const APP_CAP_MS = 10 * 60_000;
// 싼 확인 (#385): 지난 서명의 수정 시각이 그 서명을 본 때보다 이만큼 앞섰어야 수정 시각·크기만 견준다.
// 수정 시각이 거친 파일 시스템에서 같은 시각 안에 한 번 더 쓰면 수정 시각·크기가 그대로일 수 있어, 그런 때는 변경 카운터까지 본다.
const QUIET_MS = 2000;

const outOf = (budget) => budget.left <= 0 || (budget.read > 0 && Date.now() >= (budget.deadline ?? Infinity));
// 하루 합계 안의 모델별 몫도 따로 복사해, 읽다가 버릴 때 원래 장부가 바뀌지 않게 한다.
const copyDays = (days) => Object.fromEntries(Object.entries(days).map(([k, v]) => [k, v.models ? { ...v, models: Object.fromEntries(Object.entries(v.models).map(([m, x]) => [m, { ...x, ...(x.u ? { u: [...x.u] } : {}), ...(x.f ? { f: [...x.f] } : {}) }])) } : { ...v }]));

export class AgyBook {
  constructor(path) {
    this.path = path;
    this.sig = null;
    this.idx = -1;
    this.model = null;
    this.days = {};
    // 지출 속도용 5분 칸 (common.mjs addSlot).
    this.slots = {};
    // 시간 단위 비용 칸 (common.mjs addHour, #460).
    this.hours = {};
    // 한 번이라도 끝까지 읽었는지. 처음 읽는 동안만 '집계 중' 진행률에 들어간다.
    this.complete = false;
    // 마지막 갱신이 실패했는지 (열지 못함, 읽는 중 agy 가 씀, 예외). 캐시에서 불러온 값이 낡았을 수 있어
    // 월별 보관함은 이 기록이 쓰였을 수 있는 날(staleFrom 부터)을 접지 않는다 (monthly.mjs staleCut).
    this.stale = false;
    // 실패한 때의 sig. 파일이 바뀌기 전까지는 매 갱신마다 다시 열지 않는다.
    this.failSig = null;
    // 마지막으로 끝까지 읽었을 때의 파일 수정 시각 (그 뒤에 쓴 호출만 빠졌을 수 있다).
    this.okAt = null;
    // 지금 장부(days·slots·idx)가 끝까지 읽은 상태인지. 덜 읽었거나 덜 쓰인 줄에서 멈췄으면 false 라 캐시에 서명을 남기지 않는다.
    this.whole = true;
    // 캐시에 남긴(또는 캐시에서 불러온) 서명. 끝까지 읽은 서명이 이것과 다르면 캐시를 다시 쓴다.
    this.savedSig = null;
    // 캐시를 불러올 때 기록 파일을 stat 하지 않는다 (/mnt/c 는 stat 이 느리다, #362). 처음 서명을 볼 때 그 stat 의 ino 로 견준다 (update).
    let c = loadCache(path, KIND, { stat: false });
    // #460 전의 캐시에는 시간 칸이 없다. 마지막으로 끝까지 읽은 때(okAt)가 최근 48시간 안이면 버리고 다시 읽는다 (stat 하지 않는다).
    if (c && hoursMissing(c, c.okAt ?? NaN)) c = null;
    if (c) {
      this.idx = c.idx ?? -1;
      this.model = c.model ?? null;
      this.days = c.days ?? {};
      this.slots = c.slots ?? {};
      this.hours = c.hours ?? {};
      this.okAt = c.okAt ?? null;
      this.complete = true;
      this.ino = c.ino;
      // 마지막으로 끝까지 읽은 서명 (#362). 지금 서명이 같으면 열지 않고 확인을 마친다 (예전 캐시에는 없어 다시 읽는다).
      this.sig = typeof c.sig === 'string' ? c.sig : null;
      this.savedSig = this.sig;
      // 그 서명을 본 때 (싼 확인의 QUIET_MS 판단, #385). 예전 캐시에는 없어 그때는 지금 시각으로 판단한다.
      if (this.sig && Number.isFinite(c.sigAt)) this.sigAt = this.okSigAt = c.sigAt;
    }
  }

  // 캐시를 남긴 뒤 기록 파일이 바뀌어 들어섰으면(ino 가 다름) 불러온 장부를 버리고 처음부터 읽는다.
  dropCache() {
    Object.assign(this, { idx: -1, model: null, days: {}, slots: {}, hours: {}, okAt: null, complete: false, sig: null, savedSig: null, sigAt: undefined, okSigAt: undefined });
  }

  // 빠졌을 수 있는 첫날. 끝까지 읽은 적이 있으면 그때의 날, 없으면 파일이 생긴 날, 그것도 모르면 맨 처음부터.
  get staleFrom() {
    if (this.okAt != null) return dayKey(this.okAt);
    try {
      const born = statSync(this.path).birthtimeMs;
      if (born > 0) return dayKey(born);
    } catch {}
    return '0000-00-00';
  }

  fail(sig) {
    this.stale = true;
    this.failSig = sig;
  }

  // 싼 확인 (#385). 쓰는 흔적이 없는 앱 기록은 본 파일 stat 하나로 수정 시각·크기만 지난 서명과 견준다 (변경 카운터를 읽으려고
  // 열고 닫는 것과 -wal stat 을 하지 않는다. /mnt/c 에서는 이것들이 하나에 약 0.6ms 다).
  // 지난 서명은 이번 실행에서 본 것(없으면 캐시에 남은 끝까지 읽은 서명)이고, 다 읽었거나 실패로 멈춰 둔 서명이어야 한다
  // (덜 읽은 기록은 이어 읽어야 한다). 그 서명에 -wal 이 있었으면 합치기(체크포인트)로 본 파일만 바뀌었을 수 있어 쓰지 않는다.
  // 같으면 true (서명 그대로 확인을 마친다), 다르면 그 stat 으로 만든 서명(sigStat 결과), 쓸 수 없으면 undefined.
  // pre: 이번 호출의 목록에서 방금 본 stat (한도 없는 목록, recentFiles). 있으면 다시 stat 하지 않는다.
  quick(pre) {
    const last = this.seenSig === undefined ? this.sig : this.seenSig;
    if (last == null || (last !== this.sig && last !== this.failSig) || !last.endsWith(';-')) return undefined;
    const parts = last.split(';');
    if (parts.length !== 3) return undefined;
    const key = parts[1];
    if (!(Number(key.slice(0, key.lastIndexOf(':'))) <= (this.sigAt ?? Date.now()) - QUIET_MS)) return undefined;
    let st = pre;
    try {
      st ??= statSync(this.path);
    } catch {
      return undefined;
    }
    // 캐시를 남긴 뒤 다른 파일이 들어섰으면(ino 가 다름) 전체 확인에서 장부를 버린다.
    if (`${st.mtimeMs}:${st.size}` !== key || (this.ino !== undefined && st.ino !== this.ino)) return sigStat(this.path, true, st);
    quicks++;
    // AITOP_PROF: 앱 기록의 싼 확인 수.
    bump('agyAppQuick');
    this.ino = undefined;
    this.seenSig = last;
    this.lastSize = st.size;
    this.mtime = st.mtimeMs;
    return true;
  }

  // cheap: 싼 확인을 먼저 해 볼지 (쓰는 흔적이 없는 앱 기록). pre: quick 의 pre.
  update(budget, cheap = false, pre = null) {
    let s = cheap ? this.quick(pre) : undefined;
    if (s === true) return;
    // 서명을 본 stat 하나를 크기·수정 시각에도 나눠 쓴다 (따로 stat 하지 않는다, #326).
    s ??= sigStat(this.path, true, pre);
    fulls++;
    // AITOP_PROF: 앱 기록의 전체 확인(변경 카운터·-wal 까지) 수.
    if (inApp(this.path)) bump('agyAppFull');
    const sig = s?.sig ?? null;
    if (s) {
      // 서명을 본 때 (싼 확인의 QUIET_MS 판단). -wal 이 보였으면 쓰는 흔적으로도 남긴다 (재확인 간격, appTtl).
      this.sigAt = Date.now();
      if (!sig.endsWith(';-')) this.walSeenAt = this.sigAt;
    }
    // 이번에 본 서명. 끝까지 읽었는지(sig) 또는 실패로 멈춰 둔 것인지(failSig) 판단에 쓴다 (앱 폴더 TTL, #303).
    this.seenSig = sig;
    // 이번에 본 크기 (없으면 0). 갱신마다 장부 전체 크기와 '집계 중' 진행률에 쓴다.
    this.lastSize = s?.st.size ?? 0;
    // 이번에 본 수정 시각. 앱 폴더 목록을 새로 만들 때 이 값으로 7일 판정을 해서 다시 stat 하지 않는다 (recentFiles).
    if (s) this.mtime = s.st.mtimeMs;
    if (s && this.ino !== undefined) {
      if (s.st.ino !== this.ino) this.dropCache();
      this.ino = undefined;
    }
    if (sig === null || sig === this.sig || sig === this.failSig) return;
    if (outOf(budget)) {
      budget.exhausted = true;
      return;
    }
    // 읽은 뒤 이 본 파일 서명과 견줘, 읽는 동안 agy 가 썼는지 본다.
    const mainSig = s.main;
    const mtime = s.st.mtimeMs;
    let n = { idx: this.idx, model: this.model, days: copyDays(this.days), slots: copyDays(this.slots), hours: copyHours(this.hours) };
    let db;
    let result = null;
    try {
      opens++;
      db = openReadOnly(this.path);
      if (!db) {
        this.fail(sig);
        return;
      }
      const has = db.prepare("select 1 from sqlite_master where type = 'table' and name = 'gen_metadata'").get();
      const last = has ? maxIdx(db, 'gen_metadata') : -1;
      // 마지막 줄 번호가 줄었으면 기록이 새로 쓰인 것이니 처음부터 다시 센다.
      if (last < n.idx) n = { idx: -1, model: null, days: {}, slots: {}, hours: {} };
      result = has
        ? readCalls(db, n, last, budget, mtime, ({ model, usage: u, cost, at }) => {
            const fresh = !n.days[dayKey(at)];
            const day = (n.days[dayKey(at)] ??= { tokens: 0, cost: 0, costNoCache: 0, unknown: false });
            // 그날 첫·마지막 호출 시각 (세션 리포트의 시작·끝). 장부 kind 는 그대로라 예전 캐시에서 불러온 날에는 a 가 없다.
            // 그런 날(이미 센 호출이 있는데 a 가 없는 날)은 첫 호출을 모르므로 a 를 채우지 않는다 (시작은 '모름').
            // z 는 마지막 호출이라 이어서 갱신해도 맞다.
            if (Number.isFinite(at)) {
              if ((fresh || day.a != null) && !(day.a <= at)) day.a = at;
              if (!(day.z >= at)) day.z = at;
            }
            const tokens = u.input + u.output + u.cacheRead + u.cacheWrite;
            day.tokens += tokens;
            day.cost += cost?.total ?? 0;
            day.costNoCache += cost?.noCache ?? 0;
            addModel(day, model, tokens, cost?.total ?? 0, !cost && tokens > 0, [u.input, u.output, u.cacheRead, u.cacheWrite, 0]);
            if (!cost && tokens > 0) day.unknown = true;
            addSlot(n.slots, at, cost?.total ?? 0, cost?.noCache ?? 0, !cost && tokens > 0);
            addHour(n.hours, at, model, tokens, cost?.total ?? 0, !cost && tokens > 0);
          })
        : 'done';
      // 읽는 동안 agy 가 본 파일에 썼으면 읽은 내용을 버리고 다음 갱신에 다시 읽는다.
      if (sigOf(this.path, false) !== mainSig) result = null;
    } catch (e) {
      debugIo('ledger', 'agy conversation read failed', e, this.path);
      result = null;
    } finally {
      db?.close();
    }
    if (!result) {
      this.fail(sig);
      return;
    }
    let changed = n.idx !== this.idx;
    Object.assign(this, n);
    this.whole = result === 'done';
    if (result === 'done') {
      // 끝까지 읽은 서명이 캐시에 남은 것과 다르면 캐시를 다시 쓴다 (다시 켰을 때 열지 않고 확인하게, #362).
      if (sig !== this.savedSig) changed = true;
      this.sig = sig;
      this.complete = true;
      this.stale = false;
      this.failSig = null;
      this.okAt = mtime;
      // 끝까지 읽은 서명을 본 때. 캐시에 서명과 함께 남겨 다시 켠 뒤에도 싼 확인의 QUIET_MS 판단에 쓴다.
      this.okSigAt = this.sigAt;
    }
    if (result === 'exhausted') budget.exhausted = true;
    // 덜 쓰인 줄(torn)에서 멈췄으면 그 뒤가 빠졌을 수 있다. 파일이 바뀌면(마저 쓰이면) 다시 읽는다.
    if (result === 'torn') this.fail(sig);
    if (changed) markDirty(this.path, () => this.snapshot(), KIND);
  }

  // sig: 장부가 끝까지 읽은 상태일 때만 그 서명을 남긴다. 덜 읽은 장부에 서명을 남기면 다시 켰을 때 남은 호출을 놓친다.
  snapshot() {
    const sig = this.whole ? this.sig : null;
    this.savedSig = sig;
    return { offset: 0, idx: this.idx, model: this.model, days: recentDays(this.days), slots: this.slots, hours: this.hours, okAt: this.okAt, ...(sig ? { sig, ...(Number.isFinite(this.okSigAt) ? { sigAt: this.okSigAt } : {}) } : {}) };
  }
}

let listed = { at: 0, files: [], days: 0 };
// 앱 폴더의 conversations/ 경로들 (#303). 이 아래 기록은 APP_TTL_MS 마다 한 번만 서명을 본다.
let apps = new Set();
const inApp = (p) => apps.has(dirname(p));

// 최근 days 일(평소 7일, 리포트는 더 길게) 안에 바뀐 대화 기록. CLI 폴더와 앱 폴더를 모두 본다 (#303).
// 장부·캐시는 파일 경로로 나뉘어 폴더끼리 섞이지 않는다. 같은 대화 id 가 두 폴더에 있으면 앞 폴더 것만 센다.
//
// 앱 폴더(WSL 에서는 /mnt/c, stat 이 느리다)는 목록을 새로 만들 때 기록마다 stat 하지 않는다 (#326).
// - 처음 보는 이름과, -wal 이 있는(쓰는 중인) 기록만 바로 stat 한다.
// - 장부에 있는 기록은 장부 확인(sigStat)에서 마지막으로 본 수정 시각으로 7일 판정을 한다. 그 사이 바뀌었으면 TTL 확인
//   (recheckApps)이 수정 시각을 새로 고친다. 마지막으로 안 시각이 7일 밖이면 그 기록만 다시 stat 해서 정한다
//   (경계를 넘는 기록은 몇 개뿐이고, 마지막 확인 뒤 다시 쓰인 기록을 장부에서 지우지 않게 한다).
// - 7일 밖이라 장부에 없는 기록은 지난번 목록에서 본 수정 시각을 쓰고, 갱신 시간 한도 안에서 가장 오래 보지 않은 것부터
//   돌아가며 다시 stat 한다 (적어도 MIN_APP_CHECKS 개). 다시 쓰이기 시작하면 대개 -wal 이 생겨 바로 잡힌다.
// 한도가 없으면(--once·--json·리포트처럼 days 가 긴 때) 예전처럼 모두 stat 해 정확히 판정한다. CLI 폴더는 늘 모두 stat 한다.
// now: days 일 범위를 재는 기준 시각. 목록 재사용(LIST_TTL_MS)과 stat 시간 한도는 벽시계로 본다 (#394).
//
// split (#462, 실시간 화면의 나눠 읽기): CLI 폴더의 기록 stat(수천 개)을 여러 번의 부름에 나눠 한다 (sweepCli).
// 다 볼 때까지는 지난 목록을 그대로 쓰고(목록 재사용 시간이 조금 길어진 것과 같다), 다 보면 그 stat 으로 목록을 만든다.
// 처음 만드는 목록(지난 목록이 없음)은 예전처럼 바로 stat 한다.
function recentFiles(days = DAYS, roots = agyRoots(), budget, now = Date.now(), split = false) {
  if (listed.days === days && Date.now() - listed.at < LIST_TTL_MS) return listed.files;
  let pre = null;
  if (split && listed.built && listed.days === days) {
    pre = sweepCli(roots, budget);
    if (!pre) return listed.files;
  }
  apps = new Set(roots.filter((r) => r.source === 'app').map((r) => join(r.dir, 'conversations')));
  loadAppList();
  const cutoff = now - days * 86400_000;
  const exact = (budget?.deadline ?? Infinity) === Infinity;
  // 목록 차례대로 [경로, 수정 시각]. 수정 시각이 null 이면 아래에서 지난 값 또는 다시 stat 한 값으로 정한다.
  const order = [];
  const seen = new Set();
  const known = new Map();
  const wals = new Set();
  // 지난 값으로 판정해 두고 시간이 남으면 다시 stat 할 앱 기록.
  const later = [];
  // 시간 한도가 있을 때 처음 보는 앱 기록 이름. 한도 안에서만 stat 하고 나머지는 다음 갱신으로 미룬다 (#356).
  const unknown = [];
  listStats = new Map();
  const look = (p) => {
    // 나눠서 미리 본 CLI 기록 stat (split). 그 뒤에 생긴 기록만 여기서 stat 한다.
    const seen = pre?.get(p);
    if (seen !== undefined) return seen;
    try {
      const st = statSync(p);
      const m = st.mtimeMs;
      // 한도 없는 목록은 기록마다 stat 하므로, 같은 호출의 싼 확인이 이 stat 을 쓴다 (#385).
      if (exact) listStats.set(p, st);
      // 크기도 남긴다. 아직 한 번도 확인하지 못한 앱 기록의 '집계 중' 진행률에 쓴다 (collectAgyLedger).
      known.set(p, { mtime: m, at: Date.now(), size: st.size });
      return m;
    } catch {
      return null;
    }
  };
  for (const r of roots) {
    const dir = join(r.dir, 'conversations');
    if (!existsSync(dir)) continue;
    let names = [];
    try {
      names = readdirSync(dir);
    } catch (e) {
      debugIo('ledger', 'agy conversations read failed', e);
    }
    const app = r.source === 'app';
    const wal = app ? new Set(names.filter((f) => f.endsWith('.db-wal'))) : null;
    for (const f of names) {
      if (!f.endsWith('.db') || seen.has(f)) continue;
      seen.add(f);
      const p = join(dir, f);
      if (app && wal.has(`${f}-wal`)) wals.add(p);
      const book = app ? books.get(p)?.mtime : undefined;
      const prev = app ? appMtimes.get(p) : undefined;
      let m = null;
      if (app && !exact && !wals.has(p) && book == null && prev == null) unknown.push(p);
      else if (!app || exact || wals.has(p) || (book == null && prev == null) || (book != null && book < cutoff)) m = look(p);
      else if (book != null) {
        m = book;
        known.set(p, { mtime: book, at: Date.now(), size: books.get(p).lastSize });
      } else {
        known.set(p, prev);
        // 지난 실행이 남긴 값(loadAppList)이 7일 안이면 그대로 목록에 넣는다. 그 기록의 장부 확인(sigStat)이 수정 시각을 새로 고친다.
        // 다시 켜자마자 기록 수천 개를 다시 stat 하느라 장부 확인이 밀리지 않게 한다 (#362).
        if (prev.mtime >= cutoff) m = prev.mtime;
        else later.push(p);
      }
      order.push([p, m]);
    }
  }
  // 다시 stat 하지 못한 옛 기록은 지난 값, 다시 stat 한 기록은 그 결과로 정한다 (사라졌으면 뺀다).
  const restat = new Map();
  // 처음 보는 앱 기록 이름은 갱신 시간 한도 안에서만 stat 한다 (적어도 MIN_LIST_STATS 개).
  // WSL 의 /mnt/c 앱 폴더에는 이름이 수천 개라, 첫 목록에서 모두 stat 하면 첫 화면이 10초 넘게 늦었다 (#356).
  // 미룬 이름은 아직 모르는 기록으로 둔다 (최근 기록 목록에 넣지 않고, 수정 시각도 남기지 않는다). 목록이 덜 끝났으니
  // 읽기 한도 바닥(exhausted)으로 알리고 다음 갱신에 목록을 다시 만든다. stat 한 이름은 다음 목록부터 아는 이름이라
  // 남은 이름이 차례로 줄어 굶는 이름이 없다.
  let deferred = 0;
  if (unknown.length) {
    const deadline = budget?.deadline ?? Infinity;
    for (let i = 0; i < unknown.length; i++) {
      if (i >= MIN_LIST_STATS && Date.now() >= deadline) {
        deferred = unknown.length - i;
        for (const p of unknown.slice(i)) restat.set(p, null);
        break;
      }
      restat.set(unknown[i], look(unknown[i]));
    }
    if (deferred && budget) budget.exhausted = true;
  }
  // 이번 실행에서 이미 다시 stat 한 옛 기록(at 이 0 이 아님)은 APP_CAP_MS 가 지난 것만 다시 본다 (#385). 이 몫이 갱신마다
  // 시간 한도를 다 써서 장부가 늘 한도까지 갔다. 다시 쓰이기 시작하면 대개 -wal 이 생겨 바로 잡힌다.
  const t = Date.now();
  const turn = later.filter((p) => known.get(p).at === 0 || t - known.get(p).at >= APP_CAP_MS);
  if (turn.length) {
    turn.sort((x, y) => known.get(x).at - known.get(y).at || (x < y ? -1 : x > y ? 1 : 0));
    const deadline = budget?.deadline ?? Infinity;
    for (let i = 0; i < turn.length; i++) {
      if (i >= MIN_APP_CHECKS && Date.now() >= deadline) break;
      const m = look(turn[i]);
      if (m == null) known.delete(turn[i]);
      restat.set(turn[i], m);
    }
  }
  // 지난 실행이 남긴 수정 시각으로 7일 밖이라 본 기록 가운데 이번 실행에서 아직 다시 stat 하지 않은 것 (#362).
  // aitop 이 꺼져 있는 동안 -wal 없이 다시 쓰였으면 목록에서 빠져 합계가 모자랄 수 있으니, 모두 다시 볼 때까지 확인 전(unverified)으로
  // 알려 월별 보관함에 접지 않고, 다음 갱신에 목록을 다시 만든다. '집계 중' 은 아니다 (합계는 지난 실행과 같다, --line 도 값을 낸다).
  const unseen = later.filter((p) => !restat.has(p) && known.get(p)?.at === 0).length;
  if (unseen && budget) budget.unverified = true;
  const files = [];
  for (const [p, m0] of order) {
    const m = m0 ?? (restat.has(p) ? restat.get(p) : (known.get(p)?.mtime ?? null));
    if (m != null && m >= cutoff) files.push(p);
  }
  appMtimes = new Map([...known].filter(([p]) => inApp(p)));
  saveAppList();
  appWals = wals;
  // 미룬 이름이나 다시 보지 않은 지난 실행의 값이 있으면 다음 갱신에 목록을 다시 만든다 (LIST_TTL_MS 를 기다리지 않는다).
  listed = { at: deferred || unseen ? 0 : Date.now(), files, days, unlisted: deferred, built: true };
  return files;
}

// CLI 폴더 기록 stat 을 시간 한도 안에서 이어 한다 (#462). 다 봤으면 { 경로 → 수정 시각(없으면 null) }, 아직이면 null.
// 다 본 결과는 LIST_TTL_MS 동안 다시 쓴다 (앱 기록 때문에 목록을 곧 다시 만들 때 또 훑지 않게).
let sweep = null;
let swept = { at: 0, map: null };
function sweepCli(roots, budget) {
  if (swept.map && Date.now() - swept.at < LIST_TTL_MS) return swept.map;
  if (!sweep) {
    const paths = [];
    for (const r of roots) {
      if (r.source === 'app') continue;
      const dir = join(r.dir, 'conversations');
      let names = [];
      try {
        names = readdirSync(dir);
      } catch {}
      for (const f of names) if (f.endsWith('.db')) paths.push(join(dir, f));
    }
    sweep = { paths, i: 0, map: new Map() };
  }
  const deadline = budget?.deadline ?? Infinity;
  for (let n = 0; sweep.i < sweep.paths.length; n++) {
    if (n >= MIN_LIST_STATS && Date.now() >= deadline) return null;
    const p = sweep.paths[sweep.i++];
    let m = null;
    try {
      m = statSync(p).mtimeMs;
    } catch {}
    sweep.map.set(p, m);
  }
  swept = { at: Date.now(), map: sweep.map };
  sweep = null;
  return swept.map;
}

// 앱 폴더 기록마다 지난번 목록에서 쓴 수정 시각과 그것을 stat 으로 본 때 ({ mtime, at, size }).
let appMtimes = new Map();
// 목록 캐시를 불러온 앱 폴더, 마지막으로 캐시에 남긴 { 경로 → 'mtime:size' } 와 그 시각 (#362).
let listLoaded = new Set();
let listSaved = { at: 0, map: new Map() };

// 지난 실행이 남긴 앱 폴더 목록(수정 시각·크기)을 불러온다 (폴더마다 실행에 한 번). 불러온 값은 지난번 목록에서 본 값처럼
// 쓰여(recentFiles 의 prev), 처음 보는 이름으로 stat 하지 않고 시간이 남을 때 오래된 것부터 다시 stat 한다.
// 본 때(at)는 0 이라 이번 실행에서 다시 stat 한 값보다 먼저 돌아온다.
function loadAppList() {
  for (const dir of apps) {
    if (listLoaded.has(dir)) continue;
    listLoaded.add(dir);
    const c = loadCache(dir, LIST_KIND);
    if (!c?.files || typeof c.files !== 'object') continue;
    for (const [f, v] of Object.entries(c.files)) {
      const p = join(dir, f);
      if (!Array.isArray(v) || !Number.isFinite(v[0]) || appMtimes.has(p)) continue;
      appMtimes.set(p, { mtime: v[0], at: 0, ...(Number.isFinite(v[1]) ? { size: v[1] } : {}) });
      listSaved.map.set(p, `${v[0]}:${v[1] ?? ''}`);
    }
  }
}

// 목록이 바뀌었으면 캐시에 남긴다. 이름이 늘거나 줄면 바로, 수정 시각·크기만 바뀌었으면 LIST_SAVE_MS 마다 한 번.
// 조금 늦은 수정 시각은 7일 판정의 경계에서만 쓰이고, 다시 stat 하거나 장부 확인이 고친다.
function saveAppList() {
  const cur = new Map([...appMtimes].map(([p, v]) => [p, `${v.mtime}:${v.size ?? ''}`]));
  const same = (a, b) => a.size === b.size && [...a.keys()].every((k) => b.has(k));
  const names = same(cur, listSaved.map);
  if (names && [...cur].every(([k, v]) => listSaved.map.get(k) === v)) return;
  if (names && Date.now() - listSaved.at < LIST_SAVE_MS) return;
  listSaved = { at: Date.now(), map: cur };
  for (const dir of apps) {
    markDirty(
      dir,
      () => {
        const files = {};
        for (const [p, v] of appMtimes) if (dirname(p) === dir) files[basename(p)] = v.size != null ? [v.mtime, v.size] : [v.mtime];
        return { offset: 0, files };
      },
      LIST_KIND,
    );
  }
}
// 지난번 목록에서 -wal 이 있던(쓰는 중인) 앱 기록 경로. 다시 확인 순서에서 앞에 둔다 (recheckApps).
let appWals = new Set();
// 한도 없는 목록이 이번 호출에서 본 앱 기록 stat (경로 → stat). 싼 확인이 한 번 쓰고 지운다 (#385).
let listStats = new Map();
const takeStat = (p) => {
  const st = listStats.get(p) ?? null;
  listStats.delete(p);
  return st;
};

// 쓰는 중인 앱 기록인지. 목록을 새로 만들 때 본 -wal(30초마다)과 세션 수집이 10초마다 읽는 -wal 목록(cachedAppWal)을
// 함께 본다. 둘 다 이미 읽은 폴더 목록이라 stat 이 늘지 않는다.
const writing = (p) => appWals.has(p) || cachedAppWal(dirname(dirname(p))).has(basename(p, '.db'));

// 쓰는 흔적이 마지막으로 보인 때: 수정 시각과 -wal 을 본 때(walSeenAt) 가운데 늦은 것.
// -wal 을 합치며(체크포인트) 지우고 본 파일만 바꾸는 쓰기는 수정 시각이 아니라 walSeenAt 으로 HOT_MS 동안 짧은 간격에 남는다.
const hotAt = (b) => Math.max(b.mtime ?? 0, b.walSeenAt ?? 0);
// 쓰는 중이거나 HOT_MS 안에 쓰인 기록인지.
const hot = (b, p, now) => writing(p) || now - hotAt(b) < HOT_MS;
// 앱 기록 하나의 재확인 간격 (#385).
function appTtl(b, p, now) {
  if (writing(p)) return APP_TTL_MS;
  const age = now - hotAt(b);
  for (const [within, ttl] of TTL_STEPS) if (age < within) return ttl;
  return APP_CAP_MS;
}

const books = new Map();

// 앱 기록이 이번 실행에서 확인을 마쳤는지. checkedAt 은 지금 서명까지 다 읽었거나 실패로 멈춰 둔 서명을 본 때(settle)이고,
// 캐시에서 막 불러와 아직 확인하지 않았거나 지난 확인이 덜 끝났으면 비어 있다.
const settledNow = (b) => b.checkedAt != null;

// 이번 실행에서 아직 확인(update)하지 않았지만, 캐시에 끝까지 읽은 서명이 있는 장부 (#362). 지난 실행이 끝까지 읽은 값이라
// '집계 중' 으로 치지 않고 그 값을 보인다. 다만 꺼져 있는 동안 바뀌었을 수 있어 확인 전(unverified)으로 알려 월별 보관함에는 접지 않는다.
// 한 번이라도 확인하면(seenSig 가 생김) 서명이 같으면 확인을 마치고, 다르면 다시 읽을 때까지 예전처럼 '집계 중' 이다.
const cachedOnly = (b) => b.seenSig === undefined && b.sig != null;

// 앱 기록의 확인을 마쳤을 때: 지금 서명까지 다 읽었거나 실패로 멈춰 둔 서명이면 TTL 을 시작하고, 아니면(덜 읽음·없음) 다음 갱신에 바로 본다.
// 처음 마친 것을 흩는 폭은 그 기록의 재확인 간격에 비례한다 (settledAt).
function settle(b, p, prev) {
  const now = Date.now();
  b.checkedAt = b.seenSig != null && (b.seenSig === b.sig || b.seenSig === b.failSig) ? settledAt(prev, p, now, appTtl(b, p, now)) : null;
}

// TTL 이 끝난 앱 기록을 다시 확인한다 (#326). 확인(stat·헤더 읽기)도 /mnt/c 에서는 느려서 갱신 한도의 시간(deadline) 안에서만 한다.
// 쓰는 중인(-wal 이 있는) 기록 가운데 오래 확인하지 않은 BUSY_FIRST 개를 먼저 보고(오늘 합계·5분 칸에 바로 잡히게), 그다음은
// 쓰는 중인지와 상관없이 가장 오래 확인하지 않은 것부터 본다. 한도를 넘으면 멈춘다 (다른 장부가 시간을 다 썼어도 적어도 MIN_APP_CHECKS 개는 본다).
// 한도가 없으면(--once·--json·리포트) 모두 본다. 못 본 기록은 checkedAt 이 그대로라 다음 갱신에 앞쪽에 선다 (계속 밀리는 기록이 없다).
// TTL 은 기록마다 쓰는 흔적의 나이로 정한다 (appTtl, #385). 한도가 없으면 나이와 상관없이 APP_TTL_MS 가 지난 것을 모두 보되
// 쓰는 흔적이 없는 기록은 싼 확인으로 본다. 한도가 지난 뒤에도 MIN_APP_CHECKS 까지는 채운다: 쓰는 중이거나 HOT_MS 안에 쓰인
// 기록을 BUSY_FIRST 개까지 먼저 보고(오늘 합계·5분 칸에 바로 잡히게), 남는 몫은 기한이 가장 오래 지난 기록부터 본다.
// 다른 장부가 갱신마다 한도를 다 써도 차가운 기록이 APP_CAP_MS 를 넘겨 계속 밀리지 않게 하고, 쓰는 중인 기록이 많아도 몫을 다 차지하지 않게 한다.
// 이번 실행에서 확인을 마치지 못한 앱 기록이 남아 있으면 쓰는 중인 BUSY_FIRST 개만 다시 확인하고, 남은 시간은 첫 확인(checkApps)에 준다.
// /mnt/c 에 기록이 수천 개면 TTL 재확인이 갱신 시간을 다 써서 첫 확인이 몇 분씩 밀렸다 (#362).
// 확인한 기록의 경로를 돌려준다.
function recheckApps(files, budget) {
  const now = Date.now();
  const deadline = budget?.deadline ?? Infinity;
  const exact = deadline === Infinity;
  const due = files.filter((p) => {
    if (!inApp(p)) return false;
    const b = books.get(p);
    return b.checkedAt != null && now - b.checkedAt >= (exact ? APP_TTL_MS : appTtl(b, p, now));
  });
  due.sort((x, y) => books.get(x).checkedAt - books.get(y).checkedAt || (x < y ? -1 : x > y ? 1 : 0));
  const first = due.filter(writing).slice(0, BUSY_FIRST);
  const picked = new Set(first);
  const waiting = files.some((p) => inApp(p) && books.get(p).checkedAt == null);
  const order = waiting ? first : [...first, ...due.filter((p) => !picked.has(p))];
  const done = new Set();
  const check = (p) => {
    const b = books.get(p);
    const prev = b.checkedAt;
    b.update(budget, !writing(p), takeStat(p));
    settle(b, p, prev);
    done.add(p);
  };
  let i = 0;
  for (; i < order.length && Date.now() < deadline; i++) check(order[i]);
  if (i < order.length && done.size < MIN_APP_CHECKS) {
    // 한도가 지난 뒤의 몫: 쓰는 중이거나 갓 쓴 기록 BUSY_FIRST 개, 그다음 차가운 기록을 기한을 가장 오래 넘긴 것부터,
    // 그래도 남으면 나머지 쓰는 중인 기록. 쓰는 중인 기록은 간격이 짧아 늘 더 오래 넘긴 것으로 보여, 한데 견주면 차가운 기록이 굶는다.
    const rest = order.slice(i);
    const isHot = (p) => hot(books.get(p), p, now);
    const warm = rest.filter(isHot).slice(0, BUSY_FIRST);
    const taken = new Set(warm);
    const over = (p) => now - books.get(p).checkedAt - appTtl(books.get(p), p, now);
    const cold = rest.filter((p) => !isHot(p)).sort((x, y) => over(y) - over(x) || (x < y ? -1 : x > y ? 1 : 0));
    const more = rest.filter((p) => isHot(p) && !taken.has(p));
    for (const p of [...warm, ...cold, ...more]) {
      if (done.size >= MIN_APP_CHECKS) break;
      check(p);
    }
  }
  return done;
}

// 확인(stat·헤더 읽기)이 아직 끝나지 않은(checkedAt 이 없는) 앱 기록을 확인한다. 확인한 기록의 경로를 돌려준다.
// WSL 의 /mnt/c 앱 폴더에 7일 안의 기록이 수천 개 있으면, 이것들을 갱신마다 모두 sigStat 하느라 화면이 20초씩 멈추고 q 도
// 듣지 못했다. 그래서 갱신 한도의 시간(deadline)이 있으면 recheckApps 처럼 마지막으로 시도한 지 오래된 것부터 보고,
// 시간이 지나면 멈춘다 (적어도 MIN_APP_CHECKS 개는 본다). 못 본 기록은 지난 값(크기·합계·5분 칸)을 쓰고 다음 갱신에 앞쪽에 선다.
// 시간 한도가 없으면(--once·--json·리포트) 모두 본다.
// 마지막으로 안 수정 시각(장부의 sigStat, 없으면 목록 값)이 늦은 것부터 본다. 오늘 쓴 기록부터 확인해 오늘 합계가 빨리 맞게 한다 (#362).
// 같으면 오래 시도하지 않은 것부터.
function checkApps(files, checked, budget) {
  const wait = files.filter((p) => inApp(p) && !checked.has(p) && books.get(p).checkedAt == null);
  const known = (p) => books.get(p).mtime ?? appMtimes.get(p)?.mtime ?? 0;
  wait.sort((x, y) => known(y) - known(x) || (books.get(x).triedAt ?? 0) - (books.get(y).triedAt ?? 0) || (x < y ? -1 : x > y ? 1 : 0));
  const deadline = budget?.deadline ?? Infinity;
  const done = new Set();
  for (const p of wait) {
    if (done.size >= MIN_APP_CHECKS && Date.now() >= deadline) break;
    const b = books.get(p);
    const prev = b.checkedAt;
    b.triedAt = ++tries;
    b.update(budget, !writing(p), takeStat(p));
    settle(b, p, prev);
    done.add(p);
  }
  return done;
}
// 앱 기록을 확인한 차례 (checkApps 가 오래 시도하지 않은 것부터 고를 때 쓴다).
let tries = 0;

// 대화마다 날짜별 합계(days)와 5분 칸(slots), 처음 읽기가 덜 끝난 기록의 크기(pending)·전체 크기(size),
// 기록마다 마지막 갱신이 실패했으면 빠졌을 수 있는 첫날(stale, 아니면 null).
// node:sqlite 를 못 쓰는 Node 에서는 비어 있다 (agy 는 프로세스만 보인다).
// now: days 일 범위의 기준 시각 (장부를 부른 쪽의 now). 아래 walSeenAt 같은 내부 기록 시각은 벽시계다.
// split (#462): 실시간 화면의 나눠 읽기. CLI 기록 확인을 시간 한도 안에서만 하고 다음 부름에서 이어 간다.
// 한 바퀴(목록의 CLI 기록을 모두 확인)를 마친 부름에서 out.cliDone 이 참이다. split 이 아니면 늘 참이다 (예전처럼 모두 본다).
export function collectAgyLedger({ budget, days = DAYS, now: at = Date.now(), split = false } = {}) {
  const out = { days: [], slots: [], hours: [], paths: [], stale: [], pending: 0, size: 0, cliDone: true };
  if (!loadSqlite() || !agyRoots().some((r) => existsSync(join(r.dir, 'conversations')))) return out;
  const files = recentFiles(days, agyRoots(), budget, at, split);
  const keep = new Set(files);
  for (const p of books.keys()) if (!keep.has(p)) books.delete(p);
  for (const p of files) if (!books.has(p)) books.set(p, new AgyBook(p));
  // 지금 쓰는 중(-wal 이 보임)인 앱 기록은 그 시각을 남긴다. -wal 이 합쳐져 사라진 뒤에도 HOT_MS 동안 짧은 간격으로 본다 (appTtl).
  const now = Date.now();
  for (const p of files) if (inApp(p) && writing(p)) books.get(p).walSeenAt = now;
  const checked = recheckApps(files, budget);
  // CLI 폴더의 기록은 예전처럼 갱신마다 모두 본다 (읽기 한도에 걸리면 update 가 stat 뒤에 멈춘다).
  if (split) out.cliDone = updateCli(files, checked, budget);
  else for (const p of files) if (!inApp(p) && !checked.has(p)) books.get(p).update(budget);
  // 앱 폴더(/mnt/c 일 수 있음)의 기록은 지금 서명까지 다 읽었거나(sig), 실패로 멈춰 둔 서명(failSig)이면
  // TTL 안에서는 다시 stat·열기를 하지 않고 지난 값을 쓴다. 읽기 한도에 걸려 덜 읽었으면 다음 갱신에 이어 읽는다 (checkApps).
  // TTL 이 끝났어도 이번 갱신의 확인(recheckApps)에 들지 못했으면 지난 값을 쓰고 다음 갱신에 확인한다 (#326).
  // 이미 다 읽은 기록의 확인이 밀린 것이라 읽기 한도 바닥(exhausted)으로 치지 않는다 ('집계 중' 진행 줄이 뜨지 않는다).
  const tried = checkApps(files, checked, budget);
  // 쓰지 않은 목록 stat 은 다음 호출로 넘기지 않는다 (그때는 낡았다).
  listStats = new Map();
  // 목록에 아직 넣지 못한(stat 을 미룬) 앱 기록 이름 수 (#356).
  out.unlisted = listed.unlisted ?? 0;
  // 이번 실행에서 확인을 마치지 못한 앱 기록 수. 목록에 못 넣은 이름과 함께 '집계 중' 진행률에 쓴다 (claude-ledger.mjs).
  out.unsettled = 0;
  for (const p of files) {
    const b = books.get(p);
    if (inApp(p) && !settledNow(b) && cachedOnly(b)) budget.unverified = true;
    else if (inApp(p) && !settledNow(b)) {
      out.unsettled++;
      // 이번 실행에서 아직 확인을 마치지 못한 앱 기록은 지난 값(캐시에서 불러온 값일 수 있다)을 쓴다.
      // aitop 이 꺼져 있는 동안 바뀌었을 수 있으므로 읽기 한도 바닥으로 알려, 낡은 합계를 월별 보관함에 접지 않게 한다 (#356).
      budget.exhausted = true;
    }
    const size = b.lastSize ?? appMtimes.get(p)?.size ?? 0;
    out.size += size;
    if (!b.complete) out.pending += size;
    // 실패한 기록은 빠졌을 수 있는 첫날, 아니면 null.
    out.stale.push(b.stale ? b.staleFrom : null);
    out.days.push(b.days);
    out.paths.push(p);
    out.slots.push(b.slots);
    out.hours.push(b.hours);
  }
  return out;
}

// 나눠 읽기의 CLI 기록 확인 (#462). 이번 바퀴에서 아직 보지 않은 기록을 목록 차례대로 시간 한도까지 (적어도 하나는) 본다.
// 본 기록은 경로로 기억한다: 앱 기록을 미뤘거나 확인 전이면(#356, #362) 부를 때마다 목록 배열을 새로 만들므로,
// 배열 자리로 이어 가면 처음으로 되돌아가 첫 기록만 거듭 보고 바퀴가 끝나지 않는다.
// 기록 하나를 읽다 읽기 한도에 걸리면 다음 부름에서 그 기록부터 다시 본다. 목록의 CLI 기록을 다 봤으면 true (다음 부름은 새 바퀴).
let cliSeen = new Set();
function updateCli(files, checked, budget) {
  const deadline = budget?.deadline ?? Infinity;
  let n = 0;
  for (const p of files) {
    if (inApp(p) || checked.has(p) || cliSeen.has(p)) continue;
    if (n++ > 0 && Date.now() >= deadline) return false;
    const was = budget.exhausted;
    budget.exhausted = false;
    books.get(p).update(budget);
    const hit = budget.exhausted;
    budget.exhausted ||= was;
    if (hit) return false;
    cliSeen.add(p);
  }
  cliSeen = new Set();
  return true;
}

// 테스트용: 기록을 연 횟수.
let opens = 0;
// 앱·CLI 기록의 전체 확인(sigStat) 수와 앱 기록의 싼 확인 수 (#385). 테스트와 AITOP_PROF 가 쓴다.
let fulls = 0;
let quicks = 0;
export const checkCounts = () => ({ full: fulls, quick: quicks });
export const _test = {
  // 다시 켠 것처럼 메모리를 비운다 (캐시는 그대로라 다음 목록이 캐시에서 불러온다).
  reset: () => ((listed = { at: 0, files: [], days: 0 }), (sweep = null), (swept = { at: 0, map: null }), (cliSeen = new Set()), (appMtimes = new Map()), (appWals = new Set()), (listLoaded = new Set()), (listSaved = { at: 0, map: new Map() }), books.clear()),
  opens: () => opens,
  counts: checkCounts,
  // 기록 하나의 장부 (확인 시각 checkedAt 등을 보거나 바꾼다).
  book: (p) => books.get(p),
  // 다음 갱신에 목록을 다시 만들게 한다 (확인 시각은 그대로).
  relist: () => (listed.at = 0),
  // 앱 폴더 기록의 TTL 이 지난 것을 흉내 낸다.
  age: (ms) => {
    listed.at -= ms;
    for (const b of books.values()) if (b.checkedAt != null) b.checkedAt -= ms;
  },
};
