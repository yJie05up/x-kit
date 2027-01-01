<div align="center">
  <img src="assets/logo.svg" width="68" height="68" alt="X Kit logo" />
  <h1>X Kit</h1>
  <p>로컬 전용, 플로팅 없는 통합 X(<code>x.com</code> / <code>twitter.com</code>) 유저스크립트</p>
  <p>
    <a href="https://github.com/yJie05up/x-kit/releases/tag/v1.2.1"><img src="https://img.shields.io/badge/version-1.2.1-0f1419?style=flat-square" alt="Version 1.2.1" /></a>
    <a href="https://github.com/yJie05up/x-kit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/yJie05up/x-kit/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status" /></a>
    <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f1419?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/JavaScript%20%26%20CSS-0f1419?style=flat-square" alt="JavaScript & CSS" />
    <img src="https://img.shields.io/badge/dependencies-0-0f1419?style=flat-square" alt="Zero dependencies" />
    <img src="https://img.shields.io/badge/Tampermonkey%20%7C%20ScriptCat-1d9bf0?style=flat-square" alt="Tampermonkey | ScriptCat" />
  </p>
  <p>
    <a href="https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js"><img src="https://img.shields.io/badge/Install%20X%20Kit-One%20Click-0f1419?style=for-the-badge" alt="X Kit 원클릭 설치" /></a>
  </p>
  <p>
    <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong>
  </p>
</div>

X Kit(v1.2.1)는 Tampermonkey와 ScriptCat에서 동작하는 로컬 전용 X(`x.com` / `twitter.com`) 유저스크립트입니다. 프로필과 북마크 랭킹, 홈 타임라인 기록, 원본 미디어 저장, Markdown 내보내기, 재생 제어, 선택형 화면 정리를 하나의 Shadow DOM 드로어(`#xkit-ui`)에 담았습니다. 화면 모서리에 떠 있는 플로팅 버튼은 두지 않습니다.

모든 모듈은 네트워크 훅(`fetch` / `XHR`) 하나와 SPA 라우트 감시자 하나를 공유하며, 외부 `@require` 의존성이 없습니다.

![라이트 테마 Top 게시물 및 북마크 화면](assets/preview-top-light.png)

## 주요 기능

### Top 게시물과 북마크

- GraphQL 응답(`api.x.com` / `x.com`)에서 게시물을 수집하며, 응답을 얻지 못하면 두 가지 레이아웃을 지원하는 DOM 폴백으로 보완합니다.
- 자동 스캐너는 HTTP 429 요청 제한을 만나면 자동으로 일시정지합니다.
- 프로필 타임라인과 다중 작성자 `/i/bookmarks`(폴더별 독립 캐시 포함)를 Heat(`좋아요×1 + 리포스트×3 + 인용×3.5 + 북마크×2.5 + 답글×2 + 조회×0.01`), 좋아요, 조회수, 리포스트, 북마크, 답글, 참여율, 최신순으로 정렬합니다.
- 기간, 미디어 유형, 리포스트·답글 제외, 최소 좋아요, 키워드로 필터링하고, 오래된 게시물은 X 고급 검색으로 바로 이동할 수 있습니다.
- CSV(북마크 모드에서 작성자 열 포함), JSON, Markdown 내보내기를 지원하며, 한 번에 최대 30개 게시물까지 일괄 저장(5 / 10 / 20개 프리셋)할 수 있습니다.

### Home Timeline Rewind(홈 기록)

- `/home`에서 지나친 게시물을 오리진 단위 IndexedDB(`xkit-rewind-v1`, 최대 3,000개, 폴백 키 `xkit-rewind-items`)에 자동으로 저장합니다.
- 한중일 텍스트의 공백 차이를 무시하는 검색과 이미지, 동영상, 인용, 리포스트 필터를 지원합니다.
- 세션마다 고정 구분선으로 묶어 보여 주며, 각 카드에서 미디어 저장과 Markdown 내보내기를 바로 실행할 수 있습니다.

![다크 테마 Home Timeline Rewind 화면](assets/preview-rewind-dark.png)

### 원본 미디어 다운로더

- 이미지는 원본 해상도(`name=orig`)로 저장하고, 동영상과 GIF는 최고 화질 MP4 또는 최소 용량 MP4 중에서 고릅니다.
- 미디어가 여러 개인 게시물은 내장 PKWARE STORE 모드 인코더로 ZIP으로 묶습니다(외부 라이브러리 없음, 파일당 128 MB 제한).
- 브라우저 기본 다운로드 폴더 아래 하위 폴더(`GM_download`)와 File System Access API로 승인한 로컬 폴더 직접 쓰기(`xmd-save-handles-v1`)를 모두 지원합니다.
- 파일명 템플릿에서 `{user-name}`, `{user-id}`, `{date-time}`, `{status-id}`, `{file-type}`, `{index}` 토큰을 사용할 수 있습니다.

### Downloads 탭

- **All**, **Active**, **History**, **Failed** 필터와 파일명, 작성자, 게시물 ID, 저장 경로 기준 실시간 검색을 제공합니다.
- 항목별로 **Cancel**, **Retry**, **Remove**, **Re-download**(해당 클릭 한 번만 `skipSaved` 건너뜀)를 실행할 수 있습니다.
- **Clear records**는 2단계 확인을 거쳐 실행하며 진행 중인 다운로드는 유지합니다.
- **Locate** / **Preview** 모달:
  - 승인된 로컬 폴더(`xmd-save-handles-v1`): 읽기 전용 파일 존재 확인, `URL.createObjectURL` 기반 이미지·동영상 미리보기(닫을 때 해제), 전체 경로 복사, `explorer /select,"..."` 명령 복사(특수 문자가 포함된 경로에서는 생략).
  - 브라우저 다운로드 하위 폴더: 상대 경로 복사와 `Ctrl+J` 안내.
- 다운로드 기록을 Markdown, CSV, JSON으로 내보낼 수 있습니다.

### 스레드와 아티클 Markdown 내보내기

- DraftJS 기반 X 아티클과 이어지는 자기 스레드를 `TweetDetail` GraphQL(DOM 폴백 병행)에서 추출해 Markdown으로 변환합니다.
- Top 카드, Rewind 카드, 게시물 액션 바의 `Copy MD` 버튼을 클릭하면 복사하고, `Shift+Click`하면 `.md` 파일로 저장합니다.

### 읽기와 재생 설정

네 모듈 모두 기존 네트워크 훅과 증분 감시만 사용하며 주기적 폴링을 돌리지 않습니다.

| 모듈 | 기본값 | 동작 |
| --- | --- | --- |
| M1 정확한 로컬 날짜·시간 | 켜짐 | 상대 시각을 4가지 형식(`26/12/28(Mo) 21:16`, `2026-12-28 21:16`, `2026-12-28 21:16:05`, `2026/12/28(Mo) 21:16`) 중 하나로 바꾸고, 툴팁에 `YYYY-MM-DD HH:MM:SS`를 남깁니다. |
| M2 HLS 최고 비트레이트 | 켜짐 | `.m3u8` 마스터 플레이리스트에서 가장 높은 `BANDWIDTH`(동률이면 고해상도)만 유지합니다. 오디오·자막 트랙은 보존하고, 형식이 잘못된 목록은 그대로 통과시킵니다. |
| M3 타임라인 이미지 원본 비율 | 꺼짐 | CSS `contain`을 적용해 타임라인 이미지를 잘리지 않게 표시합니다. |
| M4 동영상 재생 제어 | 꺼짐 | 자동 반복 끄기(JS 즉시 재재생 차단 포함)와 재생 시 자동 음소거 해제를 각각 켜거나 끌 수 있습니다. 사용자가 직접 음소거한 상태는 유지합니다. |

### Clean Focus(선택 사항)

모든 항목이 기본으로 꺼져 있으며, 계정 설정을 건드리지 않고 즉시 적용됩니다.

- 광고 게시물 숨기기.
- 트렌드, Grok(`grokImgGen` 및 Grok 액션 버튼 포함), Premium 요소 숨기기.
- 우측 하단 메시지(DM) 드로어 숨기기.
- 라이트 테마 전용 따뜻한 배경색(`#fdfdf5`).
- 화면 너비 `>=1280px`에서 데스크톱 타임라인 열을 `680px`로 확장(대화상자 내부는 `600px` 유지).
- `/home` 방문 시 한 번만 **팔로잉** 탭으로 전환.

![라이트 테마 설정 화면](assets/preview-settings-light.png)

## 기본 앵커와 인터페이스

- **왼쪽 내비게이션 버튼(`#xkit-nav-btn`)**: X의 **더 보기** 버튼 위에 배치합니다. 내비게이션 너비에 따라 텍스트 모드와 아이콘 전용 모드로 전환되며, 다운로드가 진행 중일 때 단색 배지를 표시합니다.
- **프로필 헤더 버튼(`#xkit-profile-top-btn`)**: 프로필 페이지에서만 헤더 버튼 옆에 나타나며 캐시된 수집 건수를 보여 줍니다.
- **플로팅 요소 없음**: 화면 하단 모서리에 상주 버튼을 띄우지 않습니다.
- **테마 동기화**: X의 `light`, `dim`, `dark` 테마를 페이지 앵커와 `#xkit-ui`에 함께 반영합니다.
- **언어 전환**: 기본값은 영어이며 **Settings**에서 `English / 简体中文`을 바로 바꿀 수 있습니다.

![X Kit 아키텍처](assets/architecture.png)

## 단축키

| 단축키 | 동작 |
| --- | --- |
| `Alt+T` | **Top** / **Bookmarks** 탭 열기 |
| `Alt+R` | **Rewind** 탭 열기 |
| `Alt+D` | **Downloads** 탭 열기 |
| `Alt+X` | 현재 문맥에 맞는 기본 탭으로 드로어 열기/닫기 |
| `Esc` | 열린 모달 또는 드로어 닫기 |

X 입력창이나 게시물 작성란에 포커스가 있을 때는 동작하지 않으며, `#xkit-ui` 내부 키 이벤트는 X 전역 단축키로 전달되지 않습니다.

## 설치 방법

Tampermonkey를 권장하며 ScriptCat도 지원합니다.

1. **Microsoft Edge**(`edge://extensions/`) 또는 **Google Chrome / Chromium**(`chrome://extensions/`)을 열고 **개발자 모드**를 켠 뒤, Tampermonkey(또는 ScriptCat) 세부 정보에서 **사용자 스크립트 허용**을 활성화합니다.
2. **[X Kit 설치](https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js)**를 열거나, Tampermonkey의 **유틸리티 → 파일에서 가져오기**로 `dist/x-kit.user.js`를 불러와 설치합니다(브라우저 창으로 드래그 앤 드롭도 가능).
3. 승인된 로컬 폴더 대신 브라우저 기본 다운로드 하위 폴더를 쓴다면, Tampermonkey **설정 → 구성 모드: 고급 → 다운로드 BETA → 다운로드 모드**를 **Browser API**로 설정해 템플릿 파일명이 그대로 적용되게 합니다.
4. 요청 시 `@connect` 호스트(`api.x.com`, `api.twitter.com`, `cdn.syndication.twimg.com`, `pbs.twimg.com`, `video.twimg.com`)를 허용하고 `x.com`을 새로 고칩니다.

### ScriptCat과 Tampermonkey 간 마이그레이션

1. 기존 확장 프로그램에서 **X Kit → Settings → Migration & backup → Export backup**을 눌러 `x-kit-backup.json`(`xkit-prefs`, `xmd-plus-settings`, `xmd-plus-history`)을 저장합니다.
2. 새 확장 프로그램에 `dist/x-kit.user.js`를 설치하고, 훅이 중복되지 않도록 이전 스크립트를 끄거나 삭제합니다.
3. `x.com`을 새로 고친 뒤 설정에서 **Import backup**을 실행합니다. 승인된 폴더(`xmd-save-handles-v1`), Rewind 기록(`xkit-rewind-v1`), Top / Bookmarks 캐시(`xkit-top-v1`)는 `x.com` IndexedDB에 남아 그대로 유지됩니다.

## 저장소 키

| 키 / 저장소 | 용도 |
| --- | --- |
| `xkit-prefs` | 언어, 모듈 토글, 읽기·재생 설정, 날짜 형식, Clean Focus 토글, 마지막 탭, Top 게시물 설정 |
| `xmd-plus-settings` | 파일명 템플릿, 동시 다운로드 수, 동영상 화질, 저장 폴더, ZIP 및 기록 옵션 |
| `xmd-plus-history` | 완료된 다운로드 기록(최근 2,000건) |
| `xmd-plus-query` | 캐시된 GraphQL `TweetResultByRestId` / `TweetDetail` 쿼리 템플릿 |
| `xmd-save-handles-v1`(IndexedDB) | 승인된 File System Access 디렉터리 핸들 |
| `xkit-rewind-v1`(IndexedDB) | 홈 기록(최대 3,000건, 폴백 키 `xkit-rewind-items`) |
| `xkit-top-v1`(IndexedDB) | 프로필, `__bookmarks__`, 폴더별 `__bookmarks__:<folderId>` 캐시(키당 최대 5,000건, `sessionStorage` 폴백 `xtp_cache_v1:*` 200건) |

## 개발 및 검증

**Node.js >= 20**이 필요합니다(`npm install` 불필요).

```bash
npm run verify   # build + test + bench 한 번에 실행

# 개별 실행
npm run build    # 또는: node tools/build.mjs
npm test         # 또는: node --test tests/*.test.cjs
npm run bench    # 또는: node tests/perf-bench.mjs
```

`node tools/build.mjs`는 `dist/x-kit.user.js`를 빌드하고 `vm.Script`로 문법을 검사합니다.

관련 문서: [변경 기록](../CHANGELOG.md) · [기여 가이드](../CONTRIBUTING.md) · [보안 정책](../SECURITY.md)

## 면책 조항

X Kit은 로컬에서만 실행되는 독립적인 브라우저 도구이며, X Corp.와 관련이 없거나 승인받지 않았습니다. 모든 저장, 파싱, ZIP 압축, 내보내기는 브라우저 내부에서 처리되며 외부 서버로 데이터를 보내지 않습니다. 저작권과 플랫폼 요청 제한 준수 책임은 사용자에게 있습니다.

## 라이선스

MIT License — Copyright (c) 2026 yJie05up. 자세한 내용은 [LICENSE](../LICENSE)를 참고하세요.
