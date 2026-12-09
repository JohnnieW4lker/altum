export const graphPath = (projectId: string, branch: string): string =>
  `/project/${encodeURIComponent(projectId)}/branch/${encodeURIComponent(branch)}`;

export const architecturePath = (projectId: string): string => `/project/${encodeURIComponent(projectId)}/architecture`;

/** Decode a branch route param (branches contain `/`, so they travel percent-encoded). */
export function parseBranch(param: string): string {
  try { return decodeURIComponent(param); } catch { return param; }
}
