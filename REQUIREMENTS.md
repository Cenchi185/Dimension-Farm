# 설치 요구 사항

| 항목 | 개발 기준 | 확인 명령 |
|---|---|---|
| [JDK](https://adoptium.net/) | 21, JAVA_HOME과 PATH 설정 | java -version, javac -version |
| [Apache Maven](https://maven.apache.org/install.html) | 3.9.x, bin을 PATH에 추가 | mvn -v (Java 21 확인) |
| [Node.js](https://nodejs.org/) | 24, npm 11 포함 | node -v, npm -v |
| [PostgreSQL](https://www.postgresql.org/download/) | 17, 서버와 psql, btree_gist 확장 | psql --version |
| Git | 복제 및 변경 사항 동기화용 | git --version |

Spring Boot 3.5.16, Spring Security, PostgreSQL JDBC, Flyway 등은 [pom.xml](backend/pom.xml)로 설치합니다. React, Leaflet, TypeScript, Vite는 [package.json](frontend/package.json)과 [package-lock.json](frontend/package-lock.json)에 정의되어 있습니다. 루트에서 `npm --prefix frontend ci`로 고정된 의존성을 설치하세요. Python 설치는 필요 없습니다.

## 연결과 오류 확인

- 기본 DB는 localhost:5432의 dimension_farm입니다. 같은 이름의 DB 소유자 계정으로 접속합니다. Flyway가 첫 실행 시 V1부터 순서대로 적용하므로 SQL 파일을 따로 실행하지 마세요.
- 확장 설치 오류가 나면 PostgreSQL 17용 contrib 패키지를 확인하고 관리자 계정으로 dimension_farm DB에서 `CREATE EXTENSION IF NOT EXISTS btree_gist;`를 실행하세요.
- 인증 실패 시 backend/config/application.properties의 비밀번호와 실제 DB 역할을 확인합니다. Windows에서 파일명 뒤에 .txt가 붙지 않도록 하세요.
- [서버 상태](http://127.0.0.1:8080/api/health)와 [게임](http://127.0.0.1:5173)을 확인하세요. 5173과 8080 포트는 비어 있어야 합니다. Vite가 /api 요청을 백엔드로 전달합니다.
- 실시간 날씨와 기상 이력은 인터넷 연결이 필요합니다. 첫 설치에는 Maven Central과 npm 레지스트리 접근도 필요합니다.
- 빌드 확인은 backend에서 `mvn package`, frontend에서 `npm run build`를 실행합니다. Windows PowerShell은 mvn.cmd, npm.cmd를 사용해도 됩니다.

## 기존 농장 이전

게임 서버를 종료하고 PostgreSQL만 실행한 상태에서 작업합니다. 기존 PC에서 다음 명령으로 백업합니다. 백업에는 회원 정보가 들어 있으므로 저장소 밖에 보관하고 직접 안전하게 옮기세요.

~~~sh
pg_dump -h localhost -U dimension_farm -Fc -f dimension_farm.dump dimension_farm
~~~

새 PC에서 같은 역할과 **빈** DB를 만든 뒤 최초 서버 실행 전에 백업이 있는 폴더에서 복원합니다. 데이터가 있는 DB에 덮어쓰지 마세요.

~~~sh
pg_restore -h localhost -U dimension_farm -d dimension_farm --no-owner --no-privileges --exit-on-error --single-transaction dimension_farm.dump
~~~

복원 후 새 PC의 DB 비밀번호를 설정하고 [실행 안내](README.md)를 따릅니다. 두 PC 사이에 게임 데이터가 자동으로 동기화되지는 않습니다.
