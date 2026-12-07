import posix from "path-browserify";
import { parse } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import type { LanguageFacts, StaticReference } from "./language-facts.js";

type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

type ResourceMode = "script" | "stylesheet";

function externalUrl(value: string) {
  return /^(?:https?:\/\/|\/\/|data:)/iu.test(value);
}

function remoteReference(raw: string, base: string | undefined) {
  if (externalUrl(raw)) return raw;
  if (!base || !/^(?:https?:\/\/|\/\/)/iu.test(base) || /^[a-z][a-z\d+.-]*:/iu.test(raw)) return null;
  const protocolRelative = base.startsWith("//");
  const href = URL.parse(raw, protocolRelative ? "https:" + base : base)?.href;
  return href && protocolRelative ? href.slice("https:".length) : href ?? null;
}

export function extractHtmlSource(path: string, text: string): LanguageFacts {
  const elements: HtmlElement[] = [];
  const queue: HtmlNode[] = [parse(text, { sourceCodeLocationInfo: true })];
  while (queue.length) {
    const node = queue.pop()!;
    if ("tagName" in node && node.namespaceURI === "http://www.w3.org/1999/xhtml") elements.push(node);
    if ("childNodes" in node) for (let i = node.childNodes.length - 1; i >= 0; i--) {
      queue.push(node.childNodes[i]);
    }
  }
  const base = elements.find((element) => element.tagName === "base" && attribute(element, "href") !== undefined);
  const baseHref = base && attribute(base, "href")?.trim().split(/[?#]/, 1)[0];
  const baseLocation = base?.sourceCodeLocation?.attrs?.href;
  const originPath = baseHref ? localReference(path, baseHref, true) : path;

  const references = elements.flatMap((element): StaticReference[] => {
    const mode = resourceMode(element);
    if (!mode) return [];
    const name = mode === "stylesheet" ? "href" : "src";
    const raw = attribute(element, name)?.trim();
    const location = element.sourceCodeLocation?.attrs?.[name];
    if (!raw || !location) return [];
    const remote = remoteReference(raw, baseHref);
    const target = originPath === null || remote ? null : localReference(originPath, raw);
    const display = remote ?? raw;
    const reference = display.length > 512 ? display.slice(0, 511) + "…" : display;
    return [{
      kind: "loads",
      label: (mode === "stylesheet" ? "Загружает таблицу стилей " : "Загружает скрипт ") + reference,
      reference,
      external: remote !== null,
      target: target ? { kind: "files", paths: [target] } : null,
      line: location.startLine,
      endLine: location.endLine,
      column: location.startCol,
      evidence: baseHref && baseLocation
        ? [{ path, startLine: baseLocation.startLine, endLine: baseLocation.endLine }] : undefined,
    }];
  });
  return { declarations: [], references };
}

function resourceMode(element: HtmlElement): ResourceMode | null {
  if (element.tagName === "link") {
    return attribute(element, "rel")?.toLowerCase().split(/[ \t\r\n\f]+/u).includes("stylesheet") ? "stylesheet" : null;
  }
  if (element.tagName !== "script") return null;
  const type = attribute(element, "type")?.trim().toLowerCase();
  return !type || type === "module" || type === "text/javascript" || type === "application/javascript" ? "script" : null;
}

function attribute(element: HtmlElement, name: string) {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

function localReference(path: string, reference: string, asBase = false): string | null {
  const urlPath = reference.trim().split(/[?#]/, 1)[0];
  if (!urlPath || /^(?:\/|[a-z][a-z\d+.-]*:)|%(?:2f|5c)/i.test(urlPath)) return null;
  try {
    const decoded = decodeURIComponent(urlPath);
    if (/[\\\u0000-\u001f]/u.test(decoded) || decoded.startsWith("/")) return null;
    const normalized = posix.normalize(posix.join(posix.dirname(path), decoded));
    if (normalized === ".." || normalized.startsWith("../")) return null;
    // URL dot segments at the end identify a directory, even when percent-encoded.
    const lastSegment = decoded.slice(decoded.lastIndexOf("/") + 1);
    if (!lastSegment || lastSegment === "." || lastSegment === "..") return asBase ? posix.join(normalized, "index.html") : null;
    return normalized;
  } catch {
    return null;
  }
}
