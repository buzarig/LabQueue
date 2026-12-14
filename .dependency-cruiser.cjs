// Межі модулів (ADR-0013). Номери правил — розділ «Напрями залежностей»
// у docs/specs/lab1-foundation/architecture.md.
const MODULES = "identity|catalog|sessions|queue";

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "arch-1-entry-only",
      comment:
        "Правило 1: інший модуль (і platform) імпортується лише через його index.js.",
      severity: "error",
      from: { path: "^src/(modules/[^/]+|platform|main\\.js)" },
      to: {
        path: "^src/(modules/[^/]+|platform)/.+",
        pathNot: ["^src/(modules/[^/]+|platform)/index\\.js$", "^src/$1/"],
      },
    },
    {
      name: "arch-2-no-circular",
      comment: "Правило 2: жодних циклів.",
      severity: "error",
      from: { path: "^src/" },
      to: { circular: true },
    },
    {
      name: "arch-3-catalog-leaf",
      comment: "Правило 3: catalog не імпортує інші модулі.",
      severity: "error",
      from: { path: "^src/modules/catalog/" },
      to: { path: "^src/modules/(?!catalog/)" },
    },
    {
      name: "arch-3-identity-leaf",
      comment: "Правило 3: identity не імпортує інші модулі.",
      severity: "error",
      from: { path: "^src/modules/identity/" },
      to: { path: "^src/modules/(?!identity/)" },
    },
    {
      name: "arch-3-sessions-direction",
      comment: "Правило 3: sessions імпортує лише catalog та identity.",
      severity: "error",
      from: { path: "^src/modules/sessions/" },
      to: { path: "^src/modules/(?!(sessions|catalog|identity)/)" },
    },
    {
      name: "arch-4-domain-not-to-platform",
      comment: "Правило 4: домен не імпортує platform і main.js.",
      severity: "error",
      from: { path: "^src/modules/" },
      to: { path: "^src/(platform/|main\\.js$)" },
    },
    {
      name: "arch-5-platform-not-to-domain",
      comment: "Правило 5: platform не імпортує домен і main.js.",
      severity: "error",
      from: { path: "^src/platform/" },
      to: { path: "^src/(modules/|main\\.js$)" },
    },
    {
      name: "arch-7-domain-without-http",
      comment:
        "Правило 7 (sf-21): у модулі fastify імпортують лише index.js і routes.js.",
      severity: "error",
      from: { path: "^src/modules/[^/]+/", pathNot: "/(index|routes)\\.js$" },
      to: { path: "(^|/)node_modules/(fastify|@fastify/)" },
    },
    // Рівні декомпозиції всередині модуля (ADR-0031, К4 лаби 2): роль файлу
    // видно з імені, а дозволені імпорти — з таблиці ADR.
    {
      name: "layer-known-roles",
      comment:
        "ADR-0031, ADR-0037: файли модуля — лише index, routes, service, transitions, repo, repo-memory, repo-pg, model, errors, seed.json.",
      severity: "error",
      from: {},
      to: {
        path: "^src/modules/[^/]+/",
        pathNot:
          "^src/modules/[^/]+/(index|routes|service|transitions|repo|repo-memory|repo-pg|model|errors)\\.js$|^src/modules/[^/]+/seed\\.json$",
      },
    },
    {
      name: "layer-routes",
      comment:
        "ADR-0031: routes.js знає лише HTTP й імпортує лише service, model, errors свого модуля.",
      severity: "error",
      from: { path: "^src/modules/([^/]+)/routes\\.js$" },
      to: {
        path: "^src/",
        pathNot: "^src/modules/$1/(service|model|errors)\\.js$",
      },
    },
    {
      name: "layer-service",
      comment:
        "ADR-0031, ADR-0037: service.js не бачить HTTP і конкретного сховища — лише repo, transitions, model, errors свого модуля й index.js інших.",
      severity: "error",
      from: { path: "^src/modules/([^/]+)/service\\.js$" },
      to: {
        path: "^src/modules/$1/(index|routes|repo-memory|repo-pg|seed)\\.",
      },
    },
    {
      name: "layer-repo",
      comment:
        "ADR-0031: репозиторії імпортують лише repo, model, errors і seed.json свого модуля.",
      severity: "error",
      from: { path: "^src/modules/([^/]+)/repo(-memory|-pg)?\\.js$" },
      to: {
        path: "^src/",
        pathNot:
          "^src/modules/$1/(repo|model|errors)\\.js$|^src/modules/$1/seed\\.json$",
      },
    },
    {
      name: "layer-transitions",
      comment:
        "ADR-0037: transitions.js — чисті переходи, імпортує лише model і errors свого модуля.",
      severity: "error",
      from: { path: "^src/modules/([^/]+)/transitions\\.js$" },
      to: {
        path: "^src/",
        pathNot: "^src/modules/$1/(model|errors)\\.js$",
      },
    },
    {
      name: "layer-transitions-users",
      comment:
        "ADR-0037: transitions.js імпортує лише service.js свого модуля.",
      severity: "error",
      from: { path: "^src/", pathNot: "^src/modules/[^/]+/service\\.js$" },
      to: { path: "^src/modules/[^/]+/transitions\\.js$" },
    },
    {
      name: "layer-leaf",
      comment: "ADR-0031: model.js і errors.js нічого з src/ не імпортують.",
      severity: "error",
      from: { path: "^src/modules/[^/]+/(model|errors)\\.js$" },
      to: { path: "^src/" },
    },
    {
      name: "k9-known-modules-only",
      comment:
        "К9: доменні модулі — лише ті, що в architecture.md (" + MODULES + ").",
      severity: "error",
      from: {},
      to: { path: "^src/modules/(?!(" + MODULES + ")/)" },
    },
    {
      name: "k9-no-orphans",
      comment:
        "К9: у src/ немає файлів, які ніхто не імпортує (крім main.js), — непідключених модулів.",
      severity: "error",
      // model.js і repo.js містять лише JSDoc-типи: їх підключають через
      // import("…") у коментарях, яких dependency-cruiser з TypeScript 7 не бачить.
      from: {
        orphan: true,
        path: "^src/",
        pathNot: "^src/main\\.js$|^src/modules/[^/]+/(model|repo)\\.js$",
      },
      to: {},
    },
    // Межа бібліотеки @labqueue/queue (ADR-0048, ADR-0049; лаба 5). Перевіряємо
    // зібраний dist/: dependency-cruiser 18 не розбирає TypeScript 7, а tsc
    // переносить імпорти src/*.ts у dist/*.js один в один (лише типи стерто).
    {
      name: "lib-isolated",
      comment:
        "ADR-0048: бібліотека імпортує лише власні файли — без node:-модулів, postgres, fastify і src/ застосунку; залежності приходять портами (ADR-0049).",
      severity: "error",
      from: { path: "^packages/queue/dist/" },
      to: { pathNot: "^packages/queue/dist/" },
    },
    {
      name: "lib-entry-only",
      comment:
        "ADR-0048: застосунок бачить бібліотеку лише через пакет @labqueue/queue (exports → dist/index.js), не через її джерело.",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^packages/", pathNot: "^packages/queue/dist/index\\.js$" },
    },
    {
      name: "not-to-dev-dep",
      comment:
        "src/ не імпортує devDependencies: dist/ бере пакети з node_modules (ADR-0012, ADR-0013).",
      severity: "error",
      from: { path: "^src/" },
      to: { dependencyTypes: ["npm-dev"] },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    moduleSystems: ["es6"],
    tsPreCompilationDeps: false,
  },
};
