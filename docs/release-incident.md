# Hotfix и rollback: операционный путь

ADR 0025. Switch-over выполнен: production обновляет только релизный
поезд, а hotfix и rollback — инцидентный путь той же очереди.
Механизм ручной и dry-run по умолчанию.

## Hotfix

1. Ветка `hotfix/vX.Y.Z` от production-тега, только срочное patch-
   исправление безопасности, недоступности или риска потери данных.
   Накопление beta в ветку не попадает: план отклоняет коммиты main.
2. Workflow Release incident, kind=hotfix, production_tag — текущий
   тег, fix_sha — исправление, reason — причина. Сначала dry-run,
   затем реальный запуск с `confirm: hotfix X.Y.Z` и локальным e2e
   по fix SHA. Gate тот же, что у поезда; тег snapshot с маркером
   `release-incident.json`, артефакт один на оба зеркала, запись
   changelog одна, дайджест после smoke.
3. Номер hotfix зарезервирован: кандидат накопления и beta-подпись
   пересчитываются явно, объяснение в ledger.
4. Backport в main обязателен PR-ом с трейлером
   `Hotfix-Backport: vX.Y.Z` в описании, Impact none и Override с
   причиной «уже выпущено hotfix». До backport обычный релиз и
   заморозка заблокированы; сам backport в порог и changelog
   следующего релиза не входит.

## Rollback

1. Workflow Release incident, kind=rollback, production_tag — тег
   отката (только предыдущий относительно production), reason.
   Dry-run учебный, реальный — `confirm: rollback X.Y.Z` и локальный
   e2e по SHA тега отката.
2. Артефакт собирается из дерева предыдущего тега с его buildId и
   продвигается на оба зеркала; smoke сверяет манифесты.
3. Плохой номер не переиспользуется: исправление выходит новым patch
   поверх плохого номера обычным релизом или hotfix от откаченного
   production. Backend и данные откат frontend не откатывает — окно
   совместимости этапа 5.

## Очередь

Релиз, hotfix и rollback идут одной очередью: в Actions общая
concurrency-группа `release-train` без отмены у обоих workflow,
активная операция не вытесняется, ожидающие — rollback, затем
hotfix, затем обычный релиз. Устаревшая операция после завершения
активной не деплоится молча: монотонность проверяется от нового
production, нужен refreeze или новый план.
