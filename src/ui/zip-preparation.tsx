"use client";

import { useEffect, useRef, useState } from "react";
import { SELF_MAP_SNIPPETS } from "./self-map-preview.js";
import { UiIcon } from "./ui-icon.js";

const examplePath = SELF_MAP_SNIPPETS["static-map-extract"].path;
const archiveContents = [
  { label: "app/", icon: "group", depth: 0 },
  { label: "src/", icon: "group", depth: 0 },
  { label: "server/map/static-map.ts", icon: "file", depth: 1, anchor: true },
  { label: "package.json", icon: "file", depth: 0 },
  { label: "tsconfig.json", icon: "file", depth: 0 },
] as const;

function ArchiveTree({ side }: { side: "project" | "archive" }) {
  const project = side === "project";
  return (
    <div className="zip-tree">
      <div className="zip-tree-label t-label">
        <UiIcon name={project ? "group" : "layers"} />
        {project ? "Корень проекта" : "Содержимое ZIP"}
      </div>
      <ul className="zip-files" data-zip-side={side} role="list">
        {archiveContents.map(({ label, icon, depth, ...rest }) => {
          const isAnchor = "anchor" in rest && rest.anchor;
          return (
            <li
              key={label}
              className={"zip-file t-code" + (depth > 0 ? " is-nested" : "")}
              data-zip-anchor={isAnchor || undefined}
            >
              <UiIcon name={icon} />
              <code>{label}</code>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ZipPreparation({ maxZipBytes }: { maxZipBytes: number }) {
  const figureRef = useRef<HTMLElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const node = figureRef.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setRevealed(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setRevealed(true);
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="zip-bento">
      <div className="zip-rules">
        <article className="zip-rule">
          <h3 className="t-title">Собери ZIP из корня</h3>
          <p className="muted">
            Заархивируй исходники и{"\u00A0"}настройки. Если приложения или пакеты используют общие файлы, возьми их{"\u00A0"}общий корень.
          </p>
          <div className="zip-rule-example">
            <UiIcon name="group" />
            <code>app/ · src/ · package.json</code>
          </div>
        </article>
        <article className="zip-rule">
          <h3 className="t-title">Что оставить снаружи</h3>
          <p className="muted">
            Убери зависимости, сборки, историю Git, секреты и{"\u00A0"}дампы. Архив до{"\u00A0"}{maxZipBytes / (1024 * 1024)}{"\u00A0"}МиБ, без пароля и{"\u00A0"}симлинков.
          </p>
          <div className="zip-rule-example">
            <UiIcon name="layers" />
            <code>.git/ · node_modules/ · .env</code>
          </div>
        </article>
        <article className="zip-rule">
          <h3 className="t-title">Что проверить после импорта</h3>
          <p className="muted">
            Найди знакомый файл в{"\u00A0"}«Проводнике», открой связь и{"\u00A0"}сверь строку исходника. Причины пропусков видны в{"\u00A0"}«Охвате».
          </p>
          <div className="zip-rule-example">
            <UiIcon name="file" />
            <code>{examplePath}</code>
          </div>
        </article>
      </div>

      <figure ref={figureRef} className="zip-figure" data-revealed={revealed || undefined}>
        <div className="zip-assembly">
          <ArchiveTree side="project" />
          <svg className="zip-transfer" viewBox="0 0 64 24" aria-hidden="true">
            <use href="/archive-transfer.svg#rail" className="zip-transfer-rail" />
            <use href="/archive-transfer.svg#tip" className="zip-transfer-tip" />
          </svg>
          <ArchiveTree side="archive" />
        </div>
        <figcaption className="zip-caption">
          <span className="t-caption muted">Пример на{"\u00A0"}коде IZNAN. Пути и{"\u00A0"}файлы настроек в{"\u00A0"}архиве сохраняются.</span>
        </figcaption>
      </figure>
    </div>
  );
}
