import { useEffect } from 'react';

export function Toast({ message, onClose, kind = 'info' }: { message: string; onClose: () => void; kind?: 'info' | 'error' }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  return (
    <div className={`toast toast-${kind}`} role="status" onClick={onClose}>{message}</div>
  );
}
