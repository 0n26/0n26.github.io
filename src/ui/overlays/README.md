# Обёртки оверлеев AnHub

Menu, Dialog, Drawer и Select Chakra UI используются в экранах **только**
через обёртки из этой папки. Прямое использование Chakra-оверлеев
(`Menu.Root`, `Dialog.Root`, `Drawer.Root`, `Select.Root`, Popover, Combobox)
в `src/pages/` и `src/app/` запрещено.

Причина: под `preact/compat` Ark UI/Zag теряет начальный фокус оверлеев
(спайк этапа 0, `SPIKE-REPORT.md`). Обёртки применяют проверенный обход:
`onOpenChange` явно фокусирует открытый контент (двойной rAF + повторные
попытки), для Dialog/Drawer — `lazyMount={false}` и `unmountOnExit={false}`,
селекторы учитывают `[data-state="open"]`. Регрессии ловят фокус-тесты
`npm run test:focus`.
