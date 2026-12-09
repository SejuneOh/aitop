// 본문 전체 보기 공통 틀 (#374): diff 와 아티팩트 원본이 같은 모양으로 머리 줄과 키 줄 사이 전체를 쓴다.
// 상자(W×H) 안에 머리 줄, 본문. 스크롤 위치는 그릴 때 본문 길이에 맞춘다 (End 는 Infinity 로 들어온다).
import { PALETTE } from './theme.mjs';
import { box } from './draw.mjs';

// head(pos, inner, rows): 머리 줄들. pos 는 '40%' 같은 위치 글(본문이 한 쪽에 들면 '').
// scrollKey·pageKey: 본문 종류마다 따로 기억하는 view 필드 ('diffScroll'/'diffPage', 'artScroll'/'artPage').
export function bodyScreen({ title, head, body, W, H, view, scrollKey, pageKey }) {
  const inner = Math.max(1, W - 4);
  const rows = Math.max(1, H - 2);
  // 머리 줄 수를 먼저 정한 뒤 본문 쪽수를 센다.
  const page = Math.max(1, rows - head('', inner, rows).length);
  view[pageKey] = Math.max(1, page - 1);
  const max = Math.max(0, body.length - page);
  const top = Math.min(Math.max(0, view[scrollKey] ?? 0), max);
  view[scrollKey] = top;
  const pos = body.length > page ? `${Math.round(((top + page) / body.length) * 100)}%` : '';
  const lines = [...head(pos, inner, rows), ...body.slice(top, top + page)];
  return box(title, W, H, null, lines.slice(0, rows), 0, PALETTE.focus, true);
}
