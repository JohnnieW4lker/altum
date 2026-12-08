import os from 'node:os';
import path from 'node:path';

export function altumHome(): string {
  const env = process.env.ALTUM_HOME?.trim();
  return env ? path.resolve(env) : path.join(os.homedir(), '.altum');
}
export const daemonFile = (): string => path.join(altumHome(), 'daemon.json');
export const projectDir = (slug: string): string => path.join(altumHome(), 'projects', slug);
export const archDir = (slug: string): string => path.join(projectDir(slug), 'architecture');
export const chatFile = (slug: string, chatId: string): string =>
  path.join(projectDir(slug), 'chats', `${chatId}.json`);
export const graphDir = (slug: string, graphId: string): string =>
  path.join(projectDir(slug), 'graphs', graphId);
