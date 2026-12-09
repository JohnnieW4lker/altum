// jsdom stubs for React Flow and friends. Guarded so server/core (node) tests are unaffected.
if (typeof window !== 'undefined') {
  const g = globalThis as Record<string, unknown>;
  if (g.ResizeObserver === undefined) {
    g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
  if (g.DOMMatrixReadOnly === undefined) {
    g.DOMMatrixReadOnly = class {
      m22 = 1;
      constructor(transform?: string) {
        const m = /scale\(([-\d.]+)/.exec(transform ?? '');
        if (m) this.m22 = Number(m[1]);
      }
    };
  }
  if (g.IntersectionObserver === undefined) {
    g.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  }
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  }
  if (typeof window.HTMLElement !== 'undefined') {
    window.HTMLElement.prototype.scrollIntoView ??= function scrollIntoView() {};
  }
}
