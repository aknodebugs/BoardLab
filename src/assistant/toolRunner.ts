/** Werkzeuge, mit denen der automatische Entwurf arbeitet: über die Live-Brücke (live.ts) oder in Tests direkt auf einer Sitzung. */
export interface ToolDef { name: string; description?: string; inputSchema: Record<string, unknown> }
export interface ToolRunner {
  list(): Promise<ToolDef[]>
  call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }>
}
