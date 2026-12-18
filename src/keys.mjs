// 키 입력 처리. 화면 상태(view)를 바꾸고, 종료·갱신·세션 이동처럼 밖에서 해야 할 일은 act 로 부른다.
// 깊이 (#374): 0 표(focus null) → 1 상세('detail') → 2 목록('files' 변경 파일, 'artifacts' 아티팩트) → 3 본문('diff', 'artifact').
// Enter·l 은 한 단계 안, Esc·h 는 한 단계 밖. Esc 는 종료하지 않는다. ↑↓ j k 한 줄, PgUp PgDn space 한 쪽, Home End 처음·끝은 어디서나 같다.
// view.section: 상세에서 고른 구획 ('files' | 'artifacts'). view.detailPeek: 들어가려고 잠깐 연 상세 패널 (표로 돌아오면 끈다).
// view.artifactId: 고른 아티팩트, view.artDoc: 연 원본 (Enter 때만 artifact-source.mjs 가 찾는다), view.artScroll: 원본 스크롤 위치.
// view.tab: 변경 파일을 보는 지시 탭 ('now' 이번 지시, 지시 번호, 'all' 전체). turns.mjs 참고.
import { turnTabs, visibleFiles } from './turns.mjs';
import { sectionOf, viewDetailOpen, viewLayout } from './ui/layout.mjs';
import { nextGroup, nextSort, togglePin } from './order.mjs';
import { openArtifactSource } from './sources/artifact-source.mjs';
import { filterSessions } from './ui/table.mjs';
import { screenOf } from './ui/route.mjs';
import { overviewOn } from './ui/stage.mjs';
import { PANELS, pickIds } from './ui/overview/dashboard.mjs';
import { markUnseen } from './attention.mjs';
import { NOW } from './ui/draw.mjs';

export const KEY = { up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', pageUp: '\x1b[5~', pageDown: '\x1b[6~', home: '\x1b[H', end: '\x1b[F', esc: '\x1b', enter: '\r', tab: '\t', backTab: '\x1b[Z', ctrlC: '\x03', backspace: '\x7f' };

const isUp = (k) => k === KEY.up || k === 'k';
const isDown = (k) => k === KEY.down || k === 'j';
const isBack = (k) => k === KEY.esc || k === 'h';
// 터미널마다 Home·End 를 보내는 모양이 다르다.
const isHome = (k) => k === KEY.home || k === '\x1b[1~' || k === '\x1b[7~' || k === '\x1bOH';
const isEnd = (k) => k === KEY.end || k === '\x1b[4~' || k === '\x1b[8~' || k === '\x1bOF';

export function selectedSession(view) {
  return view.data?.sessions.find((s) => s.id === view.selectedId) ?? null;
}

const hasFiles = (view) => Boolean(selectedSession(view)?.files?.length);
// 지금 탭에 보이는 파일
const filesOf = (view) => visibleFiles(selectedSession(view), view.tab);

const artsOf = (view) => selectedSession(view)?.artifacts ?? [];
const pickedArtifact = (view) => artsOf(view).find((a) => a.id === view.artifactId) ?? null;

const isEnter = (k) => k === KEY.enter || k === 'l';
// 이동 키 한 번에 옮길 칸 수: ↑↓ j k 한 줄, PgUp·PgDn·space 한 쪽, Home·End 처음·끝(±Infinity, 받는 쪽이 자른다). 이동 키가 아니면 0.
// 한 쪽 크기는 마지막으로 그린 화면이 남긴다 (tablePage·listPage·diffPage·artPage·helpPage).
function stepOf(key, page = 10) {
  if (isUp(key)) return -1;
  if (isDown(key)) return 1;
  if (key === KEY.pageUp) return -page;
  if (key === KEY.pageDown || key === ' ') return page;
  if (isHome(key)) return -Infinity;
  if (isEnd(key)) return Infinity;
  return 0;
}

const DEPTH = { detail: 1, files: 2, artifacts: 2, diff: 3, artifact: 3 };
export const depthOf = (view) => DEPTH[view.focus] ?? 0;

// 목록에서 지금 자리(i, 없으면 첫 줄)부터 delta 만큼. 끝에서 멈춘다.
const stepList = (list, i, delta) => list[Math.min(list.length - 1, Math.max(0, Math.max(0, i) + delta))];

// 상세 패널이 접혀 있으면 들어가는 동안만 잠깐 연다 (detailPeek). d 로 고른 값(detailBy)은 건드리지 않는다.
function openDetail(view) {
  if (viewLayout(view) !== 'min' && !viewDetailOpen(view)) view.detailPeek = true;
}

// 표(깊이 0)로. 잠깐 연 패널도 닫는다.
function toTable(view) {
  view.focus = null;
  view.detailPeek = false;
  view.artDoc = null;
}

// 갱신 뒤나 화면 크기를 바꾼 뒤 포커스를 맞춘다.
// 본문(diff·원본)은 전체 화면이라 보던 것이 있는 동안 그대로 둔다. 목록이 비면 한 단계 위(상세)로 간다.
// 최소 배치는 패널이 없어 표로 (#373). 그 밖에는 패널이 접히는 배치여도 잠깐 열어 포커스를 지킨다.
export function fixFocus(view) {
  if (!view.focus) {
    view.detailPeek = false;
    return;
  }
  if (view.focus === 'artifact') {
    if (!view.artDoc) backToArtifacts(view);
    return;
  }
  if (view.focus === 'diff') {
    if (selectedSession(view)?.files?.some((f) => f.path === view.filePath)) {
      // 보던 diff 의 파일이 탭에서만 빠졌으면(새 지시가 들어와 이번 지시가 바뀜) 닫지 않고 전체 탭으로 옮긴다.
      if (!filesOf(view).some((f) => f.path === view.filePath)) view.tab = 'all';
      return;
    }
    view.focus = 'files';
  }
  if (viewLayout(view) === 'min') return toTable(view);
  openDetail(view);
  if (view.focus === 'artifacts') {
    const arts = artsOf(view);
    if (!arts.length) view.focus = 'detail';
    else if (!pickedArtifact(view)) view.artifactId = arts[0].id;
    return;
  }
  if (view.focus !== 'files') return;
  if (!hasFiles(view)) {
    view.focus = 'detail';
    return;
  }
  const files = filesOf(view);
  if (!files.some((f) => f.path === view.filePath)) view.filePath = files[0]?.path ?? null;
}

// 표에서 상세(깊이 1)로. 구획은 고친 파일이 있으면 변경 파일, 없고 아티팩트가 있으면 아티팩트.
function enterDetail(view, act) {
  if (!selectedSession(view)) return;
  if (viewLayout(view) === 'min') return act?.notice?.('foot.tooSmall');
  openDetail(view);
  view.focus = 'detail';
  view.section = hasFiles(view) || !artsOf(view).length ? 'files' : 'artifacts';
}

// 이번 지시에 고친 파일이 없어도 목록에는 들어간다. ←/→ 로 다른 지시를 볼 수 있다. 들어갔으면 true.
function enterFiles(view, act) {
  if (!hasFiles(view)) return false;
  if (viewLayout(view) === 'min') {
    act?.notice?.('foot.tooSmall');
    return false;
  }
  openDetail(view);
  view.focus = 'files';
  const files = filesOf(view);
  if (!files.some((f) => f.path === view.filePath)) view.filePath = files[0]?.path ?? null;
  return true;
}

function stepTab(view, delta) {
  const tabs = turnTabs(selectedSession(view));
  const i = Math.max(0, tabs.findIndex((t) => t.key === (view.tab ?? 'now')));
  view.tab = tabs[Math.min(tabs.length - 1, Math.max(0, i + delta))].key;
  const files = filesOf(view);
  if (!files.some((f) => f.path === view.filePath)) view.filePath = files[0]?.path ?? null;
}

function stepFile(view, delta) {
  const files = filesOf(view);
  view.filePath = stepList(files, files.findIndex((f) => f.path === view.filePath), delta)?.path ?? null;
}

function enterArtifacts(view, act) {
  const arts = artsOf(view);
  if (!arts.length) return;
  if (viewLayout(view) === 'min') return act?.notice?.('foot.tooSmall');
  openDetail(view);
  view.focus = 'artifacts';
  if (!pickedArtifact(view)) view.artifactId = arts[0].id;
}

function stepArtifact(view, delta) {
  const arts = artsOf(view);
  view.artifactId = stepList(arts, arts.findIndex((a) => a.id === view.artifactId), delta)?.id ?? null;
}

// 원본은 화면을 열 때만 찾는다 (act.loadArtifact 는 테스트가 바꿔 끼운다).
// 기억한 위치로 바로 찾지 못하면 '찾는 중…' 을 먼저 보이고, 기록 훑기가 끝나면 바꾼 뒤 act.redraw 로 다시 그린다.
// 그 사이 다른 원본을 열거나 목록으로 돌아가면(view.artDoc 가 바뀜) 훑기를 그만둔다.
function openArtifact(view, act) {
  const a = pickedArtifact(view);
  if (!a) return;
  // 원격 세션(#308)의 원본은 원격 기록에 있어 열지 않는다. 목록에 남고 키 줄에 안내만 띄운다.
  if (selectedSession(view)?.host) {
    act?.notice?.('foot.remoteNoSource');
    return;
  }
  view.focus = 'artifact';
  view.artScroll = 0;
  if (act?.loadArtifact) {
    view.artDoc = act.loadArtifact(selectedSession(view), a);
    return;
  }
  const wait = { kind: 'loading', path: null, text: '', cut: false, changed: false };
  view.artDoc = wait;
  const doc = openArtifactSource(selectedSession(view), a, {
    cancelled: () => view.artDoc !== wait,
    done: (d) => {
      if (view.artDoc !== wait) return;
      view.artDoc = d;
      act?.redraw?.();
    },
  });
  if (doc) view.artDoc = doc;
}

// 원본에서 목록으로 돌아간다. 원본을 보는 사이 화면이 줄었으면 지금 배치를 따른다 (#373):
// 최소는 패널이 없어 표로, 그 밖에는 그 배치에서 패널을 열고 목록으로. 목록이 비었으면 상세로.
function backToArtifacts(view) {
  view.artDoc = null;
  if (viewLayout(view) === 'min') return toTable(view);
  openDetail(view);
  const arts = artsOf(view);
  if (!arts.length) {
    view.focus = 'detail';
    view.section = 'artifacts';
    return;
  }
  view.focus = 'artifacts';
  // 원본을 보는 사이 그 아티팩트가 목록에서 빠졌으면 첫 것으로 (fixFocus 와 같다).
  if (!pickedArtifact(view)) view.artifactId = arts[0].id;
}

// diff 에서 파일 목록으로. 배치·목록 확인은 fixFocus 와 같다.
function backToFiles(view) {
  view.focus = 'files';
  fixFocus(view);
}

// 본문(diff·원본)은 모달이다: 스크롤·이전/다음·뒤로 말고는 받지 않는다 (? 와 q 는 onKey 가 먼저 본다).
// 표 설정 키(c e y d s g p n / 등)도 받지 않는다.
function bodyKey(view, key, act) {
  const diff = view.focus === 'diff';
  const at = diff ? 'diffScroll' : 'artScroll';
  const back = () => (diff ? backToFiles(view) : backToArtifacts(view));
  // 끝(End)은 Infinity 로 두고 그릴 때 본문 길이에 맞춘다 (body-view.mjs bodyScreen).
  const step = stepOf(key, view[diff ? 'diffPage' : 'artPage'] ?? 10);
  if (step) view[at] = Math.max(0, (view[at] ?? 0) + step);
  else if (key === '[' || key === ']') {
    if (diff) {
      stepFile(view, key === '[' ? -1 : 1);
      view.diffScroll = 0;
    } else {
      const before = view.artifactId;
      stepArtifact(view, key === '[' ? -1 : 1);
      if (view.artifactId !== before) openArtifact(view, act);
    }
  } else if (isBack(key)) back();
  // ←·f·Tab 은 본문에서 아무 일도 하지 않는다 (#378). 뒤로는 Esc·h 만.
}

// 목록(깊이 2): 변경 파일·아티팩트 공통 이동, 그리고 각자 키. 받은 키면 true.
function listKey(view, key, act) {
  const files = view.focus === 'files';
  const step = stepOf(key, view.listPage ?? 10);
  if (step) (files ? stepFile : stepArtifact)(view, step);
  else if (files && (key === KEY.left || key === KEY.right)) stepTab(view, key === KEY.left ? -1 : 1);
  else if (isEnter(key)) {
    if (!files) openArtifact(view, act);
    else if (view.filePath) {
      view.focus = 'diff';
      view.diffScroll = 0;
    }
  } else if (isBack(key)) {
    view.focus = 'detail';
    view.section = files ? 'files' : 'artifacts';
  }
  // f·v 는 들어온 키라 한 번 더 누르면 표로 바로 나간다.
  else if (key === (files ? 'f' : 'v')) toTable(view);
  // Tab: 다른 구획의 목록으로 (있을 때).
  else if (key === KEY.tab) {
    if (files) enterArtifacts(view, act);
    else enterFiles(view, act);
  } else return false;
  return true;
}

// 상세(깊이 1): Enter 는 고른 구획의 목록으로, Tab 은 구획 바꾸기, Esc 는 표로. 나머지는 표 키로 넘긴다(↑↓ 는 세션 바꾸기).
function detailKey(view, key, act) {
  const s = selectedSession(view);
  const sec = sectionOf(view, s);
  if (isEnter(key)) {
    if (sec === 'files') enterFiles(view, act);
    else enterArtifacts(view, act);
  } else if (isBack(key)) toTable(view);
  else if (key === KEY.tab) {
    const other = sec === 'files' ? 'artifacts' : 'files';
    if (s?.[other]?.length) view.section = other;
  } else return false;
  return true;
}

// 표(깊이 0). 상세·목록에서 받지 않은 키(세션 이동, 정렬, 복사 등)도 여기로 온다.
function tableKey(view, key, act) {
  const step = stepOf(key, view.tablePage ?? 10);
  if (step) return act.move(step);
  // 표가 맨 바깥이라 Esc·h 는 검색어만 지운다. 끝내지 않는다.
  if (isBack(key)) {
    view.filter = '';
    return;
  }
  if (isEnter(key)) return enterDetail(view, act);
  if (key === 'f') return enterFiles(view, act);
  // Tab 은 칸 이동 (#378): 상세 패널이 보이면 상세로 들어간다. 접혔거나 최소 배치면 아무 일 없다 (패널을 새로 열지 않는다).
  if (key === KEY.tab) {
    if (viewDetailOpen(view)) enterDetail(view, act);
    return;
  }
  if (key === 'v') return enterArtifacts(view, act);
  if (key === '/') {
    // 검색은 세션 표에서 한다. 대시보드 크기에서 상세·목록(표를 켜지 않고 대시보드에서 연 것)이면 표를 켠다 (#480).
    if (overviewOn(view)) view.table = true;
    view.searching = true;
    view.filter = '';
    toTable(view);
  } else if (key === 'n') act.next();
  // 정렬·묶기는 순서만 바꾸고 선택은 같은 세션 id 에 남는다.
  else if (key === 's') view.sort = nextSort(view.sort);
  else if (key === 'g') view.group = nextGroup(view.group);
  // 고정(p)은 이번 실행에만 기억한다. 고른 세션은 그대로 남고 자리만 위로 옮긴다.
  // 목록에 들어가 있을 때는 키 안내에 없으므로 받지 않는다.
  else if (key === 'p') {
    if (view.selectedId != null && depthOf(view) <= 1) view.pins = togglePin(view.pins, view.selectedId);
  }
  // y: 고른 세션을 이어 여는 명령을 복사한다 (bin 이 OSC 52 로 쓴다). 세션에는 아무것도 보내지 않는다.
  else if (key === 'y') act.copy?.(selectedSession(view));
  // o: 고른 세션의 터미널 위치를 토스트로 보인다 (#420). Zellij 면 attach 명령을 복사한다. 창·에이전트에는 아무것도 보내지 않는다.
  else if (key === 'o') act.where?.(selectedSession(view));
  // a: 응답 대기 데스크톱 알림을 켜고 끈다 (#294). 이번 실행에만, 설정 파일은 바꾸지 않는다. 실제 켜기·끄기는 bin 이 한다.
  else if (key === 'a') act.toggleNotify?.();
  else if (key === 'c') view.costMode = view.costMode === 'net' ? 'api' : 'net';
  else if (key === 'd') {
    // 지금 배치(view.cols·view.rows 는 마지막으로 그린 화면 크기)에서 보이는 상태를 뒤집고 그 배치에만 기억한다 (#373).
    const lay = viewLayout(view);
    if (lay === 'min') return act.notice?.('foot.tooSmall');
    const open = viewDetailOpen(view);
    view.detailBy = { ...view.detailBy, [lay]: !open };
    view.detailPeek = false;
    // 닫으면 상세·목록에서 표로.
    if (open) toTable(view);
  } else if (key === 'e') {
    view.showEnded = !view.showEnded;
    act.refresh();
  } else if (key === 'r') {
    // 기간 보기(#392): 도움말과 같은 모달로 연다. 포커스(깊이)는 건드리지 않아 닫으면 있던 자리로 돌아간다.
    // 새로 읽지 않는다 (act.refresh 를 부르지 않는다). 최소 배치는 상자를 그릴 자리가 없어 토스트로 알린다.
    if (viewLayout(view) === 'min') return act.notice?.('foot.periodTooSmall');
    view.period = true;
    view.periodScroll = 0;
  } else if (key === 'm') openMonitor(view, act);
}

// 모니터 m (#441): 표·상세·목록 위에 덮이는 전체 화면. 포커스(깊이)는 건드리지 않아 닫으면 있던 자리로 돌아간다.
// 최소 배치에서도 연다 (숫자 한 줄). PC 숫자 재기와 1초 시계 다시 그리기는 bin 이 view.monitor 를 보고 켜고 끈다.
function openMonitor(view, act) {
  view.monitor = true;
  view.monitorSel = view.selectedId;
  act?.monitor?.(true);
}

function closeMonitor(view, act) {
  view.monitor = false;
  act?.monitor?.(false);
}

// 모니터에서 고르기·상세·닫기. 순서와 한 쪽 줄 수는 마지막으로 그린 모니터가 남긴다 (view.monitorIds, view.monitorPage).
// Enter 는 모니터를 닫고 그 세션을 표에서 고른 뒤 상세로 들어간다 (기존 상세 화면 그대로).
// 모니터는 검색어와 상관없이 PC 전체를 보이므로, 고른 세션이 검색어에 가려지면 표의 Esc 처럼 검색어를 지운다
// (그러지 않으면 다음 갱신의 keepSelectionVisible 이 검색 결과 첫 세션으로 바꿔 다른 상세가 보인다).
// 표가 보이지 않는 크기(view.monitorIds 가 빔)에서는 아무 일도 하지 않는다.
function monitorKey(view, key, act) {
  if (key === 'm' || key === KEY.esc) return closeMonitor(view, act);
  const ids = view.monitorIds ?? [];
  const step = stepOf(key, view.monitorPage ?? 10);
  if (step) {
    if (!ids.length) return;
    const i = ids.indexOf(view.monitorSel);
    view.monitorSel = ids[Math.min(ids.length - 1, Math.max(0, (i < 0 ? 0 : i) + step))];
    return;
  }
  if (isEnter(key)) {
    const id = ids.includes(view.monitorSel) ? view.monitorSel : ids[0];
    if (id == null) return;
    if (view.filter && !filterSessions(view.data?.sessions ?? [], view.filter).some((s) => s.id === id)) view.filter = '';
    closeMonitor(view, act);
    if (act?.select) act.select(id);
    else view.selectedId = id;
    toTable(view);
    enterDetail(view, act);
  }
}

// 검색 중에는 글자를 검색어로 받는다. Enter 는 검색어를 남기고 목록으로, Esc 는 검색을 지운다.
function searchKey(view, key, act) {
  if (key === KEY.enter) view.searching = false;
  else if (key === KEY.esc) {
    view.searching = false;
    view.filter = '';
  } else if (key === KEY.backspace || key === '\b') view.filter = [...(view.filter ?? '')].slice(0, -1).join('');
  else if (!/[\x00-\x1f\x7f]/.test(key)) view.filter = (view.filter ?? '') + key;
  act.keepVisible();
}

// 도움말은 모달이다: 열려 있는 동안은 이동(↑↓ j k space PgUp PgDn Home End), 닫기(? Esc), 나가기(q)만 듣고 나머지 키는 버린다.
// 스크롤 끝과 한 페이지 줄 수는 마지막으로 그린 도움말이 정한다 (view.helpMax, view.helpPage).
function helpKey(view, key, act) {
  if (key === '?' || key === KEY.esc) view.help = false;
  else if (key === 'q') act.quit();
  else {
    const step = stepOf(key, view.helpPage ?? 10);
    if (step) view.helpScroll = Math.min(view.helpMax ?? 0, Math.max(0, (view.helpScroll ?? 0) + step));
  }
}

// 기간 보기도 모달이다 (#392): 닫기(r Esc)와 스크롤만 듣는다. ? q t 는 dispatch 가 먼저 본다 (? 로 연 도움말을 닫으면 기간 보기로 돌아온다).
// 스크롤 끝과 한 쪽 줄 수는 마지막으로 그린 기간 보기가 정한다 (view.periodMax, view.periodPage).
function periodKey(view, key) {
  if (key === 'r' || key === KEY.esc) view.period = false;
  else {
    const step = stepOf(key, view.periodPage ?? 10);
    if (step) view.periodScroll = Math.min(view.periodMax ?? 0, Math.max(0, (view.periodScroll ?? 0) + step));
  }
}

// Overview 대시보드 (#480). 섹션 전체 화면(M2) 전까지 1-4·⏎ 는 지금 화면으로 잇는다:
//   1 진행 상황 → 세션 표, 2 비용 → 기간 보기(r), 3 컴퓨터 리소스 → 모니터(m), 4 한도·컨텍스트 → 세션 표(CONTEXT 칸).
//   진행 상황 패널에서 고른 세션(↑↓ · n)이 있으면 ⏎ 는 그 세션 상세. 연 화면에서 Esc 로 대시보드로 돌아온다.
// 옛 키: 뜻이 같은 것(n y o a c e r m t ? q)은 대시보드에서 바로, 표를 전제로 한 것(s g d p /)은 세션 표를 열고 그 위에서,
// f·v 는 상세의 목록으로 바로 들어간다. 할 일이 없으면 토스트로 알린다 (조용히 버리지 않는다).
const SECTION_OPEN = {
  progress: (view) => (view.table = true),
  cost: (view, act) => tableKey(view, 'r', act),
  resources: (view, act) => openMonitor(view, act),
  limits: (view) => (view.table = true),
};
const TO_TABLE = new Set(['s', 'g', 'd', 'p', '/']);

function openSection(view, i, act) {
  view.panel = i;
  SECTION_OPEN[PANELS[i]](view, act);
}

// 진행 상황 패널에서 고를 수 있는 세션 (그린 순서). 확인 전 표시를 덧씌운 세션으로 센다 (그리는 쪽과 같게).
const pickable = (view) => pickIds(markUnseen(view.data?.sessions ?? [], view.unseen ?? new Set()), NOW);

function overviewKey(view, key, act) {
  const panel = Math.min(PANELS.length - 1, Math.max(0, view.panel ?? 0));
  if (key === KEY.tab || key === KEY.backTab) {
    view.panel = (panel + (key === KEY.tab ? 1 : PANELS.length - 1)) % PANELS.length;
    return;
  }
  if (/^[1-4]$/.test(key)) return openSection(view, Number(key) - 1, act);
  if (isEnter(key)) {
    if (panel === 0 && view.selectedId != null && pickable(view).includes(view.selectedId)) return enterDetail(view, act);
    return openSection(view, panel, act);
  }
  const step = stepOf(key, 10);
  if (step) {
    if (panel !== 0) return act.notice?.('foot.ovNoRows');
    const ids = pickable(view);
    if (!ids.length) return act.notice?.('foot.ovNoPick');
    const i = ids.indexOf(view.selectedId);
    const id = i < 0 ? ids[step > 0 ? 0 : ids.length - 1] : ids[Math.min(ids.length - 1, Math.max(0, i + step))];
    if (act.select) act.select(id);
    else view.selectedId = id;
    return;
  }
  if (key === ':') return act.notice?.('foot.noCommand');
  // n: 다음 볼 세션을 고르고 진행 상황 패널로 포커스를 옮긴다 (고른 세션이 그 패널에 보인다).
  if (key === 'n') {
    view.panel = 0;
    return act.next();
  }
  if (key === 'f' || key === 'v') {
    tableKey(view, key, act);
    if (!view.focus) act.notice?.(key === 'f' ? 'foot.noFiles' : 'foot.noArtifacts');
    return;
  }
  if (TO_TABLE.has(key)) view.table = true;
  // Tab 은 위에서 받았다. 나머지(Esc 검색어 지우기, y o a c e r m 등)는 표와 같은 뜻으로 바로.
  return tableKey(view, key, act);
}

// Overview 에서 연 세션 표 (#480): Esc·h 는 검색어가 있으면 지우고, 없으면 대시보드로 돌아간다. 나머지는 표 그대로.
// 창이 대시보드 크기보다 작으면 돌아갈 대시보드가 없어 표 상태를 그대로 둔다 (다시 키우면 표가 남아 있다).
function sessionsKey(view, key, act) {
  if (isBack(key) && !view.filter && overviewOn(view)) {
    view.table = false;
    return;
  }
  return tableKey(view, key, act);
}

// 키를 받을 화면은 맨 위 경로가 정한다 (#453, src/ui/route.mjs). 검색 입력은 경로가 아니라 표 위의 입력 상태다.
// 상세·목록에서 받지 않은 키는 표(대시보드)로 넘긴다.
const ROUTE_KEYS = {
  period: (view, key) => periodKey(view, key),
  monitor: monitorKey,
  diff: bodyKey,
  artifact: bodyKey,
  files: (view, key, act) => listKey(view, key, act) || tableKey(view, key, act),
  artifacts: (view, key, act) => listKey(view, key, act) || tableKey(view, key, act),
  detail: (view, key, act) => detailKey(view, key, act) || tableKey(view, key, act),
  table: sessionsKey,
  // 대시보드는 Overview 크기(마지막으로 그린 크기 기준)면 Overview, 아니면 지금 표.
  dashboard: (view, key, act) => (overviewOn(view) ? overviewKey(view, key, act) : tableKey(view, key, act)),
};

function dispatch(view, key, act) {
  if (key === KEY.ctrlC) return act.quit();
  const at = screenOf(view);
  if (at === 'help') return helpKey(view, key, act);
  if (view.searching) return searchKey(view, key, act);
  if (key === '?') {
    view.help = true;
    view.helpScroll = 0;
    return;
  }
  if (key === 'q') return act.quit();
  // t: 테마를 돌린다 (#389). 표·상세·목록·본문(diff·원본) 어디서나 듣는다. 이번 실행에만, 설정 파일은 바꾸지 않는다.
  if (key === 't') return act.cycleTheme?.();
  return ROUTE_KEYS[at](view, key, act);
}

export function onKey(view, key, act) {
  dispatch(view, key, act);
  // 어떤 길로든 표로 돌아왔으면 잠깐 연 패널을 닫는다 (좁은 화면은 접힌 모양으로).
  if (!view.focus) view.detailPeek = false;
}
