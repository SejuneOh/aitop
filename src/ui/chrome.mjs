// 도움말 화면과 아래 키 안내 줄.
import { pad, truncate, width, wrapWords } from '../text.mjs';
import { NO_COLOR, PALETTE } from './theme.mjs';
import { box, line, segsWidth } from './draw.mjs';
import { glyphs, legendMark } from './glyphs.mjs';
import { BAR, COMMON, VIEWS, firstRunKeys, helpContext, keysLine, options, settingsLine, viewText } from '../help.mjs';
import { sectionOf } from './layout.mjs';
import { screenOf } from './route.mjs';
import { getLang, t } from '../i18n.mjs';
import { resumeCmd } from '../resume.mjs';

// 상태 기호와 열 설명 [기호·열 이름, i18n 키]. 키는 help.mjs 의 VIEWS 에서 화면별로 고른다.
const LEGEND_IDS = [
  ['help.legend', null],
  ['⠋', 'legend.busy'],
  ['◆', 'legend.waiting'],
  ['●', 'legend.unseen'],
  ['○', 'legend.idle'],
  ['◐', 'legend.live'],
  ['!', 'legend.stopped'],
  ['·', 'legend.ended'],
  ['★', 'legend.pin'],
  ['', ''],
  ['help.columns', null],
  ['STATUS', 'legend.status'],
  ['TOKENS', 'legend.tokens'],
  ['COST', 'legend.cost'],
  ['CONTEXT', 'legend.context'],
  ['IDLE', 'legend.idleCol'],
  // 도구 줄 끝의 숨김 표시. 미설치와 7일 미사용을 나눠 적는다 (#290).
  ['legend.missingKey', 'legend.missing'],
  ['legend.hiddenKey', 'legend.hidden'],
  ['+N', 'legend.folded'],
  ['legend.periodKey', 'legend.period'],
  ['legend.filesKey', 'legend.files'],
  ['', ''],
  // 상태 글·행 끝에 덧붙는 표시 (#264). 열 설명보다 덜 찾으므로 맨 뒤에 둔다.
  ['help.extras', null],
  ['✓', 'legend.done'],
  ['▲', 'legend.hot'],
  ['legend.cacheKey', 'legend.cache'],
  ['legend.toolKey', 'legend.tool'],
  ['legend.elapsedKey', 'legend.elapsed'],
  ['legend.stalledKey', 'legend.stalled'],
  ['member.sdk', 'legend.sdk'],
  ['session.auto', 'legend.auto'],
  // TOOL 칸의 cowork (#304).
  ['cowork', 'legend.cowork'],
];

// 지금 언어의 상태 기호·열 설명. 제목 줄은 설명이 null 이다. {g} 는 팀원 경과 시간 표시(glyphs().elapsed)로 바꾼다.
export const legend = () => LEGEND_IDS.map(([k, d]) => [/^(help|legend|member|session)\./.test(k) ? t(k, { g: glyphs().elapsed }) : k, d ? t(d) : d]);

// 도움말 줄 목록: 지금 화면의 키 → (표에 검색어가 걸려 있으면) 그 키 → (상세 패널이 열려 있으면) 상세 패널 키 → 어디서나 쓰는 키 → 다른 화면 한 줄씩 → 옵션 → 상태 기호·열.
// 넓으면(100칸 이상) 키는 왼쪽, 옵션·기호·열은 오른쪽 칸에 둔다.
export function helpSections(view = {}, open = false) {
  const ctx = helpContext(view);
  const base = ctx === 'table' ? ['table', ...(view.filter ? ['filtered'] : []), ...(open ? ['detail'] : [])] : [ctx];
  // 실시간 화면(#489)은 세션 탭의 어느 깊이에서나 메뉴 탭 키도 듣는다. 모니터·기간 보기 위에서는 듣지 않아 넣지 않는다.
  const here = view.tabs && !['tabs', 'period', 'monitor'].includes(ctx) ? [...base, 'tabs'] : base;
  const keys = [...here.map((n) => VIEWS[n]), COMMON].map((v) => viewText(v)).flatMap((v, i) => [...(i ? [['', '']] : []), [`${v.title}${i ? '' : t('help.here')}`, null], ...v.keys]);
  const others = Object.keys(VIEWS).filter((n) => !here.includes(n));
  const rest = [['', ''], [t('help.others'), null], ...others.map((n) => [viewText(VIEWS[n]).title, keysLine(n), 'dim'])];
  // Claude 한도의 마지막 갱신은 화면 데이터(collect 의 limits)에서 가져온다 (#332).
  const now = settingsLine(view.settings && view.data ? { ...view.settings, limitsAt: view.data.limits?.at ?? null, now: view.data.at } : view.settings);
  const opts = [
    [t('help.options'), null],
    ...options(),
    ...(view.settings?.configPath ? [[t('help.config'), view.settings.configPath, 'dim']] : []),
    ...(now ? [[t('help.now'), now]] : []),
  ];
  return { keys: [...keys, ...rest], more: [...opts, ['', ''], ...legend().map(([k, d]) => [legendMark(k), d])] };
}

// 키 칸 폭은 제목 줄 사이 묶음마다 그 묶음의 가장 긴 키에 맞춘다 (12~21칸).
// 영어는 키 이름(Typing a search, Changed files)이 길어 설명과 붙어 보이므로 사이를 2칸 둔다 (한국어는 예전대로 1칸).
// w: 칸 폭(주지 않으면 감싸지 않는다). 설명이 넘치면 "…" 로 자르지 않고 키 칸만큼 들여쓴 다음 줄로 감싼다 (#265, 80열 한국어 설명).
// 설명 칸이 HELP_WRAP_MIN 보다 좁으면 감싸도 읽기 어려우므로 예전처럼 한 줄로 두고 자른다.
const HELP_WRAP_MIN = 12;
function helpLines(list, w = Infinity) {
  const out = [];
  const gap = getLang() === 'ko' ? 1 : 2;
  const cap = 20 + gap;
  let kw = 12;
  list.forEach(([k, v, dim], i) => {
    if (v == null) {
      const next = list.slice(i + 1);
      const block = next.slice(0, Math.max(0, next.findIndex((e) => e[1] == null)) || next.length);
      kw = Math.min(cap, Math.max(12, ...block.filter((e) => e[1]).map((e) => width(e[0]) + gap)));
      out.push([{ t: k, fg: PALETTE.focus, bold: true }]);
      return;
    }
    const look = { fg: dim ? PALETTE.subtle : PALETTE.muted };
    const room = w - kw;
    const parts = v && room >= HELP_WRAP_MIN && width(v) > room ? wrapWords(v, room) : [v];
    out.push([{ t: pad(k, kw), fg: PALETTE.text, bold: !dim }, { t: parts[0], ...look }]);
    for (const p of parts.slice(1)) out.push([{ t: ' '.repeat(kw) }, { t: p, ...look }]);
  });
  return out;
}

// 줄이 넘치면 scroll 만큼 내려 보이고, 아래에 남은 줄이 있으면 마지막 줄에 알린다.
function windowOf(lines, n, scroll) {
  const more = (k) => [{ t: t('help.more', { n: k }), fg: PALETTE.subtle, italic: true }];
  const part = lines.slice(scroll, scroll + n);
  const left = lines.length - scroll - n;
  return left > 0 ? [...part.slice(0, n - 1), more(left + 1)] : part;
}

// view.helpScroll: ↑↓ 로 내린 줄 수. 넘치지 않으면 0. 내릴 수 있는 끝은 view.helpMax 에 남긴다 (keys.mjs 가 쓴다).
export function help(W, H, view = {}, open = false) {
  const { keys, more } = helpSections(view, open);
  const title = t('help.title');
  const rows = H - 2;
  const wide = W >= 100;
  const leftW = Math.min(64, Math.floor((W - 7) * 0.5));
  // 한 칸(100칸 미만)일 때만 설명을 감싼다. 안쪽 폭은 W - 4 (box). 두 칸은 120x40 한 화면에 기호·열 설명까지 들어가도록
  // 예전처럼 한 줄로 두고 자른다 (감싸면 오른쪽 칸이 길어져 범례가 스크롤 아래로 밀린다).
  const cols = wide ? [helpLines(keys), helpLines(more)] : [helpLines([...keys, ['', ''], ...more], W - 4)];
  const max = Math.max(0, ...cols.map((c) => c.length - rows));
  const scroll = Math.min(max, Math.max(0, view.helpScroll ?? 0));
  view.helpMax = max;
  // PgUp·PgDn 한 번에 넘길 줄 수: 보이는 줄에서 한 줄을 겹쳐 남긴다.
  view.helpPage = Math.max(1, rows - 1);
  view.helpScroll = scroll;
  if (wide) return box(title, W, H, windowOf(cols[0], rows, scroll), windowOf(cols[1], rows, scroll), leftW, PALETTE.focus);
  return box(title, W, H, null, windowOf(cols[0], rows, scroll), 0, PALETTE.focus);
}

// 키 칩. 색이 없으면 [f] 처럼 괄호로 보인다.
export const keyChip = (k) => (NO_COLOR ? { t: `[${k}]` } : { t: ` ${k} `, fg: PALETTE.onChip, bg: PALETTE.chipBg, bold: true });

export const keyLabel = (v) => ({ t: ` ${v}   `, fg: PALETTE.muted });

// items: { k, t, keep, cut, prio, short } 또는 { segs, keep }. 폭이 모자라면 keep 이 아닌 항목을 뺀다.
// prio(#375): 큰 숫자부터, 같으면 오른쪽부터 뺀다. prio 가 없으면 가장 먼저 빠지는 쪽으로 보아 예전처럼 오른쪽부터다.
// prio 1 은 남은 칩을 short 라벨로 줄여도 넘칠 때만 뺀다 (표의 s g d).
// cut: 항목을 하나라도 뺐을 때 바꿔 쓸 라벨 (#265). ? 칩은 폭마다 이름이 바뀌지 않게 쓰지 않는다 (#290).
// rightPrio: 오른쪽 글(⊘ 읽기전용)이 들어갈 자리가 없으면 이보다 큰 prio 의 칩을 빼서라도 보인다 (표 키 줄, #375).
export function hintBar(items, W, right = '', rightPrio = null) {
  const segsOf = (list) => [{ t: ' ' }, ...list.flatMap((i) => i.segs ?? [keyChip(i.k), keyLabel(i.t)])];
  const wOf = (list) => segsWidth(segsOf(list));
  const rank = (i) => i.prio ?? Infinity;
  // floor 보다 큰 prio 를 가진 항목을 큰 숫자부터(같으면 오른쪽부터) 하나씩 뺀다.
  const drop = (list, floor, over = (l) => wOf(l) > W) => {
    while (over(list)) {
      let at = -1;
      list.forEach((i, n) => {
        if (!i.keep && rank(i) > floor && (at < 0 || rank(i) >= rank(list[at]))) at = n;
      });
      if (at < 0) break;
      list.splice(at, 1);
    }
    return list;
  };
  // 남길 항목(keep)만으로도 넘치면 keepDrop 이 큰 것부터 뺀다 (토스트, 검색어 묶음 등). keepDrop 이 없는 ? q Esc 는 끝까지 남긴다.
  // squeeze 항목(토스트)은 빼기 전에 글을 … 로 줄여 본다 (복사 결과처럼 알려야 할 글이 통째로 사라지지 않게).
  const SQUEEZE_MIN = 8;
  const dropKeep = (list) => {
    while (wOf(list) > W) {
      let at = -1;
      list.forEach((i, n) => {
        if (i.keepDrop && (at < 0 || i.keepDrop >= list[at].keepDrop)) at = n;
      });
      if (at < 0) break;
      const it = list[at];
      const room = width(it.segs?.[0]?.t ?? '') - (wOf(list) - W);
      if (it.squeeze && room >= SQUEEZE_MIN) list[at] = { ...it, squeeze: false, segs: [{ ...it.segs[0], t: truncate(it.segs[0].t, room) }, ...it.segs.slice(1)] };
      else list.splice(at, 1);
    }
    return list;
  };
  const fit = (src) => {
    const list = drop([...src], 1);
    if (wOf(list) <= W || !list.some((i) => i.short)) return dropKeep(drop(list, 0));
    return dropKeep(drop(list.map((i) => (i.short ? { ...i, t: i.short } : i)), 0));
  };
  let list = fit(items);
  // 하나라도 빠졌으면 cut 라벨로 바꾼다. 다만 바꾼 라벨 때문에 보이던 항목이 하나라도 더 빠지거나 남길 항목만으로 넘치면 원래 라벨을 둔다
  // (빠진 키를 알리려다 키를 더 숨기지 않게). 오른쪽 글(⊘ 읽기전용)이 보이던 폭이면 그 글이 밀려 사라지는 경우도 바꾸지 않는다.
  // cut 라벨은 원래보다 몇 칸만 길게 짧게 둔다.
  const rightFits = (l) => Boolean(right) && W - wOf(l) >= width(right) + 1;
  if (list.length < items.length) {
    const cut = fit(items.map((i) => (i.cut ? { ...i, t: i.cut } : i)));
    if (cut.length === list.length && wOf(cut) <= W && rightFits(cut) === rightFits(list)) list = cut;
  }
  if (right && rightPrio != null && !rightFits(list)) {
    const room = drop([...list], rightPrio, (l) => !rightFits(l));
    if (rightFits(room)) list = room;
  }
  const segs = segsOf(list);
  const used = wOf(list);
  if (rightFits(list)) segs.push({ t: ' '.repeat(W - used - width(right)) }, { t: right, fg: PALETTE.subtle });
  return line(segs, W);
}

// y 를 누른 뒤 잠깐 보이는 알림 (view.toast = { key, until }). 시간이 지나면 빠진다.
// 알림 켜기 힌트(foot.notifyHint)와 a 키 결과도 같은 자리에 보인다 (#294).
// 색은 뜻을 따른다 (#388): 해낸 결과는 성공(ok), 안내는 길잡이(focus), 하지 못한 결과는 주의(caution). 응답 대기 색은 쓰지 않는다.
const TOAST_OK = ['foot.copied', 'foot.notifyOn'];
const TOAST_HINT = ['foot.notifyHint', 'foot.firstRun', 'foot.notifyOff', 'foot.themeSet', 'foot.themeNoColor'];
const toastColor = (key) => (TOAST_OK.includes(key) ? PALETTE.ok : TOAST_HINT.includes(key) ? PALETTE.focus : PALETTE.caution);
// 첫 실행 토스트(#375)의 키 글은 그릴 때 만든다. 최소 배치(#373)에서는 ⏎ 가 상세를 열지 못하므로 빼고 안내한다.
const firstRunOn = (view, now = Date.now()) => view.toast?.key === 'foot.firstRun' && now < view.toast.until;
export function toastItem(view, now = Date.now()) {
  const x = view.toast;
  if (!x || now >= x.until) return [];
  const vars = x.key === 'foot.firstRun' ? { keys: firstRunKeys(getLang(), { enter: view.detailToggle !== false }) } : x.vars;
  // keep 만으로 넘치면 ⏎ 칩 다음으로 줄이거나 뺀다 (? q 는 남긴다).
  return [{ segs: [{ t: t(x.key, vars), fg: toastColor(x.key), bold: true }, { t: '   ' }], keep: true, keepDrop: 2, squeeze: true }];
}

// 표(깊이 0) 키 줄의 칩 (#375). 자리와 빠지는 순서는 help.mjs 의 BAR 표를 따른다. 여기서는 언제 보일지와 지금 라벨만 정한다.
// 순수 함수라 시험이 폭·상태별로 바로 부른다. 토스트와 검색어 묶음은 footer 가 붙인다.
export function tableChips(view, sel) {
  // 최소 배치(#373)에서는 상세를 열 수 없으므로 상세로 들어가는 키(⏎ d f v)를 안내하지 않는다. 눌러도 tooSmall 알림만 뜬다.
  const roomy = view.detailToggle !== false;
  const sorted = view.sort && view.sort !== 'default';
  const grouped = view.group && view.group !== 'none';
  const show = {
    search: !view.filter,
    select: true,
    // 접힌 상세의 미리보기(view.preview)가 보이면 그 가로줄에 같은 안내가 있어 키 줄에서는 뺀다 (#374).
    enter: roomy && Boolean(sel) && !view.preview,
    next: true,
    files: roomy && Boolean(sel?.files?.length),
    // 아티팩트 목록(v)은 상세 패널이 열려 있고 게시한 것이 있을 때만 안내한다 (#307). footer 의 view.showDetail 은 render 가 넘긴 판정 결과다.
    artifacts: Boolean(view.showDetail && sel?.artifacts?.length),
    sort: true,
    group: true,
    panel: roomy,
    // 기간 보기(r, #392)도 최소 배치에서는 열 수 없어 안내하지 않는다.
    period: roomy,
    pin: Boolean(sel),
    ended: true,
    cost: true,
    // 복사(y)는 상세 패널에 이어 여는 명령이 보일 때만.
    copy: Boolean(view.showDetail && resumeCmd(sel)),
    // 알림 상태 칩은 bin 이 실시간 화면에서만 view.notify 를 둔다 (--once 출력과 스냅숏에는 없다). 빠져도 a 키는 듣는다 (#294).
    notify: typeof view.notify === 'boolean',
    // 테마 칩도 bin 이 실시간 화면에서 색이 켜져 있을 때만 view.theme 을 둔다 (#389). 폭이 모자라면 가장 먼저 빠진다.
    theme: typeof view.theme === 'string',
    // 모니터 칩(#441)도 bin 이 실시간 화면에서만 view.monitorKey 를 둔다 (--once 출력과 스냅숏에는 없다). 폭이 모자라면 가장 먼저 빠진다.
    monitor: view.monitorKey === true,
    // 메뉴 탭 이동 칩(#489)도 bin 이 실시간 화면에서만 view.tabs 를 둔다 (--once 출력과 스냅숏에는 없다).
    tabs: view.tabs === true,
    help: true,
    quit: true,
  };
  const label = {
    // 정렬·묶기가 기본이 아니면 지금 값을 붙인다 (예: 정렬:비용). 자리가 모자라면 값만 (비용).
    sort: sorted ? t('foot.sortOn', { v: t(`sort.${view.sort}`) }) : t('foot.sort'),
    group: grouped ? t('foot.groupOn', { v: t(`groupBy.${view.group}`) }) : t('foot.group'),
    panel: t(view.showDetail ? 'foot.hideDetail' : 'foot.showDetail'),
    pin: t(sel && view.pins?.includes(sel.id) ? 'foot.unpin' : 'key.pin'),
    ended: t(view.showEnded ? 'foot.hideEnded' : 'foot.showEnded'),
    notify: t('foot.notify', { v: t(view.notify ? 'set.on' : 'set.off') }),
    theme: t('foot.theme', { v: view.theme }),
  };
  const short = {
    ...(sorted ? { sort: t(`sort.${view.sort}`) } : {}),
    ...(grouped ? { group: t(`groupBy.${view.group}`) } : {}),
  };
  return BAR.filter((c) => show[c.id]).map((c) => ({ id: c.id, k: c.key, t: label[c.id] ?? t(c.label), prio: c.prio, ...(c.prio === 0 ? { keep: true } : {}), ...(c.id === 'enter' ? { keepDrop: 3 } : {}), ...(short[c.id] ? { short: short[c.id] } : {}) }));
}

// 상세(깊이 1)에서 Enter·[ ] 가 실제로 할 일이 있을 때만 안내한다. Enter 는 고친 파일이나 아티팩트가 있을 때, [ ] 는 다른 구획도 비어 있지 않을 때.
// 구획 바꾸기는 #489 부터 [ ] 다 (Tab 은 메뉴 탭 이동).
function detailChips(view, sel) {
  const sec = sectionOf(view, sel);
  const other = sec === 'files' ? 'artifacts' : 'files';
  return [
    { k: '↑↓', t: t('key.switchSession') },
    ...(sel?.[sec]?.length ? [{ k: '⏎', t: t('foot.toList') }] : []),
    ...(sel?.[sec]?.length && sel?.[other]?.length ? [{ k: '[ ]', t: t('foot.section') }] : []),
    ...(resumeCmd(sel) ? [{ k: 'y', t: t('key.copy') }] : []),
    { k: 'Esc', t: t('foot.toTable'), keep: true },
  ];
}

export function footer(view, W, matched, sel) {
  const RO = t('foot.readOnly');
  const toast = toastItem(view);
  const tail = [
    // ? 라벨은 폭과 상관없이 하나로 둔다 (#290).
    { k: '?', t: t('foot.help'), keep: true },
    { k: 'q', t: t('key.quit'), keep: true },
  ];
  const ended = { k: 'e', t: t(view.showEnded ? 'foot.hideEnded' : 'foot.showEnded') };
  // 키 줄은 맨 위 경로(#453)를 따른다. 도움말이 열려 있으면 ↑↓ 는 도움말을 스크롤하고 ? · Esc 는 닫는다.
  const at = screenOf(view);
  if (at === 'help') return hintBar([{ k: '↑↓', t: t('key.scroll') }, { k: 'Home End', t: t('key.ends') }, { k: '?', t: t('foot.closeHelp'), keep: true }, { k: 'Esc', t: t('key.close') }, { k: 'q', t: t('key.quit'), keep: true }], W, RO);
  // 기간 보기(#392)가 열려 있으면 ↑↓ 는 스크롤, r · Esc 는 닫기.
  if (at === 'period') return hintBar([{ k: '↑↓', t: t('key.scroll') }, { k: 'Esc', t: t('key.close'), keep: true }, { k: 'r', t: t('key.close') }, { k: '?', t: t('foot.help'), keep: true }, { k: 'q', t: t('key.quit'), keep: true }], W, RO);
  // 모니터(#441)가 열려 있으면 ↑↓ 는 세션 고르기, ⏎ 는 그 세션 상세, m · Esc 는 닫기.
  if (at === 'monitor') return hintBar([...toast, { k: '↑↓', t: t('key.select') }, { k: '⏎', t: t('key.detail') }, { k: 'm', t: t('key.close'), keep: true }, { k: 'Esc', t: t('key.close') }, ...tail], W, RO);
  if (view.searching) {
    const input = NO_COLOR ? [{ t: '[/]' }] : [{ t: ' / ', fg: PALETTE.onChip, bg: PALETTE.focus, bold: true }];
    return hintBar([{ segs: [...input, { t: ` ${view.filter ?? ''}`, fg: PALETTE.text, bold: true }, { t: glyphs().cursor, fg: PALETTE.focus }, { t: `  ${t('foot.count', { n: matched })}   `, fg: PALETTE.muted }], keep: true }, { k: '⏎', t: t('key.apply'), keep: true }, { k: 'Esc', t: t('foot.clear'), keep: true }], W);
  }
  // 깊이별 키 줄 (#374). 본문(diff·원본)은 같은 모양이고 이전·다음과 돌아갈 곳 이름만 다르다. 폭이 모자라면 Home End 가 먼저 빠진다.
  const DEPTH_KEYS = {
    diff: () => [{ k: '↑↓', t: t('key.scroll') }, { k: 'space', t: t('key.page') }, { k: '[ ]', t: t('key.prevNext') }, { k: 'Home End', t: t('key.ends') }, { k: 'Esc', t: t('foot.toFiles'), keep: true }],
    artifact: () => [{ k: '↑↓', t: t('key.scroll') }, { k: 'space', t: t('key.page') }, { k: '[ ]', t: t('key.prevNextArt') }, { k: 'Home End', t: t('key.ends') }, { k: 'Esc', t: t('foot.toArtifacts'), keep: true }],
    files: () => [{ k: '←→', t: t('foot.prompts') }, { k: '↑↓', t: t('foot.pickFile') }, { k: '⏎', t: t('foot.viewDiff') }, { k: 'Esc', t: t('foot.toDetail'), keep: true }],
    artifacts: () => [{ k: '↑↓', t: t('foot.pickArtifact') }, { k: '⏎', t: t('foot.viewSource') }, { k: 'Esc', t: t('foot.toDetail'), keep: true }],
    detail: () => detailChips(view, sel),
  };
  if (Object.hasOwn(DEPTH_KEYS, at)) return hintBar([...toast, ...DEPTH_KEYS[at](), ...tail], W, RO);
  // 세션이 하나도 없으면 쓸 수 있는 키만 남긴다.
  if (!view.filter && !view.data?.sessions?.length) return hintBar([...toast, ended, ...tail], W, RO);
  // 검색어가 걸려 있으면 / 칩 자리에 검색어와 지우기 묶음을 둔다 (늘 남김).
  const search = view.filter ? [{ segs: [{ t: ` /${view.filter} `, fg: PALETTE.onChip, bg: PALETTE.focus, bold: true }, { t: ` ${t('foot.count', { n: matched })} `, fg: PALETTE.muted }, keyChip('Esc'), keyLabel(t('foot.clearSearch'))], keep: true, keepDrop: 1 }] : [];
  // 첫 실행 토스트가 떠 있는 동안은 그 글이 말하는 ⏎ 칩을 뺀다 (80칸에 ? q 가 온전히 남게).
  const chips = tableChips(view, sel).filter((c) => !(firstRunOn(view) && c.id === 'enter'));
  // ⊘ 읽기전용은 덜 쓰는 칩(r e c y a)보다 먼저 남긴다. 140칸에서도 보이게.
  return hintBar([...toast, ...search, ...chips], W, RO, 7);
}
