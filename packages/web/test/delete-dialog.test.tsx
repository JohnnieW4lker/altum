// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeleteDialog } from '../src/screens/graph/DeleteDialog';

afterEach(cleanup);

describe('DeleteDialog', () => {
  it('focuses Cancel, not the destructive option', () => {
    render(<DeleteDialog name="X" childCount={2} onChoose={vi.fn()} onCancel={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });
});
