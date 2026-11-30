# MCP Distribution Template

This project is a template for building MCP servers with the [`@waniwani/sdk`](https://docs.waniwani.ai) & [Skybridge](https://docs.skybridge.tech). It is a starting point for building your own MCP App.

## Quick start

```bash
cp .env.example .env   # add WANIWANI_API_KEY (https://docs.waniwani.ai/setup/api-key)
bun install            # or npm install / pnpm install
bun run dev            # or npm run dev
```

- DevTools: http://localhost:3000
- MCP endpoint: http://localhost:3000/mcp

To test in ChatGPT/Claude, expose the port with [ngrok](https://ngrok.com) or [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/tunnel-guide), then add `<public-url>/mcp` under **Settings → Connectors → Create**.

> Inside Claude Code, just run `/waniwani-sdk tunnel` — the skill starts the dev server and opens a public tunnel for you.

## Run with Docker

```bash
docker build -t mcp-template .
docker run --rm -p 3000:3000 --env-file .env mcp-template
```

- MCP endpoint: http://localhost:3000/mcp
- Override the port with `-e PORT=8080 -p 8080:8080`.
- `--env-file .env` supplies `WANIWANI_API_KEY` and `WANIWANI_PUBLIC_KEY` (see `.env.example`).

## Layout

```
src/server.ts      MCP server — entry point, tool registration
src/waniwani.ts    App identity + registrations — OVERWRITTEN by `waniwani build`
src/lib/app.ts     `AppDefinition` — the contract the generated file must match
src/search/        `search` tool — knowledge-base search
src/lib/waniwani.ts  Shared server-side WaniWani client
src/views/         React views rendered in the chat client
src/helpers.ts     Typed skybridge hooks inferred from the server
src/index.css      Tailwind entry — theme tokens + base styles
vite.config.ts     Vite + skybridge + Tailwind plugins
alpic.json         Alpic config
vercel.json        Vercel config
docs/              Guides for self-hosting the website chat agent
```

The template ships one tool out of the box — [`search`](#knowledge-base-search-tool),
which answers questions from your WaniWani knowledge base. Add your own in
`src/server.ts`. The server is platform-agnostic.

### Add a tool

```ts
const server = new McpServer({ name: "…", version: "0.0.1" }, { capabilities: {} })
  .registerTool(
    {
      name: "search-trips",
      description: "Search available trips.",
      inputSchema: { destination: z.string() },
    },
    async ({ destination }) => ({
      structuredContent: { results: [] },
      content: [{ type: "text", text: `Searched ${destination}` }],
    }),
  );
```

Keep the `withWaniwani(server)` call **below** your registrations.

### Add a view

Drop a `.tsx` file in `src/views/` that **default-exports** a React component —
skybridge mounts it for you, so there is no `mountView(...)` call to write. Then
point a tool at it with `view: { component: "<filename>" }`:

```ts
  view: { component: "trip-results" }, // → src/views/trip-results.tsx
```

Read the tool's data inside the view with the typed hook from `src/helpers.ts`
(the tool name autocompletes), and style it with Tailwind classes. Each view is
its own bundle entry, so **import `@/index.css` in every view**:

```tsx
import "@/index.css";
import { useToolInfo } from "@/helpers";

export default function TripResults() {
  const { isSuccess, output } = useToolInfo<"search-trips">();
  if (!isSuccess) return <p className="p-4 text-sm text-ink-muted">Loading…</p>;

  return (
    <ul className="flex flex-col gap-2 p-4">
      {output.results.map((trip) => (
        <li key={trip.id} className="rounded-xl bg-surface-muted p-3 text-sm">
          {trip.name}
        </li>
      ))}
    </ul>
  );
}
```

## Styling

Views are styled with [Tailwind CSS v4](https://tailwindcss.com), wired through
the `@tailwindcss/vite` plugin — there is no `tailwind.config.js`, all
configuration lives in `src/index.css`:

- `@theme` defines the design tokens. Each one generates utilities, so
  `--color-ink` gives you `text-ink` / `bg-ink` and `--font-sans` gives you
  `font-sans`. **Rebrand the template by editing these values** — the shipped
  set (`ink`, `ink-muted`, `surface`, `surface-muted`) is a placeholder, and
  `--font-sans` is the system font stack ChatGPT itself uses.
- `@custom-variant dark` points the `dark:` variant at a `.dark` class instead
  of the OS `prefers-color-scheme`, because the chat client hands the colour
  scheme to the view rather than to the browser. Read it with skybridge's
  `useLayout()` and put the class on your wrapper element:

```tsx
import { useLayout } from "skybridge/web";

const { theme } = useLayout(); // "light" | "dark"
return <div className={theme === "dark" ? "dark" : ""}>{/* … */}</div>;
```

Utility classes are the default; reach for plain CSS in `src/index.css` only for
things utilities can't express (keyframes, third-party overrides).

### Brand fonts: self-host

A view never loads a font from a CDN (`fonts.googleapis.com`, `use.typekit.net`,
…). Every widget card would send the end user's IP to that third party, which
the client's privacy documents then have to list, and the widget CSP has to
allow it. Ship the font files with the app instead: Vite emits them next to
`style.css` and the CSS points at them with a relative `url()`, so they load
from the app's own origin, which the CSP already allows. `vite.config.ts` never
inlines a font as a `data:` URI, because the widget CSP has no `font-src data:`.

An app built with `@waniwani/kit` does not edit this file: every app shares it.
It sets its client's face with `fonts` in `defineApp()`, and the kit layers it
over these tokens for that app only (see the kit README, "A client's own
fonts"). The snippets below are for a project that owns its `src/index.css`.

From npm, with [Fontsource](https://fontsource.org):

```bash
npm install @fontsource-variable/inter
```

```css
@import "tailwindcss";
@import "@fontsource-variable/inter";

@theme {
  --font-sans:
    "Inter Variable", ui-sans-serif, -apple-system, system-ui, "Segoe UI",
    "Noto Sans", Helvetica, Arial, sans-serif;
}
```

Or from the brand's own files, put next to the stylesheet (`src/fonts/`):

```css
@font-face {
  font-family: "Brand Sans";
  src: url("./fonts/brand-sans.woff2") format("woff2");
  font-weight: 400 700;
  font-display: swap;
}
```

Check the font's licence allows embedding before you ship it.

## Knowledge base (`search` tool)

The template ships with a `search` tool that runs semantic search
(`wani.kb.search`) over your WaniWani knowledge base and answers general
product questions from the passages it gets back.

Manage the knowledge base content from the WaniWani dashboard — the tool reads
it at runtime. Requires `WANIWANI_API_KEY`. Tune retrieval via the search
options in [`src/search/index.ts`](src/search/index.ts) (`topK`, `minScore`,
`metadata`), and delete `src/search/` if you don't need it.

Each result carries `id`, `title` and `url` in the shape of OpenAI's
[search and fetch standard](https://developers.openai.com/api/docs/mcp), and
ChatGPT cites a result only when its `url` is set. The URL comes from the
passage's `metadata.url`; an app that stores it elsewhere passes `cite`.

## Analytics

`withWaniwani(server)` wraps every registered tool to report calls to WaniWani.
Requires `WANIWANI_API_KEY`. Call it **after** registering your tools — it walks
the already-registered tools and wraps each handler in place.

## Website chat

The chat on your own site can run against an agent inside your own network, on
the prompt, model and tools you publish in WaniWani. Set `WANIWANI_AGENT_EVE_URL`
to the runtime's address and this server mounts `/agent/v1` beside `/mcp`, which
is the endpoint the SDK's `ChatEmbed` talks to. Unset, nothing mounts.
That mode also needs `bun add @waniwani/agent-adapter@0.1.0-beta.2`, which
the template leaves out so no other deployment has to install it.

That route needs the whole app listening on a port of its own, because the agent
calls this same process back on `/mcp`. Run it as a container. Alpic routes only
`/mcp`, and the Vercel output runs the app as a function with nothing listening
locally, so leave the variable unset on both.
[`docs/self-hosted-agent.md`](docs/self-hosted-agent.md) has the compose file and
the embed snippet.

## Deploy

`bun run build` (i.e. `skybridge build`) compiles the server to `dist/`, builds
the views, and additionally emits a native Vercel [Build Output API][bo] tree
under `.vercel/output/` — so no serverless adapter is needed. Vercel adopts that
tree as-is, and the routing it needs (`/mcp`, the static assets, the catch-all)
is already in the emitted `.vercel/output/config.json`.

[bo]: https://vercel.com/docs/build-output-api

The `vercel.json` at the root exists only to keep a git-connected project off
framework autodetection: `vite` is a dependency, so without it Vercel would
apply the Vite preset and its output settings instead of running the build this
template actually has. `framework: null` selects "Other", and `buildCommand`
pins the build to the `build` script.

For a managed deploy, choose Alpic or Vercel. To run it on your own infrastructure, self-host the Docker image.

[![Deploy](https://assets.alpic.ai/button.svg)](https://app.alpic.ai/new/clone?repositoryUrl=https%3A%2F%2Fgithub.com%2FWaniWani-AI%2Fmcp-distribution-template)

OR

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FWaniWani-AI%2Fmcp-distribution-template)

### Self-host with Docker

The template ships a production `Dockerfile`, so you can deploy it to anything that runs containers (a VPS, Fly.io, Railway, Render, Cloud Run, Kubernetes, …). Build the image and run the container — see [Run with Docker](#run-with-docker) for the commands. For a hosted deployment:

- Publish the image to your registry (or build it on the host), then run the container behind your platform's router.
- The MCP endpoint is served at `http://<your-host>/mcp` — port `3000` by default. Set `PORT` to match your platform and map it, e.g. `-e PORT=8080 -p 8080:8080`.
- Supply `WANIWANI_API_KEY` and `WANIWANI_PUBLIC_KEY` as environment variables / secrets on the host rather than baking a `.env` file into the image.

## Docs

- Waniwani SDK: [docs.waniwani.ai](https://docs.waniwani.ai/introduction)
- MCP: [modelcontextprotocol.io](https://modelcontextprotocol.io)
- Skybridge: [docs.skybridge.tech](https://docs.skybridge.tech)
- Vercel: [vercel.com](https://vercel.com)