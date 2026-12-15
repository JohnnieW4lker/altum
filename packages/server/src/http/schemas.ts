import { z } from 'zod';
import { CLASS_KINDS, EDGE_KINDS, STATUSES, SYSTEM_KINDS } from '@altum/core';

const nodeKind = z.enum([...SYSTEM_KINDS, ...CLASS_KINDS, 'block']);
const edgeKind = z.enum(EDGE_KINDS);
export const status = z.enum(STATUSES);
const str = z.string();
/** Explicit element ids: no prototype keys, no `arch:` prefix, no whitespace. */
const elementId = z.string().max(100).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/,
  'id must start with a letter or digit and contain only letters, digits, _ . - (max 100 chars)');

const details = z.object({
  responsibilities: z.array(str).optional(),
  methods: z.array(z.object({ name: str, signature: str.optional(), note: str.optional() }).strict()).optional(),
  fields: z.array(z.object({ name: str, type: str.optional(), note: str.optional() }).strict()).optional(),
}).strict();

const rule = z.discriminatedUnion('type', [
  z.object({ type: z.literal('may-not-depend-on'), target: str }).strict(),
  z.object({ type: z.literal('may-depend-only-on'), targets: z.array(str) }).strict(),
  z.object({ type: z.literal('placement'), kind: nodeKind.optional(), pattern: str, note: str.optional() }).strict(),
  z.object({ type: z.literal('note'), text: str }).strict(),
]);

const nodeDescription = str.describe(
  '2-5 sentences for a reviewer who will not open the code: what it is responsible for, inputs and outputs, who calls it, '
  + 'and notable behaviour (async, transactions, locking, retries, failure handling, external systems).',
);
const stepLabel = str.describe(
  'Relations: a short note. Flow steps: one full sentence of what happens at this step and why, naming the data passed.',
);

const edgeExample = str.describe('A short concrete sample of the data passed along this edge, e.g. "variant SKU-123 → template #45".');

export const nodeInput = z.object({
  id: elementId, kind: nodeKind, name: str,
  description: nodeDescription.optional(), parentId: z.union([str, z.null()]).optional(), status: status.optional(),
  tags: z.array(str).optional(), details: details.optional(), codeRef: str.optional(),
  paths: z.array(str).optional(), rules: z.array(rule).optional(),
}).strict();

// null clears: only details, codeRef, paths, rules (and parentId = root)
const nodePatch = z.object({
  kind: nodeKind.optional(), name: str.optional(), description: nodeDescription.optional(),
  parentId: z.union([str, z.null()]).optional(), status: status.optional(), tags: z.array(str).optional(),
  details: details.nullable().optional(), codeRef: str.nullable().optional(),
  paths: z.array(str).nullable().optional(), rules: z.array(rule).nullable().optional(),
}).strict();

/** A flow step's previous step, or several (a join where paths of the flow come back together). */
const afterRef = z.union([str, z.array(str).min(1)]);

export const edgeInput = z.object({
  id: elementId.optional(), from: str, to: str, kind: edgeKind, label: stepLabel.optional(), status: status.optional(),
  flow: str.optional(), after: afterRef.optional(), when: str.optional(), example: edgeExample.optional(),
}).strict();

const edgePatch = z.object({
  kind: edgeKind.optional(), label: stepLabel.nullable().optional(), status: status.optional(),
  flow: str.nullable().optional(), after: afterRef.nullable().optional(), when: str.nullable().optional(),
  example: edgeExample.nullable().optional(),
}).strict();

export const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('addNode'), node: nodeInput }).strict(),
  z.object({ op: z.literal('updateNode'), id: str, set: nodePatch }).strict(),
  z.object({ op: z.literal('removeNode'), id: str }).strict(),
  z.object({ op: z.literal('addEdge'), edge: edgeInput }).strict(),
  z.object({ op: z.literal('updateEdge'), id: str, set: edgePatch }).strict(),
  z.object({ op: z.literal('removeEdge'), id: str }).strict(),
]);

const baseRevision = z.number().int().min(0);
export const writeBodySchema = z.object({ baseRevision, ops: z.array(opSchema).min(1) }).strict();
export const deleteBodySchema = z.object({
  baseRevision, ids: z.array(str).min(1), childMode: z.enum(['cascade', 'reparent']),
}).strict();
export const promoteBodySchema = z.object({ nodeIds: z.array(str).min(1) }).strict();
export const stateBodySchema = z.object({ state: z.enum(['active', 'archived']) }).strict();
export const styleBodySchema = z.object({ label: str.optional(), overview: str.optional() }).strict();
export const seenBodySchema = z.object({ revision: baseRevision }).strict();
export const layoutBodySchema = z.record(
  str, z.object({ x: z.number(), y: z.number(), collapsed: z.boolean().optional() }).strict(),
);
