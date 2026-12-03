// 첫 실행 토스트(#375)를 본 적 있는지 적는 작은 파일. 캐시 루트(summary.json 옆)에 둔다.
// 버전 폴더 밖이라 캐시 형식이 바뀌어도 다시 뜨지 않는다. 키 체계가 크게 바뀌면 FIRST_RUN_V 를 올려 한 번 더 띄운다.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { renameSync } from './rename.mjs';
import { dirname, join } from 'node:path';
import { CACHE_ROOT, HINTS_NAME } from './cache.mjs';
import { debugIo } from './log.mjs';

export const FIRST_RUN_V = 1;
export const HINTS_FILE = join(CACHE_ROOT, HINTS_NAME);

// 파일이 없거나 깨졌거나 본 판이 지금보다 낮으면 true.
export function firstRunDue({ file = HINTS_FILE } = {}) {
  try {
    const h = JSON.parse(readFileSync(file, 'utf8'));
    return !(Number(h?.firstRun) >= FIRST_RUN_V);
  } catch {
    return true;
  }
}

// 토스트를 띄우는 순간 적는다 (도중에 죽어도 다음엔 안 뜨게). summary.json 과 같이 pid 임시 파일에 쓰고 rename 한다.
// 쓸 수 없으면 false (다음 실행에 다시 뜬다).
export function markFirstRun({ file = HINTS_FILE, now = Date.now() } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(tmp, JSON.stringify({ v: 1, firstRun: FIRST_RUN_V, at: now }), { mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch (e) {
    debugIo('hints', 'hints write failed', e);
    try {
      rmSync(tmp, { force: true });
    } catch {}
    return false;
  }
}
