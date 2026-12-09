import ReactMarkdown from 'react-markdown';

/**
 * Markdown without raw HTML (react-markdown escapes it by default). Images render as their alt text so the UI never
 * fetches off-origin URLs; links open in a new tab without referrer/opener.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        components={{
          img: ({ alt }) => <span className="markdown-image">{alt ?? ''}</span>,
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
