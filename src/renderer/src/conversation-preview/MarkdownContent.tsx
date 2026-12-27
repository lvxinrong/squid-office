import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from "./markdown";

function InlineTokens({ tokens }: { readonly tokens: readonly MarkdownInline[] }) {
  return tokens.map((token, index) => {
    switch (token.kind) {
      case "bold":
        return <strong key={index}>{token.text}</strong>;
      case "italic":
        return <em key={index}>{token.text}</em>;
      case "code":
        return <code key={index}>{token.text}</code>;
      case "link":
        return token.href ? (
          <a
            key={index}
            href={token.href}
            title={token.href}
            rel="noreferrer"
            onClick={(event) => event.preventDefault()}
          >
            {token.text}
          </a>
        ) : (
          <span key={index} className="md-link-disabled">{token.text}</span>
        );
      default:
        return token.text;
    }
  });
}

function Block({ block }: { readonly block: MarkdownBlock }) {
  switch (block.kind) {
    case "heading":
      if (block.level === 1) return <h1><InlineTokens tokens={block.inline} /></h1>;
      if (block.level === 2) return <h2><InlineTokens tokens={block.inline} /></h2>;
      return <h3><InlineTokens tokens={block.inline} /></h3>;
    case "paragraph":
      return <p><InlineTokens tokens={block.inline} /></p>;
    case "quote":
      return <blockquote><InlineTokens tokens={block.inline} /></blockquote>;
    case "list":
      return block.ordered ? (
        <ol>{block.items.map((item, index) => <li key={index}><InlineTokens tokens={item} /></li>)}</ol>
      ) : (
        <ul>{block.items.map((item, index) => <li key={index}><InlineTokens tokens={item} /></li>)}</ul>
      );
    case "code":
      return (
        <figure className="md-code">
          {block.language ? <figcaption>{block.language}</figcaption> : null}
          <pre><code>{block.code}</code></pre>
        </figure>
      );
    case "table":
      return (
        <div className="md-table-wrap">
          <table>
            <thead>
              <tr>{block.header.map((cell, index) => <th key={index}><InlineTokens tokens={cell} /></th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>{row.map((cell, index) => <td key={index}><InlineTokens tokens={cell} /></td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function MarkdownContent({ source }: { readonly source: string }) {
  return <div className="md-content">{parseMarkdown(source).map((block, index) => <Block key={index} block={block} />)}</div>;
}
