# Єдиний інтерфейс команд (ADR-0014). Склад цілей — standards/checks.md.
.PHONY: check verify mutation test-mutation format lint typecheck typecheck-probe boundaries test test-unit test-integration test-e2e db-ready coverage coverage-clean scenarios test-db build smoke commits hygiene report-scenarios report-scenarios-pg report-failures report-queries report-unit report-db report-e2e report-coverage db-up db-down db-destroy db-migrate db-seed report-ci-violations report-staging load profile explain report-regression lighthouse

# Маркер встановлених пакетів: npm ci, якщо node_modules відсутній або
# package-lock.json новіший за нього (sf-4).
NPM := node_modules/.package-lock.json
# Бібліотека @labqueue/queue (ADR-0048): застосунок імпортує її зібраний
# dist/, тож вона збирається перед типами, тестами й збіркою.
LIB := packages/queue/dist/index.js
DEPS := $(NPM) $(LIB)

$(NPM): package-lock.json
	npm ci
	@mkdir -p node_modules && touch $@

$(LIB): $(NPM) $(wildcard packages/queue/src/*.ts) packages/queue/tsconfig.json packages/queue/package.json
	npm run --silent build -w @labqueue/queue

# Покриття src/ (ADR-0039): unit- та інтеграційні прогони пишуть дані V8 в одну
# теку, ціль coverage зводить їх в один звіт. Порогу тут немає.
C8 := node_modules/.bin/c8
COVERAGE_TMP := coverage/src/tmp
C8_SRC := $(C8) --include "src/**" --temp-directory $(COVERAGE_TMP) --clean=false --reporter none

# Брама: запускають pre-push і CI. Файли під git не змінює.
check: format lint typecheck typecheck-probe boundaries test smoke commits hygiene
	@echo "make check: OK"

# CHK-01: формат коду (лише JS, JSON, YAML — Markdown не форматуємо).
format: $(DEPS)
	npm run --silent format:check

# CHK-02: лінт.
lint: $(DEPS)
	npm run --silent lint

# CHK-03: статичний аналіз типів (JSDoc + tsc --checkJs strict).
typecheck: $(DEPS)
	npm run --silent typecheck

# CHK-13: регресія перевірки JSDoc — tsc ловить помилку в кожній конструкції
# проби (ADR-0020).
typecheck-probe: $(DEPS)
	npm run --silent typecheck:probe

# CHK-04: межі модулів і not-to-dev-dep (dependency-cruiser, ADR-0013).
boundaries: $(DEPS)
	npm run --silent boundaries

# CHK-14: юніт-тести src/ (node:test, ADR-0010). CHK-19: Vitest-тести
# transitions.ts під c8 — нижче 80 % гілок чи функцій ціль падає (ADR-0038,
# ADR-0039, sf-1 лаби 3).
test-unit: $(DEPS)
	$(C8_SRC) npm run --silent test
	npm run --silent test:transitions

# Одна команда для всіх рівнів (spec лаби 3, критерій 16): БД і міграції,
# unit, інтеграційні, E2E, звіт покриття src/.
test: coverage-clean db-ready test-unit test-integration test-e2e coverage

# Інтеграційні тести — наявні сценарна сюїта (memory і pg) і tests/db
# (spec лаби 3, критерії 7–8), під c8 для звіту покриття.
test-integration: db-ready
	$(C8_SRC) $(MAKE) --no-print-directory scenarios test-db

# CHK-22: E2E — зібраний dist/ окремим процесом на PostgreSQL, S1–S13 через
# HTTP (spec лаби 3, критерії 9–10). У звіт покриття src/ не входить: це бандл.
test-e2e: db-ready build
	npm run --silent test:e2e

# БД для тестів (критерій 17): якщо DATABASE_URL задано в середовищі (CI —
# контейнер), локальний кластер не запускаємо; інакше make db-up. Далі —
# міграції в базу з DATABASE_URL. Тести беруть окрему БД із шаблону (ADR-0033).
db-ready: $(DEPS)
ifdef DATABASE_URL
	@echo "db-ready: DATABASE_URL задано в середовищі — локальний кластер не запускаю"
else
	node scripts/db.js up
endif
	node --env-file-if-exists=.env scripts/migrate.js

# Звіт покриття src/ за unit та integration (критерій 11).
coverage: $(DEPS)
	$(C8) report --include "src/**" --temp-directory $(COVERAGE_TMP) --report-dir coverage/src --reporter text

coverage-clean:
	rm -rf coverage/src

# CHK-15: сценарна сюїта S1–S13 і каталог помилок через HTTP (К7, К8) — та
# сама на обох сховищах (К10): статика й PostgreSQL.
scenarios: $(DEPS)
	STORAGE=memory npm run --silent scenarios
	STORAGE=pg npm run --silent scenarios

# CHK-17: тести на PostgreSQL (К10–К17): окрема БД на прогін із шаблону
# (ADR-0033). Без запущеного кластера — зупинка з підказкою make db-up.
test-db: $(DEPS)
	npm run --silent test:db

# CHK-05: збірка — tsc-перевірка + бандл esbuild у dist/ з вшитим sha.
# Пише лише в dist/, який ігнорує git.
build: typecheck
	npm run --silent build

# CHK-06: smoke-тест зібраного dist/ (/health, /version, випадок unknown).
smoke: build
	npm run --silent smoke

# CHK-07, CHK-08: історія комітів main..HEAD (трейлер Prompt, формат повідомлень).
commits: $(DEPS)
	npm run --silent commits

# CHK-09: гігієна відстежуваних файлів (standards/repo-hygiene.md).
hygiene: $(DEPS)
	npm run --silent hygiene

# CHK-20: мутаційне тестування transitions.ts (Stryker + Vitest, ADR-0040) і
# звіт із класифікацією вижилих → reports/<лаба>/mutation.txt. Не входить у
# check: запускається окремо (spec лаби 3, критерій 13).
mutation: $(DEPS)
	npm run --silent mutation
	node scripts/report-mutation.js

test-mutation: mutation

# Докази для здачі: make check + звіти в reports/<лаба>/ (CHK-11, CHK-16) + дата
# й sha у reports/<лаба>/verify.txt (CHK-12). Запускає автор перед здачею; на неї
# посилається DEFENSE.
verify: $(DEPS)
	node scripts/verify.js

# CHK-16 (К9): звіт прогону сценарної сюїти на статиці → reports/<лаба>/scenarios-memory.txt.
report-scenarios: $(DEPS)
	node scripts/report-tests.js scenarios-memory

# CHK-18: звіти етапу БД → reports/<лаба>/: та сама сюїта на PostgreSQL (К10),
# збої джерела (К14), кількість запитів без N+1 (К16).
report-scenarios-pg: $(DEPS)
	node scripts/report-tests.js scenarios-pg

report-failures: $(DEPS)
	node scripts/report-tests.js failures

report-queries: $(DEPS)
	node --env-file-if-exists=.env scripts/report-queries.js

# Звіти лаби 3 (критерій 18) → reports/<лаба>/: unit (К4–К6), integration на
# PostgreSQL (К7–К8), E2E (К9–К10), покриття src/ і transitions.ts (К11–К12).
# Мутації (К13–К14) — make mutation. Усе разом — make verify.
report-unit: $(DEPS)
	node scripts/report-tests.js unit

report-db: db-ready
	node scripts/report-tests.js db

report-e2e: db-ready build
	node scripts/report-tests.js e2e

report-coverage: test
	node scripts/report-coverage.js

# CHK-24 (критерій 13 лаби 4): PR із навмисними порушеннями червоні й не
# злиті → reports/<лаба>/ci-violations.txt. Потрібен gh із доступом до репо.
report-ci-violations: $(DEPS)
	node scripts/report-ci-violations.js

# CHK-25 (критерії 4, 5, 11 лаби 4): публічний staging відповідає, /version =
# вершина origin/main із зеленим CI; з лаби 5 (критерій 6) — контрольний S9:
# 1 з'єднання, 1 запит/с, 15 с → reports/<лаба>/staging.txt.
report-staging: $(DEPS)
	node scripts/report-staging.js

# Лаба 5 (spec, критерії 1–5 і 7; ADR-0046, ADR-0047): суміш S11/S9/S10/S12 на
# окремій БД labqueue_load і зібраному dist/ → reports/<лаба>/load.json;
# профіль CPU, RAM і SQL → reports/<лаба>/profile.json, app.cpuprofile.
# Не входять у make check: повний make load триває ~10 хв.
load: build
	node scripts/db.js up
	node scripts/load/run.js

profile: build
	node scripts/db.js up
	node scripts/load/profile.js

# Критерій 8: EXPLAIN (ANALYZE, BUFFERS) найдорожчого запиту з profile.json
# → reports/<лаба>/explain.txt. Після make profile.
explain: $(DEPS)
	node scripts/db.js up
	node scripts/load/explain.js

# Критерій 11: регресійний тест summaries падає на коді базової лінії й
# проходить на HEAD — у тимчасовому клоні → reports/<лаба>/regression.txt.
report-regression: $(DEPS)
	node scripts/db.js up
	node scripts/demo-regression.js

# Критерій 9 (ADR-0050): сторінка / зі збірки dist/ (STORAGE=memory, дані через
# API), Lighthouse mobile ×3 у headless Google Chrome → reports/<лаба>/lighthouse/.
# Не входить у make check: потрібен встановлений Chrome.
lighthouse: build
	node scripts/lighthouse.js

# Локальний кластер PostgreSQL 17 у .pgdata/ на 127.0.0.1:55432 (ADR-0033).
# Роль, пароль і БД — з DATABASE_URL у .env. db-destroy видаляє всі дані.
db-up:
	node scripts/db.js up

db-down:
	node scripts/db.js down

db-destroy:
	node scripts/db.js destroy

# Міграції у базу з DATABASE_URL: структурні (ADR-0026), потім фонові дані й
# індекси (ADR-0044); seed-дані (data.md) — окремо, make db-seed.
db-migrate: $(DEPS)
	node --env-file-if-exists=.env scripts/migrate.js
	node --env-file-if-exists=.env scripts/migrate-background.js

db-seed: $(DEPS)
	node --env-file-if-exists=.env scripts/seed.js
