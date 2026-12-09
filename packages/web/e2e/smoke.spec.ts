import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.env.ALTUM_E2E_URL as string;
const repo = process.env.ALTUM_E2E_REPO as string;

async function call(c: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await c.callTool({ name, arguments: args });
  const text = (r.content as { text: string }[]).map((x) => x.text).join('\n');
  expect(r.isError, text).not.toBe(true);
  return text;
}

test('agent edits appear live, a UI edit reaches graph_changes', async ({ page }) => {
  const client = new Client({ name: 'e2e-smoke', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
  try {
    const started = await call(client, 'chat_start', { projectPath: repo, title: 'Orders design', client: 'claude-code' });
    const chat = JSON.parse(started.slice(0, started.indexOf('\n}') + 2)) as { chatId: string; projectId?: string };
    const chatId = chat.chatId;
    await call(client, 'architecture_apply', {
      chatId, baseRevision: 0,
      ops: [{ op: 'addNode', node: { id: 'domain', kind: 'layer', name: 'Domain', paths: ['src/Domain/**'] } }],
    });
    await call(client, 'graph_create', { chatId, title: 'Orders' });
    await call(client, 'graph_apply', {
      chatId, baseRevision: 0,
      ops: [{ op: 'addNode', node: { id: 'order', kind: 'class', name: 'Order', parentId: 'arch:domain' } }],
    });

    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'Orders design' })).toBeVisible();
    await page.getByRole('link', { name: /^graph · / }).click();
    await expect(page).toHaveURL(/\/project\/[^/]+\/branch\/feat%2Forders$/);

    const classNode = (name: string) => page.locator('.react-flow__node').filter({ has: page.getByText(name, { exact: true }) });
    await expect(classNode('Order')).toBeVisible();

    await page.reload();
    await expect(classNode('Order')).toBeVisible();

    // A second class added by the agent shows up without a reload.
    await call(client, 'graph_apply', {
      chatId, baseRevision: 1,
      ops: [{ op: 'addNode', node: { id: 'line', kind: 'class', name: 'OrderLine', parentId: 'arch:domain' } }],
    });
    await expect(classNode('OrderLine')).toBeVisible();

    // The user renames the first class in the side panel.
    await classNode('Order').first().click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('OrderEntity');
    await name.press('Enter');
    await expect(classNode('OrderEntity')).toBeVisible();

    const changes = await call(client, 'graph_changes', { chatId, sinceRevision: 2 });
    expect(changes).toContain('updated node order (name: OrderEntity)');
    expect(changes).toContain('OrderEntity');

    // The agent describes a flow; step badges and the Flow picker appear without a reload.
    await call(client, 'graph_apply', {
      chatId, baseRevision: 3,
      ops: [
        { op: 'addNode', node: { id: 'invoice', kind: 'class', name: 'Invoice', parentId: 'arch:domain' } },
        { op: 'addEdge', edge: { id: 'step1', kind: 'flow', from: 'order', to: 'line', flow: 'Place order', label: 'add line' } },
        { op: 'addEdge', edge: { id: 'step2', kind: 'flow', from: 'line', to: 'invoice', flow: 'Place order', label: 'confirm', after: 'step1' } },
      ],
    });
    // order starts step 1 only, line ends step 1 and starts step 2, invoice ends step 2.
    await expect(classNode('OrderEntity').locator('[aria-label="step 1"]')).toBeVisible();
    await expect(classNode('OrderLine').locator('[aria-label="steps 1, 2"]')).toBeVisible();
    await expect(classNode('Invoice').locator('[aria-label="step 2"]')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Flow' }).locator('option', { hasText: 'Place order' })).toHaveCount(1);
  } finally {
    await client.close();
  }
});
