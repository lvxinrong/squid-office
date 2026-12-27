import { memo, type ReactNode } from "react";

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(v => v.trim());
const tableRow = (s?: string) => s?.trim().startsWith("|");

// Deliberately limited to fenced code and pipe tables. Never interpret HTML or remote URLs.
export const MessageText = memo(function MessageText({ body }: {body: string}) {
  const lines = body.split(/\r?\n/);
  const parts: ReactNode[] = [];
  const table = (i: number) => tableRow(lines[i]) && tableRow(lines[i+1]) &&
    cells(lines[i+1]!).every(cell => /^:?-{3,}:?$/.test(cell));
  const fence = "```";
  let i = 0;
  while (i < lines.length) {
    const start = i;
    if (lines[i]!.startsWith(fence)) {
      const language = lines[i++]!.slice(3).trim();
      while (i < lines.length && !lines[i]!.startsWith(fence)) i++;
      parts.push(<div className="code" key={start}>
        <div className="meta">{language || "代码"}</div>
        <pre tabIndex={0}><code>{lines.slice(start+1,i).join("\n")}</code></pre>
      </div>);
      i++;
    } else if (table(i)) {
      i += 2;
      while (tableRow(lines[i])) i++;
      parts.push(<div className="scroll" key={start} tabIndex={0}>
        <table><thead><tr>{cells(lines[start]!).map((v,n) => <th key={n}>{v}</th>)}</tr></thead>
          <tbody>{lines.slice(start+2,i).map((row,j) =>
            <tr key={j}>{cells(row).map((v,n) => <td key={n}>{v}</td>)}</tr>)}</tbody></table>
      </div>);
    } else {
      do { i++; } while (i < lines.length && !lines[i]!.startsWith(fence) && !table(i));
      parts.push(<p key={start}>{lines.slice(start,i).join("\n")}</p>);
    }
  }
  return <>{parts}</>;
});
