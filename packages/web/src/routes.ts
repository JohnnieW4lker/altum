export const graphPath = (projectId: string, branch: string): string =>
  `/project/${encodeURIComponent(projectId)}/branch/${encodeURIComponent(branch)}`;

export const architecturePath = (projectId: string): string => `/project/${encodeURIComponent(projectId)}/architecture`;
