import ReactMarkdown from 'react-markdown';

/** Markdown without raw HTML (react-markdown escapes it by default). */
export function Markdown({ text }: { text: string }) {
  return <div className="markdown"><ReactMarkdown>{text}</ReactMarkdown></div>;
}
