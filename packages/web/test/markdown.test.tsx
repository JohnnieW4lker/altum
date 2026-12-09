// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from '../src/ui/Markdown';

afterEach(cleanup);

describe('Markdown', () => {
  it('renders images as alt text, never an <img> (no off-origin fetches)', () => {
    const { container } = render(<Markdown text="before ![diagram](https://evil.example/p.png) after" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('diagram');
  });
  it('drops javascript: hrefs and opens links safely', () => {
    const { container } = render(<Markdown text={'[bad](javascript:alert(1)) [ok](https://example.com)'} />);
    const links = Array.from(container.querySelectorAll('a'));
    expect(links.every((a) => !(a.getAttribute('href') ?? '').toLowerCase().startsWith('javascript:'))).toBe(true);
    const ok = links.find((a) => a.getAttribute('href') === 'https://example.com');
    expect(ok?.getAttribute('target')).toBe('_blank');
    expect(ok?.getAttribute('rel')).toBe('noreferrer noopener');
  });
  it('does not render raw HTML', () => {
    const { container } = render(<Markdown text={'<script>window.x=1</script>hi'} />);
    expect(container.querySelector('script')).toBeNull();
  });
});
