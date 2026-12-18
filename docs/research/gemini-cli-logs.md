# Gemini CLI 기록 형식 조사 (#458)

상위: #452 (M0-6). 결정 Q7: 조사해서 되면 상태·토큰을 붙이고, 어려우면 프로세스만 유지한다.

조사일: 2026-12-17.

## 요약

- **읽을 수 있음.** Gemini CLI 는 세션마다 JSONL 파일 하나를 `~/.gemini/tmp/<프로젝트 slug>/chats/session-<시각>-<id 앞 8자>.jsonl` 에 덧붙여 쓴다.
- 응답(`type: "gemini"`) 줄에 `model` 과 `tokens`(`input`, `output`, `cached`, `thoughts`, `tool`, `total`) 가 들어 있어 토큰·모델·환산 비용을 계산할 수 있다.
- 작업 폴더는 `~/.gemini/projects.json` (경로 → slug) 과 `tmp/<slug>/.project_root` 로 짝지을 수 있다.
- 상태는 "작업 중 / 쉬는 중" 까지는 판정할 수 있지만, "승인 대기" 는 기록에 남지 않아 구분하지 못한다.
- 형식이 2026 년에만 세 번 바뀌었다 (폴더 이름, JSON → JSONL, 덧붙이기용 `$patch` 등). 버전별 변동 위험이 크다.
- **추천: 붙인다** (M4-3 진행). 단, 지금 형식(JSONL, v0.39.0 이후)만 읽고, 모르는 줄은 건너뛰며, 읽지 못하면 지금처럼 프로세스만 보이도록 되돌아간다.

## 조사 방법과 근거

- 이 PC: `which gemini` 결과 없음. `~/.gemini/` 에는 `settings.json`, `GEMINI.md`, `config/`, `antigravity/`, `antigravity-cli/` 만 있고 `tmp/` 와 `projects.json` 이 없다. 즉 **Gemini CLI 를 실행한 적이 없어 실제 기록은 보지 못했다.** 설치·로그인은 하지 않았다 (지시에 따름).
- 공개 소스: `google-gemini/gemini-cli` 기본 브랜치를 `git clone --depth 1` 로 받아 읽기만 했다.
  - 커밋 `34a994f4e4b4017ff3682df2a6da949073b3cbea` (2026-12-16), `packages/cli/package.json` 버전 `0.76.0-nightly.20261215.ga637190d5`.
  - 아래 근거의 경로는 모두 이 커밋 기준이다. 웹 주소는 `https://github.com/google-gemini/gemini-cli/blob/34a994f4e4b4017ff3682df2a6da949073b3cbea/<경로>`.
- 변경 이력: GitHub API (`repos/google-gemini/gemini-cli/commits?path=...`, `compare/<태그>...<커밋>`) 로 확인했다.

## 1. 저장 위치

| 항목 | 위치 | 근거 |
|---|---|---|
| 홈 | `$GEMINI_CLI_HOME` 이 있으면 그것, 없으면 OS 홈. 그 아래 `.gemini` | `packages/core/src/utils/paths.ts:13,22-28`, `packages/core/src/config/storage.ts:54-60` |
| 실행 상태 폴더 | 보통 `~/.gemini`. macOS `sandbox-exec` 샌드박스에서는 `~/.cache/.gemini` | `packages/core/src/config/storage.ts:92-107` |
| 프로젝트 폴더 | `~/.gemini/tmp/<slug>` | `packages/core/src/config/storage.ts:195-197,230-234` |
| slug 표 | `~/.gemini/projects.json` 의 `{"projects": {"<절대 경로>": "<slug>"}}` | `packages/core/src/config/storage.ts:289-303`, `packages/core/src/config/projectRegistry.ts:17-21,202,224` |
| slug 주인 표시 | `~/.gemini/tmp/<slug>/.project_root` (프로젝트 절대 경로 한 줄) | `packages/core/src/config/projectRegistry.ts:24,373-392` |
| 세션 기록 | `tmp/<slug>/chats/session-<YYYY-MM-DDTHH-MM>-<sessionId 앞 8자>.jsonl` (같은 분에 겹치면 `-<n>-` 가 끼어든다) | `packages/core/src/services/chatRecordingService.ts:798-843`, `chatRecordingTypes.ts:13` |
| 서브에이전트 기록 | `tmp/<slug>/chats/<부모 sessionId>/<sessionId>.jsonl` | `chatRecordingService.ts:805-835` |
| `/chat save` (`/resume save`) 체크포인트 | `tmp/<slug>/checkpoint-<태그>.json`, 내용은 `{history, authType}` | `packages/core/src/core/logger.ts:29-32,148,294`, `docs/reference/commands.md:52-100` |
| 입력 기록 | `tmp/<slug>/logs.json` (`sessionId`, `messageId`, `timestamp`, `type`, `message`) | `packages/core/src/core/logger.ts:15,21-27,148-149` |
| 파일 되돌리기 체크포인트 | `tmp/<slug>/checkpoints/` (설정으로 켤 때만) | `packages/core/src/config/storage.ts:365`, `docs/cli/checkpointing.md:35,53` |

- slug 는 프로젝트 폴더 이름을 소문자·`[a-z0-9-]` 로 바꾼 것이고, 겹치면 `-1`, `-2` 를 붙인다 (`projectRegistry.ts:306-320,414-421`). 경로는 `path.resolve` 로 정규화하고 Windows 에서만 소문자로 바꾼다 (`projectRegistry.ts:95-101`).
- 공식 문서는 아직 `~/.gemini/tmp/<project_hash>/chats/` 라고 적지만 (`docs/cli/session-management.md:18`), 코드는 slug 를 쓰고 예전 해시(sha256(경로)) 폴더를 slug 폴더로 옮긴다 (`storage.ts:306-323`). **문서보다 코드를 따른다.**
- 보존: 기본 30일 뒤 자동 삭제 (`general.sessionRetention.maxAge`, `docs/cli/session-management.md:152-186`). aitop 의 7일 장부에는 충분하다.

## 2. 세션 기록(JSONL) 형식

한 줄이 JSON 하나다. 파일 끝에 덧붙이기만 하고(`appendFileSync`), 읽는 쪽은 줄 종류에 따라 상태를 합친다 (`chatRecordingService.ts:955-985`, 읽기 `createJsonlRecordAccumulator` `chatRecordingService.ts:272-610`).

| 줄 종류 | 구별 방법 | 키 | 근거 |
|---|---|---|---|
| 메타데이터 (첫 줄) | `sessionId` 와 `projectHash` 가 있다 | `sessionId`, `projectHash`, `startTime`, `lastUpdated`, `kind` (`main`/`subagent`), `directories` | `chatRecordingTypes.ts:174-184`, `chatRecordingService.ts:875-883` |
| 메시지 | `id` 가 있고 `$patch` 가 없다 | `id`, `timestamp`, `type`, `content`, `displayContent` | `chatRecordingTypes.ts:45-88`, `chatRecordingService.ts:89` |
| 메타 갱신 | `$set` | `lastUpdated`, `summary`, `memoryScratchpad` 등 (옛 파일은 `messages` 전체) | `chatRecordingTypes.ts:167-172`, `chatRecordingService.ts:1068` |
| 부분 수정 | `$patch` | `id`, `content`, `toolCalls`, `updates`, `removeIds`, `orderIds` | `chatRecordingTypes.ts:145-165`, `chatRecordingService.ts:1724-1734` |
| 되감기 | `$rewindTo` | 메시지 id. 그 뒤 메시지를 버린다 | `chatRecordingTypes.ts:141-143`, `chatRecordingService.ts:328,1510` |

메시지 `type` 은 `user`, `gemini`, `info`, `error`, `warning` 이다. `gemini` 만 다음 키를 더 가진다 (`chatRecordingTypes.ts:73-83`).

- `model`: 모델 이름 (예: `gemini-2.5-pro`, `gemini-3.8-flash`. 이름 목록은 `packages/core/src/config/models.ts:59-79`)
- `tokens`: `{input, output, cached, thoughts, tool, total}`. API 응답의 `promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount`, `toolUsePromptTokenCount`, `totalTokenCount` 를 그대로 옮긴다 (`chatRecordingTypes.ts:20-27`, `chatRecordingService.ts:1171-1199`)
- `toolCalls[]`: `id`, `name`, `args`, `result`, `status`, `timestamp`, `agentId`, `displayName`, `description`, `resultDisplay` (`chatRecordingTypes.ts:55-68`)
- `thoughts[]`: 생각 요약과 시각

**같은 id 의 메시지가 여러 번 나온다.** 토큰이 늦게 오거나 도구 호출 결과가 붙으면 메시지 전체를 다시 덧붙인다 (`pushMessage`, `chatRecordingService.ts:1071-1090,1186-1188,1282`). 읽는 쪽은 id 로 묶어 마지막 줄을 써야 하고, 줄마다 토큰을 더하면 두 번 센다.

## 3. aitop 이 읽을 수 있는 것

| 항목 | 가능 여부 | 방법과 근거 |
|---|---|---|
| 세션 목록·시작·마지막 갱신 | 가능 | 메타 줄 `startTime`, `$set.lastUpdated` (메시지마다 갱신, `chatRecordingService.ts:1138`). 파일 수정 시각도 쓸 수 있다 |
| 모델 | 가능 | `gemini` 메시지의 `model`. 세션 중 모델이 바뀌면 메시지마다 다르다 |
| 토큰 (입력·출력·캐시·생각·도구) | 가능 | `tokens`. 응답마다 하나이므로 id 로 중복을 없앤 뒤 더한다 |
| 환산 비용 | 대부분 가능 | `src/pricing.mjs` 의 `geminiPrice` 는 모델 이름이 표와 정확히 같아야 값을 준다 (`src/pricing.mjs:310-324`). Gemini CLI 기본 모델 `gemini-2.5-pro`, 미리보기 `gemini-3-pro-preview` 등은 표에 없어 가격을 더해야 한다. `thoughts` 를 출력으로 칠지 정해야 한다 |
| 컨텍스트 사용량 | 근사 가능 | 마지막 응답의 `tokens.input` 이 그 순간 보낸 프롬프트 크기다. 창 크기는 `src/pricing.mjs:70` 의 `gemini-` 기본값 |
| 작업 폴더·프로젝트 매칭 | 가능 | 프로세스 cwd → `projects.json` 에서 slug → `tmp/<slug>/chats/`. `.project_root` 로 거꾸로도 찾는다. `/dir add` 로 더한 폴더는 `directories` |
| 실행 중 세션 짝짓기 | 근사 | 파일을 열어 둔 채 쓰지 않아(`appendFileSync` 가 매번 열고 닫는다) `/proc/<pid>/fd` 짝짓기(agy 방식)는 안 된다. 같은 slug 의 가장 최근 파일, 또는 프로세스 시작 시각과 `startTime` 이 가까운 파일로 짝짓는다 |
| 상태: 작업 중 | 가능 | 마지막 메시지가 `user` 이거나, 마지막 `gemini` 메시지의 `toolCalls` 중 `status: "scheduled"` 가 남아 있으면 작업 중. 도구 호출은 예약 시점에 `scheduled` 로 바로 쓰고 끝나면 `success`/`error`/`cancelled` 로 다시 쓴다 (`packages/core/src/core/geminiChat.ts:1914-1943,1960-1994`, 상태 값 `packages/core/src/scheduler/types.ts:26-34`) |
| 상태: 쉬는 중 | 가능 | 마지막이 `gemini` 이고 남은 도구 호출이 없으면 답을 마치고 입력을 기다리는 것 |
| 오류 | 가능 | `type: "error"` 메시지, 도구 호출 `status: "error"` |
| 사건(도구 이름·대상) | 가능 | `toolCalls[].name`, `description`, `args` (본문은 화면에 옮기지 않고 도구 이름과 대상 경로만) |
| 서브에이전트 | 가능 | `chats/<부모 id>/` 아래 파일, 메타 `kind: "subagent"`, `subagentMetadata` |

## 4. 못 하는 것

- **승인 대기 구분 불가.** `awaiting_approval` 상태는 기록에 쓰지 않는다. 예약(`scheduled`) 뒤 끝난 상태만 쓰므로, 도구가 실행 중인지 사용자의 승인을 기다리는지 알 수 없다 (`geminiChat.ts:1935`, `recordCompletedToolCalls` `geminiChat.ts:1960-1994`).
- **응답 스트리밍 중 표시 불가.** 응답은 스트림이 끝난 뒤 한 번에 기록한다 (`geminiChat.ts:1883-1912`). 긴 응답을 만드는 동안은 "마지막이 user" 로만 보인다.
- **프로세스가 죽은 세션.** 끝났다는 표시가 기록에 없다. 프로세스 유무로만 끝났는지 안다.
- **실행 기록이 없는 경우.** 디스크가 가득 차면 기록을 멈춘다 (`ENOSPC`, `chatRecordingService.ts:985-988`).
- **같은 폴더에서 동시에 여러 개.** cwd 만으로는 어느 파일이 어느 프로세스인지 확정하지 못한다 (위 "실행 중 세션 짝짓기").
- **로컬 텔레메트리는 기본으로 꺼져 있다.** `telemetry.enabled` 기본 `false` 이고, 켜도 사용자가 `outfile` 을 정해야 파일로 남는다 (`docs/cli/telemetry.md:40-46,210-220`). 사용자에게 설정을 바꾸라고 할 수 없으므로 aitop 의 근거로 쓰지 않는다. 다만 켠 사람에게는 `gemini_cli.api_response` 의 토큰 필드(`docs/cli/telemetry.md:519-534`)가 같은 값을 준다.

## 5. 버전별 변동 위험

| 시기 | 변경 | 처음 포함한 정식 태그 (확인한 범위) | 근거 |
|---|---|---|---|
| 2025-08 | 세션 자동 저장 도입 (`session-*.json`, JSON 파일 하나) | 확인 안 함 | 커밋 `36ea986cf` (#5221), `b5dd6f9ea` (#6721) |
| 2026-02-06 | 프로젝트 폴더 이름을 sha256 해시에서 slug 로 (`projects.json` 도입) | v0.29.0 | 커밋 `6fb3b0900` (#17901) |
| 2026-04-09 | 기록을 JSON 에서 JSONL 덧붙이기로 | v0.39.0 | 커밋 `f74491358` (#23749) |
| 2026-10-01 | `$patch`·`$rewindTo` 와 메모리 창 도입 | v0.64.0 | 커밋 `d1cc08a8a` (#29568) |
| 2026-11 | 취소된 도구 기록, 재개 관련 수정 | 확인 안 함 | 커밋 `5e2f62e77` (#30204), `e3ee5bc6f` (#30186) |

- 1년 사이 저장 방식이 세 번 바뀌었고 nightly 가 매일 나온다. 형식이 또 바뀔 가능성이 높다.
- 옛 `.json` 파일은 다음에 재개할 때 `.jsonl` 로 옮긴다 (`chatRecordingService.ts:750-760,1004-1006`). 옮기지 않은 옛 파일이 남아 있을 수 있다.
- 공식 문서가 코드보다 늦다 (slug 와 `<project_hash>` 표기).

## 6. aitop 현재 코드와 어긋난 점

- `src/sources/gemini.mjs:1-25`: 프로세스만 보고 `cost: null`, 토큰 0 으로 둔다.
- `src/doctor.mjs:24`: `GEMINI_HOME` 환경변수를 본다. Gemini CLI 가 쓰는 것은 `GEMINI_CLI_HOME` 이고, 그 값은 `.gemini` 를 붙이기 전의 홈이다 (`paths.ts:22-28`). 후속 이슈에서 맞춘다.
- `src/doctor.mjs:185-186`: `tmp` 아래 깊이 3 까지의 `.json`/`.jsonl` 중 가장 최근 파일의 키를 보인다. `logs.json`, `checkpoint-*.json` 도 걸려서 세션 기록 대신 그 키가 보일 수 있고, 서브에이전트 기록(깊이 4)은 빠진다.

## 7. 결론과 추천

- 결론: **읽을 수 있음.** 기록 위치, 작업 폴더 매칭, 모델, 토큰, 작업 중/쉬는 중 판정 근거가 모두 기록에 있다. 승인 대기와 스트리밍 중은 구분할 수 없다.
- 추천: **붙인다** (M4-3 진행). 조건:
  1. JSONL(v0.39.0 이후) 만 읽는다. 옛 `.json` 은 읽지 않고 `--doctor` 에 "옛 형식" 으로만 보인다.
  2. 모르는 줄·키는 건너뛰고, 메타 줄이 없거나 하나도 못 읽으면 지금처럼 프로세스만 보인다.
  3. 실제 기록이 이 PC 에 없으므로, 구현 전에 Gemini CLI 를 쓰는 환경에서 `aitop --doctor` 로 키 이름을 한 번 확인한다 (본문은 보지 않는다).

## 8. 후속 이슈 초안 (M4-3)

- 제목: `feat(gemini): Gemini CLI 세션 기록에서 상태·토큰 읽기`
- 상위: #452, 의존: #458
- 범위:
  - `~/.gemini/projects.json` 과 `tmp/<slug>/.project_root` 로 cwd → slug 를 찾고 `tmp/<slug>/chats/session-*.jsonl`(서브에이전트는 하위 폴더)을 읽는다. 홈은 `GEMINI_CLI_HOME` 을 따른다.
  - 줄 종류(메타·메시지·`$set`·`$patch`·`$rewindTo`)를 합쳐 메시지를 id 로 묶는다. 이어 읽기는 기존 `JsonlTail` 을 쓴다.
  - 모델·토큰 합계·환산 비용(`geminiCost`, Gemini CLI 모델 가격 추가)·컨텍스트 근사·도구 사건·작업 중/쉬는 중 상태.
  - 실행 중 짝짓기: cwd 와 프로세스 시작 시각. 못 하면 프로세스만.
  - `src/doctor.mjs` 의 `GEMINI_HOME` → `GEMINI_CLI_HOME`, 세션 기록만 골라 키 이름 보이기.
  - 7일 장부에 Gemini 줄 추가.
- 끝났다는 기준:
  - 이 문서의 형식대로 만든 시험 기록(본문 없는 가짜 값)으로 토큰 합계가 같은 id 중복을 두 번 세지 않는 것을 시험한다.
  - `$rewindTo` 뒤 메시지가 빠지고, `scheduled` 가 남으면 작업 중, 아니면 쉬는 중으로 판정하는 시험.
  - 기록이 없거나 읽지 못하면 지금과 같은 프로세스만 화면이 나오는 시험.
  - 실제 Gemini CLI 기록으로 `--doctor` 에서 키 이름과 세션 수가 보이는 것을 한 번 확인.

## 확인하지 못한 것

- 이 PC 에 Gemini CLI 가 없어 실제 기록 파일을 보지 못했다. 위 내용은 모두 소스와 문서 기준이다.
- Windows 원본 경로(WSL 에서 Windows 홈의 `.gemini`)에 Gemini CLI 기록이 있는지는 보지 않았다.
- 2025-08 도입과 2026-11 수정이 처음 들어간 정식 태그는 확인하지 않았다.
- `thoughts` 토큰이 `output` 에 이미 포함되는지(API 의 `candidatesTokenCount` 정의)는 확인하지 않았다. 비용 계산 전에 확인한다.
