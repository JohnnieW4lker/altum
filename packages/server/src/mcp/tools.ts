import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { driftNote } from '../code.js';
import { SUMMARY_NODE_LIMIT, renderOutline, renderSummary, summarizeChanges } from '@altum/core';
import type { Actor, BranchGraph, Op, Violation } from '@altum/core';
import { UserError } from '../errors.js';
import type { Chat, Workspace, WriteResult } from '../workspace.js';
import { edgeInput, nodeInput, opSchema, status as statusSchema } from '../http/schemas.js';

const json = (x: unknown) => JSON.stringify(x, null, 1);
const ANONYMOUS: Actor = 'agent:mcp:anonymous';
const GRAPH_CONFLICT_HINT = 'graph_get/graph_changes';

// ---- shared input fields (descriptions are the agent's documentation)
const chatId = z.string().describe('chatId returned by chat_start for this conversation.');
const projectOrChat = {
  chatId: chatId.optional().describe('chatId from chat_start. Pass this or projectPath, not both.'),
  projectPath: z.string().optional()
    .describe('Any path inside the git repository. Pass this or chatId, not both (prefer chatId).'),
};
const format = z.enum(['outline', 'json']).optional()
  .describe('"outline" (default): indented text, best for reading. "json": full structured data.');
const baseRevision = z.number().int().min(0)
  .describe('Revision your edit is based on (from your last read or write). Edits that clash with newer changes are rejected.');
const sinceRevision = z.number().int().min(0).describe('Return changes made after this revision.');
const changesFormat = z.enum(['text', 'json']).optional()
  .describe('"text" (default): one line per change with new values. "json": the full change records (before/after).');
const ops = z.array(opSchema).min(1).describe(
  'Ops applied atomically in order: addNode {node}, updateNode {id, set}, removeNode {id}, '
  + 'addEdge {edge}, updateEdge {id, set}, removeEdge {id}. In updateNode/updateEdge "set", null clears a field.',
);

function writeText(r: WriteResult): string {
  const lines = [`revision ${r.revision}`];
  if (r.warnings.length > 0) lines.push('warnings:', ...r.warnings.map((w) => `- ${w.message}`));
  if (r.violations.length > 0) lines.push('rule violations:', ...r.violations.map((v) => `- ${v.message}`));
  return lines.join('\n');
}

function subtree(graph: BranchGraph, rootId: string): Set<string> {
  const ids = new Set([rootId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of Object.values(graph.nodes)) {
      if (n.parentId !== null && ids.has(n.parentId) && !ids.has(n.id)) { ids.add(n.id); grew = true; }
    }
  }
  return ids;
}

export function registerTools(server: McpServer, ws: Workspace): void {
  const actorOf = (chat: Chat): Actor => `agent:${chat.client}:${chat.id}`;

  async function chatCtx(id: string): Promise<{ chat: Chat; actor: Actor }> {
    const chat = await ws.getChat(id);
    return { chat, actor: actorOf(chat) };
  }

  async function graphCtx(id: string): Promise<{ chat: Chat; actor: Actor; graphId: string }> {
    const { chat, actor } = await chatCtx(id);
    const graph = await ws.graphForChat(id);
    if (!graph) throw new UserError(`No graph for branch ${chat.branch} yet. Call graph_create.`);
    return { chat, actor, graphId: graph.id };
  }

  async function projectCtx(a: { chatId?: string; projectPath?: string }): Promise<{ projectId: string; actor: Actor }> {
    if ((a.chatId === undefined) === (a.projectPath === undefined)) throw new UserError('Pass chatId or projectPath.');
    if (a.chatId !== undefined) {
      const { chat, actor } = await chatCtx(a.chatId);
      return { projectId: chat.projectId, actor };
    }
    const { project } = await ws.ensureProject(a.projectPath!);
    return { projectId: project.id, actor: ANONYMOUS };
  }

  function tool<S extends z.ZodRawShape>(
    name: string, description: string, inputSchema: S, handler: (args: z.infer<z.ZodObject<S>>) => Promise<string>,
  ): void {
    const cb = async (args: z.infer<z.ZodObject<S>>): Promise<CallToolResult> => {
      try {
        return { content: [{ type: 'text', text: await handler(args) }] };
      } catch (e) {
        const text = e instanceof UserError ? e.message : `Internal error: ${(e as Error).message}`;
        return { isError: true, content: [{ type: 'text', text }] };
      }
    };
    // SDK infers args from the shape (ShapeOutput<S>), which TS cannot relate to z.infer for a generic S.
    server.registerTool(name, { description, inputSchema }, cb as never);
  }

  // ------------------------------------------------------------------ chats

  tool('chat_start',
    'Register this conversation with Altum. Call once at the start of every conversation and keep the returned chatId: '
    + 'every other Altum tool takes it. Returns the git branch, whether the repo has an architecture map, and the '
    + "branch's graph id (null if none yet).",
    {
      projectPath: z.string().describe('Path of the repository you are working in (any path inside it).'),
      branch: z.string().optional().describe('Git branch; defaults to the currently checked-out branch.'),
      title: z.string().describe('Short title for this conversation, e.g. the feature being built.'),
      client: z.string().describe('Your tool name, e.g. "claude-code", "codex", "cursor".'),
      externalId: z.string().optional().describe("Your own conversation/session id, if you have one."),
      summary: z.string().optional().describe('One or two sentences on the goal of this conversation.'),
    },
    async (a) => {
      const { chat, hasArchitectureMap, graphId } = await ws.startChat({ ...a, path: a.projectPath });
      const lines = [json({ chatId: chat.id, branch: chat.branch, hasArchitectureMap, graphId }),
        'Keep chatId and pass it to every Altum tool in this conversation.'];
      if (!hasArchitectureMap) {
        lines.push('No architecture map yet: run the altum_map_architecture workflow (architecture_get / architecture_apply) before designing.');
      }
      lines.push(graphId === null
        ? `No graph for branch ${chat.branch} yet: call graph_create when you start designing.`
        : 'This branch already has a graph: call graph_get before changing it.');
      return lines.join('\n');
    });

  tool('chat_get', "Get a chat's details (project, branch, title, summary) and its branch graph id.",
    { chatId },
    async (a) => {
      const { chat } = await chatCtx(a.chatId);
      const graph = await ws.graphForChat(chat.id);
      return json({ ...chat, graphId: graph?.id ?? null });
    });

  tool('chat_list', 'List registered chats, most recently updated first, optionally only those of one repository.',
    { projectPath: z.string().optional().describe('Only chats of the repository containing this path.') },
    async (a) => {
      const projectId = a.projectPath === undefined ? undefined : (await ws.ensureProject(a.projectPath)).project.id;
      return json(await ws.listChats(projectId));
    });

  tool('chat_update',
    "Update a chat's title or summary, or switch it to another git branch (after `git checkout`); "
    + 'graph tools then work on that branch\'s graph.',
    {
      chatId,
      title: z.string().optional(),
      summary: z.string().optional(),
      branch: z.string().optional().describe('New git branch for this chat.'),
    },
    async ({ chatId: id, ...set }) => json(await ws.updateChat(id, set)));

  // ------------------------------------------------------------------ architecture map

  tool('architecture_get',
    "Read the repository's architecture map: systems, containers, layers, modules and externals with their code paths "
    + 'and dependency/placement rules (no classes). The outline header shows the map revision.',
    { ...projectOrChat, format },
    async (a) => {
      const { projectId, actor } = await projectCtx(a);
      const map = await ws.getMap(projectId, actor);
      return a.format === 'json' ? json(map) : renderOutline({ map });
    });

  tool('architecture_apply',
    'Edit the architecture map with a batch of ops (same op format as graph_apply). Use only kinds system, container, '
    + 'layer, module, external; give nodes "paths" (globs) and "rules" '
    + '({type:"may-not-depend-on",target} | {type:"may-depend-only-on",targets} | {type:"placement",kind?,pattern,note?} | {type:"note",text}). '
    + 'Rule target/targets are bare map node ids (e.g. "infrastructure"), without the "arch:" prefix. '
    + 'Returns the new revision and any warnings.',
    { ...projectOrChat, baseRevision, ops },
    async (a) => {
      const { projectId, actor } = await projectCtx(a);
      try {
        return writeText(await ws.applyMap(projectId, actor, a.baseRevision, a.ops as Op[]));
      } catch (e) {
        if (e instanceof UserError) {
          throw new UserError(e.message.replaceAll(GRAPH_CONFLICT_HINT, 'architecture_get/architecture_changes'));
        }
        throw e;
      }
    });

  tool('architecture_set_style',
    'Set the architecture style label (e.g. "Hexagonal", "Layered DDD") and/or a short overview text of the map.',
    {
      ...projectOrChat,
      label: z.string().optional().describe('Architecture style name.'),
      overview: z.string().optional().describe('A few sentences describing the architecture.'),
    },
    async (a) => {
      const { projectId, actor } = await projectCtx(a);
      await ws.setMapStyle(projectId, actor, { label: a.label, overview: a.overview });
      return 'ok';
    });

  tool('architecture_changes',
    'Summarise changes to the architecture map after a revision (who changed which element, which fields and their new values).',
    { ...projectOrChat, sinceRevision, format: changesFormat },
    async (a) => {
      const { projectId } = await projectCtx(a);
      const map = await ws.getMap(projectId);
      const records = await ws.history('architecture', projectId, a.sinceRevision);
      return a.format === 'json' ? json(records) : summarizeChanges(records, map);
    });

  // ------------------------------------------------------------------ graph read

  tool('graph_get',
    "Read this branch's design graph. Starts with a note listing changes the user (or other agents) made since your last "
    + 'read (in JSON: the unseenChanges field): follow them. The outline shows the architecture map frame with the graph placed inside it, statuses, edges '
    + 'and rule violations. Pass rootNodeId to read only one node and its descendants, with full descriptions. '
    + `Graphs over ${SUMMARY_NODE_LIMIT} nodes return a summary (placement, flows and cases, violations) unless format is "outline".`,
    {
      chatId,
      format: z.enum(['outline', 'summary', 'json']).optional()
        .describe('"outline": indented text with descriptions. "summary": placement, flows and cases only (the default for big graphs). "json": full structured data.'),
      rootNodeId: z.string().optional().describe('Only return this node, its descendants and the edges among them.'),
    },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      const { graph, map, violations, unseen } = await ws.getGraph(graphId, actor);
      // JSON callers get the unseen records as a field; a text banner would break JSON.parse.
      let note = unseen.length > 0 && a.format !== 'json'
        ? `⚠ ${unseen.length} change(s) by others since your last read:\n${summarizeChanges(unseen, graph)}\n\n`
        : '';
      if (a.format !== 'json') {
        try { note += driftNote(await ws.drift(graphId)); } catch { /* drift is advisory: never fail the read */ }
      }
      if (a.rootNodeId === undefined) {
        const { layout: _l, seen: _s, ...rest } = graph;
        if (a.format === 'json') return note + json({ ...rest, violations, unseenChanges: unseen });
        const summary = a.format === 'summary' || (a.format === undefined && Object.keys(graph.nodes).length > SUMMARY_NODE_LIMIT);
        return note + (summary ? renderSummary({ map, graph, violations }) : renderOutline({ map, graph, violations }));
      }
      const rootId = a.rootNodeId;
      if (!Object.hasOwn(graph.nodes, rootId)) throw new UserError(`Unknown node ${rootId}`);
      const ids = subtree(graph, rootId);
      const nodes = Object.fromEntries(Object.entries(graph.nodes).filter(([id]) => ids.has(id)));
      const edges = Object.fromEntries(Object.entries(graph.edges).filter(([, e]) => ids.has(e.from) && ids.has(e.to)));
      const subViolations: Violation[] = violations.filter((v) => Object.hasOwn(edges, v.edgeId));
      if (a.format === 'json') {
        return json({ revision: graph.revision, rootNodeId: rootId, nodes, edges, violations: subViolations, unseenChanges: unseen });
      }
      const sub: BranchGraph = { ...graph, nodes: { ...nodes, [rootId]: { ...nodes[rootId], parentId: null } }, edges };
      return note + renderOutline({ graph: sub, violations: subViolations, fullDescriptions: true });
    });

  tool('graph_changes',
    "Summarise changes to this branch's graph after a revision: who (user or which agent) changed which element, which "
    + 'fields and their new values. Counts as reading them: the next graph_get will not repeat them in its note.',
    { chatId, sinceRevision, format: changesFormat },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      const { graph } = await ws.getGraph(graphId);
      const records = await ws.history('graph', graphId, a.sinceRevision);
      const text = a.format === 'json' ? json(records) : summarizeChanges(records, graph);
      await ws.markSeen('graph', graphId, actor, graph.revision);
      return text;
    });

  tool('graph_render_text',
    'Full text outline of the architecture map frame plus this branch\'s graph with statuses, edges and rule violations. '
    + 'Use it to show the user a summary of the design.',
    { chatId },
    async (a) => {
      const { graphId } = await graphCtx(a.chatId);
      const { graph, map, violations } = await ws.getGraph(graphId);
      return renderOutline({ map, graph, violations });
    });

  // ------------------------------------------------------------------ graph write

  tool('graph_create',
    "Create the design graph for this chat's branch (one per branch; errors if it exists - then use graph_get). "
    + 'Optionally fork the content of another graph.',
    {
      chatId,
      title: z.string().describe('Title of the change being designed.'),
      baseBranch: z.string().optional().describe('Branch this one will merge into; defaults to master/main.'),
      forkFromGraphId: z.string().optional().describe('Copy nodes and edges from this graph of the same repository.'),
    },
    async ({ chatId: id, ...i }) => {
      const graph = await ws.createGraph(id, i);
      return json({ graphId: graph.id, revision: graph.revision });
    });

  tool('graph_apply',
    "Edit this branch's graph with a batch of ops - the main design tool; one call per coherent change. Node kinds: "
    + 'system, container, layer, module, external, class, interface, abstract-class, enum, trait, function, block. '
    + 'Edge kinds: depends-on, calls, implements, extends, creates, publishes, subscribes, reads, writes, flow. '
    + 'A flow is the ordered path a change implements: add kind "flow" edges between its main classes with flow (flow name), '
    + "label (the step's action), after (id of the previous step; omit for the first; a list of ids joins paths back together) and when (condition, on forks). "
    + 'Give each step an id so later steps in the same batch can name it in after. '
    + 'A fork is several steps with the same after, each with its own when; each path to an end is a case the user views on its own, named by the whens of its forks, so every fork step needs a when naming its case. Unrelated processes are separate flows. When cases share their ending, give the first shared step after: [last step of each case] instead of repeating the ending in every case. '
    + 'Any edge may carry example: a short sample of what passes along it (e.g. "variant SKU-123 → template #45"). '
    + 'Write for a reviewer who reads the graph instead of the code: every node gets a description of 2-5 sentences '
    + '(responsibility; inputs and outputs; who calls it; async, transactions, failure handling), every step label is '
    + 'one full sentence of what happens and why, naming the data passed. '
    + 'Steps are numbered automatically. Statuses: '
    + 'proposed, approved, in-progress, done, missing, removed, existing. Place nodes into the architecture map with '
    + 'parentId "arch:<mapNodeId>" or nest them under a graph node id (a function may sit inside its class, interface or trait as a method). Returns the new revision, warnings and rule violations.',
    { chatId, baseRevision, ops },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      return writeText(await ws.applyGraph(graphId, actor, a.baseRevision, a.ops as Op[]));
    });

  tool('graph_delete',
    'Delete nodes (and their edges) from this branch\'s graph. childMode "cascade" deletes descendants too; '
    + '"reparent" moves children to the deleted node\'s parent.',
    {
      chatId, baseRevision,
      ids: z.array(z.string()).min(1).describe('Node ids to delete.'),
      childMode: z.enum(['cascade', 'reparent']),
    },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      return writeText(await ws.deleteInGraph(graphId, actor, a.baseRevision, a.ids, a.childMode));
    });

  tool('node_set_status',
    'Report implementation progress on graph nodes: set status (usually in-progress, done or missing), optionally the '
    + 'code location (codeRef) and a note appended to each node\'s description. Based on your last graph_get unless '
    + 'you pass baseRevision; fails if the user changed the same fields since then (re-read and retry).',
    {
      chatId,
      nodeIds: z.array(z.string()).min(1),
      status: statusSchema,
      codeRef: z.string().optional().describe('Where the code lives, e.g. "src/Billing/Invoice.php" or "src/a.ts#Foo".'),
      note: z.string().optional().describe('Short note for the user, e.g. why a node is missing.'),
      baseRevision: baseRevision.optional().describe('Revision your status change is based on; defaults to your last read.'),
    },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      const { graph } = await ws.getGraph(graphId);
      const statusOps: Op[] = a.nodeIds.map((id) => {
        if (!Object.hasOwn(graph.nodes, id)) throw new UserError(`Unknown node ${id}`);
        const desc = graph.nodes[id].description;
        return {
          op: 'updateNode', id, set: {
            status: a.status,
            ...(a.codeRef !== undefined ? { codeRef: a.codeRef } : {}),
            ...(a.note !== undefined ? { description: `${desc ? `${desc}\n\n` : ''}_Agent note:_ ${a.note}` } : {}),
          },
        };
      });
      let base = a.baseRevision;
      if (base === undefined) {
        // Last read, advanced past the agent's own later writes (they are not unseen edits).
        // No last read: nothing to compare against, so use the current revision.
        base = graph.seen[actor] ?? graph.revision;
        const firstOther = (await ws.history('graph', graphId, base)).find((r) => r.actor !== actor);
        base = firstOther ? firstOther.revision - 1 : graph.revision;
      }
      return writeText(await ws.applyGraph(graphId, actor, base, statusOps));
    });

  tool('expand_block',
    'Replace the vagueness of a block with real content: adds child nodes under the block (their parentId is set to '
    + 'blockId) plus optional edges, in one write. Only works on nodes of kind "block".',
    {
      chatId, baseRevision,
      blockId: z.string().describe('Id of the block node to expand.'),
      children: z.array(nodeInput).min(1).describe('Nodes to add inside the block (parentId is ignored).'),
      edges: z.array(edgeInput).optional().describe('Edges to add, e.g. between the new children.'),
    },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      const { graph } = await ws.getGraph(graphId);
      if (!Object.hasOwn(graph.nodes, a.blockId)) throw new UserError(`Unknown node ${a.blockId}`);
      const kind = graph.nodes[a.blockId].kind;
      if (kind !== 'block') {
        throw new UserError(`Node ${a.blockId} is not a block (kind ${kind}). Use graph_apply to add nodes inside it.`);
      }
      const expandOps: Op[] = [
        ...a.children.map((node): Op => ({ op: 'addNode', node: { ...node, parentId: a.blockId } })),
        ...(a.edges ?? []).map((edge): Op => ({ op: 'addEdge', edge })),
      ];
      return writeText(await ws.applyGraph(graphId, actor, a.baseRevision, expandOps));
    });

  tool('graph_promote',
    "Move proposed system-level nodes (container, layer, module, external...) from this branch's graph into the "
    + 'architecture map, e.g. a new module the change introduces. Returns both new revisions.',
    { chatId, nodeIds: z.array(z.string()).min(1) },
    async (a) => {
      const { actor, graphId } = await graphCtx(a.chatId);
      const r = await ws.promote(graphId, actor, a.nodeIds);
      return `graph ${writeText(r.graph)}\narchitecture ${writeText(r.map)}`;
    });

  tool('graph_archive',
    "Archive this branch's graph (e.g. the branch was merged or abandoned). The branch then has no active graph.",
    { chatId },
    async (a) => {
      const { graphId } = await graphCtx(a.chatId);
      await ws.setGraphState(graphId, 'archived');
      return 'ok';
    });

  tool('graph_attach',
    "Move this chat's graph to another git branch (e.g. after renaming the branch); the chat switches to that branch too.",
    { chatId, branch: z.string().describe('Target git branch; must not already have an active graph.') },
    async (a) => {
      const { graphId } = await graphCtx(a.chatId);
      await ws.attachGraph(graphId, a.branch);
      await ws.updateChat(a.chatId, { branch: a.branch });
      return 'ok';
    });
}
