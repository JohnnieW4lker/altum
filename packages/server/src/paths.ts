import os from 'node:os';
import path from 'node:path';

export function altumHome(): string {
  const env = process.env.ALTUM_HOME?.trim();
  return env ? path.resolve(env) : path.join(os.homedir(), '.altum');
}
export const daemonFile = (home = altumHome()): string => path.join(home, 'daemon.json');
export const projectsDir = (home = altumHome()): string => path.join(home, 'projects');
export const projectDir = (slug: string, home = altumHome()): string => path.join(projectsDir(home), slug);
export const archDir = (slug: string, home = altumHome()): string => path.join(projectDir(slug, home), 'architecture');
export const chatFile = (slug: string, chatId: string, home = altumHome()): string =>
  path.join(projectDir(slug, home), 'chats', `${chatId}.json`);
export const graphDir = (slug: string, graphId: string, home = altumHome()): string =>
  path.join(projectDir(slug, home), 'graphs', graphId);
