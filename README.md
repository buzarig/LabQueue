# LabQueue

Електронна черга на здачу лабораторних робіт.

## Проблема

Зараз черга на здачу лабораторних живе в чаті групи. Хтось пише «я за Петром»,
хтось займає місце й не приходить. Незрозуміло, хто наступний. Викладач не
бачить, скільки людей ще чекає, а студент — чи встигне сьогодні.

## Ідея

LabQueue дає окрему чергу на кожне заняття:

- **одна прозора послідовність**: кожен бачить свою позицію й орієнтовний час
  очікування;
- **чесні правила пропуску**: за першу неявку студент переходить у кінець
  черги, за другу вибуває з неї;
- **керування для викладача**: відкрити й закрити запис, викликати
  наступного, зафіксувати результат;
- **історія здач**: студент бачить, що і коли здав.

## Стан проєкту

Навчальний прототип курсу з Node.js.

- **Лаба 1** — фундамент: стандарти, конвеєр перевірок, архітектура й каркас
  модулів без бізнес-логіки ([DEFENSE лаби 1](docs/defense/lab1.md)).
- **Лаба 2** — сценарії S1–S13 через HTTP: спершу на статиці в пам'яті, потім
  на PostgreSQL 17 з тією самою поведінкою. Транзакції під блокуванням за
  викладачем, ідемпотентність, обробка збоїв джерела, без N+1
  ([DEFENSE лаби 2](docs/defense/lab2.md)).
- **Лаба 3** — тести всіх рівнів: unit (машина станів `transitions`),
  integration на PostgreSQL, E2E зібраного `dist/`; покриття c8, мутації
  Stryker і аудит слабких тестів ([DEFENSE лаби 3](docs/defense/lab3.md)).
- **Лаба 4** — CI/CD: `make check` у GitHub Actions блокує мердж у `main`;
  `main` після зеленого CI сам розгортається на staging Railway, міграції —
  з образу у чотири кроки (розділ [Staging](#staging)).

**Для рев'ю почніть з [DEFENSE.md](DEFENSE.md).**

## Як запустити

Потрібні Node.js 24 (`.nvmrc`), npm і `make`. Пакети ставляться самі.

```sh
make test     # усі рівні тестів: БД і міграції, unit, integration, E2E, покриття src/
make check    # усі перевірки — та сама брама, що в pre-push і CI
make verify   # make check + звіти в reports/lab5/ + дата й sha (перед здачею)
```

| Команда | Що робить |
|---|---|
| `make check` | формат, лінт, типи, проба JSDoc, межі модулів, `make test`, збірка, smoke-тест, історія комітів, гігієна ([standards/checks.md](standards/checks.md)) |
| `make test` | БД (`make db-up`, якщо `DATABASE_URL` не задано в середовищі) і міграції → `test-unit` (`node:test` + Vitest для `packages/queue/src/transitions.ts` з порогом c8) → `test-integration` (сценарна сюїта на memory і pg, `tests/db`) → `test-e2e` (зібраний `dist/` на PostgreSQL через HTTP) → звіт покриття `src/` (c8) |
| `make verify` | `make check` + відтворення відмов hook-ів і порушень меж у тимчасовому клоні + звіти тестів, покриття й мутацій + PR з навмисними порушеннями CI (CHK-24), staging із контрольним S9 (CHK-25), регресія вузького місця (CHK-29) і Lighthouse (CHK-30) → `reports/lab5/`, підсумок — `reports/lab5/verify.txt` разом зі зведенням етапів `make load` (`baseline`, `fix`, `library` — їх verify не перезнімає) (звіти попередніх лаб — `reports/lab1/`–`reports/lab4/`) |
| `make report-scenarios` | лише звіт сценарної сюїти на статиці → `reports/lab5/scenarios-memory.txt` (К9 лаби 2) |
| `make report-scenarios-pg`, `make report-failures`, `make report-queries` | звіти етапу БД лаби 2: сюїта на PostgreSQL (К10), збої (К14), запити без N+1 (К16) → `reports/lab5/` |
| `make report-unit`, `make report-db`, `make report-e2e`, `make report-coverage` | звіти лаби 3 (критерій 18): unit, інтеграційні на PostgreSQL, E2E, покриття `src/` і `packages/queue/src/transitions.ts` → `reports/lab5/` |
| `make mutation` (`make test-mutation`) | мутаційне тестування `packages/queue/src/transitions.ts` (Stryker + Vitest) і звіт із класифікацією вижилих → `reports/lab5/mutation.txt`; HTML Stryker — `coverage/mutation/mutation.html`. Не входить у `make check` |
| `make load` | лаба 5: суміш S11/S9/S10/S12 (autocannon, 10 з'єднань, розігрів 15 с, замір 60 с, 5 повторів, перед кожним — `checkpoint` і пауза 60 с (`LOAD_PAUSE_S`); `LOAD_REPEATS` — інша кількість; `LOAD_STAGE` — етап: `baseline` типово, далі `fix`, `library`) на окремій БД `labqueue_load` і зібраному `dist/` → `reports/lab5/<етап>/load.json`: стенд, `/version`, набір, RPS, помилки, p50/p95/p99 за сценаріями, медіана й розкид ([ADR-0046](docs/adr/0046-instrumenty-vymiriv.md), [ADR-0047](docs/adr/0047-stend-navantazhennia.md)). Не входить у `make check` |
| `make profile` | та сама суміш, один повтор під `node --cpu-prof`: CPU за групами й функціями, RSS і heapUsed щосекунди, час SQL з `pg_stat_statements` → `reports/lab5/<етап>/profile.json`, `reports/lab5/<етап>/app.cpuprofile` (Chrome DevTools → Performance) |
| `make explain` | після `make profile`: `EXPLAIN (ANALYZE, BUFFERS)` запиту з найбільшим сумарним часом — у стані після навантаження і на свіжому наборі, з підрахунком рядків → `reports/lab5/<етап>/explain.txt` (критерій 8) |
| `make report-regression` | регресійний тест вузького місця S9 (`tests/db/summaries-rows.test.js`) у тимчасовому клоні: падає на коді базової лінії, проходить на HEAD → `reports/lab5/regression.txt` (критерій 11) |
| `make lighthouse` | лаба 5, критерій 9: сторінка `/` зі збірки `dist/` (`STORAGE=memory`, дані через API: заняття `kn-21`, черга з `s-2` і `s-3`), Lighthouse 13 mobile ×3 у headless Google Chrome на `/?user=s-1` → `reports/lab5/lighthouse/summary.json` (LCP, CLS, TBT, FCP, Speed Index, оцінка; медіани й пороги spec) і `median.html`; код 1 понад поріг ([ADR-0050](docs/adr/0050-storinka-i-lighthouse.md)). Потрібен Chrome; не входить у `make check` |
| `make build` і `node --env-file=.env dist/main.js` | запуск застосунку на PostgreSQL (`STORAGE=pg` типово, `DATABASE_URL`); `STORAGE=memory` — статика без БД. Без БД застосунок не стартує (код 1). Технічні маршрути: `GET /health`, `GET /ready`, `GET /version`; сторінка `GET /?user=s-1` — заняття групи й стан черг ([ADR-0050](docs/adr/0050-storinka-i-lighthouse.md)); порт — `PORT`, за замовчуванням 3000; адреса — `HOST`, за замовчуванням `localhost` (у контейнері `::`, ADR-0043) |

Git-hooks ставляться під час `npm install`:
- **pre-commit** — формат і лінт staged-файлів;
- **commit-msg** — формат повідомлення й трейлер `Prompt:`;
- **pre-push** — `make check`.

CI ([.github/workflows/check.yml](.github/workflows/check.yml)) запускає
`make check` на кожен push і PR.

## Середовище

З лаби 2 потрібен PostgreSQL 17 — та сама версія, що в CI і Supabase. Проєкт
піднімає власний кластер у `.pgdata/` на `127.0.0.1:55432`, окремо від
будь-якого іншого PostgreSQL на машині
([ADR-0033](docs/adr/0033-izolovane-seredovyshche-pg17.md)).

1. **Бінарники.** `brew install postgresql@17`. Службу запускати не треба.
   Інший шлях до бінарників — змінна `PG_BIN`.
2. **`.env`.** `cp .env.example .env` і замініть `CHANGE_ME` своїм паролем.
   `.env` ігнорує git, пароль у репозиторій не потрапляє.
3. **Кластер.**

   | Команда | Що робить |
   |---|---|
   | `make db-up` | створює кластер, якщо його немає; запускає; створює роль і БД з `DATABASE_URL`. Повторний запуск безпечний |
   | `make db-down` | зупиняє кластер, дані лишаються |
   | `make db-destroy` | зупиняє й видаляє `.pgdata/` разом з усіма даними |

   Далі — `make db-migrate` (схема, [ADR-0026](docs/adr/0026-mihratsii-sql-i-vlasnyi-raner.md))
   і `make db-seed` (довідники й користувачі). Тести (`make check`) беруть ту
   саму роль і створюють окрему базу на кожен прогін.

   Лог сервера — `.pgdata/server.log`. Роль `labqueue` не суперкористувач;
   `CREATEDB` має, бо тести створюють окрему БД на кожен прогін.
4. **pgAdmin (необов'язково).** Register → Server: host `127.0.0.1`, port
   `55432`, user `labqueue`, пароль з `.env`.

## Staging

З лаби 4 коміт у `main` після зеленого CI автоматично розгортається на
Railway ([ADR-0041](docs/adr/0041-railway-zastosunok-i-postgresql.md)–[ADR-0045](docs/adr/0045-blue-green-healthcheck-ready.md)).
Railway сам збирає образ із [Dockerfile](Dockerfile); у GitHub немає ні
токенів Railway, ні SSH, а CI не має доступу до БД staging.

Налаштування задаються в панелі Railway, бо `railway.json` застарів
(ADR-0041). Ось вони всі — на них спирається рев'ю MAN-11:

| Де | Що | Навіщо |
|---|---|---|
| сервіс БД | шаблон Railway з образом `ghcr.io/railwayapp-templates/postgres-ssl:17`; перевірка — `SHOW server_version` | PostgreSQL 17, як у CI (ADR-0041) |
| сервіс застосунку → Source | репозиторій `buzarig/LabQueue`, гілка `main` | CD з `main` (ADR-0042) |
| → Settings → Wait for CI | увімкнено | деплой лише після зеленого `check`; перевіряти після кожного ручного Redeploy |
| → Settings → Pre-deploy Command | `node scripts/migrate.js` | структурні міграції до нової версії (ADR-0044) |
| → Settings → Start Command | порожньо — `CMD` з Dockerfile | seed за прапорцем, потім фонові міграції даних та індексів поруч із HTTP (ADR-0044) |
| → Settings → Healthcheck Path | `/ready` | трафік — лише на готову версію з БД (ADR-0045) |
| → Settings → Healthcheck Timeout | 300 с (типово) | вистачає на seed |
| → Settings → Networking | публічний домен Railway | доступ з інтернету |
| → Variables | `DATABASE_URL` — посилання на змінну сервісу БД (`${{<назва сервісу БД>.DATABASE_URL}}`), `SEED_ON_START=1` | БД з приватної мережі; seed лише на staging |

`PORT` задає Railway, `HOST=::` і `NODE_ENV=production` — образ. Перевірка
після деплою: `curl https://<домен>/version` повертає sha коміту з `main`.

## Документи

| Що | Де |
|---|---|
| Захист лаби | [DEFENSE.md](DEFENSE.md) |
| Spec і журнал змін | лаба 1: [spec.md](docs/specs/lab1-foundation/spec.md), [spec-fix.md](docs/specs/lab1-foundation/spec-fix.md); лаба 2: [spec.md](docs/specs/lab2-db-scenarios/spec.md), [spec-fix.md](docs/specs/lab2-db-scenarios/spec-fix.md); лаба 3: [spec.md](docs/specs/lab3-testing-mutation/spec.md), [spec-fix.md](docs/specs/lab3-testing-mutation/spec-fix.md) |
| Архітектура й домен | [architecture.md](docs/specs/lab1-foundation/architecture.md) |
| Контракт, схема БД, запити, помилки | [data.md](docs/specs/lab2-db-scenarios/data.md) |
| Стандарти | [standards/](standards/) |
| Рішення (ADR) | [docs/adr/](docs/adr/) |
| Аудит | [лаба 1](docs/audit/lab1.md), [лаба 2](docs/audit/lab2.md), [лаба 3](docs/audit/lab3.md), [лаба 4](docs/audit/lab4.md) |
| Промпти роботи з ШІ | [ai/lab1/](ai/lab1/), [ai/lab2/](ai/lab2/), [ai/lab3/](ai/lab3/), [ai/lab4/](ai/lab4/) |
| Звіти | [reports/lab1/](reports/lab1/), [reports/lab2/](reports/lab2/), [reports/lab3/](reports/lab3/), [reports/lab4/](reports/lab4/) |

## Залежності

Кожен пакет — з одним рядком «навіщо» ([standards/dependencies.md](standards/dependencies.md)).

| Пакет | Тип | Навіщо |
|---|---|---|
| `fastify` | prod | HTTP-сервер, `/health` і `/version`, плагіни під межі модулів ([ADR-0009](docs/adr/0009-fastify.md)) |
| `prettier` | dev | форматування JS, JSON, YAML; CHK-01 ([ADR-0008](docs/adr/0008-eslint-i-prettier.md)) |
| `eslint` | dev | лінт коду; CHK-02 ([ADR-0008](docs/adr/0008-eslint-i-prettier.md)) |
| `@eslint/js` | dev | рекомендовані правила ESLint для JavaScript ([ADR-0008](docs/adr/0008-eslint-i-prettier.md)) |
| `globals` | dev | глобальні змінні Node.js для ESLint ([ADR-0008](docs/adr/0008-eslint-i-prettier.md)) |
| `typescript` | dev | `tsc --noEmit --checkJs` — перевірка JSDoc-типів; CHK-03 ([ADR-0007](docs/adr/0007-javascript-esm-jsdoc-checkjs.md)) |
| `@types/node` | dev | типи API Node.js 24 для перевірки типів ([ADR-0007](docs/adr/0007-javascript-esm-jsdoc-checkjs.md)) |
| `dependency-cruiser` | dev | межі модулів, цикли, напрями залежностей, not-to-dev-dep; CHK-04 ([ADR-0013](docs/adr/0013-dependency-cruiser.md)) |
| `esbuild` | dev | збірка `src/` у `dist/` і вшивання sha для `/version`; CHK-05 ([ADR-0012](docs/adr/0012-esbuild-i-smoke-po-dist.md), [ADR-0019](docs/adr/0019-dzherelo-sha-dlia-version.md)) |
| `husky` | dev | встановлює git-hooks під час `npm install`: pre-commit, commit-msg, pre-push ([ADR-0011](docs/adr/0011-husky-i-lint-staged.md)) |
| `postgres` | prod | драйвер PostgreSQL із tagged templates: репозиторії, `unitOfWork`, міграції ([ADR-0032](docs/adr/0032-postgresql-postgres-js.md)) |
| `@labqueue/queue` | prod (workspace) | домен черги — машина станів, сценарії S4–S13, контракти залежностей; `packages/queue`, TypeScript ([ADR-0048](docs/adr/0048-mezha-biblioteky-queue.md), [ADR-0049](docs/adr/0049-di-kontrakty-queue.md)) |
| `lint-staged` | dev | pre-commit перевіряє формат і лінт лише staged-файлів ([ADR-0011](docs/adr/0011-husky-i-lint-staged.md)) |
| `vitest` | dev | unit-тести `packages/queue/src/transitions.ts`, які мутує Stryker; решта тестів — `node:test` ([ADR-0038](docs/adr/0038-vitest-dlia-transitions.md)) |
| `c8` | dev | покриття V8: звіт по `src/` і поріг гілок для `packages/queue/src/transitions.ts` у `make test` ([ADR-0039](docs/adr/0039-c8-pokryttia.md)) |
| `@stryker-mutator/core` | dev | мутаційне тестування `packages/queue/src/transitions.ts`, `make mutation` ([ADR-0040](docs/adr/0040-stryker-mutatsii-transitions.md)) |
| `@stryker-mutator/vitest-runner` | dev | раннер Vitest для Stryker: покриття мутантів на тест ([ADR-0040](docs/adr/0040-stryker-mutatsii-transitions.md)) |
| `autocannon` | dev | навантаження `make load` і `make profile`: суміш сценаріїв, затримка кожної відповіді ([ADR-0046](docs/adr/0046-instrumenty-vymiriv.md)) |
| `@types/autocannon` | dev | типи autocannon для `tsc --checkJs` у `scripts/load/` ([ADR-0046](docs/adr/0046-instrumenty-vymiriv.md)) |
| `lighthouse` | dev | `make lighthouse`: LCP, CLS, TBT сторінки `/` у mobile-конфігурації ([ADR-0050](docs/adr/0050-storinka-i-lighthouse.md)) |
| `chrome-launcher` | dev | `make lighthouse`: запуск headless Google Chrome для кожного прогону ([ADR-0050](docs/adr/0050-storinka-i-lighthouse.md)) |
