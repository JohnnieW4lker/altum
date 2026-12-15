import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/**
 * How to write descriptions and step labels. The user reads the graph instead of the code, so the text has to carry
 * what the code does; terse names-only descriptions leave them clicking through to the source.
 */
export const WRITING_GUIDE = `Write for a reviewer who reads the graph instead of the code. Be specific and complete; never leave a description empty or restate the name.
- Node description: 2-5 sentences. First sentence: what it is responsible for, in plain words. Then what it takes in and gives back (inputs, outputs, events, tables it reads or writes), who calls or triggers it, and anything a reviewer must know: sync or async, transaction and locking, idempotency, retries, failure handling, external systems.
- Flow step label: one full sentence saying what happens at this step and why, naming the data passed (e.g. "Dispatch one PairRetailAssortmentProductWithOdoo command per product found, asynchronously, so each product is paired in its own transaction"), not a 2-word verb.
- Flow step when: the condition in words (e.g. "the variant already exists in Odoo"). On a fork it also names the case that branch starts, so every fork step needs one. Flow step example: a concrete sample of the data passed (e.g. "variant SKU-123 → template #45").
- Keep descriptions true: when the implementation differs from the design, update them.`;

export const SERVER_INSTRUCTIONS = `Altum holds a visual architecture model the user reviews in a browser (http://127.0.0.1:7420).
1. Call chat_start once per conversation (projectPath = repo path, client = your tool name); keep chatId.
2. If the repo has no architecture map, build one (prompt altum_map_architecture): layers/domains/modules with paths and rules, no classes.
3. Design only what this branch changes (prompt altum_design): place every element into the map (parentId "arch:<id>"), blocks for unclear parts, classes where clear, "existing" nodes only where the change touches them.
4. Before implementing and after any pause, call graph_get/graph_changes: the user edits the graph directly; follow their edits.
5. While implementing (prompt altum_implement) set status in-progress/done/missing with codeRef; expand blocks into real classes; if the design must change, update the graph and tell the user.
6. Descriptions and step labels are how the user understands the code, so write them in full:
${WRITING_GUIDE}`;

const mapArchitecture = (chatId: string) => `Map this repository's architecture in Altum (chatId ${chatId}).
1. Call architecture_get with this chatId to see the current map (it may be empty).
2. Explore the repo: directory layout, namespaces/packages, framework conventions, and existing dependency-rule configs (deptrac, eslint boundaries, ArchUnit and similar).
3. Draft the map top-down with architecture_apply: systems/containers, then layers, then domains/modules. Use only kinds system, container, layer, module, external.
4. Give each node paths (globs of the code it owns) and rules (may-not-depend-on, may-depend-only-on, placement, note) where the repo shows them.
5. Keep it class-free: classes, interfaces and functions belong in branch graphs, not in the map.
6. Show the user the outline (architecture_get, format "outline") and ask them to review and edit it in the Altum UI before designing.`;

const design = (chatId: string) => `Design this branch's change in Altum (chatId ${chatId}).
1. Read the architecture map first (architecture_get): note its paths and rules.
2. If the branch has no graph yet, call graph_create; otherwise call graph_get and build on it.
3. Propose only what this branch changes, not the whole system.
4. Place each element into the map with parentId "arch:<mapNodeId>" (or a graph node id to nest it), following the map's placement rules and paths.
5. Blocks before classes: use a block where the internals are not clear yet; add classes/interfaces only where the design is clear.
6. Include nodes with status "existing" only where the change touches existing code.
7. Keep nodes at responsibility granularity: one node per responsibility, not per method or file. Give every node a full description (see below).
8. Describe every flow this branch implements as kind "flow" edges between the main classes: set flow (name), label each step with a full sentence of what happens and why, use after (id of the previous step) for order and when for forks. Give each step an id so later steps in the same batch can name it in after. A fork is several steps with the same after, each with its own when. Each path from the first step to an end is a case that the user can view on its own, numbered 1..n: the when of every fork step names its case, so write it as the case (e.g. "variant already in Odoo"), never leave it out. Use forks for the cases of one process that share their start; make unrelated processes separate flows instead of deep forks. When cases end the same way, join them: the first shared step gets after: [the last step of each case], so the ending is written once. Give each step an example: a short concrete sample of what it passes on (e.g. "variant SKU-123 → template #45"), so a reader can follow real data through the flow. Keep relation edges (depends-on, calls...) for helper classes.
9. Write with graph_apply, one call per coherent change; fix the rule violations it reports or explain them to the user.
10. Show the user the result (graph_render_text) and ask them to review it in the Altum UI before implementing.

How to write descriptions and step labels:
${WRITING_GUIDE}`;

const implement = (chatId: string) => `Implement this branch's design from Altum (chatId ${chatId}).
1. Call graph_changes since your last revision and graph_get; list the user's edits back to them before coding.
2. Implement top-down: outer blocks and modules before their details.
3. Set status as you go with node_set_status: "in-progress" when you start a node, "done" when it is implemented, "missing" when it cannot be built as designed.
4. Record codeRef (file path, optionally with #symbol or :line) when you mark a node done, and rewrite its description to say what the code you wrote actually does (same guide as design: responsibility, inputs and outputs, callers, async/transactions/failure handling).
5. Expand blocks into the real classes you write with expand_block.
6. Never silently diverge: if the design must change, update the graph (graph_apply) and tell the user what changed and why.
7. After any pause, call graph_changes/graph_get again: the user may have edited the graph.

How to write descriptions and step labels:
${WRITING_GUIDE}`;

const PROMPTS: { name: string; title: string; description: string; text: (chatId: string) => string }[] = [
  {
    name: 'altum_map_architecture', title: 'Map the architecture',
    description: 'Build the repo architecture map (layers/domains/modules with paths and rules, no classes).',
    text: mapArchitecture,
  },
  {
    name: 'altum_design', title: 'Design the branch',
    description: "Design only this branch's change as a graph placed inside the architecture map.",
    text: design,
  },
  {
    name: 'altum_implement', title: 'Implement the design',
    description: "Implement the branch graph, following the user's edits and reporting status as you go.",
    text: implement,
  },
];

export function registerPrompts(server: McpServer): void {
  for (const p of PROMPTS) {
    server.registerPrompt(p.name, {
      title: p.title,
      description: p.description,
      argsSchema: { chatId: z.string().describe('chatId returned by chat_start') },
    }, ({ chatId }) => ({
      messages: [{ role: 'user', content: { type: 'text', text: p.text(chatId) } }],
    }));
  }
}
