// 도움말 화면과 아래 키 안내 줄.
import { pad, width, wrapWords } from '../text.mjs';
import { NO_COLOR, PALETTE } from './theme.mjs';
import { box, line, segsWidth } from './draw.mjs';
import { glyphs, legendMark } from './glyphs.mjs';
import { COMMON, VIEWS, helpContext, keysLine, options, settingsLine, viewText } from '../help.mjs';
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
  const here = ctx === 'table' ? ['table', ...(view.filter ? ['filtered'] : []), ...(open ? ['detail'] : [])] : [ctx];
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
      out.push([{ t: k, fg: PALETTE.brand, bold: true }]);
      return;
    }
    const look = { fg: dim ? PALETTE.info : PALETTE.muted };
    const room = w - kw;
    const parts = v && room >= HELP_WRAP_MIN && width(v) > room ? wrapWords(v, room) : [v];
    out.push([{ t: pad(k, kw), fg: PALETTE.text, bold: !dim }, { t: parts[0], ...look }]);
    for (const p of parts.slice(1)) out.push([{ t: ' '.repeat(kw) }, { t: p, ...look }]);
  });
  return out;
}

// 줄이 넘치면 scroll 만큼 내려 보이고, 아래에 남은 줄이 있으면 마지막 줄에 알린다.
function windowOf(lines, n, scroll) {
  const more = (k) => [{ t: t('help.more', { n: k }), fg: PALETTE.info, italic: true }];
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
  if (wide) return box(title, W, H, windowOf(cols[0], rows, scroll), windowOf(cols[1], rows, scroll), leftW, PALETTE.brand);
  return box(title, W, H, null, windowOf(cols[0], rows, scroll), 0, PALETTE.brand);
}

// 키 칩. 색이 없으면 [f] 처럼 괄호로 보인다.
export const keyChip = (k) => (NO_COLOR ? { t: `[${k}]` } : { t: ` ${k} `, fg: PALETTE.chipText, bg: PALETTE.muted, bold: true });

export const keyLabel = (v) => ({ t: ` ${v}   `, fg: PALETTE.muted });

// items: { k, t, keep, cut } 또는 { segs, keep }. 폭이 모자라면 keep 이 아닌 항목을 오른쪽부터 뺀다.
// cut: 항목을 하나라도 뺐을 때 바꿔 쓸 라벨 (#265). ? 칩은 폭마다 이름이 바뀌지 않게 쓰지 않는다 (#290).
export function hintBar(items, W, right = '') {
  const segsOf = (list) => [{ t: ' ' }, ...list.flatMap((i) => i.segs ?? [keyChip(i.k), keyLabel(i.t)])];
  const wOf = (list) => segsWidth(segsOf(list));
  const fit = (src) => {
    const list = [...src];
    while (wOf(list) > W && list.some((i) => !i.keep)) list.splice(list.findLastIndex((i) => !i.keep), 1);
    return list;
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
  const segs = segsOf(list);
  const used = wOf(list);
  if (rightFits(list)) segs.push({ t: ' '.repeat(W - used - width(right)) }, { t: right, fg: PALETTE.info });
  return line(segs, W);
}

// 정렬·묶기가 기본이 아닐 때만 지금 상태를 짧게 보인다 (예: s:비용 g:프로젝트). 표 순서를 읽는 데 필요하므로 d·e·c 안내보다 늦게 빠진다.
function orderHint(view) {
  const parts = [
    ...(view.sort && view.sort !== 'default' ? [['s', t(`sort.${view.sort}`)]] : []),
    ...(view.group && view.group !== 'none' ? [['g', t(`groupBy.${view.group}`)]] : []),
  ];
  if (!parts.length) return null;
  const segs = parts.flatMap(([k, v], i) => [{ t: i ? ' ' : '', fg: PALETTE.info }, { t: k, fg: PALETTE.muted, bold: true }, { t: `:${v}`, fg: PALETTE.info }]);
  return { segs: [...segs, { t: '   ' }] };
}

// y 를 누른 뒤 잠깐 보이는 알림 (view.toast = { key, until }). 시간이 지나면 빠진다.
// 알림 켜기 힌트(foot.notifyHint)와 a 키 결과도 같은 자리에 보인다 (#294). 켠 결과는 초록, 나머지는 노랑.
const TOAST_OK = ['foot.copied', 'foot.notifyOn'];
function toastItem(view, now = Date.now()) {
  const x = view.toast;
  if (!x || now >= x.until) return [];
  return [{ segs: [{ t: t(x.key, x.vars), fg: TOAST_OK.includes(x.key) ? PALETTE.busy : PALETTE.waiting, bold: true }, { t: '   ' }], keep: true }];
}

// 알림 상태 칩: a 알림:꺼짐. 키 줄 맨 끝(? q 앞)에 두어 넘칠 때 가장 먼저 빠진다. view.notify 는 bin 이 실시간 화면에서만 둔다 (--once 출력과 스냅숏에는 없다).
// 색이 없어도 글자로 켜짐·꺼짐을 읽을 수 있다.
function notifyItem(view) {
  if (typeof view.notify !== 'boolean') return [];
  return [{ k: 'a', t: t('foot.notify', { v: t(view.notify ? 'set.on' : 'set.off') }) }];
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
  // 도움말이 열려 있으면 ↑↓ 는 도움말을 스크롤하고 ? · Esc 는 닫는다.
  if (view.help) return hintBar([{ k: '↑↓', t: t('key.scroll') }, { k: 'Home End', t: t('key.ends') }, { k: '?', t: t('foot.closeHelp'), keep: true }, { k: 'Esc', t: t('key.close') }, { k: 'q', t: t('key.quit'), keep: true }], W, RO);
  if (view.searching) {
    const input = NO_COLOR ? [{ t: '[/]' }] : [{ t: ' / ', fg: PALETTE.chipText, bg: PALETTE.brand, bold: true }];
    return hintBar([{ segs: [...input, { t: ` ${view.filter ?? ''}`, fg: PALETTE.text, bold: true }, { t: glyphs().cursor, fg: PALETTE.brand }, { t: `  ${t('foot.count', { n: matched })}   `, fg: PALETTE.muted }], keep: true }, { k: '⏎', t: t('key.apply'), keep: true }, { k: 'Esc', t: t('foot.clear'), keep: true }], W);
  }
  // 깊이별 키 줄 (#374). 본문(diff·원본)은 같은 모양이고 이전·다음과 돌아갈 곳 이름만 다르다. 폭이 모자라면 Home End 가 먼저 빠진다.
  const DEPTH_KEYS = {
    diff: () => [{ k: '↑↓', t: t('key.scroll') }, { k: 'space', t: t('key.page') }, { k: '[ ]', t: t('key.prevNext') }, { k: 'Home End', t: t('key.ends') }, { k: 'Esc', t: t('foot.toFiles'), keep: true }],
    artifact: () => [{ k: '↑↓', t: t('key.scroll') }, { k: 'space', t: t('key.page') }, { k: '[ ]', t: t('key.prevNextArt') }, { k: 'Home End', t: t('key.ends') }, { k: 'Esc', t: t('foot.toArtifacts'), keep: true }],
    files: () => [{ k: '←→', t: t('foot.prompts') }, { k: '↑↓', t: t('foot.pickFile') }, { k: '⏎', t: t('foot.viewDiff') }, { k: 'Esc', t: t('foot.toDetail'), keep: true }],
    artifacts: () => [{ k: '↑↓', t: t('foot.pickArtifact') }, { k: '⏎', t: t('foot.viewSource') }, { k: 'Esc', t: t('foot.toDetail'), keep: true }],
    detail: () => [{ k: '↑↓', t: t('key.switchSession') }, { k: '⏎', t: t('foot.toList') }, { k: 'Tab', t: t('foot.section') }, ...(resumeCmd(sel) ? [{ k: 'y', t: t('key.copy') }] : []), { k: 'Esc', t: t('foot.toTable'), keep: true }],
  };
  if (DEPTH_KEYS[view.focus]) return hintBar([...toast, ...DEPTH_KEYS[view.focus](), ...tail], W, RO);
  // 세션이 하나도 없으면 쓸 수 있는 키만 남긴다.
  if (!view.filter && !view.data?.sessions?.length) return hintBar([ended, ...tail], W, RO);
  const order = orderHint(view);
  const search = view.filter
    ? { segs: [{ t: ` /${view.filter} `, fg: PALETTE.chipText, bg: PALETTE.brand, bold: true }, { t: ` ${t('foot.count', { n: matched })} `, fg: PALETTE.muted }, keyChip('Esc'), keyLabel(t('foot.clearSearch'))], keep: true }
    : { k: '/', t: t('key.search') };
  // 최소 배치(#373)에서는 상세를 열 수 없으므로 상세로 들어가는 키(⏎ d f v)를 안내하지 않는다. 눌러도 tooSmall 알림만 뜬다.
  const roomy = view.detailToggle !== false;
  const items = [
    ...toast,
    search,
    { k: '↑↓', t: t('key.select') },
    { k: 'n', t: t('foot.next') },
    ...(order ? [order] : []),
    // 상세 열기·닫기는 좁은 화면(#373)에서 접힌 패널을 여는 길이라 f·e·c 보다 앞에 두어 늦게 빠지게 한다.
    // footer 의 view.showDetail 은 render 가 넘긴 판정 결과(boolean)다.
    ...(roomy ? [{ k: 'd', t: t(view.showDetail ? 'foot.hideDetail' : 'foot.showDetail') }] : []),
    ...(roomy && sel?.files?.length ? [{ k: 'f', t: t('foot.files') }] : []),
    // 아티팩트 목록(v)은 상세 패널이 열려 있고 게시한 것이 있을 때만 안내한다 (#307).
    ...(view.showDetail && sel?.artifacts?.length ? [{ k: 'v', t: t('foot.artifacts') }] : []),
    ended,
    { k: 'c', t: t('foot.costMode') },
    // 고정은 폭이 모자라면 복사 다음으로 빠진다.
    ...(sel ? [{ k: 'p', t: t(view.pins?.includes(sel.id) ? 'foot.unpin' : 'key.pin') }] : []),
    // ⏎ 상세 (#374): 고른 행에 쓰는 키(고정 해제 등)를 밀어내지 않게 복사 바로 앞에 둔다. 넘치면 도움말(?)에서 본다.
    // 접힌 상세의 미리보기(view.preview)가 보이면 그 가로줄에 같은 안내가 있어 키 줄에서는 뺀다.
    ...(roomy && sel && !view.preview ? [{ k: '⏎', t: t('key.detail') }] : []),
    // 복사(y)는 상세 패널에 이어 여는 명령이 보일 때만 안내하고, 폭이 모자라면 가장 먼저 빠진다.
    ...(view.showDetail && resumeCmd(sel) ? [{ k: 'y', t: t('key.copy') }] : []),
    // 알림 상태 칩은 폭이 모자라면 가장 먼저 빠진다. 고정 해제·비용 기준처럼 고른 행에 쓰는 키 안내를 밀어내지 않게 (#294).
    // 빠져도 a 키는 그대로 듣고, 지금 상태는 도움말(?)의 '지금' 줄에서 볼 수 있다.
    ...notifyItem(view),
    ...tail,
  ];
  return hintBar(items, W, RO);
}
