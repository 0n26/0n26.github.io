#!/usr/bin/env node
// Gate перед merge: замечания ревью (в первую очередь Codex,
// chatgpt-codex-connector) не должны теряться. Auto-merge раньше смотрел
// только CI/preview и мог слить PR с непрочитанными review threads.
//
// Использование:
//   node scripts/check-pr-reviews.mjs <owner/repo> <pr> [--wait-codex <секунд>]
//   npm run check:reviews -- 0n26/0n26.github.io 1269
//
// Выход 1: есть unresolved review threads (любого автора) — merge запрещён,
// пока замечание не исправлено или честно отвечено и thread не resolved.
// --wait-codex: Codex ревьюит асинхронно после открытия PR и после push,
// поэтому в CI ждём его review на текущий head SHA до таймаута; unresolved
// в любой момент ожидания сразу останавливает merge. Таймаут без review —
// предупреждение, а не блок: Codex может не ревьюить docs/workflow PR.
import { execFileSync } from 'node:child_process';

export function unresolvedThreads(threads) {
  // outdated не снимает замечание: push мог изменить строку, не исправив суть
  return threads.filter((t) => !t.isResolved);
}
export function codexReviewedHead(reviews, headSha) {
  return reviews.some(
    (r) => r.author?.login === 'chatgpt-codex-connector' && r.commit?.oid === headSha,
  );
}
export function formatThread(t) {
  const c = t.comments.nodes[0] ?? {};
  const first = (c.body ?? '').split('\n').find((l) => l.trim()) ?? '';
  return `- ${c.author?.login ?? '?'} ${c.path ?? ''}: ${first.replace(/<[^>]+>/g, '').slice(0, 160)} ${c.url ?? ''}`;
}

function token() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
}
async function graphql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json();
  if (!res.ok || data.errors) throw new Error(`GitHub GraphQL: ${JSON.stringify(data.errors ?? res.status)}`);
  return data.data;
}
async function fetchPr(owner, repo, number) {
  const threads = [];
  let cursor = null;
  let headSha;
  let reviews;
  do {
    const d = await graphql(
      `query($o:String!,$r:String!,$n:Int!,$c:String){repository(owner:$o,name:$r){pullRequest(number:$n){
        headRefOid
        reviews(last:50){nodes{author{login} state commit{oid}}}
        reviewThreads(first:100,after:$c){pageInfo{hasNextPage endCursor}
          nodes{isResolved isOutdated comments(first:1){nodes{author{login} path body url}}}}}}}`,
      { o: owner, r: repo, n: number, c: cursor },
    );
    const pr = d.repository.pullRequest;
    headSha = pr.headRefOid;
    reviews = pr.reviews.nodes;
    threads.push(...pr.reviewThreads.nodes);
    cursor = pr.reviewThreads.pageInfo.hasNextPage ? pr.reviewThreads.pageInfo.endCursor : null;
  } while (cursor);
  return { headSha, reviews, threads };
}

async function main() {
  const [slug, num, ...rest] = process.argv.slice(2);
  const waitIdx = rest.indexOf('--wait-codex');
  const waitSec = waitIdx >= 0 ? Number(rest[waitIdx + 1] ?? 0) : 0;
  if (!slug?.includes('/') || !num) {
    console.error('usage: check-pr-reviews.mjs <owner/repo> <pr> [--wait-codex <seconds>]');
    process.exit(2);
  }
  const [owner, repo] = slug.split('/');
  const deadline = Date.now() + waitSec * 1000;
  for (;;) {
    const { headSha, reviews, threads } = await fetchPr(owner, repo, Number(num));
    const open = unresolvedThreads(threads);
    if (open.length) {
      console.error(`::error::PR #${num}: ${open.length} unresolved review thread(s) — auto-merge остановлен. Исправьте замечание или честно ответьте и resolve thread.`);
      open.forEach((t) => console.error(formatThread(t)));
      process.exit(1);
    }
    if (codexReviewedHead(reviews, headSha)) {
      console.log(`PR #${num}: Codex review на head ${headSha.slice(0, 7)} есть, unresolved threads нет.`);
      return;
    }
    if (Date.now() >= deadline) {
      console.log(`::warning::PR #${num}: Codex review на head ${headSha.slice(0, 7)} не дождались за ${waitSec}с, unresolved threads нет — merge не блокируем.`);
      return;
    }
    console.log(`PR #${num}: ждём Codex review на head ${headSha.slice(0, 7)}…`);
    await new Promise((r) => setTimeout(r, 30_000));
  }
}
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e.message); process.exit(2); });
}
