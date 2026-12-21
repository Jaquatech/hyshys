// Pure helpers for the Connect guide: the listener URLs and the code snippets a client can paste.

export const DEFAULT_LIVE_ADDR = "127.0.0.1:8787";
export const DEFAULT_DEBUG_ADDR = "127.0.0.1:8790";

export type SnippetTab = "python" | "node" | "curl" | "anthropic" | "ollama" | "env";

export const SNIPPET_TABS: { id: SnippetTab; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "node", label: "Node" },
  { id: "curl", label: "curl" },
  { id: "anthropic", label: "Anthropic" },
  { id: "ollama", label: "Ollama" },
  { id: "env", label: "Env vars" },
];

// "host:port" as the base URL a client uses. A wildcard or empty host (":8787", "0.0.0.0:8787") is reached on
// the local machine, so it reads as 127.0.0.1.
export function baseUrl(addr: string): string {
  const trimmed = addr.trim();
  const colon = trimmed.lastIndexOf(":");
  const host = colon >= 0 ? trimmed.slice(0, colon) : trimmed;
  const port = colon >= 0 ? trimmed.slice(colon) : "";
  const reachable = host === "" || host === "0.0.0.0" || host === "[::]" ? "127.0.0.1" : host;
  return `http://${reachable}${port}/v1`;
}

// The snippet for one tab, with the base URL and the key written into it once. The key is the only place a
// secret appears; callers keep it in component state and never put the result in a URL or in storage.
export function buildSnippet(tab: SnippetTab, base: string, key: string): string {
  switch (tab) {
    case "python":
      return [
        "from openai import OpenAI",
        "",
        "client = OpenAI(",
        `    base_url="${base}",`,
        `    api_key="${key}",`,
        ")",
      ].join("\n");
    case "node":
      return [
        'import OpenAI from "openai";',
        "",
        "const client = new OpenAI({",
        `  baseURL: "${base}",`,
        `  apiKey: "${key}",`,
        "});",
      ].join("\n");
    case "curl":
      return [
        `curl ${base}/chat/completions \\`,
        `  -H "Authorization: Bearer ${key}" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"Hello"}]}'`,
      ].join("\n");
    case "anthropic":
      // The Anthropic SDKs take the address without /v1 and add /v1/messages themselves. Not streaming yet.
      return [
        `# SDK base URL: ${base.replace(/\/v1$/, "")}`,
        `curl ${base}/messages \\`,
        `  -H "x-api-key: ${key}" \\`,
        '  -H "anthropic-version: 2023-06-01" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"model":"claude-sonnet-4-5","max_tokens":256,"messages":[{"role":"user","content":"Hello"}]}'`,
      ].join("\n");
    case "ollama": {
      const host = base.replace(/\/v1$/, "");
      return [
        `# OLLAMA_HOST=${host}`,
        `curl ${host}/api/chat \\`,
        `  -H "Authorization: Bearer ${key}" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"model":"llama3.2","messages":[{"role":"user","content":"Hello"}]}'`,
      ].join("\n");
    }
    case "env":
      return [`OPENAI_BASE_URL=${base}`, `OPENAI_API_KEY=${key}`].join("\n");
  }
}
