// Статична сторінка на / (spec лаби 5, критерій 9; ADR-0050): заняття групи
// й стан черг для ?user=<id>. Без фреймворку, шрифтів і зовнішніх запитів;
// дані — лише з GET /sessions з X-User-Id. esbuild вшиває рядок у dist/.
//
// Клієнтський код — у звичайних рядках без підстановок: дані з API
// потрапляють у DOM лише через textContent (не innerHTML). Під список
// зарезервована висота, щоб прихід даних не зсував макет (CLS).
import { createHash } from "node:crypto";

const STYLE = `
:root { color-scheme: light dark; --fg: #1b1f24; --muted: #57606a; --bg: #fff;
  --card: #f6f8fa; --line: #d0d7de; --accent: #0b6bcb; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9da7b3;
  --bg: #0d1117; --card: #161b22; --line: #30363d; --accent: #4493f8; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 40rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
h1 { margin: 0 0 0.25rem; font-size: 1.5rem; line-height: 1.25; }
#status { margin: 0 0 1rem; min-height: 1.5em; color: var(--muted); }
#sessions { list-style: none; margin: 0; padding: 0; min-height: 60vh;
  display: grid; gap: 0.75rem; align-content: start; }
li { background: var(--card); border: 1px solid var(--line);
  border-radius: 0.5rem; padding: 0.75rem 1rem; }
h2 { margin: 0; font-size: 1.05rem; }
p { margin: 0.25rem 0 0; }
.meta { color: var(--muted); font-size: 0.9rem; }
.queue { font-variant-numeric: tabular-nums; }
li[data-state="open"] { border-left: 4px solid var(--accent); }
`;

const SCRIPT = `
(async () => {
  const user = new URLSearchParams(location.search).get("user");
  const status = document.getElementById("status");
  const list = document.getElementById("sessions");
  if (!user) {
    status.textContent = "Додайте до адреси ?user=<id>, наприклад ?user=s-1.";
    return;
  }
  const STATES = { planned: "заплановано", open: "запис відкрито",
    closed: "запис закрито", finished: "завершено" };
  const when = new Intl.DateTimeFormat("uk-UA",
    { dateStyle: "medium", timeStyle: "short" });
  const line = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text;
    return node;
  };
  try {
    const response = await fetch("/sessions", { headers: { "x-user-id": user } });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message ?? String(response.status));
    status.textContent = body.length === 0
      ? "Занять у групі немає."
      : "Занять у групі: " + body.length;
    for (const session of body) {
      const item = document.createElement("li");
      item.dataset.state = session.state;
      item.append(
        line("h2", "", session.subjectId + " · ауд. " + session.room),
        line("p", "meta", when.format(new Date(session.startsAt)) + " · " +
          (STATES[session.state] ?? session.state)),
        line("p", "queue", "У черзі: " + session.waitingCount + " з " +
          session.queueLimit + " · біля викладача: " +
          (session.calledStudentId ?? "нікого")),
      );
      list.append(item);
    }
  } catch (error) {
    status.textContent = "Не вдалося завантажити заняття: " + error.message;
  }
})();
`;

/** @param {string} text */
const sha256 = (text) =>
  `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export const PAGE_HTML = `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Заняття групи та стан черг на здачу лабораторних">
<title>LabQueue — заняття групи</title>
<link rel="icon" href="data:,">
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Заняття групи</h1>
<p id="status" role="status">Завантаження…</p>
<ul id="sessions" aria-label="Заняття"></ul>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;

/**
 * Лише власні запити до API, вбудовані стиль і скрипт за хешем, порожня
 * іконка; усе інше заборонено.
 */
export const PAGE_CSP = [
  "default-src 'none'",
  `script-src ${sha256(SCRIPT)}`,
  `style-src ${sha256(STYLE)}`,
  "connect-src 'self'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
