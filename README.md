# 차원 농장 · Dimension Farm

세계 각지의 실제 날씨를 농장에 연결해 작물을 키우는 웹 게임입니다. 기온과 일사량, 토양 수분을 관리하고 수확물을 판매하거나 의뢰에 납품합니다. 미접속 시간은 다음 접속 시 기상 이력으로 정산합니다.

## 새 PC에서 시작하기

[설치 요구 사항 및 문제 해결](REQUIREMENTS.md)에서 JDK 21, Maven 3.9, Node.js 24, PostgreSQL 17 설치 및 확인 방법을 볼 수 있습니다.

### 1. 소스와 의존성 준비

Windows PowerShell에서 실행합니다. GitHub의 ZIP을 풀었다면 프로젝트 폴더에서 세 번째 줄부터 실행합니다.

~~~powershell
git clone https://github.com/Cenchi185/Dimension-Farm.git
cd Dimension-Farm
npm.cmd --prefix frontend ci
Copy-Item backend/config/application.properties.example backend/config/application.properties
~~~

### 2. DB 준비 (처음 한 번)

PostgreSQL의 SQL Shell(psql)에서 관리자 계정으로 postgres DB에 연결한 다음 아래 명령을 한 줄씩 실행합니다. 비밀번호는 프롬프트에서 지정합니다. 이미 같은 역할이나 DB가 있으면 해당 생성 명령은 건너뜁니다.

~~~sql
CREATE ROLE dimension_farm LOGIN;
\password dimension_farm
CREATE DATABASE dimension_farm OWNER dimension_farm;
~~~

복사한 `backend/config/application.properties`의 `CHANGE_ME`를 방금 지정한 비밀번호로 바꿉니다. 이 파일은 Git에서 제외됩니다. 설정 파일 대신 환경 변수 DB_URL, DB_USER, DB_PASSWORD를 사용해도 됩니다. 이 경우 복사한 파일은 두지 마세요.

### 3. 실행

루트의 `start.bat`을 실행합니다. 첫 실행에는 Maven 라이브러리 다운로드와 Flyway의 테이블 생성이 진행됩니다. 백엔드가 시작되면 [차원 농장 열기](http://127.0.0.1:5173)에서 회원가입합니다. 종료할 때는 두 서버 창에서 각각 Ctrl+C를 누릅니다.

macOS/Linux에서는 루트에서 `npm --prefix frontend ci`와 `cp backend/config/application.properties.example backend/config/application.properties`를 실행하고 위와 같이 DB와 비밀번호를 설정합니다. 터미널 두 개를 열어 각각 프로젝트 루트에서 `cd backend && mvn spring-boot:run`과 `cd frontend && npm run dev`를 실행합니다.

**게임 데이터는 각 PC의 PostgreSQL에 저장됩니다.** Git에는 계정이나 플레이 기록이 없습니다. 기존 농장을 옮기려면 [DB 이전 절차](REQUIREMENTS.md#기존-농장-이전)를 따르세요.

## 리소스

- 농장 배경, 밀 등 일부 그림은 [Sprout Lands](https://cupnooble.itch.io/sprout-lands-asset-pack) by Cup Nooble입니다. [Basic Pack 이용 조건](frontend/public/farm/Sprout-Lands-license.txt)에 따라 비상업 프로젝트에서 사용하며 원본 팩 재배포 및 판매는 금지됩니다.
- 공개 버전의 옥수수, 호박, 보라 순무는 별도로 그린 도트 이미지입니다. Pixel Lands Farm Demo 원본은 포함하지 않습니다.
- 지도는 Natural Earth 기반이며 날씨 정보는 [Open-Meteo](https://open-meteo.com/)에서 가져옵니다.

## 과제 설명 — 로그인과 사용자별 농장

회원가입과 동시에 각 회원에게 독립된 농장을 생성합니다. 시작 자원은 빈 밭 16칸, 100G, 밀 8개, 순무 3개, 옥수수 3개, 저수지 90/300L입니다. 기존 데모 데이터는 신규 계정과 분리됩니다.

| 기능 | 구현 |
|---|---|
| 회원가입 | `POST /api/auth/register`에서 닉네임 중복을 검사하고 비밀번호를 BCrypt로 해시합니다. |
| 로그인 | `POST /api/auth/login`에서 비밀번호를 확인하고 15분 유효한 JWT와 7일 유효한 갱신 쿠키를 발급합니다. |
| 유지 | `POST /api/auth/refresh`에서 갱신 토큰을 교체합니다. 최초 로그인으로부터 7일이 지나면 재로그인합니다. |
| 로그아웃 | `POST /api/auth/logout`에서 현재 로그인 기록을 폐기하고 쿠키를 삭제합니다. |
| 접근 통제 | Spring Security가 JWT와 활성 로그인 기록을 확인합니다. 사용자 ID로 소유 농장을 찾고 해당 농장 안에서 주문과 재고를 처리합니다. |

인증 요청은 같은 출처에서 `X-Farm-Request: farm` 헤더와 함께 보냅니다. 게임 API는 `Authorization: Bearer <JWT>`를 사용합니다. JWT는 화면 메모리에만 두고 갱신 토큰은 HttpOnly, SameSite=Strict 쿠키에 둡니다. DB에는 갱신 토큰 해시만 저장합니다.

로컬 단일 서버는 시작할 때마다 임의의 서명 키를 생성합니다. 서버를 재시작해 기존 JWT가 무효가 되면 브라우저가 갱신 쿠키로 다시 인증합니다. 로컬 HTTP에서는 Secure 속성을 사용하지 않으며 HTTPS 요청에서는 적용합니다. 외부 배포 전에는 HTTPS와 신뢰할 프록시 설정, 로그인 시도 제한을 별도로 검토해야 합니다.

## 확인한 동작

- Chrome에서 회원가입, 농장 생성, 새로고침 시 로그인 유지, 주문서 조회, 로그아웃과 재로그인을 확인했습니다.
- 분리한 DB에서 두 계정의 재고와 골드를 분리하고 다른 농장의 주문 수락을 차단했습니다.
- 변조된 JWT, 교체 전 갱신 토큰, 로그아웃한 세션의 JWT와 갱신 토큰은 거부됐습니다.
