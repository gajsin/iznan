import { UiIcon } from "./ui-icon.js";

export const workspaceTools = [
  { id: "explorer", icon: "group", label: "Проводник" },
  { id: "coverage", icon: "coverage", label: "Охват" },
  { id: "trace", icon: "route", label: "Найти путь", accessibleLabel: "Найти путь по связям" },
] as const;

type Tool = (typeof workspaceTools)[number];

export function WorkspaceTool({ tool, active, onSelect }: {
  tool: Tool;
  active: boolean;
  onSelect?: (button: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      className={`rail-btn t-ui${active ? " is-active" : ""}`}
      aria-label={"accessibleLabel" in tool ? tool.accessibleLabel : undefined}
      aria-controls={onSelect ? "ws-sidebar" : undefined}
      aria-expanded={onSelect ? active : undefined}
      onClick={onSelect ? (event) => onSelect(event.currentTarget) : undefined}
    >
      <UiIcon name={tool.icon} />
      <span>{tool.label}</span>
    </button>
  );
}
