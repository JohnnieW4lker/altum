import type { FastifyInstance } from 'fastify';
import type { Workspace } from '../workspace.js';

/** Streams every workspace event to each connected client as a JSON message. */
export function registerWs(app: FastifyInstance, ws: Workspace): void {
  app.get('/api/events', { websocket: true }, (socket) => {
    const off = ws.events.on((e) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(e));
    });
    socket.on('close', off);
    socket.on('error', off);
  });
}
