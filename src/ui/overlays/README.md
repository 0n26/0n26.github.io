# Обёртки оверлеев AnHub

Menu, Dialog, Drawer и Select Chakra UI используются в экранах **только**
через обёртки из этой папки. Прямое использование Chakra-оверлеев
(`Menu.Root`, `Dialog.Root`, `Drawer.Root`, `Select.Root`, Popover, Combobox)
в `src/pages/` и `src/app/` запрещено.

Причина: под `preact/compat` Ark UI/Zag теряет начальный фокус оверлеев
(спайк этапа 0, `SPIKE-REPORT.md`). Обёртки применяют проверенный обход:
`onOpenChange` явно фокусирует открытый контент (двойной rAF + повторные
попытки), для Dialog/Drawer — `lazyMount={false}` и `unmountOnExit={false}`,
селекторы учитывают `[data-state="open"]`. Dismissable-слой Zag под
`preact/compat` не ловит Escape, поэтому Menu и Select закрываются по
Escape сами (клик по триггеру, без state/controlled open — ре-рендер при
открытии ломает popper) с возвратом фокуса на триггер. Zag popper под
`preact/compat` также не выставляет `--x/--y` позиционера, и оверлей
остаётся за экраном: обёртки позиционируют Menu/Select сами от триггера
(`positionOverlay` в `focus.ts`, с флипом и клампом во вьюпорт).
Позиционер живёт в координатах документа, поэтому при прокрутке открытое
меню sticky-шапки уезжало за экран с фокусом внутри: `attachOverlayGuards`
закрывает Menu/Select при прокрутке вне самого меню с возвратом фокуса на
видимый триггер, а при resize перепозиционирует оверлей у триггера.
Регрессии ловят фокус-тесты
`npm run test:focus` и функциональный `tests/overlay-guards.test.ts`.
