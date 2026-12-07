"use client";

import { useMemo, useState } from "react";
import type { ProjectSummary } from "../domain/project.js";
import { UiIcon } from "./ui-icon.js";

export function SavedProjectList({ projects, currentProjectId }: {
  projects: readonly ProjectSummary[];
  currentProjectId?: string;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value ? projects.filter((project) =>
      project.name.toLowerCase().includes(value) || project.snapshotId.toLowerCase().includes(value)
    ) : projects;
  }, [projects, query]);

  return (
    <>
      {projects.length >= 6 && (
        <div className="saved-projects-search">
          <UiIcon name="search" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Фильтр по названию или снимку…"
            aria-label="Фильтр сохранённых проектов"
          />
        </div>
      )}
      <p role="status" className="sr-only">{query.trim() ? `Найдено проектов: ${filtered.length}` : ""}</p>
      <div className="saved-projects-body">
        {filtered.length > 0 ? (
          <ul className="saved-projects-list">
            {filtered.map((project) => {
              const date = new Date(project.createdAt).toISOString().slice(0, 10);
              const current = project.id === currentProjectId;
              const row = (
                <>
                  <span className="saved-projects-icon" aria-hidden="true">
                    <UiIcon name="map" />
                  </span>
                  <span className="saved-projects-info">
                    <span className="saved-projects-name">{project.name}</span>
                    <span className="saved-projects-meta mono">
                      {date} · снимок {project.snapshotId.slice(0, 7)}
                    </span>
                    {current && <span className="saved-projects-current t-caption">Текущий проект</span>}
                  </span>
                  {!current && (
                    <span className="saved-projects-arrow" aria-hidden="true">
                      <UiIcon name="arrow" />
                    </span>
                  )}
                </>
              );
              return (
                <li key={project.id}>
                  {current ? (
                    <div className="saved-projects-row" aria-current="page">{row}</div>
                  ) : (
                    <a href={"/projects/" + project.id} className="saved-projects-row">{row}</a>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="saved-projects-empty muted">
            {projects.length === 0 ? "Сохранённых проектов пока нет" : `По запросу «${query.trim()}» ничего не найдено.`}
          </p>
        )}
      </div>
    </>
  );
}
