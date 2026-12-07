<p align="center">
  <a href="https://iznan.gajsin.tech">
    <img src="app/icon.svg" width="56" height="56" alt="IZNAN" />
  </a>
</p>

<h1 align="center">IZNAN</h1>

<p align="center">
  Локальная статическая карта зависимостей исходного кода из ZIP для 17 языков — с проверкой по точным строкам и экспортом в Markdown для человека и ИИ.
</p>

<p align="center">
  <a href="https://iznan.gajsin.tech"><strong>iznan.gajsin.tech</strong></a> ·
  <a href="#быстрый-старт">Быстрый старт</a> ·
  <a href="#поддерживаемые-языки">17 языков</a> ·
  <a href="#архитектура">Архитектура</a> ·
  <a href="#дизайн-система">Дизайн-система</a> ·
  <a href="#об-авторе">Об авторе</a> ·
  <a href="LICENSE">MIT</a>
</p>

---

**IZNAN** («Изнан») разбирает исходный код из ZIP-архива в браузере. Проводник показывает структуру архива, включая пустые папки, а инспектор открывает сохранённый текст и строки, подтверждающие выбранную связь. Кнопка **«Скачать .md»** выгружает структуру проекта, объявления, связи, внешние зависимости и пробелы для коллеги или ИИ-агента.

Для анализа достаточно ZIP-архива. Приложение загружает грамматики с того же сайта по мере необходимости. ZIP и исходный код обрабатываются на устройстве пользователя.

## Возможности

- **17 языков в браузере** — разбор в Web Worker через WASM-грамматики Tree-sitter и `parse5` для HTML. Код из архива используется как текст.
- **Подтверждение по точным строкам** — связи и объявления ссылаются на диапазоны строк снимка. У файлов с сохранённым текстом можно открыть исходник целиком. Для диапазонов длиной до 40 строк инспектор показывает до восьми строк контекста с каждой стороны. Папки и файлы с исключённым текстом доступны по пути.
- **Статический охват** — для распознанных ссылок внешние пакеты и URL записываются в `externals`. Если локальную цель невозможно установить, `gaps` содержит причину и диапазон исходника. Поддерживаемые конструкции перечислены в таблице языков.
- **Экспорт `.md` для ИИ и команды** — детерминированный Markdown с путями, объявлениями, сгруппированными связями, внешними зависимостями и пробелами. Mermaid-обзор добавляется, если в межмодульных связях участвуют от 2 до 25 модулей. Служебные каталоги сворачиваются.
- **Хранилище браузера** — готовые снимки и отфильтрованный текст записываются в IndexedDB. Проект открывается после перезагрузки в том же браузере и по тому же адресу. Очистка данных сайта удаляет эти проекты.
- **Спокойный чёрно-белый интерфейс** — светлая и тёмная темы, полное управление с клавиатуры (`Ctrl+K` / `⌘K`, стрелки, `Enter`/`Space`, `Esc`), адаптивный мобильный режим и встроенный справочник дизайн-системы `/design-system`.

## Быстрый старт

Требуется Node.js `>=24.22.3` (проверено на `24.22.3` / npm `12.2.2`). Работает на Windows, macOS и Linux.

```bash
git clone https://github.com/gajsin/iznan.git
cd iznan
npm ci
npm run build
npm start
```

Сервер запускается локально на [http://127.0.0.1:3210](http://127.0.0.1:3210) (только loopback).

- `AUDIT_PORT` — изменить порт (по умолчанию `3210`).

Локальный и публичный адреса используют один браузерный движок. У каждого адреса своя IndexedDB.

## От архива до строки кода

1. На главной `/` (или по центру пустой карты `/projects`) выбери ZIP или перетащи его в область загрузки. На открытой карте нажми имя текущего проекта и выбери **«Загрузить ZIP»**. Выбранный архив можно отменить или открыть через **«Построить карту»**. Для первого теста подойдёт готовый [пример без README](tests/fixtures/valid.zip).
2. Открой **«Проводник»** слева или найди файл/символ через **«Найти»** (`Ctrl+K` / `⌘K`). В дереве видны и пустые папки, если они есть в архиве.
3. Выбери узел или стрелку на карте. На холсте подписи сокращены. Полная подпись связи и подтверждающие её строки открываются в панели исходников. Агрегированная стрелка между папками раскрывает входящие в неё связи.
4. Вкладка **«Найти путь»** ищет направленную цепочку подтверждённых зависимостей между узлами. Вкладка **«Охват»** разделяет внешние зависимости, пропущенные файлы и локальные пробелы.
5. Нажми **«Скачать .md»** в шапке карты, чтобы выгрузить карту сохранённого снимка.

Снимок хранит результат анализа на момент импорта. Чтобы применить обновлённый анализатор к тому же проекту, импортируй ZIP повторно.

## Что попадает в снимок

- **Лимиты архива.** До `256 МиБ` для ZIP, `512 МиБ` после распаковки и `2 000` записей. Отдельные файлы свыше `2 МиБ` отображаются с причиной пропуска. Если суммарный объём сохраняемого текста превышает `32 МиБ`, импорт отклоняется. Успешный импорт зависит также от доступной памяти и квоты хранилища браузера.
- **Пропуски в «Охвате».** Тексты бинарных файлов, дампов БД, файлов с именами, характерными для секретов (`.env`, приватные ключи), и файлов из служебных каталогов (`.git`, `node_modules`, `.venv`, `__pycache__`) исключаются. В карте остаются путь и причина пропуска.
- **Неизвестные текстовые форматы:** сохраняются по пути и доступны для чтения в проводнике и инспекторе.

## Поддерживаемые языки

| Язык | Объявления и подтверждённые зависимости |
| --- | --- |
| **TypeScript / JavaScript** (включая JSX и TSX) | Функции и классы верхнего уровня, в том числе функции в `const`. Статические ESM-импорты и реэкспорты, буквальный `require` в подтверждённом CommonJS-контексте JavaScript и поддерживаемые локальные правила `tsconfig.json`, включая `paths`, `extends`, `rootDirs` и `moduleSuffixes`. Грамматики TypeScript и TSX разбирают конструкции вида `import("pkg").Type<T>`, в том числе в декларациях `.d.ts`. |
| **Python** | `def` и `class` верхнего уровня; абсолютные и относительные импорты, обычные и PEP 420 namespace-пакеты, вложенные обёртки ZIP и однозначный `src`-корень из `pyproject.toml`. |
| **HTML** | Файловые узлы, относительные `<script src>` и `<link rel="stylesheet">` с учётом `<base href>`. Внешние URL попадают в `externals`. Локальные пути от веб-корня (`/…`) остаются в «Охвате» как неразрешённые. |
| **Go** | Функции и типы верхнего уровня; импорты локальных пакетов по `go.mod` к их каталогам. Неоднозначные `replace` и `go.work` отмечаются пробелами. |
| **Rust** | Функции, структуры, перечисления, трейты, `impl`; `mod name;` и `use crate::…` к локальным файлам модулей. |
| **C / C++** | Определения функций, структур, классов и перечислений. Подтверждённые относительные `#include "file.h"` ведут к локальным файлам, системные `<...>` записываются в `externals`. Неустановленные условные включения попадают в пробелы. |
| **C#** | Типы и методы; `using` ведёт к файлу или каталогу с объявленным пространством имён. |
| **Java** | Типы и методы; `import pkg.Type` ведёт к однозначному файлу пакета, wildcard-импорты группируются. |
| **Kotlin** | Классы, объекты, интерфейсы, функции; импорты и wildcard-импорты к однозначным объявлениям пакета. |
| **Swift** | Типы, протоколы и функции. Импорт локального таргета ведёт к его каталогу по `Package.swift`. При отсутствии манифеста поддерживается структура `Sources/<таргет>/`. |
| **PHP** | Классы, интерфейсы, трейты, функции; локальные `include`/`require` от `__DIR__` и `use` по Composer PSR-4. |
| **Ruby** | Классы, модули, методы; буквальный `require_relative` к локальному файлу. |
| **Shell (Bash)** | Функции; буквальный `source` / `.` и путь от `BASH_SOURCE[0]`, распознавание Bash shebang без расширения. |
| **Terraform / HCL** | Синтаксис HCL. В файлах `.tf` анализируются `module`, `resource`, `output`, локальный `source` и прямое обращение `module.name.output`. |
| **SQL (SQLite)** | `CREATE TABLE`, внешние ключи (`REFERENCES`) и однозначные обращения к таблицам из `SELECT`, `INSERT`, `UPDATE`, `DELETE` в пределах файла. Для подтверждённых операций чтения и записи учитывается порядок объявлений. |

## Архитектура

Next.js раздаёт интерфейс и ресурсы. Каждый успешный импорт создаёт отдельный проект и снимок. Web Worker читает ZIP по записям, строит карту и передаёт в IndexedDB карту, метаданные и сохранённый текст. Исходный ZIP остаётся исходным файлом пользователя. Повторное открытие и экспорт читают тот же снимок с версией анализатора, на которой он был построен.

| Шаг | Модули | Что происходит |
| --- | --- | --- |
| 1. Приём ZIP | `src/ui/archive-upload.tsx`, `src/browser/import-client.ts` | Выбранный файл передаётся в Web Worker внутри браузера. |
| 2. Распаковка и фильтр | `src/browser/`, `src/domain/import-limits.ts` | Проверка путей, заголовков, CRC и размеров записей. Фильтрация по типу и имени файла, проверка UTF-8. |
| 3. Статический анализ | `src/server/map/*` (`buildStaticMap`, `extractFiles`, `resolveRelations`) | Разбор 17 языков через локальные WASM-грамматики и `parse5`; разделение `edges`, `externals` и `gaps`. |
| 4. Хранение | `src/browser/projects.ts` | IndexedDB записывает снимок, метаданные и тексты одной транзакцией. |
| 5. Карта и экспорт | `src/domain/*`, `src/ui/*`, `app/projects/*` | Проекции графа (React Flow + Dagre), инспектор строк, поиск, трассировка пути и выгрузка `.md`. |

## Дизайн-система

Интерфейс использует [design-system/tokens.json](design-system/tokens.json) как источник визуальных значений. Из него генерируется `tokens.css` для всех страниц и карты. Раскладка графа читает размеры узлов и интервалы из того же файла. Общие роли и контролы подключаются через [app/layers.css](app/layers.css). Живой справочник на `/design-system` показывает палитру, типографику, компоненты и сценарии [контракта](design-system/contract.json).

- Монохромная чёрно-белая основа в обеих темах, `--danger` для ошибок/удаления и 3 спокойных акцента подсветки кода.
- Локальные переменные шрифты `Onest` (`IZNAN Sans`) и `Martian Mono` (`IZNAN Mono`) без внешних CDN.
- Статическая проверка связывает исходники с токенами и контрактом. Браузерная проверяет перечисленные в контракте состояния, выбранные вычисляемые стили и действия в обеих темах.

## Скрипты и проверки

| Команда | Назначение |
| --- | --- |
| `npm run tokens` | Валидирует [design-system/tokens.json](design-system/tokens.json) и генерирует [design-system/tokens.css](design-system/tokens.css). |
| `npm run check:styles` | Проверка сгенерированного CSS, токенов, слоёв, типографики, шкалы отступов, радиусов, цветов, брейкпоинтов и каталога интерфейса. |
| `npm run typecheck` | Строгая проверка типов TypeScript (`tsc --noEmit`). |
| `npm test` | Быстрый прогон всех модульных тестов в Node.js (`vitest run`). |
| `npm run check` | Полная быстрая проверка: `check:styles`, `typecheck` и `test`. |
| `npm run build` | Production-сборка Next.js (Webpack). WASM-файлы размещаются по URL с версией, определяемой их содержимым. Сборка удаляет устаревшие каталоги версий из `public/wasm/`. |
| `npm start` | Запуск собранного локального сервера на `127.0.0.1:3210`. |
| `npm run test:http` | Проверка HTTP-маршрутов и статических ресурсов предварительно собранного приложения. |
| `npm run check:ui` | Статика, изолированная production-сборка и Chromium. Проверяются состояния контракта, вычисляемые стили и действия в обеих темах на выбранных ширинах. Требуется Google Chrome или путь к Chromium в `IZNAN_CHROMIUM_PATH`. Флаг `-- --negative` проверяет обнаружение нарушений на временных копиях. |

Полный цикл локальной верификации:

```bash
npm ci
npm run tokens
npm run check
npm run build
npm run test:http
npm run check:ui
```

## Структура репозитория

| Каталог | Назначение |
| --- | --- |
| `app/` | Страницы Next.js App Router (`/`, `/projects`, `/projects/[projectId]`, `/design-system`), стили раскладки и бренд-знак `icon.svg`. |
| `design-system/` | Единый источник токенов `tokens.json`, автогенерируемый `tokens.css`, роли `roles.css`, общие контролы `controls.css` и контракт `contract.json`. |
| `src/domain/` | Схема карты (`map-schema.ts`), языки, иерархия каталогов, проекции графа/поиск пути (`graph.ts`) и экспорт Markdown (`export-markdown.ts`). |
| `src/browser/` | Чтение ZIP, Web Worker и хранилище IndexedDB. |
| `src/server/map/` | Общий статический анализатор и загрузчик WASM для модульных тестов в Node.js. |
| `src/ui/` | Клиентские компоненты главной, рабочей области, графа React Flow/Dagre, панели исходников, подсветки кода и переключателя тем. |
| `scripts/` | Скрипты запуска/сборки (`start-local.mjs`), генерации токенов (`build-tokens.mjs`) и контроля дизайн-системы (`check-styles.mjs`, `ui-contract.mjs`, `check-ui.mjs`). |
| `public/` | Локальные шрифты `Onest` и `Martian Mono` с файлами лицензий OFL и SVG-иллюстрация `archive-transfer.svg`. |
| `vendor/` | Поставляемые WASM-грамматики Tree-sitter, патчи C# и TypeScript/TSX, реестр SHA-256 и лицензии сторонних компонентов. |
| `tests/` | Модульные тесты анализатора и модели, матрица 17 языков, HTTP-интеграция и браузерные тесты дизайн-системы. |

<details>
<summary>Развернуть полное дерево файлов репозитория (157 файлов)</summary>

```text
IZNAN/
├── app/
│   ├── design-system/
│   │   └── page.tsx
│   ├── projects/
│   │   ├── [projectId]/
│   │   │   └── page.tsx
│   │   └── page.tsx
│   ├── styles/
│   │   ├── design-system.css
│   │   ├── landing.css
│   │   └── workspace.css
│   ├── icon.svg
│   ├── layers.css
│   ├── layout.tsx
│   ├── not-found.tsx
│   └── page.tsx
├── design-system/
│   ├── contract.json
│   ├── controls.css
│   ├── roles.css
│   ├── tokens.css
│   └── tokens.json
├── public/
│   ├── fonts/
│   │   ├── MartianMono-Variable.woff2
│   │   ├── MartianMono.LICENSE
│   │   ├── Onest-Variable.ttf
│   │   └── Onest.LICENSE
│   └── archive-transfer.svg
├── scripts/
│   ├── build-tokens.mjs
│   ├── check-styles.mjs
│   ├── check-ui.mjs
│   ├── stage-wasm.mjs
│   ├── start-local.mjs
│   └── ui-contract.mjs
├── src/
│   ├── browser/
│   │   ├── import-client.ts
│   │   ├── import-snapshot.ts
│   │   ├── import-worker.ts
│   │   ├── projects.ts
│   │   ├── zip-validation.ts
│   │   └── zip.ts
│   ├── domain/
│   │   ├── export-markdown.ts
│   │   ├── graph.ts
│   │   ├── hierarchy.ts
│   │   ├── import-limits.ts
│   │   ├── languages.ts
│   │   ├── map-schema.ts
│   │   └── project.ts
│   ├── server/
│   │   └── map/
│   │       ├── bash-source.ts
│   │       ├── extract.ts
│   │       ├── go-modules.ts
│   │       ├── grammar.node.ts
│   │       ├── grammar.ts
│   │       ├── html-source.ts
│   │       ├── kotlin-source.ts
│   │       ├── language-facts.ts
│   │       ├── literal-dependencies.ts
│   │       ├── module-declarations.ts
│   │       ├── php-source.ts
│   │       ├── python-source.ts
│   │       ├── relations.ts
│   │       ├── ruby-source.ts
│   │       ├── rust-source.ts
│   │       ├── script-modules.ts
│   │       ├── source-syntax.ts
│   │       ├── sqlite-source.ts
│   │       ├── static-map.ts
│   │       └── swift-source.ts
│   └── ui/
│       ├── architecture-map.tsx
│       ├── archive-upload.tsx
│       ├── brand-header.tsx
│       ├── choice-field.tsx
│       ├── code-highlight.tsx
│       ├── ds-swatch.tsx
│       ├── error-message.ts
│       ├── evidence-panel.tsx
│       ├── interactive-preview.tsx
│       ├── method-proof.tsx
│       ├── project-list.tsx
│       ├── project-workspace.tsx
│       ├── recent-project.ts
│       ├── saved-project-list.tsx
│       ├── scene-loop.ts
│       ├── self-map-preview.ts
│       ├── theme-button.tsx
│       ├── theme-motion.d.ts
│       ├── theme-motion.js
│       ├── ui-icon.tsx
│       ├── workspace-navigation.ts
│       ├── workspace-tools.tsx
│       └── zip-preparation.tsx
├── tests/
│   ├── fixtures/
│   │   ├── browser-projects.ts
│   │   ├── design-ui.ts
│   │   ├── import-project.ts
│   │   ├── local-server.ts
│   │   ├── sqlite-schema.sql
│   │   ├── unsafe-path.zip
│   │   ├── valid.zip
│   │   └── zip.ts
│   ├── browser-import.test.ts
│   ├── design-system-ui.test.ts
│   ├── export-markdown.test.ts
│   ├── extraction.test.ts
│   ├── go-modules.test.ts
│   ├── grammars.test.ts
│   ├── graph.test.ts
│   ├── http.test.ts
│   ├── import.test.ts
│   ├── languages-matrix.test.ts
│   ├── literal-dependencies.test.ts
│   ├── module-declarations.test.ts
│   ├── python-modules.test.ts
│   ├── script-modules.test.ts
│   ├── self-map-preview.test.ts
│   ├── shell-rust-syntax.test.ts
│   ├── sqlite-foreign-keys.test.ts
│   ├── stack-coverage.test.ts
│   ├── terraform-outputs.test.ts
│   └── workspace-navigation.test.ts
├── vendor/
│   ├── primer-octicons/
│   │   └── LICENSE
│   └── understand-anything/
│       ├── grammars/
│       │   ├── csharp-attribute-identifiers.patch
│       │   ├── tree-sitter-bash.LICENSE
│       │   ├── tree-sitter-bash.wasm
│       │   ├── tree-sitter-c-sharp.LICENSE
│       │   ├── tree-sitter-c.LICENSE
│       │   ├── tree-sitter-c.wasm
│       │   ├── tree-sitter-cpp.LICENSE
│       │   ├── tree-sitter-cpp.wasm
│       │   ├── tree-sitter-csharp.wasm
│       │   ├── tree-sitter-go.LICENSE
│       │   ├── tree-sitter-go.wasm
│       │   ├── tree-sitter-hcl.LICENSE
│       │   ├── tree-sitter-hcl.wasm
│       │   ├── tree-sitter-java.LICENSE
│       │   ├── tree-sitter-java.wasm
│       │   ├── tree-sitter-javascript.LICENSE
│       │   ├── tree-sitter-javascript.wasm
│       │   ├── tree-sitter-kotlin.LICENSE
│       │   ├── tree-sitter-kotlin.wasm
│       │   ├── tree-sitter-php.LICENSE
│       │   ├── tree-sitter-php.wasm
│       │   ├── tree-sitter-python.LICENSE
│       │   ├── tree-sitter-python.wasm
│       │   ├── tree-sitter-ruby.LICENSE
│       │   ├── tree-sitter-ruby.wasm
│       │   ├── tree-sitter-rust.LICENSE
│       │   ├── tree-sitter-rust.wasm
│       │   ├── tree-sitter-sql.LICENSE
│       │   ├── tree-sitter-sql.wasm
│       │   ├── tree-sitter-swift.LICENSE
│       │   ├── tree-sitter-swift.wasm
│       │   ├── tree-sitter-tsx.wasm
│       │   ├── tree-sitter-typescript.LICENSE
│       │   ├── tree-sitter-typescript.wasm
│       │   └── typescript-import-type-arguments.patch
│       ├── LICENSE
│       └── README.md
├── .gitignore
├── LICENSE
├── next.config.ts
├── package-lock.json
├── package.json
├── README.md
├── tsconfig.json
└── vitest.config.ts
```

</details>

## Об авторе

Проект создал **Эдуард Гайсин**.

- Сайт проекта: [iznan.gajsin.tech](https://iznan.gajsin.tech)
- Личный сайт: [gajsin.tech](https://gajsin.tech/)
- GitHub: [github.com/gajsin](https://github.com/gajsin)
- Telegram: [t.me/gajsinn](https://t.me/gajsinn)

## Лицензия и сторонние компоненты

- Код **IZNAN** распространяется под лицензией [MIT](LICENSE).
- Локальные шрифты [Onest](public/fonts/Onest.LICENSE) и [Martian Mono](public/fonts/MartianMono.LICENSE) — SIL Open Font License 1.1.
- WASM-грамматики Tree-sitter и их лицензии находятся в [vendor/understand-anything/README.md](vendor/understand-anything/README.md) ([лицензия набора](vendor/understand-anything/LICENSE)).
- Иконка GitHub — Primer Octicons ([лицензия](vendor/primer-octicons/LICENSE)), иконка Telegram — Simple Icons (CC0 1.0).
