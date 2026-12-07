import { notFound } from "next/navigation.js";
import { SavedWorkspace } from "../../../src/ui/project-workspace.js";
import NotFound from "../../not-found.js";

const projectIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

export default async function Page({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ scope?: string | string[] }>;
}) {
  const { projectId } = await params;
  if (!projectIdPattern.test(projectId)) notFound();
  const { scope } = await searchParams;
  const values = typeof scope === "string" ? [scope] : scope ?? [];
  return <SavedWorkspace key={projectId} projectId={projectId} scope={values} missing={<NotFound />} />;
}
