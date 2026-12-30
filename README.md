# 타고 · 청주 버스

청주시 주변 버스정류장과 실시간 도착 정보, 버스 노선·차량 위치를 보고 목적지까지 탈 버스를 찾는 모바일 웹입니다. Node.js 22 이상에서 별도 패키지 설치 없이 실행합니다. 화면은 최대 480px의 모바일 폭으로 표시합니다.

## 바로 실행

`C:\workspace\map\tago-mobile` 폴더의 **`start-preview.cmd`를 더블클릭**하세요. 실행 창을 열어둔 상태에서 PC 브라우저로 http://127.0.0.1:3000 에 접속합니다. 창을 닫으면 서버도 종료됩니다.

`start-preview.cmd`는 같은 포트에서 실행 중인 서버가 청주 앱인지 응답을 확인하고, Windows에서 포트 소유 프로세스가 해당 Node 서버 스크립트인지 확인한 뒤 재시작합니다. 다른 앱이나 확인할 수 없는 프로세스는 종료하지 않습니다. 자동 확인이 제한되면 기존 실행 창에서 Ctrl+C로 종료한 뒤 다시 실행합니다. 새 실행 파일은 서버 코드 변경을 자동으로 감지합니다. http://127.0.0.1:3000/api/health 에서 `revision: cheongju-tago-r5`가 표시되는지 확인하면 최신 서버인지 구분할 수 있습니다. 이 주소에는 인증키가 표시되지 않습니다. 화면이 이전 모습이면 브라우저에서 강력 새로고침합니다.

터미널에서 실행하려면:

```powershell
cd C:\workspace\map\tago-mobile
npm.cmd run dev
```

휴대폰에서는 PC와 같은 Wi-Fi에 연결하고 실행 로그의 `http://PC의IP:3000` 주소로 접속합니다. Windows 방화벽에서 Node.js의 개인 네트워크 접근이 허용되어 있어야 합니다. HTTP로도 화면은 볼 수 있지만 휴대폰 GPS는 HTTPS 배포 주소에서 사용할 수 있습니다. PC의 localhost는 예외입니다.

## 필요한 키는 두 개

`.env.example`을 같은 폴더의 `.env`로 복사하고 아래 값을 입력한 뒤 서버를 다시 시작하세요. `.env`는 Git에 포함하지 않습니다. 기존 버전의 ODsay·서울 버스·지하철 키는 더 이상 사용하지 않습니다.

```dotenv
DEMO_MODE=auto
PORT=3000
KAKAO_JS_KEY=발급받은_JavaScript_키
TAGO_API_KEY=발급받은_공공데이터포털_인증키
```

| 설정 | 발급처 | 용도 |
| --- | --- | --- |
| `KAKAO_JS_KEY` | [카카오 개발자센터](https://developers.kakao.com/) | 카카오 지도·청주 장소 검색 |
| `TAGO_API_KEY` | [공공데이터포털](https://www.data.go.kr/) | 청주 정류장·도착·노선·차량 위치 |

카카오는 앱 생성 후 **JavaScript 키**를 사용하고 `http://localhost:3000`, `http://127.0.0.1:3000`, 실제 배포 주소를 해당 키의 JavaScript SDK 도메인에 등록합니다. [지도 API 안내](https://apis.map.kakao.com/web/guide/)

휴대폰에서 PC의 Wi-Fi 주소로 접속할 경우 그 주소도 등록합니다. 예를 들어 `http://192.168.219.100:3000`이며 PC의 실제 IP가 다르면 실제 주소를 사용합니다. 지도는 버스 API 조회와 병렬로 연결합니다. 카카오 지도 연결이 실패하거나 키가 없으면 OpenStreetMap 기본 지도를 표시하고 상태 버튼에서 안내를 확인할 수 있습니다. 기본 지도에서는 정류장 검색과 지도 선택을 사용할 수 있으며 일반 장소 검색은 카카오 연결 시 지원합니다. 기본 지도는 화면에 보이는 타일만 요청하고 저작자 표시를 유지합니다. [OpenStreetMap 타일 사용 정책](https://operations.osmfoundation.org/policies/tiles/)

공공데이터포털에서는 아래 **국토교통부 TAGO 서비스 네 개를 각각 활용신청**합니다. 승인된 인증키를 `TAGO_API_KEY`에 넣습니다. Decoding 키를 권장하며 Encoding 키도 한 번 디코딩해 사용합니다.

| 신청할 서비스 | 사용 기능 |
| --- | --- |
| [TAGO 버스정류소정보](https://www.data.go.kr/data/15098534/openapi.do) | GPS 반경 500m 정류장 검색, 정류장 경유 노선 |
| [TAGO 버스도착정보](https://www.data.go.kr/data/15098530/openapi.do) | 도착 예정 시간과 남은 정류장 수 |
| [TAGO 버스노선정보](https://www.data.go.kr/data/15098529/openapi.do) | 노선 기본 정보, 순서대로 정차 정류장 조회 |
| [TAGO 버스위치정보](https://www.data.go.kr/data/15098533/openapi.do) | 운행 중인 버스의 GPS 좌표 |

## GitHub Actions 자동 배포

`.github/workflows/deploy.yml`은 PR과 `main` 푸시에서 테스트와 Worker 빌드를 실행합니다. 테스트와 빌드가 모두 성공하면 `main` 푸시에서 Cloudflare Worker로 자동 배포합니다.

1. [Cloudflare 대시보드](https://dash.cloudflare.com/)의 **Workers & Pages → Overview**에서 계정 ID를 복사합니다.
2. [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens)에서 토큰을 만들고 배포할 계정만 권한 범위에 선택합니다. Cloudflare 문서의 **Edit Cloudflare Workers** 권한을 사용합니다.
3. GitHub 저장소 `pjmoo/cheongju-busstop`의 **Settings → Secrets and variables → Actions → New repository secret**에서 다음 네 값을 각각 등록합니다.

| Secret 이름 | 넣을 값 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 방금 만든 Cloudflare API 토큰 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID |
| `TAGO_API_KEY` | `.env`에서 쓰는 TAGO 키 |
| `KAKAO_JS_KEY` | `.env`에서 쓰는 카카오 JavaScript 키 |

4. GitHub **Actions** 탭에서 `Test and deploy` 실행 결과를 확인합니다. 성공하면 Worker 주소가 `https://cheongju-busstop.<계정 서브도메인>.workers.dev` 형태로 생성됩니다.
5. 그 Worker 주소를 카카오 개발자센터 앱의 JavaScript SDK 도메인 허용 목록에 추가합니다. 브라우저 주소에 표시된 `https://` 도메인을 등록합니다.

Cloudflare가 아직 GitHub 저장소 연결을 요구하면 Workers & Pages에서 Worker 이름을 `cheongju-busstop`으로 만들어 저장소 `pjmoo/cheongju-busstop` 및 기본 `main` 브랜치에 연결합니다. 저장소의 `wrangler.jsonc`도 같은 이름을 사용합니다.

Cloudflare 토큰, 계정 ID, TAGO 키와 카카오 키는 GitHub Actions Secrets에 저장합니다. `.env`를 GitHub에 올릴 필요는 없습니다. [Cloudflare 공식 Actions 배포 안내](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

청주는 [TAGO 실시간 연계 지역](https://tago.go.kr/v5/link/current_data.jsp)에 포함되어 있습니다. 서버의 도시 코드는 청주시 `33010`이며, 정류장·노선 ID는 TAGO가 반환한 `CJB...` 값을 그대로 사용합니다. 서로 다른 제공자의 ID를 변환하지 않습니다. 도착·노선·차량 정보 조회에는 서버가 도시 코드를 고정해 전달합니다. 주변 검색은 API가 반환한 도시 코드와 ID를 확인해 청주시 정류장만 표시합니다.

## 샘플과 실제 정보

- `DEMO_MODE=auto`: `TAGO_API_KEY`가 없으면 샘플, 있으면 실제 TAGO API
- `DEMO_MODE=true`: 항상 샘플
- `DEMO_MODE=false`: 실제 API만 사용하며 키가 없으면 연결 오류 안내

샘플의 기본 위치는 **청주 성안길 주변**입니다. 화면의 정류장 위치·방향·노선·차량 위치·도착 시간은 모두 미리보기용이며 실제 운행 자료가 아닙니다. 샘플 상태에서 GPS를 허용해도 청주 샘플을 내 위치의 실제 정류장으로 표시하지 않습니다. 카카오 키만 넣은 경우 실제 지도 위에 가상 정류장이 표시됩니다.

실제 API 오류는 샘플 정보로 대체하지 않습니다. 정류장 경유 노선 또는 도착 정보 한쪽만 가져오지 못하면 확인 가능한 정보와 함께 안내를 표시합니다. 차량 위치 조회가 실패해도 노선의 정류장 목록은 볼 수 있습니다. 정보가 없는 시간과 API 오류를 구분합니다.

## 화면과 범위

- 청주시 버스만 표시하는 모바일 지도와 하단 패널
- 현재 위치의 반경 500m 정류장 검색, 지도 이동 후 재검색
- **청주 중심으로** 버튼으로 기본 위치 복귀
- 현재 정류장 목록의 이름·정류장 번호 검색
- 주변 3개 정류장의 도착 정보 미리보기, 정류장 선택 시 전체 도착 정보·남은 정류장 수·경유 노선
- 출발지와 목적지를 장소·청주 전체 정류장 검색, 현재 위치 또는 지도 중심으로 선택
- **버스 찾기**로 직행 우선 추천, 없으면 같은 정류장에서 1회 환승 경로 검색
- 추천 카드에서 승차·하차 정류장, 노선 번호, 도보·탑승 시간과 경로 연결선 확인
- 노선 선택 시 정류장을 바꿔 실시간 도착 시간표, 기점 첫차·막차, 정차 순서와 차량 위치 확인
- 화면을 보는 동안 도착·차량 정보 30초 간격 갱신
- 브라우저에 저장되는 즐겨찾기 (청주 전용 저장 공간, 실제·샘플 구분)

지하철과 다른 지역의 정류장·버스는 포함하지 않습니다. 실제 도착 정보와 차량 위치의 제공 여부·갱신 간격은 TAGO와 청주시 원천 데이터에 따릅니다. 새벽이나 운행 종료 시간에는 도착 예정 차량이 없을 수 있습니다.

### 버스 추천의 범위와 시간 계산

출발지·목적지 주변 반경 500m에서 각각 가까운 정류장 3개, 연결 노선 최대 24개를 조회합니다. 실제 정차 순서와 방향을 확인하여 직행을 우선 추천하고, 직행이 없으면 동일 정류장 ID에서 환승하는 경로를 찾습니다. 이름이 같은 반대편 정류장은 환승 지점으로 합치지 않습니다. 확인된 후보 안에서 최대 5개를 표시하므로 청주 전체의 최적 경로를 보장하는 길찾기 서비스는 아닙니다.

첫 버스 도착까지 정류장에 걸어갈 시간이 부족하면 TAGO가 제공한 다음 차량을 확인합니다. 탑승 가능한 차량의 도착 정보가 없을 때는 대기 시간을 임의로 만들지 않고 `시간 미확인`으로 표시합니다. 도보는 직선거리와 보행 속도, 탑승 시간은 정류장 간 거리와 정차 수에 따른 추정입니다. 실제 보행 경로·도로 정체·시간대별 배차는 반영하지 않습니다. 환승 버스의 대기 시간을 알 수 없으므로 환승 경로에는 확정 총 소요 시간과 도착 시각을 표시하지 않습니다.

### 실시간 도착 정보

노선 화면에는 TAGO가 제공하는 차량의 도착 예정 시각과 남은 시간을 표시합니다. 요일별 하루 전체 운행 시간표를 제공하려면 별도의 데이터 공급원이 필요합니다.

노선 지도는 **정류장 연결선**이며 도로를 따라가는 정밀 경로가 아닙니다. 좌표가 없는 정류장은 목록에 유지하되 지도에 표시하지 않습니다. 같은 이름의 반대편 정류장과 순환 노선의 반복 정차 지점을 합치지 않습니다. 기본 지도에 보이는 범위는 휴대폰 GPS 위치 또는 사용자가 이동한 지도 중심을 따릅니다.

## 코드와 검증

키 입력 후 `check-api.cmd`를 더블클릭하면 TAGO 네 서비스의 인증·청주 지원 여부, 실제 주변 정류장·도착·노선·차량 조회와 카카오 지도 SDK 응답을 검사합니다. 인증키 값은 출력하지 않습니다. 인터넷 연결이 제한된 환경에서는 `ENOTFOUND` 등 네트워크 오류가 표시될 수 있으며, 이 결과만으로 키가 잘못되었다고 판단할 수 없습니다. 실제 브라우저의 카카오 지도 표시는 등록 도메인과 함께 별도로 확인합니다. 터미널에서는 `npm.cmd run check:api`로 실행합니다.

```text
public/index.html       청주 버스 화면
public/styles.css       모바일 전용 스타일
public/app.js           지도·즐겨찾기·서버 호출
public/map.js           카카오 지도·장소 검색, 기본 타일 지도 어댑터
server/api.mjs          TAGO API 어댑터, 청주 도시 필터와 응답 정규화
server/planner.mjs      실제 노선 정차 순서 기반 직행·1회 환승 비교
server/demo.mjs         청주 샘플 데이터
server/local.mjs        로컬 개발 서버 (0.0.0.0:3000)
scripts/build.mjs       Cloudflare Worker용 빌드
wrangler.jsonc          Worker 이름과 배포 파일 설정
.github/workflows/      GitHub Actions 테스트·빌드·자동 배포
tests/                 API·추천 방향·환승·시간·지도·UI 동작 검사
```

공공데이터포털의 현재 서비스 주소와 이전 게이트웨이 주소를 지원합니다. [2026년 12월 29일 공식 변경 공지](https://www.data.go.kr/bbs/ntc/selectNotice.do?originId=NOTICE_0000000005243)에 따르면 센터 이전으로 주소가 변경되며 기존 주소는 90일간 유지됩니다. 경로 오류, HTTP 500/502/503/504, 응답 시간 초과 등 일시적 장애일 때 다른 주소를 시도합니다. 정상 응답한 경로는 1분간 우선 사용합니다. 인증·권한·호출 한도 오류는 재시도하지 않으며 샘플로 대체하지 않습니다.

오류에는 안전한 `code`, HTTP 상태, TAGO 결과 코드와 작업 이름만 포함합니다. 인증키나 전체 요청 URL은 출력하지 않습니다. 예를 들어 `TAGO_AUTH_ERROR`는 인증·활용 승인, `TAGO_RATE_LIMIT`는 호출 한도, `TAGO_DNS_ERROR`는 서버 주소 조회 실패입니다. 같은 서버 오류라도 실제 HTTP/TAGO 코드를 확인할 수 있습니다. 응답 목록은 여러 페이지와 단일 항목 형식을 처리합니다. 기본 좌표는 청주지만 실제 연결은 **발급된 키로 별도 확인해야** 합니다.

전환 중인 두 주소가 모두 실패한 경우에는 `attempts`에 각 주소의 안전한 오류 정보가 순서대로 남습니다. 예전 주소에서만 인증 오류가 났다면 새 주소의 최초 오류도 확인해야 합니다. 마지막 주소의 인증 오류 하나만으로 모든 주소에서 키가 무효하다고 판단하지 않습니다. `attempts`에는 인증키나 전체 요청 URL이 들어가지 않습니다.

신규 게이트웨이와 이전 게이트웨이는 기능 경로의 대소문자를 구분합니다. 확인된 신규 정류장 주소는 `https://apis.data.go.kr/1613000/BusSttnInfo/GetCrdntPrxmtSttnList`로 **대문자 G**로 시작합니다. 이전 주소의 `getCrdntPrxmtSttnList`와 혼용하면 신규 주소에서 오류 12가 발생할 수 있습니다. 서버는 신규 게이트웨이의 `Get...`와 이전 게이트웨이의 `get...` 경로를 분리해 생성하며 오류 기록에도 실제 호출한 대소문자를 남깁니다.

```powershell
npm.cmd test
npm.cmd run build
```

빌드 결과 `dist/server/index.js`는 화면과 API를 함께 제공하는 Worker ES module입니다. 키는 빌드 결과에 포함하지 않으며 배포 서버의 환경변수에서 읽습니다. 배포 시 `KAKAO_JS_KEY`, `TAGO_API_KEY`, `DEMO_MODE`를 호스팅 환경에도 별도로 등록해야 합니다. 로컬 `.env` 변경이 배포 사이트에 자동 반영되지는 않습니다.
