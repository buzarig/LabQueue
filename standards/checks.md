# Реєстр перевірок

**Навіщо.** Одне місце, де видно, яке правило перевіряє машина, а яке —
людина: що перевіряється, якою командою, на якому етапі і що блокує. Інші
стандарти посилаються сюди за ідентифікатором `CHK-NN`.

Інструменти названо за рішеннями промпту 002. Якщо ADR змінить вибір, реєстр
оновлюється тим самим комітом. Точні команди з'являться в `Makefile` разом із
кодом конвеєра.

## Цілі make

**`make check`** — швидка «брама».
- **Що запускає:** CHK-01…CHK-09, CHK-13…CHK-15 і CHK-17. З лаби 2 потребує PostgreSQL: локально `make db-up`, у CI — сервіс `postgres:17`.
- **Хто запускає:** pre-push hook і CI.
- **Запис у файли.** Файли під git не змінює. Збірка пише лише в `dist/`, а
  його ігнорує `.gitignore`.
- **Пакети.** Перед першим кроком виконує `npm ci`, якщо `node_modules`
  відсутній або lockfile новіший за нього (sf-4).
- **Навіщо:** на свіжому клоні вистачає однієї команди.

**`make verify`** = `make check` + CHK-11 + CHK-12 + CHK-16 + CHK-18 + CHK-20 + CHK-23 + CHK-24 + CHK-25 + CHK-29 + CHK-30 і зведення етапів CHK-26/27 з уже закомічених звітів.
- **Що додає:** генерує звіти в `reports/<лаба>/` (лаба 1 — `reports/lab1/`, з лаби 2 — `reports/lab2/`) і виводить дату та git sha.
- **Хто запускає:** автор перед здачею.
- **Навіщо:** на неї посилається DEFENSE. Це окрема ціль, бо звіти пишуть
  файли, а брама — ні.

## Етапи

| Етап | Що запускає | Навіщо |
|---|---|---|
| pre-commit | lint-staged: CHK-01, CHK-02 лише для staged-файлів | швидкий відгук, брудний коміт не створюється |
| commit-msg | CHK-07, CHK-08 для повідомлення поточного коміту | помилка видна одразу, а не на пуші |
| pre-push | `make check` | зламана збірка чи smoke не йде на сервер |
| CI (GitHub Actions, push і PR) | `make check` | hook можна обійти через `--no-verify`, CI — ні |
| перед здачею | `make verify` | звіти і sha для DEFENSE |

## Автоматичні перевірки

| ID | Що | Команда / інструмент | Етап | Що блокує |
|---|---|---|---|---|
| CHK-01 | Формат коду | Prettier (`--check`) | pre-commit, check | коміт, пуш, CI |
| CHK-02 | Лінт; з лаби 2 — `try/catch` лише в `src/platform/` і `repo-pg.js` (К6), драйвер БД лише в `repo-pg.js` і `src/platform/db/`, без `sql.unsafe` (К4) ([ADR-0031](../docs/adr/0031-rivni-dekompozytsii-i-modeli.md)) | ESLint (flat config) | pre-commit, check | коміт, пуш, CI |
| CHK-03 | Статичний аналіз типів | `tsc --noEmit --checkJs` (strict), JSDoc-типи | check | пуш, CI |
| CHK-04 | Межі модулів: імпорт в обхід точки входу, цикли, заборонені напрями (К9, К10); домен без `fastify` поза `index.js`/`routes.js` (правило 7, sf-21); `src/` не імпортує `devDependencies` ([ADR-0013](../docs/adr/0013-dependency-cruiser.md)); з лаби 2 — ролі файлів модуля й дозволені імпорти між ними, правила `layer-*` (К4, [ADR-0031](../docs/adr/0031-rivni-dekompozytsii-i-modeli.md)); з лаби 3 — роль `packages/queue/src/transitions.ts` ([ADR-0037](../docs/adr/0037-chysta-mashyna-staniv-transitions.md)) | dependency-cruiser | check | пуш, CI |
| CHK-05 | Збірка | `tsc`-перевірка + esbuild бандл у `dist/` | check | пуш, CI |
| CHK-06 | Smoke-тест зібраного `dist/`: `GET /health` → 200 `{"status":"ok"}`, `GET /version` → `{"sha":…}` (К8); з лаби 4 — збірка без git бере sha з `RAILWAY_GIT_COMMIT_SHA`, а не-sha дає `unknown` ([ADR-0043](../docs/adr/0043-dockerfile-i-sha-zbirky.md)) | `node:test` | check | пуш, CI |
| CHK-07 | Трейлер промпта (К12). Коміт з `Co-Authored-By: … <noreply@anthropic.com>` має `Prompt: ai/labN/NNN-назва.md`, файл існує | скрипт історії | commit-msg, check (`main..HEAD`) | коміт, пуш, CI |
| CHK-08 | Формат повідомлення: Conventional Commit з типом із [commits.md](commits.md), опис містить кирилицю. Автоматичні коміти git — виняток (див. нижче) | скрипт історії | commit-msg, check (`main..HEAD`) | коміт, пуш, CI |
| CHK-09 | Гігієна: відстежувані файли не збігаються із забороненими шаблонами, файли без розширення — лише з дозволеного списку (К11) | скрипт над `git ls-files` за [repo-hygiene.md](repo-hygiene.md) | check | пуш, CI |
| CHK-10 | Обсяг spec ≤ 450 слів без розмітки таблиць | `sed -E '/^\|[-: \|]+\|$/d; s/\|/ /g' spec.md \| wc -w` | вручну, команда | — |
| CHK-11 | Звіти: відмова pre-commit, відмова pre-push (К7, `hook-*.txt`); обхід точки входу, цикл, заборонений напрям, fastify у логіці модуля валять `make check` (К10, `boundaries.txt`) | `scripts/demo-*.js` у тимчасовому клоні → `reports/<лаба>/` | verify | здачу |
| CHK-12 | Дата, sha вершини гілки й стан дерева для DEFENSE (sf-7) разом із виводом `make check` | `scripts/verify.js` → `reports/<лаба>/verify.txt` | verify | здачу |
| CHK-13 | Регресія перевірки JSDoc (частина «статичного аналізу» з К5, промпт 015): `tsc` ловить помилку рівно в кожному рядку з міткою ERR у `tests/typecheck/fixture/probe.js` ([ADR-0020](../docs/adr/0020-versiia-typescript-dlia-checkjs.md)) | `node:test` + `tsc` | check | пуш, CI |
| CHK-14 | Юніт-тести `tests/unit/` (лаба 2): платформа — processId і користувач у логах, один обробник помилок (К5, К6), транзакції в пам'яті; далі — модулі | `node:test` | check | пуш, CI |
| CHK-15 | Сценарна сюїта `tests/scenarios/` (лаба 2): S1–S13 через HTTP на зібраному `createApp` — двічі, `STORAGE=memory` і `STORAGE=pg`, без змін (К7, К10); кожен код каталогу помилок `data.md` — тест з його статусом або обґрунтований виняток (К8) | `node:test` | check | пуш, CI |
| CHK-16 | Звіт прогону сценарної сюїти на статиці (К9, лаба 2): весь вивід `node --test`, код виходу 0, sha | `scripts/report-tests.js scenarios-memory` → `reports/lab2/scenarios-memory.txt`; падає, якщо сюїта впала | verify (`make report-scenarios`) | здачу |
| CHK-17 | Тести на PostgreSQL `tests/db/` (лаба 2): міграції застосовуються рівно раз і повторно нічого не змінюють (К17), обмеження схеми ловлять порушення I1, I3, I4, I9; `unitOfWork` на PostgreSQL (повтори, 503, ідемпотентність); без БД застосунок не стартує — код 1 (К15); з лаби 4 — seed на старті лише з `SEED_ON_START=1`, повтор без дублів (критерій 11, ADR-0044); `/ready` — 503, доки не застосовано всі структурні міграції (ADR-0045); фонові міграції: дані пакетами, індекс `CONCURRENTLY`, один запуск за раз, відновлення після невалідного індексу (критерії 9–10) | `node:test`, окрема БД на прогін (ADR-0033) | check | пуш, CI |
| CHK-18 | Звіти етапу БД (лаба 2): сценарна сюїта на PostgreSQL (К10, `scenarios-pg.txt`), збої джерела через HTTP (К14, `failures.txt`), кількість SQL-запитів сценаріїв при N = 1 і N = 10 поряд із data.md (К16, `queries.txt`) | `scripts/report-tests.js`, `scripts/report-queries.js` → `reports/lab2/`; падають, якщо прогін упав, кількість залежить від N чи розходиться з data.md | verify (`make report-*`) | здачу |
| CHK-19 | Vitest-тести `tests/vitest/transitions.test.js` (лаба 3): усі переходи запису й умови S4–S8, S12; покриття `packages/queue/src/transitions.ts` — гілки й функції ≥ 80 %, ціль 100 % (sf-1 лаби 3; [ADR-0038](../docs/adr/0038-vitest-dlia-transitions.md), [ADR-0039](../docs/adr/0039-c8-pokryttia.md)) | Vitest під c8 (`--check-coverage`) | check (`make test-unit`) | пуш, CI |
| CHK-20 | Мутаційне тестування `packages/queue/src/transitions.ts` (лаба 3): кожен вижилий мутант класифікований як реальна прогалина, еквівалентний або прийнятний, з причиною; класифікація не розходиться зі звітом Stryker ([ADR-0040](../docs/adr/0040-stryker-mutatsii-transitions.md)) | Stryker + Vitest, `scripts/report-mutation.js` → `reports/lab3/mutation.txt` | `make mutation` (не в check) | — |
| CHK-21 | Покриття `src/` за unit- та інтеграційними тестами (лаба 3, критерій 11): один звіт c8 зі спільної теки даних V8; порогу немає, поріг — лише в CHK-19 ([ADR-0039](../docs/adr/0039-c8-pokryttia.md)) | c8 (`make test`: `test-unit`, `test-integration`, `coverage`) | check | — |
| CHK-22 | E2E (лаба 3, критерії 9–10): зібраний `dist/main.js` окремим процесом на свіжій БД із шаблону, повний сценарій S1–S13 через HTTP; БД видаляється після прогону | `node:test` + `fetch`, `tests/e2e/` | check (`make test-e2e`) | пуш, CI |
| CHK-23 | Звіти тестів і покриття лаби 3 (критерій 18): unit (`unit.txt`), інтеграційні на PostgreSQL (`db.txt`), E2E (`e2e.txt`) — весь вивід `node --test`, код виходу, sha; покриття `src/` (`coverage-src.txt`) і `packages/queue/src/transitions.ts` з порогом (`coverage-transitions.txt`) | `scripts/report-tests.js`, `scripts/report-coverage.js` → `reports/lab3/`; падають, якщо прогін упав або поріг не виконано | verify (`make report-*`) | здачу |
| CHK-24 | Аудит CI (лаба 4, критерій 13): шість PR «[аудит CI, не зливати] …» з навмисними порушеннями — формат, лінт, типи, тест, збірка, повідомлення коміту — запушені з `--no-verify`; на кожному `check` червоний, `make check` зупинився на очікуваній цілі, PR не злитий. Номер 24 — бо CHK-19…23 займає лаба 3 (PR #3) | `scripts/report-ci-violations.js` (gh) → `reports/lab4/ci-violations.txt`; падає, якщо PR злитий, `check` не червоний або ціль інша | verify (`make report-ci-violations`) | здачу |
| CHK-25 | Staging (лаба 4, критерії 4, 5, 11): публічні `/health` і `/ready` — 200, `/version` = вершина `origin/main`, CI на ній зелений, `GET /sessions` від користувача з seed — 200; з лаби 5 (критерій 6) — контрольний S9: одне з'єднання, 1 запит/с, 15 с, усі відповіді 200, `/version` той самий до і після | `scripts/report-staging.js` (fetch, gh, autocannon) → `reports/<лаба>/staging.txt`; падає на будь-якій розбіжності | verify (`make report-staging`) | здачу |
| CHK-26 | Навантаження (лаба 5, критерії 1–5): 5 повторів суміші S11 50 : S9 30 : S10 10 : S12 10 на свіжому `labqueue_load` (підрахунок набору у звіті) і новому процесі `dist/`; стенд і `/version`; RPS, помилки, p50/p95/p99 за сценаріями, медіана й мін/макс між повторами; помилок 0, включно з 409 ([ADR-0046](../docs/adr/0046-instrumenty-vymiriv.md), [ADR-0047](../docs/adr/0047-stend-navantazhennia.md)) | autocannon, `scripts/load/run.js` → `reports/lab5/<етап>/load.json`; падає, якщо є помилки | `make load` (не в check) | — |
| CHK-27 | Профіль (лаба 5, критерій 7): та сама суміш під `node --cpu-prof`; `/version`; CPU за групами й функціями, RSS і heapUsed щосекунди, затримка event loop, час SQL за замір із `pg_stat_statements`, CPU і SQL на запит проти затримки | `scripts/load/profile.js` → `reports/lab5/<етап>/profile.json`, `app.cpuprofile` | `make profile` (не в check) | — |
| CHK-28 | План найдорожчого запиту (лаба 5, критерій 8): запит із найбільшим сумарним часом у `profile.json`; `EXPLAIN (ANALYZE, BUFFERS)` у стані після `make profile` і на свіжому наборі — фактичні рядки, цикли, тип сканування, індекс; кількість рядків у таблицях | `scripts/load/explain.js` → `reports/lab5/<етап>/explain.txt`; падає, якщо для запиту немає параметрів | `make explain` (не в check) | — |
| CHK-29 | Регресія вузького місця (лаба 5, критерій 11): S9 рахує стан черг лише за активними записами — `EXPLAIN ANALYZE` запиту summaries читає з `queue.entries` не більше рядків, ніж активних (3 в черзі на 2 000 в історії); тест падає на коді базової лінії й проходить після виправлення | `tests/db/summaries-rows.test.js` (check, `test-integration`); `scripts/demo-regression.js` → `reports/lab5/regression.txt` | check; `make report-regression` | пуш, CI |
| CHK-30 | Сторінка й Lighthouse (лаба 5, критерій 9): `GET /` без X-User-Id — HTML, CSP з хешами вбудованих скрипта й стилю, скрипт ходить у `/sessions` з `X-User-Id` і не вставляє дані як розмітку; Lighthouse mobile ×3 на `/?user=s-1`, медіани LCP ≤ 2,5 с, CLS ≤ 0,1, TBT ≤ 200 мс ([ADR-0050](../docs/adr/0050-storinka-i-lighthouse.md)) | `tests/unit/platform/server.test.js` (check); `scripts/lighthouse.js` → `reports/lab5/lighthouse/`; падає понад поріг | check; `make lighthouse` (не в check) | пуш, CI |

**Автоматичні коміти git.** Це коміти, повідомлення яких git сформував сам:
- починається з `Merge ` — merge гілки чи PR;
- починається з `Revert "` — `git revert`.

Їх не перевіряють ні CHK-07, ні CHK-08. Навіщо: їх формат задає git, а не
автор чи ШІ. Без винятку звичайний merge (sf-7) ламав би `make check`.

CHK-07 і CHK-08 в CI потребують повної історії та гілки `main`, а не
поверхневого клону.

## Ручні перевірки на рев'ю

Автоматичної перевірки для них немає. Кожна позначена явно, перевірку не
вигадуємо.

| ID | Що | Як |
|---|---|---|
| MAN-01 | Один логічний крок на коміт | `git log --stat`, рев'ю |
| MAN-02 | Кожен критерій spec має однозначний спосіб перевірки | рев'ю таблиці критеріїв |
| MAN-03 | ADR має 2–3 реальні альтернативи й обґрунтування | рев'ю `docs/adr/` |
| MAN-04 | Кожна залежність має рядок «навіщо» в README | `npm ls --depth=0` поруч із README; кандидат на автоматизацію |
| MAN-05 | Промпти в `ai/` дослівні, відповідей ШІ там немає | рев'ю автором |
| MAN-06 | Секретів немає. CHK-09 ловить лише файли `.env*`, вміст не сканує | рев'ю |
| MAN-07 | DEFENSE ≤ 1 сторінки за шаблоном курсу | рев'ю |
| MAN-08 | Кожен стандарт має «навіщо» і розділ «Як перевіряється» | рев'ю `standards/` |
| MAN-09 | Branch protection на `main`: обов'язкова перевірка `check`, лише merge commit ([ADR-0015](../docs/adr/0015-github-actions.md), [ADR-0018](../docs/adr/0018-merge-bez-squash.md)). Налаштовується вручну; доказ — [`reports/lab1/branch-protection.txt`](../reports/lab1/branch-protection.txt) (`gh api …/rulesets`, оновлює `make verify`) | рев'ю звіту |
| MAN-10 | З лаби 2 `spec.md`, додаток spec і `DEFENSE.md` написав автор: `git log --format='%h %an %(trailers:key=Co-Authored-By)' -- <файли>` після чернетки ШІ (`2fd04e2`) не має комітів ШІ, крім дрібних правок за промптом автора, кожна з яких перелічена в sf-пункті ([ai-workflow.md](ai-workflow.md), «Роль ШІ») | рев'ю історії |
| MAN-11 | З лаби 4 налаштування сервісів Railway (Wait for CI, Pre-deploy, health check `/ready`, змінні, образ БД) збігаються з таблицею README, «Staging» ([ADR-0041](../docs/adr/0041-railway-zastosunok-i-postgresql.md)) | рев'ю панелі Railway |

## Як перевіряється

**Перевірка має доведено падати.** Нова автоматична перевірка приймається
лише з доказом, що вона падає на навмисній поломці: звітом `make verify` або
тестом. Навіщо: smoke-тест проходив на зламаному `/health`, бо схема
відповіді маскувала помилку. Це помітили лише під час ручної поломки (коміт
`2a4b7a6`, аудит, розбіжність Р1). Зараз доказ є для CHK-01, CHK-06
(`hook-*.txt`), CHK-04 (`boundaries.txt`), CHK-07/08 (commit-msg відхилив
коміт ШІ під час роботи), CHK-13 (тест проби) і CHK-14: тест «невідомі поля → 400» упав на першому прогоні, бо Fastify за замовчуванням мовчки видаляє зайві поля (`removeAdditional`); виправлено в `src/platform/server.js`. Правила шарів CHK-02 і CHK-04 (лаба 2) мають доказ у `tests/unit/rules/layers.test.js`: навмисні порушення в тимчасовому дереві й через API ESLint. CHK-17: тести з навмисними порушеннями обмежень (23505, 23514). CHK-15: перевірка покриття каталогу падає на коді без тесту — `tests/unit/rules/error-coverage.test.js`. CHK-18: лічильник запитів упав на справжній розбіжності коду з data.md (S1, S4, S10, S11 — аудит, кандидат 4), а тести збоїв — на справжньому падінні процесу при обриві з'єднання (ADR-0036).

Сам реєстр перевіряється вручну на рев'ю (MAN-08). Кожна автоматична
перевірка має відповідну ціль у `Makefile` або крок hook-а. Розбіжність між
реєстром і `Makefile` вважається дефектом стандарту й виправляється через
промпт автора.
