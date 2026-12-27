// Автономная синхронизация живых данных roadmap (0N2-841, перенос 0N2-970).
// Живёт в публичном frontend-репозитории: Actions публичных репозиториев не
// тратят включённые минуты, а снимок в ветке данных читаем telemetry worker-ом
// без токена. В приватном backend то же расписание жгло минуты и снимок был
// недоступен worker-у.
// GitHub Actions с собственным GITHUB_TOKEN читает зеркало задач трекера
// и манифесты каналов, результат кладётся в KV workflow-шагом. В снимок
// попадают только номера, статусы и версии: названий задач там нет.
import { writeFileSync } from "node:fs";

const repo = "0n26/0n26.github.io";
const token = process.env.GITHUB_TOKEN;
if (!token) throw new Error("GITHUB_TOKEN is required");

async function json(url, headers = {}) {
  const res = await fetch(url, { headers: { "user-agent": "anhub-roadmap-sync", ...headers } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}
async function version(url) {
  try {
    const body = await json(url);
    return body.version ? { version: body.version, builtAt: body.builtAt ?? null } : null;
  } catch { return null; }
}

const issues = [];
for (let page = 1; page <= 15; page++) {
  const list = await json(
    `https://api.github.com/repos/${repo}/issues?state=all&per_page=100&page=${page}`,
    { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  );
  for (const issue of list) {
    if (issue.pull_request) continue;
    issues.push({
      linear: null,
      github: issue.number,
      state: issue.state === "closed" ? "done" : "open",
      updatedAt: issue.updated_at ?? null,
    });
  }
  if (list.length < 100) break;
}
if (issues.length === 0) throw new Error("mirror issues empty");

let production = await version("https://0n26.pages.dev/release-manifest.json");
if (!production) {
  const release = await json(`https://api.github.com/repos/${repo}/releases/latest`, {
    authorization: `Bearer ${token}`, accept: "application/vnd.github+json",
  });
  if (release.tag_name) {
    production = { version: release.tag_name.replace(/^v/, ""), builtAt: release.published_at ?? null };
  }
}
const beta = await version("https://beta.0n26.pages.dev/release-manifest.json");

const snapshot = {
  generatedAt: new Date().toISOString(),
  source: "github-mirror",
  stale: false,
  versions: { production, beta },
  issues,
};
writeFileSync(process.argv[2] ?? "roadmap-live.json", JSON.stringify(snapshot));
console.log(`roadmap snapshot: ${issues.length} issues, production ${production?.version}, beta ${beta?.version}`);
