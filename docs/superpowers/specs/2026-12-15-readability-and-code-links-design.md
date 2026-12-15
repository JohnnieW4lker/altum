# Readability and code links: seven improvements

## Why

People read Altum graphs instead of code. Big graphs open too small to read, empty architecture boxes add noise,
forked flows repeat their common ending, the graph cannot be followed into the code, nothing says when the code has
moved on from the design, agents get very long outlines, and methods cannot sit inside their class.

## Goals and decisions

### 1. Open at a readable zoom
- On first open, and when a flow or case is picked, fit the view to what is shown (the whole graph, or the picked
  flow/case's cards).
- If that fit is below the readable zoom (0.45, where cards switch to the "far" look), centre on the first step of the
  first shown flow at zoom 0.8 instead (no flows: the top-left of the content).
- An explicit focus (drill-in, Fit View button) keeps today's behaviour.

### 2. Hide empty architecture boxes
- In a branch graph, a map element with no graph node anywhere inside it is hidden by default.
- The Legend gets a toggle "Empty architecture" (remembered per browser) to show them again.
- The architecture screen is unchanged.

### 4. Paths merge back after a fork
- A flow step's `after` may be one step id or a list of ids (format change, backward compatible: a single string stays
  valid). A step with several `after`s is a **join**: the cases through any of its parents continue through it.
- Whole-flow numbering: a join's depth is its deepest parent's depth + 1, and its letters are the letters its parents
  share (so after `3a` and `3b` rejoin, the join is `4`). It is listed once, after its last parent.
- Case view numbers by position in the path (1..n), so a case through a join stays continuous.
- Validation: every `after` id must be a step of the same flow; cycles through joins are warned and broken as today.
- MCP: `after` accepts a string or array; guidance says to join shared endings instead of repeating them.

### 5. Click through to the code
- A node's `codeRef` (`path`, `path:line` or `path#symbol`) becomes links in the side panel and card tooltip:
  **Open in editor** and **Open on GitHub**.
- Editor links use a URL scheme picked once in the UI and remembered per browser: VS Code (default), Cursor,
  PhpStorm/IntelliJ. The daemon supplies the repository's absolute path.
- GitHub links are built from the `origin` remote and the graph's branch (only when the remote is GitHub).
- **Preview:** the side panel shows ~30 lines of code around the line or symbol. The daemon serves them from a new
  read-only endpoint that resolves the path inside the repository root only (no `..`, no symlinks out) and finds a
  `#symbol` by its first declaration match.

### 6. Drift between design and code
The daemon computes, per branch graph, on request:
- **missing:** a node's `codeRef` file does not exist;
- **stale:** a node marked `done` whose file was modified after the node's last change (file mtime vs the time of
  the node's `updatedRev` from history);
- **uncovered:** files changed on this branch (vs the merge base with its base branch, plus uncommitted changes)
  that no node's `codeRef` points at.
Shown as a small badge on stale/missing cards and an "Not in the design" list in the changes drawer. `graph_get`
adds a short drift note so the agent fixes it.

### 11. Summary outline for big graphs
- `graph_get` gets `format: "summary"`: per flow its cases (names, step ids, numbers), per module the count of nodes by
  status, and rule violations; no node descriptions.
- When `format` is omitted and the graph has more than 60 nodes, `graph_get` returns the summary with a first line
  saying so and how to get details (`format: "outline"`, or `rootNodeId`).

### 12. Functions inside classes
- A `function` node may be inside a class, abstract class, trait or interface (still not inside another function or an
  enum). Other class-level nodes still cannot have children.
- On the canvas such a class becomes a box holding its function cards, like a block with children.

## Non-goals
- Editing code from Altum; running the editor from the daemon.
- Detecting drift inside a file beyond its modification time.
- GitLab/Bitbucket links.

## Left to the builder
- Exact badge and link styling; preview syntax highlighting (plain monospace is fine).
