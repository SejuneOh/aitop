// Claude 남은 사용 한도(5시간·7일, 게이트웨이 지출 한도) (#332).
// Claude Code 는 상태줄 명령의 stdin JSON 에만 rate_limits 를 넣고 기록 파일에는 남기지 않는다.
// 그래서 사용자가 settings.json 의 statusLine.command 에 `aitop --statusline` 을 넣으면, 그 입력에서 숫자·시각만 꺼내
// 캐시 루트의 claude-limits*.json 에 저장하고, 실시간 화면·--json·--line 이 그 파일을 읽는다. 네트워크는 쓰지 않는다.
// 설정 폴더(계정)마다 파일을 나누고, 5시간·7일 % 가 바뀐 시각을 표본으로 남긴다 (#387, 한도 도달 예측용).
// 이 모듈은 상태줄이 자주(응답마다) 부르는 가벼운 경로라 paths.mjs·rename.mjs 만 불러온다 (화면 모듈·수집기·i18n 없음).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { appDir } from './paths.mjs';
import { renameSync } from './rename.mjs';

// cache.mjs 의 CACHE_ROOT 와 같은 곳 (summary.json 옆). 버전 폴더 밖이라 aitop 버전이 바뀌어도 그대로 읽힌다.
export const LIMITS_NAME = 'claude-limits.json';
export const LIMITS_FILE = join(appDir('cache', { home: homedir() }), LIMITS_NAME);
// 기본 설정 폴더(~/.claude)가 아닌 계정은 claude-limits-<설정 폴더 경로 sha1 앞 12자>.json. 경로 자체는 어디에도 남기지 않는다.
// 이 이름의 파일은 cache.mjs 가 7일 동안 손대지 않으면 지운다 (MAX_AGE_MS 와 같아 그때는 어차피 보이지 않는다).
const ACCOUNT_NAME = /^claude-limits(?:-[0-9a-f]{12})?\.json$/;
// 표본: 창마다 [시각 ms, pct] 를 pct 가 바뀔 때만 더한다. 넘으면 오래된 것부터 버린다.
export const SAMPLE_MAX = { fiveHour: 120, sevenDay: 240 };
// 초기화 시각이 이보다 크게 바뀌면 새 창으로 보고 그 창 표본을 새로 시작한다 (Claude Code 가 주는 resets_at 의 작은 흔들림은 같은 창).
const WINDOW_SHIFT_MS = 60_000;
// 이보다 오래된 저장값은 보이지 않는다 (7일 창보다 오래됐으면 어느 값도 믿을 수 없다).
export const MAX_AGE_MS = 7 * 86_400_000;
// 시계가 조금 어긋난 것은 봐준다. 이보다 미래 시각이면 잘못된 파일로 본다.
const SKEW_MS = 5_000;
// 같은 값이면 이 간격보다 자주 다시 쓰지 않는다 (상태줄은 응답마다 불린다). 마지막 갱신 시각이 이만큼 늦을 수 있다.
export const REWRITE_MS = 30_000;
// 5시간·7일 한도는 0~100 이다 (문서). 지출 한도(spend_limit)는 한도를 넘으면 100 을 넘을 수 있어 상한을 넉넉히 둔다.
const PCT_MAX = { fiveHour: 100, sevenDay: 100, spend: 1000 };
// resets_at 은 초 단위 epoch. 2001~2286년 밖이면 단위가 틀렸거나 깨진 값으로 본다.
const SEC_MIN = 1e9;
const SEC_MAX = 1e10;
// 창마다 resets_at 이 지금보다 이만큼 넘게 먼 미래면 버린다 (5시간 창은 6시간, 7일 창은 8일). 지출 한도는 기간(일·주·달)이 달라 SEC_MAX 만 본다.
const AHEAD_MS = { fiveHour: 6 * 3600_000, sevenDay: 8 * 86_400_000, spend: Infinity };
// 화면·--line 에서 주의색·경고색을 쓰는 기준 (예산 색 규칙과 같은 단계 이름).
export const CAUTION_PCT = 80;
export const WARN_PCT = 95;

const KEYS = [
  ['fiveHour', 'five_hour'],
  ['sevenDay', 'seven_day'],
  ['spend', 'spend_limit'],
];

// 창 하나: used_percentage(숫자, 0~max)와 resets_at(초 epoch)이 둘 다 맞아야 { pct, resetsAt(ms) }. 아니면 null.
// 문자열 숫자·음수·상한 넘는 값·NaN 은 받지 않는다.
function windowOf(w, max, maxAt = Infinity) {
  if (!w || typeof w !== 'object') return null;
  const pct = w.used_percentage;
  const sec = w.resets_at;
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > max) return null;
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < SEC_MIN || sec > SEC_MAX) return null;
  if (sec * 1000 > maxAt) return null;
  return { pct: Math.round(pct * 10) / 10, resetsAt: Math.round(sec * 1000) };
}

// 상태줄 입력(JSON 객체)에서 한도만 꺼낸다. 맞는 창이 하나도 없으면 null. now 는 초기화 시각 상한(AHEAD_MS)의 기준.
// 모델명·경로·세션 id·비용 같은 다른 필드는 담지 않는다 (계정 구분은 accountKeyOf 가 따로 한다). 지출 한도의 used_usd·limit_usd·period 도 담지 않는다.
export function parseLimits(input, now = Date.now()) {
  const r = input && typeof input === 'object' ? input.rate_limits : null;
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const [key, src] of KEYS) {
    const w = windowOf(r[src], PCT_MAX[key], now + AHEAD_MS[key]);
    if (w) out[key] = w;
  }
  return Object.keys(out).length ? out : null;
}

// 파일에서 읽은 창 하나를 다시 검사한다 (손으로 고친 파일·다른 버전이 쓴 파일).
function storedWindow(w, max) {
  if (!w || typeof w !== 'object') return null;
  if (typeof w.pct !== 'number' || !Number.isFinite(w.pct) || w.pct < 0 || w.pct > max) return null;
  if (typeof w.resetsAt !== 'number' || !Number.isFinite(w.resetsAt) || w.resetsAt < SEC_MIN * 1000 || w.resetsAt > SEC_MAX * 1000) return null;
  return { pct: w.pct, resetsAt: w.resetsAt };
}

// 파일에서 읽은 창 하나의 표본 { resetsAt, seenAt, points: [[ms, pct], ...] } 를 다시 검사한다. 맞지 않으면 null.
// points 는 [ms, pct] 꼴, pct 범위, 시각 오름차순(앞보다 늦지 않으면 뺀다), 파일 at + SKEW_MS 넘는 미래 시각을 걸러내고,
// 상한을 넘으면 뒤쪽만 남긴다. 남는 점이 없으면 null.
function storedSamples(w, key, at) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
  const { resetsAt, seenAt } = w;
  if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt) || resetsAt < SEC_MIN * 1000 || resetsAt > SEC_MAX * 1000) return null;
  if (typeof seenAt !== 'number' || !Number.isFinite(seenAt) || seenAt < SEC_MIN * 1000 || seenAt > at + SKEW_MS) return null;
  if (!Array.isArray(w.points)) return null;
  const points = [];
  for (const x of w.points) {
    if (!Array.isArray(x) || x.length !== 2) continue;
    const [t, pct] = x;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < SEC_MIN * 1000 || t > at + SKEW_MS) continue;
    if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > PCT_MAX[key]) continue;
    if (points.length && t <= points.at(-1)[0]) continue;
    points.push([t, pct]);
  }
  return points.length ? { resetsAt, seenAt, points: points.slice(-SAMPLE_MAX[key]) } : null;
}

// 파일 하나를 읽는다 (만료 검사 없음). 없거나 깨졌으면 null. 표본이 있으면 samples 에 담는다 (화면·--json 은 쓰지 않는다).
// 표본은 윗단 창 값과 따로 둔다: 이번 입력에 없던 창도 초기화 전이면 표본만 남아 있을 수 있다.
function loadFile(file) {
  let s;
  try {
    s = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!s || typeof s !== 'object' || typeof s.at !== 'number' || !Number.isFinite(s.at) || s.at <= 0) return null;
  const out = { at: s.at };
  for (const [key] of KEYS) {
    const w = storedWindow(s[key], PCT_MAX[key]);
    if (w) out[key] = w;
  }
  const samples = {};
  for (const key of Object.keys(SAMPLE_MAX)) {
    const w = s.samples && typeof s.samples === 'object' ? storedSamples(s.samples[key], key, s.at) : null;
    if (w) samples[key] = w;
  }
  if (Object.keys(samples).length) out.samples = samples;
  return out;
}

// 캐시 루트의 계정별 한도 파일 경로들 (예전 claude-limits.json 포함). 임시 파일(.tmp)·다른 이름은 넣지 않는다.
export function limitsFiles(dir = dirname(LIMITS_FILE)) {
  try {
    return readdirSync(dir)
      .filter((n) => ACCOUNT_NAME.test(n))
      .sort()
      .map((n) => join(dir, n));
  } catch {
    return [];
  }
}

// 저장값을 읽는다 (만료 검사 없음). file 을 주면 그 파일만, 안 주면 캐시 루트의 계정별 파일 중 at 이 가장 최근인 것.
// 여러 파일 중에서 고를 때는 now + SKEW_MS 보다 미래 시각인 파일(시계가 뒤로 가기 전에 쓴 것)은 고르지 않는다.
// 없거나 깨졌으면 null. --doctor 의 '마지막 갱신' 은 이 값의 at 이다.
export function loadLimits({ file, dir, now = Date.now() } = {}) {
  if (file) return loadFile(file);
  return newestOf(limitsFiles(dir), now).best?.rec ?? null;
}

// 읽을 수 있는 파일 수 count, 그중 at 이 가장 최근인 것 any, 먼 미래 시각을 뺀 것 중 가장 최근인 것 best ({ file, rec } 또는 null).
// 먼 미래 시각 파일은 best 로 고르지 않는다 (다른 계정의 유효한 값을 가리지 않게).
function newestOf(files, now) {
  let best = null;
  let any = null;
  let count = 0;
  for (const f of files) {
    const rec = loadFile(f);
    if (!rec) continue;
    count++;
    if (!any || rec.at > any.rec.at) any = { file: f, rec };
    if (rec.at - now > SKEW_MS) continue;
    if (!best || rec.at > best.rec.at) best = { file: f, rec };
  }
  return { best, any, count };
}

// 상태줄 입력의 transcript_path(<설정 폴더>/projects/<폴더 이름>/<세션 id>.jsonl)에서 설정 폴더를 꺼낸다. 꼴이 다르면 null.
// 물려받은 CLAUDE_CONFIG_DIR 은 보지 않는다 (aitop 을 실행한 셸의 값이 상태줄을 부른 Claude Code 와 다를 수 있다).
export function configDirOf(input) {
  const p = input && typeof input === 'object' ? input.transcript_path : null;
  if (typeof p !== 'string') return null;
  const m = /^(.*[^\\/])[\\/]+projects[\\/]+[^\\/]+[\\/]+[^\\/]+\.jsonl$/.exec(p);
  return m ? m[1] : null;
}

// Windows 는 대소문자·구분자를 가리지 않는다.
const normDir = (d, plat) => (plat === 'win32' ? d.replace(/\//g, '\\').toLowerCase() : d).replace(/[\\/]+$/, '');

// 계정 키: 설정 폴더 경로의 sha1 앞 12자. 설정 폴더를 알 수 없으면 null.
export function accountKeyOf(input, { plat = process.platform } = {}) {
  const dir = configDirOf(input);
  return dir ? createHash('sha1').update(normDir(dir, plat)).digest('hex').slice(0, 12) : null;
}

// 이 상태줄 입력의 한도를 저장할 파일. 설정 폴더를 모르거나 기본 ~/.claude 이면 예전 이름(claude-limits.json) 그대로.
export function limitsFileFor(input, { home = homedir(), plat = process.platform, file = LIMITS_FILE } = {}) {
  const dir = configDirOf(input);
  if (!dir || normDir(dir, plat) === normDir(join(home, '.claude'), plat)) return file;
  return join(dirname(file), `claude-limits-${accountKeyOf(input, { plat })}.json`);
}

// 보여도 되는 값만 남긴다: 저장한 지 7일이 넘었거나 미래 시각이면 null, 초기화 시각이 지난 창은 뺀다. 남는 창이 없으면 null.
export function freshLimits(rec, now = Date.now()) {
  if (!rec || !Number.isFinite(rec.at)) return null;
  if (now - rec.at > MAX_AGE_MS || rec.at - now > SKEW_MS) return null;
  const out = { at: rec.at };
  for (const [key] of KEYS) if (rec[key] && rec[key].resetsAt > now) out[key] = rec[key];
  return Object.keys(out).length > 1 ? out : null;
}

const sameWindows = (a, b) => KEYS.every(([k]) => (a?.[k]?.pct ?? null) === (b?.[k]?.pct ?? null) && (a?.[k]?.resetsAt ?? null) === (b?.[k]?.resetsAt ?? null));

// 창마다 다음 표본 { resetsAt, seenAt, points }. limits 는 이번 입력의 창 값.
// - 이번 입력에 있는 창: 초기화 시각이 WINDOW_SHIFT_MS 넘게 바뀌었으면(새 창) 지난 점을 버리고 새로 시작한다.
//   pct(0.1 단위)가 마지막 점과 같으면 더하지 않는다. resetsAt 은 이번 값, seenAt(그 창을 마지막으로 본 시각)은 now.
// - 이번 입력에 없는 창: 초기화 전이면 지난 표본(seenAt 포함)을 그대로 두고, 지났으면 버린다. 윗단 표시 값은 채우지 않는다.
// now 보다 미래 시각 점(시계가 뒤로 감)은 버린다.
export function nextSamples(prev, limits, now) {
  const out = {};
  for (const key of Object.keys(SAMPLE_MAX)) {
    const cur = limits[key];
    const old = prev?.samples?.[key];
    const past = old ? old.points.filter((x) => x[0] <= now) : [];
    if (!cur) {
      if (old && old.resetsAt > now && past.length) out[key] = { resetsAt: old.resetsAt, seenAt: Math.min(old.seenAt, now), points: past };
      continue;
    }
    let points = old && Math.abs(old.resetsAt - cur.resetsAt) <= WINDOW_SHIFT_MS ? past : [];
    const pct = Math.round(cur.pct * 10) / 10;
    if (points.at(-1)?.[1] !== pct) points = [...points, [now, pct]];
    out[key] = { resetsAt: cur.resetsAt, seenAt: now, points: points.slice(-SAMPLE_MAX[key]) };
  }
  return out;
}

// 원자적으로 저장한다: pid 별 임시 파일에 쓰고 rename (여러 Claude 세션의 상태줄이 함께 써도 섞이지 않고 마지막 쪽이 남는다).
// 같은 계정의 상태줄 여럿이 읽고 고쳐 쓰는 사이에 표본 하나를 잃을 수 있다 (잠금은 두지 않는다).
// 값이 지난번과 같고 REWRITE_MS 안이면 쓰지 않는다. 파일이 SKEW_MS 안쪽 미래 시각이면(다른 상태줄이 방금 씀) 쓰지 않고,
// 그보다 먼 미래면(시계가 뒤로 감) 믿지 않고 덮어쓴다 (0.45 와 같다). 쓴 경우 true.
// 윗단 창 값은 이번 입력에 있는 것만 쓴다. 이번 입력에 없는 5시간·7일 창은 초기화 전이면 표본만 남긴다 (nextSamples).
// 파일 형식: { v: 2, at, fiveHour, sevenDay, spend, samples: { fiveHour: { resetsAt, seenAt, points: [[ms, pct], ...] }, sevenDay } }.
// 0.45 는 v·samples 를 모르고 넘긴다.
export function saveLimits(limits, { file = LIMITS_FILE, now = Date.now() } = {}) {
  if (!limits) return false;
  const prev = loadFile(file);
  if (prev && prev.at > now) {
    if (prev.at - now <= SKEW_MS) return false;
  } else if (prev && sameWindows(prev, limits) && now - prev.at < REWRITE_MS) return false;
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(tmp, JSON.stringify({ v: 2, at: now, ...limits, samples: nextSamples(prev, limits, now) }), { mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {}
    return false;
  }
}

// 남은 시간을 짧게: 2h10m, 45m, 3d4h.
export function fmtLeft(ms) {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60)}h`;
}

export const pctText = (p) => `${Math.round(p)}%`;
// 'caution' | 'warn' | 'ok'. 예산 단계와 같은 이름이라 BUDGET_COLOR 를 그대로 쓴다.
export const pctLevel = (p) => (p >= WARN_PCT ? 'warn' : p >= CAUTION_PCT ? 'caution' : 'ok');

// --statusline 기본 줄 (사용자 상태줄 명령이 없을 때). ASCII 만 쓴다: 5h 23% (2h10m) | 7d 41% | spend 63%
// 값이 하나도 없으면 빈 글.
export function statusText(limits, now = Date.now()) {
  if (!limits) return '';
  const parts = [];
  if (limits.fiveHour) parts.push(`5h ${pctText(limits.fiveHour.pct)} (${fmtLeft(limits.fiveHour.resetsAt - now)})`);
  if (limits.sevenDay) parts.push(`7d ${pctText(limits.sevenDay.pct)}`);
  if (limits.spend) parts.push(`spend ${pctText(limits.spend.pct)}`);
  return parts.join(' | ');
}

// --doctor 용 점검: 상태줄이 한 번이라도 저장했는지와 마지막 갱신 시각(ISO), 아직 유효한 값, 계정 파일 수.
// file 을 안 주면 가장 최근 계정 파일을 본다. 파일을 읽기만 한다 (사용자 Claude Code 설정은 열지 않는다).
export function limitsCheck({ file, dir, now = Date.now() } = {}) {
  const { best, any, count } = newestOf(file ? [file] : limitsFiles(dir), now);
  // 먼 미래 시각 파일만 있어도 상태줄이 저장한 적은 있으니 연결로 본다 (값은 freshLimits 가 숨긴다).
  const pick = best ?? any;
  const rec = pick?.rec ?? null;
  const f = freshLimits(best?.rec ?? null, now);
  const pct = (w) => (w ? w.pct : null);
  return { connected: Boolean(rec), at: rec ? new Date(rec.at).toISOString() : null, file: pick?.file ?? file ?? join(dir ?? dirname(LIMITS_FILE), LIMITS_NAME), accounts: count, fiveHour: pct(f?.fiveHour), sevenDay: pct(f?.sevenDay) };
}
