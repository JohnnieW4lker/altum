import { CopyButton } from './CopyButton';

export function Empty({ message, prompt }: { message: string; prompt?: string }) {
  return (
    <div className="empty">
      <p>{message}</p>
      {prompt !== undefined && <CopyButton text={prompt} label="Copy prompt" />}
    </div>
  );
}
