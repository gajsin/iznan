import { listProjects } from "../browser/projects.js";

const key = "iznan.recent-project";

function readRecentProject() {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export async function resolveProjectsTarget() {
  const projects = await listProjects();
  const recent = readRecentProject();
  const project = projects.find(({ id }) => id === recent) ?? projects[0];
  return project ? "/projects/" + project.id : "/projects";
}

export function rememberProject(projectId: string) {
  try {
    window.localStorage.setItem(key, projectId);
  } catch {
    // The map still works when browser storage is blocked.
  }
}
