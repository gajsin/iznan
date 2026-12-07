const suffixes = {
  javascript: ["js", "mjs", "cjs", "jsx"], typescript: ["ts", "mts", "cts"], tsx: ["tsx"],
  python: ["py"], go: ["go"], java: ["java"], csharp: ["cs"], html: ["html", "htm"],
  c: ["c", "h"], cpp: ["cc", "cpp", "cxx", "hpp", "hh", "hxx"], php: ["php"],
  bash: ["bash", "sh"], hcl: ["tf", "hcl"], rust: ["rs"], ruby: ["rb"], kotlin: ["kt", "kts"],
  swift: ["swift"], sql: ["sql"],
};

export type Syntax = keyof typeof suffixes;
const byExtension = new Map<string, Syntax>();
for (const syntax of Object.keys(suffixes) as Syntax[]) {
  for (const extension of suffixes[syntax]) byExtension.set(extension, syntax);
}

const labels: Record<Syntax, string> = {
  javascript: "JavaScript", typescript: "TypeScript", tsx: "TypeScript", python: "Python", go: "Go", java: "Java",
  csharp: "C#", html: "HTML", c: "C", cpp: "C++", php: "PHP", bash: "Shell", hcl: "Terraform / HCL",
  rust: "Rust", ruby: "Ruby", kotlin: "Kotlin", swift: "Swift", sql: "SQL",
};

export function syntaxForPath(path: string): Syntax | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? byExtension.get(name.slice(dot + 1).toLowerCase()) : undefined;
}

export function languageForPath(path: string): string | null {
  const syntax = syntaxForPath(path);
  return syntax ? labels[syntax] : null;
}
