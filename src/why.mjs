// 상세 패널의 '왜' 한 줄 (#419): 지금 상태가 언제부터인지와 그렇게 본 근거. 상태 줄이 이미 말한 것(도구 이름, 대기 사유)은 다시 쓰지 않는다.
// 수집 단계가 이미 적은 값(status, phase, statusGuessed, waitSince, toolStartedAt, updatedAt, waitDetail)만 읽고, 그릴 때 계산한다.
// 시각은 모두 기록에서 온 값이라 aitop 을 다시 켜도 '언제부터' 가 aitop 시작 시각으로 바뀌지 않는다.
import { t as tr } from './i18n.mjs';
import { sinceOf } from './summary.mjs';

// 대기 시작을 정확히 적는 곳. 그 밖의 도구는 대화 기록 시각이다.
const EVIDENCE = { claude: 'why.statusFile', cowork: 'why.permissionLog' };
// 따옴표 안 요청 글 최대 길이 (화면 폭이 넉넉해도 한 줄로 끝나게).
const QUOTE_MAX = 60;

// 세션의 대기 시작 시각. 출처가 적은 waitSince 면 정확값, 없으면 updatedAt 을 근삿값으로.
function waitStart(s) {
  if (Number.isFinite(s.waitSince)) return { since: s.waitSince, approx: false };
  // waitSince 가 null(모름)이면 sinceOf 도 null 이므로 updatedAt 만 넘긴다.
  const t = sinceOf({ updatedAt: s.updatedAt });
  return t == null ? null : { since: t, approx: true };
}

// { key, vars, since, approx, parts, quote } 또는 null. parts 는 근거 문구 키 목록, quote 는 --show-requests 일 때만.
// now 는 지금 쓰지 않지만 설계 모양(whyOf(s, now, opts))을 맞춰 둔다.
export function whyOf(s, now, { showRequests = false } = {}) {
  if (!s?.live) return null;
  const kind = s.phase?.kind;
  if (s.statusGuessed) return { key: 'why.guessed', vars: null, since: null, approx: false, parts: [] };
  if (s.status === 'waiting') {
    const w = waitStart(s);
    const parts = w && !w.approx ? [EVIDENCE[s.tool] ?? 'why.record'] : [];
    const line = String(s.waitDetail ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
    const quote = showRequests && line ? line : null;
    return w || quote ? { key: null, vars: null, since: w?.since ?? null, approx: Boolean(w?.approx), parts, quote } : null;
  }
  if (kind === 'stopped') {
    const w = waitStart(s);
    return { key: 'why.stopped', vars: null, since: w?.since ?? null, approx: Boolean(w?.approx), parts: [] };
  }
  if (s.status === 'busy' && kind === 'tool' && Number.isFinite(s.toolStartedAt)) return { key: null, vars: null, since: s.toolStartedAt, approx: false, parts: [] };
  // 첫 입력 대기(Codex 프로세스만 보인 세션)는 기록이 없어 시각이 aitop 이 본 때라 뺀다.
  if (s.status === 'idle' && s.phase?.msg !== 'firstInput') {
    const w = waitStart(s);
    return w ? { key: null, vars: null, since: w.since, approx: w.approx, parts: [] } : null;
  }
  return null;
}

// 경과 시간: 3초, 3분, 2시간, 4일 (단위 하나, 넘긴 단위는 버린다).
export function durText(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return tr('why.sec', { n: s });
  if (s < 3600) return tr('why.min', { n: Math.floor(s / 60) });
  if (s < 86400) return tr('why.hour', { n: Math.floor(s / 3600) });
  return tr('why.day', { n: Math.floor(s / 86400) });
}

// '3분째 · 상태 파일 기준 · "npm test"'. 쓸 것이 없으면 ''.
export function whyText(s, now, opts) {
  const w = whyOf(s, now, opts);
  if (!w) return '';
  const out = [];
  if (w.key) out.push(tr(w.key));
  if (w.since != null) out.push(tr(w.approx ? 'why.forAbout' : 'why.for', { d: durText(now - w.since) }));
  for (const k of w.parts) out.push(tr(k));
  if (w.quote) out.push(`"${w.quote.length > QUOTE_MAX ? w.quote.slice(0, QUOTE_MAX - 1) + '…' : w.quote}"`);
  return out.join(' · ');
}
