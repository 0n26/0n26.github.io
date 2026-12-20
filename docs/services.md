# Архитектура сайта и воркеров

AnHub 2.0.0 переключён 2026-12-20 на два зеркала: `0n26.pages.dev` и
`0n26.github.io`. Одна сборка, один backend.

| Где | За что отвечает |
| --- | --- |
| Корень (`0n26.github.io`) | Preact/Vite/PWA фронтенд AnHub. Браузер ходит только в gateway. |
| `0n26/anhub-backend` (приватный) | Микросервисы на Cloudflare Workers: наружу только `anhub-gateway`, внутри auth, invites, profile, catalog, progress, economy, social через service bindings (`workers_dev = false`). |

Старая архитектура прошлой версии (submodule `services/gateway`,
`services/identity`, `services/catalog` и репозитории `0n26-gateway`,
`0n26-identity`, `0n26-catalog`, `0n26-backend`, воркеры `gateway`,
`0n26-identity`, `0n26-catalog` и их D1/KV) удалена 2026-12-20 после
переключения. Не восстанавливать без решения сопровождающего.

## Локальные проверки

```sh
npm run check   # из корня: типы, тесты и сборка сайта
```

Проверки и деплой backend выполняются в репозитории `0n26/anhub-backend`
по его правилам; деплой Cloudflare — только wrangler.
