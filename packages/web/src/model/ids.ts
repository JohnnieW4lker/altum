/** Server id rule: /^[A-Za-z0-9][A-Za-z0-9_.-]*$/, at most 100 characters. */
const MAX_SLUG = 90;

/** Kebab-case slug of `name`, made unique against `taken` with a numeric suffix. */
export function newElementId(name: string, taken: ReadonlySet<string>): string {
  let slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/, '');
  if (slug === '') slug = 'n-node';
  if (!/^[a-z0-9]/.test(slug)) slug = `n-${slug}`;
  if (!taken.has(slug)) return slug;
  for (let i = 2; ; i++) {
    const candidate = `${slug}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}
