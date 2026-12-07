import type { Metadata } from "next";
import tokens from "../../design-system/tokens.json" with { type: "json" };
import designContract from "../../design-system/contract.json" with { type: "json" };
import { ProjectsHeaderButton } from "../../src/ui/archive-upload.js";
import { BrandHeader, SiteFooter } from "../../src/ui/brand-header.js";
import { DsSwatch } from "../../src/ui/ds-swatch.js";
import { ChoiceField } from "../../src/ui/choice-field.js";
import { WorkspaceTool, workspaceTools } from "../../src/ui/workspace-tools.js";

export const metadata: Metadata = {
  title: "Дизайн-система IZNAN",
  description: "Принципы, палитра, типографика, компоненты, отступы, радиус и движение интерфейса IZNAN.",
};

const PRINCIPLES = [
  "Интерфейс и карта используют монохромную палитру и тонкие линии. Цвет выделяет ошибки, удаление и предупреждения охвата (--danger), а также синтаксис в исходниках.",
  "Активные кнопки панелей и переключатели выделяет заливка. Линия отмечает активные вкладки и прогресс сценариев. Подчёркивание помогает узнать ссылку внутри текста.",
  `Разделы справочника разделены шагом ${tokens.space["7"]}. На главной структуру задают вертикальные поля секций, типографика и тонкие линии.`,
  `Кнопки, плавающие панели, узлы карты и выпадающий список скругляются на ${tokens.radius.base}. Поля ввода и выбора, холст и пристыкованные к краю панели имеют прямой стык.`,
  "Значения берутся из design-system/tokens.json, типографические роли заданы в roles.css. Команда npm run check:styles проверяет исходники и генерацию CSS.",
  `При навигации с клавиатуры фокус отмечает линия ${tokens.control.stroke}. У ребра графа она вдвое толще. Интерфейс учитывает настройку уменьшенного движения.`,
] as const;

type ColorKey = keyof typeof tokens.colors.light;

const INTERFACE_SWATCHES: ReadonlyArray<{ key: ColorKey; title: string; note: string }> = [
  { key: "surface", title: "Поверхность", note: "Объединяет содержимое панелей, полей, плавающих групп и узлов" },
  { key: "surface-muted", title: "Приглушённая поверхность", note: "Состояние наведения, поле исходника карты, активная строка проводника и подложка иконки узла" },
  { key: "surface-selected", title: "Активный контрол", note: "Открытая панель, включённый переключатель, результат поиска, активный узел, подпись выбранного ребра и пункт списка" },
  { key: "ink", title: "Текст и акцент", note: "Основной текст, заливка главного действия, контур активного узла и видимый фокус" },
  { key: "muted", title: "Приглушённый", note: "Второстепенные подписи, метаданные, комментарии, узлы мини-карты и маркеры легенды" },
  { key: "line", title: "Разделитель", note: "Тонкие линии у панелей и узлов, разделители и сетка холста" },
  { key: "line-strong", title: "Усиленная линия", note: "Обычные рёбра графа, контур каталогов и соседних файлов, нижняя линия полей, вторичная кнопка, ссылки и прокрутка" },
  { key: "danger", title: "Ошибка и предупреждение", note: "Ошибки форм и загрузки, подтверждение удаления проекта и предупреждающие статусы охвата" },
];

const SYNTAX_ACCENTS: ReadonlyArray<{
  key: "code-call" | "code-number" | "code-string";
  title: string;
  note: string;
}> = [
  { key: "code-call", title: "Вызовы", note: "Функции и обращения в строках исходника" },
  { key: "code-number", title: "Числа", note: "Числовые литералы в исходном коде" },
  { key: "code-string", title: "Строки и теги", note: "Строковые литералы и теги HTML в коде" },
];

const SPACE_ITEMS: ReadonlyArray<{
  key: Exclude<keyof typeof tokens.space, "gutter">;
  title: string;
  note: string;
}> = [
  { key: "1", title: "Плотные группы", note: "Бейджи, отступы строк кода и мелкие элементы внутри плашек" },
  { key: "2", title: "Внутри контролов", note: "Иконка и подпись, вертикальные отступы кнопок и полей" },
  { key: "3", title: "Панели и поля", note: "Горизонтальные отступы кнопок, полей и плавающих панелей" },
  { key: "4", title: "Абзацы и колонки", note: "Внутри карточек, между текстом и соседними колонками" },
  { key: "5", title: "Пункты и блоки", note: "Между пунктами списков, действиями и элементами футера" },
  { key: "6", title: "Группы и навигация", note: "Между ссылками шапки, консолью и панелями под тулбаром" },
  { key: "7", title: "Разделы страницы", note: "Воздух между крупными главами вместо горизонтальных линий" },
];

const MOTION_ITEMS: ReadonlyArray<{
  key: keyof typeof tokens.motion;
  note: string;
}> = [
  { key: "fast", note: "Наведение на контролы и ссылки, прозрачность узлов и рёбер графа при фокусе" },
  { key: "base", note: "Сдвиг мини-карты, подсветка узлов и прорисовка связей самокарты" },
  { key: "reveal", note: "Появление исходника (Web Animations API), камера карты, смена темы (View Transitions) и раскрытие подготовки ZIP (×1.4 / ×2)" },
  { key: "scene", note: "Полный цикл трёх сценариев самокарты (по 4,3 с; пауза при взаимодействии, уходе с экрана или скрытии вкладки)" },
  { key: "scene-short", note: "Полный цикл четырёх этапов разбора (по 4 с; пауза при взаимодействии, уходе с экрана или скрытии вкладки)" },
  { key: "ease", note: "Единая кривая замедления без отскока для всех CSS- и JS-переходов (кроме линейной полосы прогресса сцен)" },
];

const ANCHORS = [
  { href: "#ds-principles", label: "Принципы" },
  { href: "#ds-palette", label: "Палитра" },
  { href: "#ds-typography", label: "Типографика" },
  { href: "#ds-controls", label: "Компоненты" },
  { href: "#ds-catalog", label: "Каталог интерфейса" },
  { href: "#ds-sizes", label: "Размеры" },
  { href: "#ds-motion", label: "Движение" },
] as const;

export default function DesignSystemPage() {
  const roleEntries = Object.entries(tokens.roles);
  const catalogLinks = {
    home: "/",
    reference: "#ds-controls",
    "empty-workspace": "/projects",
    workspace: "/projects",
    missing: null,
  };

  return (
    <div className="ds-shell">
      <BrandHeader
        mode="landing"
        centerSlot={
          <>
            <a href="/#preview" className="header-nav-link">Карта</a>
            <a href="/#capabilities" className="header-nav-link">Как устроен</a>
            <a href="/#prepare-zip" className="header-nav-link">Подготовка ZIP</a>
          </>
        }
        actionsSlot={<ProjectsHeaderButton />}
      />

      <main id="main-content" className="section-container ds-page">
        <header className="ds-hero">
          <h1 className="t-display">Дизайн-система IZNAN</h1>
          <p className="ds-lead">
            Единый источник значений — <code className="mono">design-system/tokens.json</code>.
            Переключи тему в{"\u00A0"}шапке, чтобы проверить обе палитры.
          </p>
          <nav className="ds-anchor-nav" aria-label="Разделы дизайн-системы">
            {ANCHORS.map((item) => (
              <a key={item.href} href={item.href} className="ds-anchor-link">
                {item.label}
              </a>
            ))}
          </nav>
        </header>

        <section id="ds-principles" className="ds-section" aria-labelledby="ds-principles-title">
          <h2 id="ds-principles-title" className="ds-section-title">Принципы</h2>
          <ul className="ds-principles">
            {PRINCIPLES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </section>

        <section id="ds-palette" className="ds-section" aria-labelledby="ds-palette-title">
          <div className="ds-section-head">
            <h2 id="ds-palette-title" className="ds-section-title">Палитра</h2>
            <p className="muted">Нажми на образец цвета или на «Поверхность» и «Текст» в паре, чтобы скопировать нужное значение.</p>
          </div>

          <div className="ds-palette-group">
            <h3 className="ds-group-title">Основа</h3>
            <div className="ds-swatch-pair">
              <DsSwatch
                wide
                title="Светлый фон"
                value={tokens.colors.light.paper}
                token="--paper (light)"
                note="Светлый фон страницы и обратный текст тёмной кнопки"
                fill={tokens.colors.light.paper}
              />
              <DsSwatch
                wide
                title="Тёмный фон"
                value={tokens.colors.dark.paper}
                token="--paper (dark)"
                note="Тёмный фон страницы и обратный текст светлой кнопки"
                fill={tokens.colors.dark.paper}
              />
            </div>
          </div>

          <div className="ds-palette-group">
            <h3 className="ds-group-title">Светлая тема</h3>
            <div className="ds-swatch-grid">
              {INTERFACE_SWATCHES.map((item) => (
                <DsSwatch
                  key={`light-${item.key}`}
                  title={item.title}
                  value={tokens.colors.light[item.key]}
                  token={`--${item.key}`}
                  note={item.note}
                  fill={tokens.colors.light[item.key]}
                />
              ))}
            </div>
          </div>

          <div className="ds-palette-group">
            <h3 className="ds-group-title">Тёмная тема</h3>
            <div className="ds-swatch-grid">
              {INTERFACE_SWATCHES.map((item) => (
                <DsSwatch
                  key={`dark-${item.key}`}
                  title={item.title}
                  value={tokens.colors.dark[item.key]}
                  token={`--${item.key}`}
                  note={item.note}
                  fill={tokens.colors.dark[item.key]}
                />
              ))}
            </div>
          </div>

          <div className="ds-palette-group">
            <h3 className="ds-group-title">Подсветка кода</h3>
            <div className="ds-tone-grid">
              {SYNTAX_ACCENTS.map((accent) => (
                <div key={accent.key} className="ds-tone-item">
                  <span
                    className="ds-swatch-fill is-tone"
                    style={{ background: "var(--surface)", color: `var(--${accent.key})` }}
                    aria-hidden="true"
                  >Aa</span>
                  <span className="ds-swatch-title">{accent.title}</span>
                  <span className="ds-swatch-note muted">{accent.note}</span>
                  {(["light", "dark"] as const).map((theme) => {
                    const themeLabel = theme === "light" ? "Светлая тема" : "Тёмная тема";
                    return (
                      <div key={theme} className="ds-tone-values" data-swatch-theme={theme} role="group" aria-label={`${accent.title} · ${themeLabel}`}>
                        <span className="muted t-caption">{themeLabel}</span>
                        <DsSwatch title="Поверхность" value={tokens.colors[theme].surface} token="--surface" />
                        <DsSwatch title="Текст" value={tokens.colors[theme][accent.key]} token={`--${accent.key}`} />
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className="ds-palette-group">
            <h3 className="ds-group-title">Служебные значения</h3>
            <p className="ds-swatch-note muted">
              <code className="mono">--select-chevron</code> отмечает раскрытие поля выбора.
              Тень <code className="mono">--shadow-md</code> отделяет плавающие панели, список проектов, мини-карту, раскрытый путь и выпадающий список.
              Окно поиска использует тень <code className="mono">--shadow-lg</code> и затемнение <code className="mono">--backdrop</code>.
            </p>
          </div>
        </section>

        <section id="ds-typography" className="ds-section" aria-labelledby="ds-typography-title">
          <div className="ds-section-head">
            <h2 id="ds-typography-title" className="ds-section-title">Типографика</h2>
            <p className="muted">
              Текст набран Onest (IZNAN Sans), код набран Martian Mono (IZNAN Mono). Роли заданы в{" "}
              <code className="mono">design-system/roles.css</code>.
            </p>
          </div>
          <ul className="ds-role-list">
            {roleEntries.map(([name, role]) => (
              <li key={name} className="ds-role-item">
                <div className="ds-role-meta">
                  <span className="ds-token-name">{role.label}</span>
                  <span className="mono">.t-{name}</span>
                  <span className="mono">
                    {role.size} / {role.lineHeight} · {role.weight}
                    {role.tracking !== "0" ? ` · ${role.tracking}` : ""}
                  </span>
                </div>
                <div className={`ds-role-sample t-${name}`}>{role.sample}</div>
              </li>
            ))}
          </ul>
        </section>

        <section id="ds-controls" className="ds-section" aria-labelledby="ds-controls-title">
          <div className="ds-section-head">
            <h2 id="ds-controls-title" className="ds-section-title">Компоненты</h2>
            <p className="muted">Базовые элементы управления из <code className="mono">design-system/controls.css</code>.</p>
          </div>

          <div className="ds-controls-grid">
            <div className="ds-control-item">
              <span className="ds-control-title">Основная кнопка</span>
              <div className="ds-control-demo">
                <button type="button" className="primary ds-static-control" disabled>Загрузить ZIP</button>
              </div>
              <span className="ds-control-note muted">Главное действие экрана · статический образец</span>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Вспомогательная кнопка</span>
              <div className="ds-control-demo">
                <button type="button" className="btn-inline ds-static-control" disabled>К сводке</button>
                <button type="button" className="btn-inline" disabled>Неактивна</button>
              </div>
              <span className="ds-control-note muted">Действия внутри панелей исходника и подтверждения · статический образец</span>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Текстовое действие и ссылка</span>
              <div className="ds-control-demo">
                <a href="#ds-palette">Палитра</a>
                <a href="#ds-sizes" className="hero-text-action">Отступы</a>
              </div>
              <span className="ds-control-note muted">В тексте подчёркнута, вторичное действие выделено тонким контуром</span>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Ошибка загрузки</span>
              <p className="error">Выбери файл .zip.</p>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Поле ввода</span>
              <div className="ds-control-demo">
                <input type="text" readOnly value="src/browser/zip.ts" aria-label="Образец поля ввода" />
              </div>
              <span className="ds-control-note muted">Базовое поле фильтра в поиске пути; в палитре поиска и списке проектов ввод прозрачный рядом с иконкой</span>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Выбор из списка</span>
              <div className="ds-control-demo">
                <ChoiceField defaultValue="import" aria-label="Образец списка">
                  <option value="import">Импорт ZIP</option>
                  <option value="ast">Разбор AST</option>
                  <option value="evidence">Проверка строк</option>
                </ChoiceField>
              </div>
              <span className="ds-control-note muted">Выбор узла маршрута, связи и основания исходника</span>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Инструменты карты</span>
              <div className="ds-control-demo">
                <div className="float-pill" role="group" aria-label="Образец инструментов карты">
                  {workspaceTools.map((tool) => (
                    <WorkspaceTool key={tool.id} tool={tool} active={tool.id === "explorer"} />
                  ))}
                </div>
              </div>
              <span className="ds-control-note muted">Горизонтальная плавающая полоса на холсте (в этом образце панели не открываются)</span>
            </div>

            <div className="ds-control-item">
              <span className="ds-control-title">Вкладки и статусы охвата</span>
              <div className="ds-control-demo stack">
                <div className="ws-tabs ws-tabs-3" aria-label="Образец вкладок">
                  <span className="ws-tab-btn is-active">Проводник</span>
                  <span className="ws-tab-btn">Охват</span>
                  <span className="ws-tab-btn">Путь</span>
                </div>
                <div className="coverage-pills">
                  <span className="metric-pill">Файлов <strong className="mono">72</strong></span>
                  <span className="metric-pill is-ok">Разобрано <strong className="mono">64</strong></span>
                  <span className="metric-pill is-warn">Неустановленные связи <strong className="mono">2</strong></span>
                </div>
              </div>
              <span className="ds-control-note muted">Вкладки мобильной панели (≤{tokens.breakpoints.md}) и счётчики вкладки «Охват»</span>
            </div>
          </div>

          <dl className="ds-spec-strip">
            <div>
              <dt className="ds-spec-label muted">Высота контролов</dt>
              <dd className="ds-spec-val mono">
                {tokens.control.sm} / {tokens.control.compact} / {tokens.control.md} / {tokens.control.touch}
              </dd>
            </div>
            <div>
              <dt className="ds-spec-label muted">Иконка</dt>
              <dd className="ds-spec-val mono">{tokens.control.icon}</dd>
            </div>
            <div>
              <dt className="ds-spec-label muted">Фокус</dt>
              <dd className="ds-spec-val mono">{tokens.control.stroke}</dd>
            </div>
            <div>
              <dt className="ds-spec-label muted">Радиус</dt>
              <dd className="ds-spec-val mono">{tokens.radius.base}</dd>
            </div>
            <div>
              <dt className="ds-spec-label muted">Контейнер</dt>
              <dd className="ds-spec-val mono">{tokens.layout.container}</dd>
            </div>
            <div>
              <dt className="ds-spec-label muted">Шапка</dt>
              <dd className="ds-spec-val mono">{tokens.layout["header-height"]}</dd>
            </div>
            <div>
              <dt className="ds-spec-label muted">Демо и код</dt>
              <dd className="ds-spec-val mono">{tokens.layout["preview-height"]} / {tokens.layout["method-code-height"]}</dd>
            </div>
          </dl>
        </section>

        <section id="ds-catalog" className="ds-section" aria-labelledby="ds-catalog-title">
          <div className="ds-section-head">
            <h2 id="ds-catalog-title" className="ds-section-title">Каталог интерфейса</h2>
            <p className="muted">Правила и проверяемые состояния главной, справочника, карты проекта и страницы 404.</p>
          </div>
          <dl className="ds-controls-grid">
            {Object.entries(designContract.roles).map(([id, role]) => (
              <div className="ds-control-item" key={id}>
                <dt className="ds-control-title">{role.name}</dt>
                <dd className="ds-control-note muted">{role.purpose}</dd>
                <dd className="ds-token-value t-caption mono">{role.tokens.map((token) => `--${token}`).join(" · ")}</dd>
                {Object.entries(designContract.checks).map(([context, screen]) => {
                  const states = Object.values(screen.states)
                    .filter(({ targets }) => Object.values(targets).some((candidate) => candidate === id))
                    .map(({ name }) => name);
                  if (states.length === 0) return null;
                  const href = catalogLinks[context as keyof typeof catalogLinks];
                  return (
                    <dd className="ds-control-note muted" key={context}>
                      {href ? <a href={href}>{screen.name}</a> : screen.name}
                      {" — "}{states.join(", ")}
                    </dd>
                  );
                })}
              </div>
            ))}
          </dl>
        </section>

        <section id="ds-sizes" className="ds-section" aria-labelledby="ds-sizes-title">
          <div className="ds-section-head">
            <h2 id="ds-sizes-title" className="ds-section-title">Размеры и отступы</h2>
            <p className="muted">{SPACE_ITEMS.length} фиксированных шагов, адаптивное поле контейнера, единый радиус и брейкпоинты.</p>
          </div>
          <ul className="ds-space-grid">
            {SPACE_ITEMS.map((item) => {
              const value = tokens.space[item.key];
              return (
                <li key={item.key} className="ds-space-item">
                  <div className="ds-role-meta">
                    <span
                      className="ds-space-bar"
                      style={{ width: `var(--space-${item.key})` }}
                      aria-hidden="true"
                    />
                    <span className="ds-token-value t-caption mono">--space-{item.key} · {value}</span>
                  </div>
                  <div className="ds-role-meta">
                    <span className="ds-space-title">{item.title}</span>
                    <span className="ds-swatch-note muted">{item.note}</span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="ds-swatch-pair">
            <div className="ds-subblock">
              <h3 className="ds-group-title">Адаптивное поле контейнера</h3>
              <span className="ds-space-bar is-fluid" aria-hidden="true" />
              <p className="ds-swatch-note muted">
                <code className="mono">--space-gutter</code> ({tokens.space.gutter}) задаёт суммарное уменьшение
                ширины контейнера. На экранах ≤{tokens.breakpoints.sm} основные секции главной и справочника держат не меньше{" "}
                <code className="mono">--space-5</code> ({tokens.space["5"]}).
              </p>
            </div>

            <div className="ds-subblock">
              <h3 className="ds-group-title">Скругление</h3>
              <div className="ds-radius-item">
                <span className="ds-radius-shape" aria-hidden="true" />
                <p className="ds-swatch-note muted">
                  {tokens.radius.base} · кнопки, плавающие панели, узлы карты и выпадающий список (<code className="mono">--radius-base</code>).
                  Поля ввода и выбора, холст и пристыкованные панели стыкуются под прямым углом (<code className="mono">0</code>).
                </p>
              </div>
            </div>
          </div>

          <div className="ds-subblock">
            <h3 className="ds-group-title">Адаптивность</h3>
            <div className="ds-table-wrap">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th scope="col" className="ds-table-head">Экран</th>
                    <th scope="col" className="ds-table-head">Ширина</th>
                    <th scope="col" className="ds-table-head">Сетка</th>
                    <th scope="col" className="ds-table-head">Шапка</th>
                    <th scope="col" className="ds-table-head">Рабочее поле</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Телефон</td>
                    <td className="mono">≤{tokens.breakpoints.sm}</td>
                    <td>1 колонка во всех разделах и группах языков</td>
                    <td>Проект, поиск, иконка .md и тема</td>
                    <td>Вкладки «Карта / Проводник / Код и сводка»</td>
                  </tr>
                  <tr>
                    <td>Планшет</td>
                    <td className="mono">&gt;{tokens.breakpoints.sm} и ≤{tokens.breakpoints.md}</td>
                    <td>Секции в 1 колонку, группы языков и справочник в 2, правила ZIP в 3</td>
                    <td>Проект, поиск, экспорт .md и тема</td>
                    <td>Вкладки «Карта / Проводник / Код и сводка»</td>
                  </tr>
                  <tr>
                    <td>Компьютер</td>
                    <td className="mono">&gt;{tokens.breakpoints.md}</td>
                    <td>Контейнер {tokens.layout.container}</td>
                    <td>Проект, текущий уровень, поиск, экспорт .md, сводка и тема</td>
                    <td>Инструменты слева над панелью</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="ds-swatch-note muted">
              На телефоне ссылки главной и справочника переходят на отдельную строку шапки.
              {" "}
              Поиск открывается кнопкой «Найти» или сочетанием Ctrl+K (⌘K на macOS). На компьютере длинный путь раскрывается по имени текущей папки или файла, на узком экране — кнопкой «Полный путь».
              {" "}
              При ширине ≤{tokens.breakpoints["map-compact"]} граф переключается на вертикальную раскладку. На большей ширине мини-карта доступна от {designContract.miniMap.minNodes} видимых узлов.
            </p>
          </div>
        </section>

        <section id="ds-motion" className="ds-section" aria-labelledby="ds-motion-title">
          <h2 id="ds-motion-title" className="ds-section-title">Движение</h2>
          <ul className="ds-motion-list">
            {MOTION_ITEMS.map((item) => (
              <li key={item.key} className="ds-motion-item">
                <span className="ds-token-value t-caption mono">
                  --motion-{item.key} · {tokens.motion[item.key]}
                </span>
                <span>{item.note}</span>
              </li>
            ))}
          </ul>
          <p className="muted">
            При <code className="mono">prefers-reduced-motion: reduce</code> демонстрации остаются статичными.
            Анимации связей, появления исходника и смены темы отключаются.
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
