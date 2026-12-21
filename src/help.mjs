// 키 안내의 한 곳: 화면 안 도움말(ui/chrome.mjs 의 help)과 aitop --help 의 키 줄이 이 표에서 만들어진다.
// 화면 모듈을 불러오지 않는다 (bin 이 색·테마를 정하기 전에 불러도 되게).
// 화면 이름, 키 설명, 키 짧은 이름은 i18n.mjs 표에 있다. 표(VIEWS)에는 ko 값을 두고, 화면 안 도움말과 --help 는 지금 언어로 바꾼다.
import { STRINGS, getLang, t } from './i18n.mjs';
import { fmtAgo } from './text.mjs';
import { routeOf, top } from './ui/route.mjs';

const ko = (key) => STRINGS.ko[key];

// 화면별 키. [키, 설명, 짧은 이름, --help 에 쓸 키(없으면 첫 글자 묶음), 설명 id]
// 설명·짧은 이름은 ko 값으로 둔다 (KEY_ID 가 ko 짧은 이름으로 키를 찾는다). 화면에서는 viewText 가 지금 언어로 바꾼다.
const k = (id, key, short, cli) => [key, ko(`hk.${id}`), ko(`key.${short}`), cli, id];

export const VIEWS = {
  table: {
    name: 'table',
    title: ko('view.table'),
    keys: [
      k('table.search', '/', 'search'),
      k('table.select', '↑↓ j k', 'select', '↑↓/jk'),
      k('table.enter', 'Enter l', 'into'),
      k('table.page', 'PgUp PgDn', 'page', 'PgUp/PgDn'),
      k('table.ends', 'Home End', 'ends', 'Home/End'),
      k('table.next', 'n', 'next'),
      k('table.sort', 's', 'sort'),
      k('table.group', 'g', 'group'),
      k('table.costMode', 'c', 'costMode'),
      k('table.notify', 'a', 'notify'),
      k('table.pin', 'p', 'pin'),
      k('table.where', 'o', 'where'),
      k('table.files', 'f', 'files'),
      k('table.detail', 'd', 'panel'),
      k('table.period', 'r', 'period'),
      k('table.monitor', 'm', 'monitor'),
      k('table.ended', 'e', 'ended'),
      k('table.back', 'Esc h', 'clearSearch'),
    ],
  },
  detail: {
    name: 'detail',
    title: ko('view.detail'),
    keys: [
      k('detail.switch', '↑↓ j k', 'switchSession', '↑↓/jk'),
      k('detail.page', 'PgUp PgDn', 'page', 'PgUp/PgDn'),
      k('detail.ends', 'Home End', 'ends', 'Home/End'),
      k('detail.enter', 'Enter l', 'list'),
      k('detail.swap', '[ ]', 'section', '[ ]'),
      k('detail.files', 'f', 'files'),
      k('detail.artifacts', 'v', 'artifacts'),
      k('detail.copy', 'y', 'copy'),
      k('detail.where', 'o', 'where'),
      k('detail.pin', 'p', 'pin'),
      k('detail.close', 'd', 'close'),
      k('detail.back', 'Esc h', 'back'),
    ],
  },
  files: {
    name: 'files',
    title: ko('view.files'),
    keys: [
      k('files.pick', '↑↓ j k', 'pick', '↑↓/jk'),
      k('files.page', 'PgUp PgDn', 'page', 'PgUp/PgDn'),
      k('files.ends', 'Home End', 'ends', 'Home/End'),
      k('files.tabs', '←→', 'promptTab'),
      k('files.diff', 'Enter l', 'diff'),
      k('files.swap', '[ ]', 'artifacts', '[ ]'),
      k('files.back', 'Esc h', 'back'),
      k('files.exit', 'f', 'toTable'),
    ],
  },
  diff: {
    name: 'diff',
    title: ko('view.diff'),
    keys: [
      k('diff.scroll', '↑↓ j k', 'scroll', '↑↓/jk'),
      k('diff.page', 'space PgDn PgUp', 'page', 'space'),
      k('diff.ends', 'Home End', 'ends', 'Home/End'),
      k('diff.prevNext', '[ ]', 'prevNext', '[ ]'),
      k('diff.back', 'Esc h', 'back'),
    ],
  },
  artifacts: {
    name: 'artifacts',
    title: ko('view.artifacts'),
    keys: [
      k('artifacts.pick', '↑↓ j k', 'pick', '↑↓/jk'),
      k('artifacts.page', 'PgUp PgDn', 'page', 'PgUp/PgDn'),
      k('artifacts.ends', 'Home End', 'ends', 'Home/End'),
      k('artifacts.open', 'Enter l', 'source'),
      k('artifacts.swap', '[ ]', 'files', '[ ]'),
      k('artifacts.back', 'Esc h', 'back'),
      k('artifacts.exit', 'v', 'toTable'),
    ],
  },
  artifact: {
    name: 'artifact',
    title: ko('view.artifact'),
    keys: [
      k('artifact.scroll', '↑↓ j k', 'scroll', '↑↓/jk'),
      k('artifact.page', 'space PgDn PgUp', 'page', 'space'),
      k('artifact.ends', 'Home End', 'ends', 'Home/End'),
      k('artifact.prevNext', '[ ]', 'prevNextArt', '[ ]'),
      k('artifact.back', 'Esc h', 'back'),
    ],
  },
  filtered: {
    name: 'filtered',
    title: ko('view.filtered'),
    keys: [
      k('filtered.select', '↑↓ j k', 'select', '↑↓/jk'),
      k('filtered.clear', 'Esc', 'clearSearch'),
      k('filtered.new', '/', 'newSearch'),
    ],
  },
  // 기간 보기(#392)는 도움말과 같은 모달이다. 깊이 0~2 에서 r 로 열고 r·Esc 로 닫는다.
  period: {
    name: 'period',
    title: ko('view.period'),
    keys: [
      k('period.close', 'r Esc', 'close', 'r/Esc'),
      k('period.scroll', '↑↓ j k', 'scroll', '↑↓/jk'),
      k('period.page', 'PgUp PgDn', 'page', 'PgUp/PgDn'),
      k('period.ends', 'Home End', 'ends', 'Home/End'),
    ],
  },
  // 모니터(#441)는 표·상세·목록 위에 덮이는 전체 화면이다. m 으로 열고 m·Esc 로 닫는다.
  monitor: {
    name: 'monitor',
    title: ko('view.monitor'),
    keys: [
      k('monitor.close', 'm Esc', 'close', 'm/Esc'),
      k('monitor.select', '↑↓ j k', 'select', '↑↓/jk'),
      k('monitor.enter', 'Enter l', 'detail'),
    ],
  },
  // 메뉴 탭(#489): 실시간 화면의 머리줄 아래 탭 줄. 세션 탭의 어느 깊이에서나, 탭 2~5 에서 듣는다. 모니터·기간 보기 위에서는 그것을 닫고 탭을 옮긴다. 검색 입력 중에는 듣지 않는다.
  // 탭 2~5 에서 옛 단일 키는 표와 같은 뜻으로 듣는다 (/ s g d p f v 는 세션 탭으로 옮겨서).
  tabs: {
    name: 'tabs',
    title: ko('view.tabs'),
    keys: [
      k('tabs.next', 'Tab Shift-Tab', 'tabs', 'Tab/Shift-Tab'),
      k('tabs.jump', '1-5', 'tabJump', '1-5'),
      k('tabs.pick', '↑↓ j k', 'select', '↑↓/jk'),
      k('tabs.enter', 'Enter l', 'detail'),
      k('tabs.back', 'Esc h', 'clearSearch'),
    ],
  },
  // 검색어를 입력하는 동안은 ? 도 검색어로 들어가므로 도움말에서는 '다른 화면' 과 --help 에만 나온다.
  search: {
    name: 'search',
    title: ko('view.search'),
    keys: [
      k('search.type', ko('key.letters'), 'type', ko('key.letters')),
      k('search.erase', 'Backspace', 'erase'),
      k('search.apply', 'Enter', 'apply'),
      k('search.cancel', 'Esc', 'cancel'),
    ],
  },
};

// 어느 화면에서나 듣는 키. 화면마다 되풀이하지 않고 도움말에서는 지금 화면 키 바로 아래 한 번만 보인다.
export const COMMON = {
  name: 'common',
  title: ko('view.common'),
  keys: [
    k('common.help', '?', 'help'),
    k('common.theme', 't', 'theme'),
    k('common.quit', 'q Ctrl-C', 'quit'),
  ],
};

// 표 키 줄의 칩 (#375). 배열 순서가 보이는 자리, prio 는 폭이 모자랄 때 빠지는 순서다 (큰 숫자부터, 0 은 늘 남김).
// 1 은 short 라벨로 줄인 뒤에야 빠진다. label 은 i18n 키, word 는 --help 요약·첫 실행 토스트에 쓰는 짧은 이름(key.*).
// 언제 보일지(고른 세션, 상세 열림 등)는 화면(ui/chrome.mjs)이 정한다.
export const BAR = [
  { id: 'search', key: '/', label: 'key.search', word: 'key.search', prio: 2 },
  { id: 'select', key: '↑↓', label: 'key.select', word: 'key.select', prio: 5 },
  { id: 'enter', key: '⏎', label: 'key.detail', word: 'key.detail', prio: 0 },
  { id: 'next', key: 'n', label: 'foot.next', word: 'key.next', prio: 3 },
  { id: 'files', key: 'f', label: 'foot.files', word: 'key.files', prio: 4 },
  { id: 'artifacts', key: 'v', label: 'foot.artifacts', word: 'key.artifacts', prio: 6 },
  { id: 'sort', key: 's', label: 'foot.sort', word: 'key.sort', prio: 1 },
  { id: 'group', key: 'g', label: 'foot.group', word: 'key.group', prio: 1 },
  { id: 'panel', key: 'd', label: 'foot.showDetail', word: 'key.panel', prio: 1 },
  // 기간 보기 r (#392): 자리는 d 다음이지만 어느 칩보다 먼저 빠진다 (prio 13). 남는 자리가 있을 때만 보여 0.47 의 칩과 ⊘ 는 그대로다.
  { id: 'period', key: 'r', label: 'foot.period', word: 'key.period', prio: 13 },
  { id: 'pin', key: 'p', label: 'key.pin', word: 'key.pin', prio: 7 },
  { id: 'ended', key: 'e', label: 'foot.showEnded', word: 'key.ended', prio: 8 },
  { id: 'cost', key: 'c', label: 'foot.costMode', word: 'key.costMode', prio: 9 },
  { id: 'copy', key: 'y', label: 'key.copy', word: 'key.copy', prio: 10 },
  { id: 'notify', key: 'a', label: 'foot.notify', word: 'key.notify', prio: 11 },
  { id: 'theme', key: 't', label: 'foot.theme', word: 'key.theme', prio: 12 },
  // 모니터 m (#441): 어느 칩보다 먼저 빠진다 (prio 14). 실시간 화면에서만 보이고, 빠져도 ? 목록에 남는다.
  { id: 'monitor', key: 'm', label: 'foot.monitor', word: 'key.monitor', prio: 14 },
  // 메뉴 탭 이동 Tab (#489): 실시간 화면에서만 보인다. 탭 줄이 늘 보이므로 고정(p) 다음에 빠진다.
  { id: 'tabs', key: 'Tab', label: 'key.tabs', word: 'key.tabs', prio: 7.5 },
  { id: 'help', key: '?', label: 'foot.help', word: 'key.help', prio: 0 },
  { id: 'quit', key: 'q', label: 'key.quit', word: 'key.quit', prio: 0 },
];
export const BAR_BY_ID = Object.fromEntries(BAR.map((c) => [c.id, c]));

const briefOf = (ids, lang) => ids.map((id) => `${BAR_BY_ID[id].key} ${t(BAR_BY_ID[id].word, null, { lang })}`).join(' · ');
// aitop --help 요약의 키 줄: 표 키 줄에서 늘 남기는 칩(우선순위 0~2)만, 키 줄과 같은 순서로.
export const keysBrief = (lang = getLang()) => briefOf(BAR.filter((c) => c.prio <= 2).map((c) => c.id), lang);
// 첫 실행 토스트의 키 (#375): 들어가기, 다음 볼 세션, 키 목록. 최소 배치는 상세를 열 수 없어 enter: false 로 ⏎ 를 뺀다.
export const firstRunKeys = (lang = getLang(), { enter = true } = {}) => briefOf([...(enter ? ['enter'] : []), 'next', 'help'], lang);

// 화면 안 도움말의 옵션 묶음. 자세한 설명은 aitop --help. [옵션(값을 받는 옵션은 i18n 키), 설명 i18n 키]
const OPTION_IDS = [
  ['hopt.notifyOpt', 'hopt.notify'],
  ['hopt.onWaiting', 'hopt.onWaitingText'],
  ['hopt.budgetDay', 'hopt.budgetDayText'],
  ['--show-requests', 'hopt.showRequests'],
  ['--color-blind', 'hopt.colorBlind'],
  ['--debug', 'hopt.debug'],
  ['--line[=tmux]', 'hopt.line'],
  ['--statusline', 'hopt.statusline'],
  ['--print-config', 'hopt.printConfig'],
  ['AITOP_AMBIGUOUS=wide', 'hopt.ambiguous'],
];

// 지금 언어의 옵션 묶음 [[옵션, 설명], ...]. OPTIONS 는 ko 값이다.
export const options = (lang = getLang()) => OPTION_IDS.map(([o, d]) => [o.startsWith('hopt.') ? t(o, null, { lang }) : o, t(d, null, { lang })]);
export const OPTIONS = options('ko');

// 지금 보는 화면: 상세·파일 목록·diff·아티팩트 목록·원본에 들어가 있으면 그 화면, 아니면 세션 표. 검색어는 표에 붙는 것이라 helpSections 가 따로 본다.
// 도움말 아래에 있는 경로(#453)로 정한다. 기간 보기·모니터는 어느 깊이 위에나 덮이므로 포커스보다 위에 있다.
export function helpContext(view) {
  const name = top(routeOf({ ...view, help: false })).name;
  // 메뉴 탭 2~5(#489, 경로 section)는 탭 키 목록을 보인다.
  return name === 'dashboard' ? 'table' : name === 'section' ? 'tabs' : name;
}

const cliKey = ([k, , , cli]) => cli ?? k.split(' ')[0];
// 한국어 짧은 이름 → i18n 키 (key.*). 다른 언어에서 같은 키의 문구를 찾는다.
const KEY_ID = new Map(Object.entries(STRINGS.ko).filter(([k]) => k.startsWith('key.')).map(([k, v]) => [v, k]));
// 한국어 문구면 lang 의 문구로, 아니면(/, Esc 같은 키 이름) 그대로.
const word = (s, lang) => (lang !== 'ko' && KEY_ID.has(s) ? t(KEY_ID.get(s), null, { lang }) : s);
// 한 화면의 키를 한 줄로: '/ 검색 · ↑↓/jk 선택 · ...'
// 'common' 은 어디서나 쓰는 키. 없는 화면 이름은 예전처럼 오류로 드러낸다. lang 을 주지 않으면 지금 언어다.
export const keysLine = (name, lang = getLang()) => (name === 'common' ? COMMON : VIEWS[name]).keys.map((e) => `${word(cliKey(e), lang)} ${word(e[2], lang)}`).join(' · ');

// 화면 하나(VIEWS 의 값 또는 COMMON)의 제목과 키 [[키, 설명], ...] 를 지금 언어로. 검색 화면의 '글자' 같은 키 이름도 바꾼다.
export function viewText(v, lang = getLang()) {
  return { title: t(`view.${v.name}`, null, { lang }), keys: v.keys.map((e) => [word(e[0], lang), t(`hk.${e[4]}`, null, { lang })]) };
}

// aitop --help 끝의 키 안내. 지금 언어(bin 이 정한다)로 쓴다.
export function keysText(lang = getLang()) {
  const title = (n) => t(`view.${n}`, null, { lang });
  return [`${t('help.keys', null, { lang })}: ${keysLine('table', lang)} · ${keysLine('common', lang)}`, ...['tabs', 'detail', 'files', 'diff', 'artifacts', 'artifact', 'period', 'monitor', 'filtered', 'search'].map((n) => `  ${title(n)}: ${keysLine(n, lang)}`)].join('\n');
}

// aitop --help all · --help 의 짜임 (#386). 묶음마다 블록(i18n 키)을 줄바꿈으로 잇고, 묶음 사이는 빈 줄 하나.
// 옵션마다 어느 블록이 설명하는지는 cli/options.mjs 표의 help·summary 에 있다.
export const HELP_ALL = [
  ['hall.head', 'hall.once', 'hall.all', 'hall.line', 'hall.statusline', 'hall.json', 'hall.remote', 'hall.report', 'hall.doctor', 'hall.bell', 'hall.notify', 'hall.onWaiting', 'hall.skipFocused', 'hall.showRequests', 'hall.budgetDay', 'hall.theme', 'hall.colorBlind', 'hall.color', 'hall.lang', 'hall.noFlags', 'hall.debug', 'hall.printConfig', 'hall.version'],
  ['hall.env'],
  ['hall.config'],
  ['hall.keys'],
];
export const HELP_SUMMARY = [
  ['hsum.head', 'hsum.once', 'hsum.json', 'hsum.line', 'hsum.report', 'hsum.remote', 'hsum.notify', 'hsum.budgetDay', 'hsum.theme', 'hsum.lang', 'hsum.doctor'],
  ['hsum.foot'],
];

// aitop --help(요약) 또는 --help all(전체) 글. 키 줄은 지금 언어로 여기서 만든다.
export function helpText({ all = false, logo, logPath, configPath, lang = getLang() }) {
  const vars = all ? { logo, logPath, configPath, keys: keysText(lang).replace(/^/gm, '  ') } : { logo, configPath, keys: keysBrief(lang) };
  return (all ? HELP_ALL : HELP_SUMMARY).map((sec) => sec.map((k) => t(k, vars, { lang })).join('\n')).join('\n\n');
}

// 지난 시간 짧게: 한국어는 3분, 그 밖은 3m.
const KO_UNIT = { s: '초', m: '분', h: '시간', d: '일' };
const agoText = (ms, lang) => (lang === 'ko' ? fmtAgo(ms).replace(/[smhd]$/, (u) => KO_UNIT[u]) : fmtAgo(ms));

// 지금 설정 값 한 줄 (예: 예산 $50 · 알림 켜짐 · 디버그 꺼짐). settings 가 없으면 null.
// 한도의 마지막 갱신은 s.now(수집 시각) 기준으로 센다. 없으면 now 인자 (#394).
export function settingsLine(s, lang = getLang(), now = Date.now()) {
  if (!s) return null;
  const o = { lang };
  const onOff = (v) => t(v ? 'set.on' : 'set.off', null, o);
  const usd = (x) => (Number.isInteger(x) ? `$${x}` : `$${x.toFixed(2)}`);
  // 알림이 켜져 있고 종류를 기본(waiting)과 다르게 정했으면 함께 보인다. 예: 알림 켜짐 (waiting,done)
  const kinds = s.notify && s.events && s.events.join(',') !== 'waiting' ? ` (${s.events.join(',')})` : '';
  // Claude 한도 (#332): 상태줄(aitop --statusline)이 저장한 적이 있으면 마지막 갱신, 없으면 연결 안 됨. limitsAt 을 줬을 때만 넣는다.
  const lim = 'limitsAt' in s ? [t('set.limits', { v: Number.isFinite(s.limitsAt) ? t('set.limitsOn', { ago: agoText((s.now ?? now) - s.limitsAt, lang) }, o) : t('set.limitsOff', null, o) }, o)] : [];
  return [t('set.budget', { v: s.budgetDay > 0 ? usd(s.budgetDay) : t('set.none', null, o) }, o), t('set.notify', { v: onOff(s.notify) + kinds }, o), ...(s.onWaiting ? [t('set.onWaiting', null, o)] : []), t('set.debug', { v: onOff(s.debug) }, o), ...lim].join(' · ');
}
