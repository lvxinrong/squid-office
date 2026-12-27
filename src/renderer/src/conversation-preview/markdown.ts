export type MarkdownInline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bold"; readonly text: string }
  | { readonly kind: "italic"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly href: string | null };

export type MarkdownBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly inline: readonly MarkdownInline[] }
  | { readonly kind: "paragraph"; readonly inline: readonly MarkdownInline[] }
  | { readonly kind: "code"; readonly language: string | null; readonly code: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly (readonly MarkdownInline[])[] }
  | { readonly kind: "quote"; readonly inline: readonly MarkdownInline[] }
  | { readonly kind: "table"; readonly header: readonly (readonly MarkdownInline[])[]; readonly rows: readonly (readonly (readonly MarkdownInline[])[])[] };

function inline(text: string): MarkdownInline[] {
  const result: MarkdownInline[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) result.push({ kind: "text", text: text.slice(cursor, index) });
    const token = match[0];
    if (token.startsWith("**")) {
      result.push({ kind: "bold", text: token.slice(2, -2) });
    } else if (token.startsWith("*")) {
      result.push({ kind: "italic", text: token.slice(1, -1) });
    } else if (token.startsWith("`")) {
      result.push({ kind: "code", text: token.slice(1, -1) });
    } else {
      const label = token.slice(1, token.indexOf("]"));
      const target = token.slice(token.indexOf("](") + 2, -1);
      const image = label.startsWith("!");
      const href = !image && /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:[/?#].*)?$/.test(target)
        ? target
        : null;
      result.push({ kind: "link", text: image ? `${label.slice(1)}（不自动加载）` : label, href });
    }
    cursor = index + token.length;
  }
  if (cursor < text.length) result.push({ kind: "text", text: text.slice(cursor) });
  return result.length > 0 ? result : [{ kind: "text", text: "" }];
}

function tableRow(line: string): MarkdownInline[][] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => inline(cell.trim()));
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = line.trim().match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (fence) {
      const language = fence[1] || null;
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index] ?? "")) {
        code.push(lines[index] ?? "");
        index += 1;
      }
      index += 1;
      blocks.push({ kind: "code", language, code: code.join("\n") });
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      blocks.push({
        kind: "heading",
        level: Number(heading[1]?.length) as 1 | 2 | 3,
        inline: inline(heading[2] ?? "")
      });
      index += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      blocks.push({ kind: "quote", inline: inline(line.replace(/^\s*>\s?/, "")) });
      index += 1;
      continue;
    }
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: MarkdownInline[][] = [];
      while (index < lines.length && /^\s*(?:[-*+]|\d+\.)\s+/.test(lines[index] ?? "")) {
        items.push(inline((lines[index] ?? "").replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")));
        index += 1;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    if (line.includes("|") && index + 1 < lines.length && isTableDivider(lines[index + 1] ?? "")) {
      const header = tableRow(line);
      index += 2;
      const rows: MarkdownInline[][][] = [];
      while (index < lines.length && (lines[index] ?? "").includes("|")) {
        rows.push(tableRow(lines[index] ?? ""));
        index += 1;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    blocks.push({ kind: "paragraph", inline: inline(line) });
    index += 1;
  }
  return blocks;
}
