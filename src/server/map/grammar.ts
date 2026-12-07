import { Language, Parser } from "web-tree-sitter";

export class GrammarUnavailable extends Error {}
export type ParserFor = (name: string) => Promise<Parser>;

export function createParserFor(readGrammar: (name: string) => Promise<Uint8Array>,
  options?: Parameters<typeof Parser.init>[0]): ParserFor {
  const grammars = new Map<string, Promise<Language>>();
  let ready: Promise<void> | undefined;

  async function loadGrammar(name: string) {
    ready ??= Parser.init(options).catch((cause) => { ready = undefined; throw cause; });
    await ready;
    return Language.load(await readGrammar(name));
  }

  return async (name) => {
    let grammar = grammars.get(name);
    if (!grammar) {
      grammar = loadGrammar(name);
      grammars.set(name, grammar);
    }
    let parser: Parser | undefined;
    try {
      const language = await grammar;
      parser = new Parser();
      return parser.setLanguage(language);
    } catch (cause) {
      parser?.delete();
      if (grammars.get(name) === grammar) grammars.delete(name);
      throw new GrammarUnavailable(`Не удалось загрузить грамматику ${name}.`, { cause });
    }
  };
}
