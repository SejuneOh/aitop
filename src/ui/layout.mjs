// 화면 배치 (#373, #391): 화면 크기로 최소·좁음·보통·넓음을 정하고, 상세 패널을 열지와 표에 그릴 행을 고른다.
import { callsYou, isStopped } from '../attention.mjs';

// 이보다 작으면 최소 배치(표만). 둘 다 넘어야 보통 배치.
// 30 은 표 상자를 두는 높이(table.mjs TABLE_BOX_H), 100 은 상세 패널이 두 칸으로 나뉘는 폭(detail.mjs NARROW_W)과 같다.
export const MIN_W = 60;
export const MIN_H = 12;
export const NORMAL_W = 100;
export const NORMAL_H = 30;
// 넓음 배치(#391): 이 폭 이상이고 보통 높이를 넘으면 상세를 표 오른쪽 칸에 둔다.
export const WIDE_W = 160;
// 넓음에서 상세 상자 폭의 상한. 상세는 NARROW_W(100) 미만이라야 한 칸 모양이다.
export const WIDE_RW_MAX = 90;
// 상세 패널 최소 높이. 표 줄을 먼저 확보하고 상세는 남는 자리를 쓴다.
export const DETAIL_ROWS = 12;

export function layoutOf(W, H) {
  if (W < MIN_W || H < MIN_H) return 'min';
  if (W < NORMAL_W || H < NORMAL_H) return 'narrow';
  return W >= WIDE_W ? 'wide' : 'normal';
}

// 넓음 배치의 두 상자 폭. 표 상자를 먼저 100칸(안쪽 96 = table.mjs WIDE, 막대 11칸) 남기고 나머지를 상세에 준다.
// 표 상자 폭 + 사이 빈 칸 1 + 상세 상자 폭 = W.
export function wideSplit(W) {
  const right = Math.min(WIDE_RW_MAX, W - 101);
  return { left: W - right - 1, right };
}

// 상세 패널을 열지. view.detailBy 는 배치마다 d 로 고른 값이라 좁음에서 연 것이 보통으로 따라가지 않는다.
// view.showDetail 이 true/false 면 모든 배치에 같은 고정값이다 (시험·픽스처용. bin 은 'auto' 로 둔다).
// view.detailPeek 는 들어가려고 잠깐 연 것 (#374).
export function detailOpen(view, W, H) {
  const lay = layoutOf(W, H);
  if (lay === 'min') return false;
  if (view.detailPeek) return true;
  const v = view.detailBy?.[lay];
  if (typeof v === 'boolean') return v;
  if (typeof view.showDetail === 'boolean') return view.showDetail;
  return lay === 'normal' || lay === 'wide';
}

// 키 처리 쪽에서 지금 배치를 알 때. view.cols·view.rows 는 마지막으로 그린 화면 크기다.
export const viewLayout = (view) => layoutOf(view.cols ?? Infinity, view.rows ?? Infinity);
export const viewDetailOpen = (view) => detailOpen(view, view.cols ?? Infinity, view.rows ?? Infinity);

// 사람이 손대야 하는 세션: 응답 대기 또는 오류로 멈춤.
export const needsYou = (s) => callsYou(s) || isStopped(s);

const isSessionRow = (r) => Boolean(r?.s && !r.m);

// 고른 세션(과 팀원 행)이 k 줄 창에 들도록 창의 첫 행을 고른다.
function windowStart(rows, selRow, lastOfSel, k) {
  let start = Math.min(Math.max(0, lastOfSel - k + 1), Math.max(0, rows.length - k), selRow);
  // 고른 세션이 묶음의 첫 행이고 자리가 남으면 그 묶음 머리도 보이게 한 줄 올린다.
  if (start === selRow && (rows[start - 1]?.g || rows[start - 1]?.remote) && lastOfSel - start + 2 <= k) start--;
  return start;
}

// 표에 그릴 행 번호(오름차순, 표 순서 그대로). 고른 세션이 든 연속 창에, 창 밖의 대기·멈춤 세션 행을 더한다.
// 창을 한 줄씩 줄여 가며 둘이 shown 줄에 들어가는 가장 큰 창을 고른다.
// 대기·멈춤이 shown 보다 많으면 고른 세션 한 줄과 표 순서로 앞의 것부터 남긴다.
export function tableWindow(rows, selRow, lastOfSel, shown) {
  const n = rows.length;
  const all = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
  if (n <= shown) return all(0, n);
  if (shown < 1) return [];
  const attn = all(0, n).filter((i) => isSessionRow(rows[i]) && needsYou(rows[i].s) && (i < selRow || i > lastOfSel));
  for (let k = shown; k >= 1; k--) {
    const start = windowStart(rows, selRow, lastOfSel, k);
    const outside = attn.filter((i) => i < start || i >= start + k);
    if (k + outside.length <= shown) return [...new Set([...outside, ...all(start, start + k)])].sort((a, b) => a - b);
  }
  return [...attn.slice(0, shown - 1), selRow].sort((a, b) => a - b);
}

// 상세(깊이 1, #374)에서 고른 구획: view.section 에 든 것이 없으면 다른 구획, 둘 다 없으면 그대로.
export function sectionOf(view, s) {
  const has = { files: Boolean(s?.files?.length), artifacts: Boolean(s?.artifacts?.length) };
  const want = view?.section === 'artifacts' ? 'artifacts' : 'files';
  const other = want === 'files' ? 'artifacts' : 'files';
  return has[want] || !has[other] ? want : other;
}
