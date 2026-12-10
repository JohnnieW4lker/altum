// Regenerates the README screenshots (docs/images/*.png) from a made-up demo project.
// Needs `npm run build` and Playwright's Chromium (`npx playwright install chromium`).
// Usage: node scripts/readme-screenshots.mjs
// Starts its own daemon on a free port with a temporary ALTUM_HOME and git repo; your own daemon and data are untouched.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs/images');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' });

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function call(c, name, args) {
  const r = await c.callTool({ name, arguments: args });
  const text = r.content.map((x) => x.text).join('\n');
  if (r.isError) throw new Error(`${name}: ${text}`);
  return text;
}
const firstJson = (text) => JSON.parse(text.slice(0, text.indexOf('\n}') + 2));

// ---- the demo design: an e-shop adding card checkout ------------------------------------------------------------
const MAP = [
  { id: 'http', kind: 'layer', name: 'HTTP API', description: 'Controllers and webhooks: translate HTTP into commands.', paths: ['src/Http/**'] },
  { id: 'app', kind: 'layer', name: 'Application', description: 'Use cases: command and event handlers.', paths: ['src/Application/**'] },
  { id: 'domain', kind: 'layer', name: 'Domain', description: 'Orders, pricing and their rules; no framework code.', paths: ['src/Domain/**'] },
  { id: 'infra', kind: 'layer', name: 'Infrastructure', description: 'Database, Stripe and e-mail adapters.', paths: ['src/Infrastructure/**'] },
];
const MAP_RULES = [{ op: 'updateNode', id: 'domain', set: { rules: [{ type: 'may-not-depend-on', target: 'infra' }] } }];

const n = (id, kind, name, parent, status, description) => ({ op: 'addNode', node: { id, kind, name, parentId: `arch:${parent}`, status, description } });
const NODES = [
  n('ctl', 'class', 'CheckoutController', 'http', 'done',
    'Handles POST /checkout from the storefront. Validates the request (cart id, shipping method) and dispatches PlaceOrder; returns the Stripe client secret the browser needs to confirm the card payment.'),
  n('webhook', 'class', 'StripeWebhookController', 'http', 'in-progress',
    'Receives Stripe webhooks, verifies the signature and turns payment_intent events into a SettlePayment command. Idempotent: Stripe retries, so events already handled are acknowledged and skipped.'),
  n('place', 'class', 'PlaceOrderHandler', 'app', 'done',
    'Creates an order from a cart in one transaction: re-prices the lines, stores the order as PENDING_PAYMENT and opens a payment intent. Fails without side effects when the cart changed or an item is out of stock.'),
  n('settle', 'class', 'SettlePaymentHandler', 'app', 'in-progress',
    'Applies the payment result to its order: marks it PAID, or cancels it and releases the reserved stock. Locks the order row so a late duplicate webhook cannot settle it twice.'),
  n('confirm', 'class', 'SendOrderConfirmation', 'app', 'proposed',
    'Listens to OrderPaid and e-mails the customer a confirmation with the invoice PDF attached. Runs asynchronously on the mail queue; a failed send is retried three times.'),
  n('order', 'class', 'Order', 'domain', 'done',
    'The order aggregate: lines, totals, customer and payment state (PENDING_PAYMENT → PAID or CANCELLED). Records OrderPlaced, OrderPaid and OrderCancelled; refuses any other state change.'),
  n('pricing', 'class', 'PriceCalculator', 'domain', 'existing',
    'Computes line prices, discounts and VAT from the current price list. Used by the cart today; checkout now calls it again so a customer never pays a stale price.'),
  n('cart', 'class', 'Cart', 'domain', 'existing',
    'The customer\'s basket: items, quantities and the chosen shipping method. Unchanged by this branch.'),
  n('gateway', 'interface', 'PaymentGateway', 'domain', 'done',
    'Port for taking card payments: open a payment intent for an amount, and read a payment\'s final state.'),
  n('repo', 'interface', 'OrderRepository', 'domain', 'existing', 'Port for loading and saving orders.'),
  n('stripe', 'class', 'StripePaymentGateway', 'infra', 'in-progress',
    'PaymentGateway on the Stripe API. Creates payment intents with an idempotency key per order, so a retried checkout never charges twice.'),
  n('dbrepo', 'class', 'DoctrineOrderRepository', 'infra', 'done', 'OrderRepository on Doctrine ORM, table orders and order_lines.'),
  n('legacy', 'class', 'LegacyCheckoutService', 'infra', 'removed',
    'The old redirect-to-bank checkout. Removed: card payments replace it.'),
];

const step = (id, from, to, label, example, extra = {}) => ({ op: 'addEdge', edge: { id, from, to, kind: 'flow', flow: 'Place order', label, example, ...extra } });
const rel = (from, to, kind, status) => ({ op: 'addEdge', edge: { from, to, kind, ...(status ? { status } : {}) } });
const EDGES = [
  step('s1', 'ctl', 'place', 'Validate the request and dispatch PlaceOrder with the cart id and the chosen shipping method', 'cart #8812, shipping: DPD'),
  step('s2', 'place', 'pricing', 'Re-price every line from the current price list so the customer never pays a stale price', '3 lines → 129.90 EUR incl. 21 % VAT', { after: 's1' }),
  step('s3', 'place', 'order', 'Create the order as PENDING_PAYMENT and record OrderPlaced', 'order A-1042 · PENDING_PAYMENT', { after: 's2' }),
  step('s4', 'place', 'stripe', 'Open a Stripe payment intent for the order total and return its client secret to the browser', 'pi_3Nx… · 129.90 EUR', { after: 's3' }),
  step('s5', 'webhook', 'settle', 'Stripe reports the result; dispatch SettlePayment for the order', 'payment_intent.succeeded', { after: 's4' }),
  step('s6a', 'settle', 'order', 'Mark the order PAID and record OrderPaid', 'A-1042 → PAID', { after: 's5', when: 'payment succeeded' }),
  step('s6b', 'settle', 'order', 'Cancel the order and release the reserved stock', 'A-1042 → CANCELLED', { after: 's5', when: 'payment failed' }),
  step('s7', 'order', 'confirm', 'Send the confirmation e-mail with the invoice PDF', 'to jana@example.com · INV-2026-0042', { after: 's6a' }),
  rel('place', 'repo', 'depends-on'), rel('dbrepo', 'repo', 'implements'), rel('stripe', 'gateway', 'implements'),
  rel('place', 'gateway', 'calls'), rel('pricing', 'cart', 'reads', 'existing'), rel('ctl', 'legacy', 'calls', 'removed'),
];

// ---- run ----------------------------------------------------------------------------------------------------------
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'altum-shots-')));
const repo = path.join(base, 'shop');
fs.mkdirSync(repo, { recursive: true });
git(repo, 'init', '-b', 'main');
git(repo, 'config', 'user.email', 'demo@example.com');
git(repo, 'config', 'user.name', 'demo');
git(repo, 'config', 'commit.gpgsign', 'false');
fs.writeFileSync(path.join(repo, 'README'), 'demo shop');
git(repo, 'add', '.');
git(repo, 'commit', '-m', 'init');

const port = await freePort();
const url = `http://127.0.0.1:${port}`;
const daemon = spawn(process.execPath, [path.join(root, 'packages/server/bin/altum.cjs'), 'start', '--port', String(port)], {
  env: { ...process.env, ALTUM_HOME: path.join(base, 'home') }, stdio: 'ignore',
});
const browser = await chromium.launch();
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${url}/api/projects`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  const mcp = new Client({ name: 'readme-shots', version: '0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));

  // A small side chat first, so the home screen lists more than one.
  git(repo, 'checkout', '-b', 'fix/invoice-rounding');
  const side = firstJson(await call(mcp, 'chat_start', { projectPath: repo, title: 'Invoice rounding', client: 'codex' })).chatId;
  git(repo, 'checkout', '-b', 'feat/card-checkout', 'main');
  const chatId = firstJson(await call(mcp, 'chat_start', { projectPath: repo, title: 'Card checkout with Stripe', client: 'claude-code' })).chatId;

  await call(mcp, 'architecture_apply', { chatId, baseRevision: 0, ops: [...MAP.map((node) => ({ op: 'addNode', node })), ...MAP_RULES] });
  const created = firstJson(await call(mcp, 'graph_create', { chatId, title: 'Card checkout with Stripe', baseBranch: 'main' }));
  const applied = await call(mcp, 'graph_apply', { chatId, baseRevision: created.revision, ops: [...NODES, ...EDGES] });
  const revision = Number(/^revision (\d+)/.exec(applied)[1]);
  await call(mcp, 'graph_create', { chatId: side, title: 'Invoice rounding', baseBranch: 'main' });
  // Seen: the screenshots show the design, not the "changed since you looked" highlight.
  await fetch(`${url}/api/graph/${created.graphId}/seen`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision }) });

  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const shot = async (name, clip) => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(out, `${name}.png`), ...(clip ? { clip } : {}) }); console.log(`docs/images/${name}.png`); };

  await page.goto(url);
  await page.getByRole('heading', { name: 'Card checkout with Stripe' }).waitFor();
  await shot('home', { x: 0, y: 0, width: 1440, height: 230 });

  await page.getByRole('link', { name: /^graph · / }).first().click();
  const card = (name) => page.locator('.react-flow__node').filter({ has: page.getByText(name, { exact: true }) }).first();
  await card('PlaceOrderHandler').waitFor();
  await page.getByRole('button', { name: 'Tidy', exact: true }).click();
  await page.waitForTimeout(800);
  await page.locator('.react-flow__controls-fitview').click();
  await shot('graph');

  await page.getByRole('button', { name: 'Story', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(600);
  await shot('story');
  await page.keyboard.press('Escape');

  await page.locator('.react-flow__controls-fitview').click();
  await page.getByRole('combobox', { name: /Lens/ }).selectOption('changes');
  await card('PaymentGateway').click();
  await shot('changes');
  await page.getByRole('combobox', { name: /Lens/ }).selectOption('plain');
  await page.locator('.react-flow__pane').click({ position: { x: 700, y: 450 } });

  await card('SettlePaymentHandler').click();
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await page.waitForTimeout(500);
  await shot('focus');
  await page.keyboard.press('Escape');
  await page.locator('.react-flow__pane').click({ position: { x: 700, y: 450 } });

  await mcp.close();
} finally {
  await browser.close();
  daemon.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(base, { recursive: true, force: true });
}
