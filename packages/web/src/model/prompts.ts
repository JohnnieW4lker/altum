export function mapPrompt(): string {
  return "Use Altum: map this repository's architecture (altum_map_architecture), then show me the map.";
}

export function implementPrompt(branch: string, chatId: string): string {
  return `Use Altum: implement the design graph for branch ${branch} (chat ${chatId}). Call graph_changes first to see my edits, then implement it and report progress with node_set_status.`;
}

export function reviewPrompt(branch: string, chatId: string): string {
  return `Use Altum: I edited the design graph for branch ${branch}. Read my changes with graph_get (chat ${chatId}) and update your proposal in words and in the graph.`;
}

export function designPrompt(branch: string, chatId: string): string {
  return `Use Altum: design the change for branch ${branch} as a graph (chat ${chatId}) and explain it in words.`;
}
