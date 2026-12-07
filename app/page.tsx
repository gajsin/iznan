import { limits } from "../src/domain/import-limits.js";
import { ProjectList } from "../src/ui/project-list.js";

export default function Page() {
  return <ProjectList maxZipBytes={limits.zipBytes} />;
}
