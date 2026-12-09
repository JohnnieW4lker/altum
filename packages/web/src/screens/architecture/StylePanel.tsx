import { useEffect, useState } from 'react';
import type { ArchitectureMap } from '@altum/core';
import { api } from '../../api';
import { Markdown } from '../../ui/Markdown';

/** Style label + markdown overview of the map; each field is saved through `api.mapStyle` on blur. */
export function StylePanel({ projectId, style, readOnly = false, onSaved }: {
  projectId: string; style: ArchitectureMap['style']; readOnly?: boolean; onSaved: () => void;
}) {
  const [label, setLabel] = useState(style?.label ?? '');
  const [overview, setOverview] = useState(style?.overview ?? '');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setLabel(style?.label ?? ''); }, [style?.label]);
  useEffect(() => { setOverview(style?.overview ?? ''); }, [style?.overview]);

  const save = async (field: 'label' | 'overview', value: string) => {
    if (value === (style?.[field] ?? '')) return;
    try {
      await api.mapStyle(projectId, { [field]: value });
      setError(null);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <details className="arch-style">
      <summary>Style overview{style?.label !== undefined && style.label !== '' ? `: ${style.label}` : ''}</summary>
      <div className="sp-field">
        <label htmlFor="arch-style-label">Style label</label>
        <input
          id="arch-style-label" value={label} readOnly={readOnly}
          onChange={(e) => setLabel(e.target.value)} onBlur={() => { void save('label', label); }}
        />
      </div>
      <div className="sp-field">
        <div className="sp-desc-head">
          <label htmlFor="arch-style-overview">Overview</label>
          <button type="button" onClick={() => setPreview((p) => !p)}>{preview ? 'Edit' : 'Preview'}</button>
        </div>
        {preview ? <Markdown text={overview} /> : (
          <textarea
            id="arch-style-overview" rows={6} value={overview} readOnly={readOnly}
            onChange={(e) => setOverview(e.target.value)} onBlur={() => { void save('overview', overview); }}
          />
        )}
      </div>
      {error !== null && <p className="error" role="alert">{error}</p>}
    </details>
  );
}
