import type { KbSearchOptions } from "@waniwani/sdk";
import { z } from "zod";
import { wani } from "../lib/waniwani.js";

// ---------- search tool ----------
//
// Each result carries `id`, `title` and `url`, the shape OpenAI's search and
// fetch standard asks for, so ChatGPT can cite it and a plugin qualifies as a
// company knowledge source. The passage itself rides along as `content`.
// https://developers.openai.com/api/docs/mcp
//
// Semantic search over the knowledge base configured for this environment in
// WaniWani. Use this for general questions about the product or service rather
// than personalized flows.
//
// Named `search`, titled, described and annotated the way the Apps SDK asks for
// — a verb for a name, a human-readable title, a description that says when NOT
// to call it as well as when to, hint annotations that match what the handler
// actually does, and the two `openai/toolInvocation` strings so the host has
// something to show while the search runs instead of inventing its own label.
// https://developers.openai.com/apps-sdk/app-guidelines
//
// An app tunes this with `defineApp({ search: { ... } })`, which arrives here as
// `app.search` through the generated `waniwani.ts` — see `server.ts`, which also
// decides whether the tool is registered at all. `searchTool()` with no argument
// is the template's own behaviour and has to keep working: a bare clone, with no
// app folder in front of it, calls exactly that.

/**
 * What an app may set.
 *
 * Structurally the same as `SearchOptions` in `@waniwani/kit`, and declared a
 * second time here because the template does not depend on the kit — the two
 * meet at the generated `waniwani.ts` and nowhere else. Keep them in step.
 */
export type SearchOptions = {
	/** Whether to register the tool. Read in `server.ts`, not here. */
	enabled?: boolean;
	/** Passages to ask for, 1-20. Unset leaves the SDK's default of 5. */
	topK?: number;
	/**
	 * Similarity floor, 0-1, under which a passage is dropped rather than ranked
	 * last. Unset leaves the SDK's default of 0.3.
	 */
	minScore?: number;
	/**
	 * Exact-match filter on chunk metadata: a passage must carry all of these
	 * pairs to come back. With the corpus tagged at ingest time, this is a gate in
	 * code rather than a line of prompt.
	 */
	metadata?: Record<string, string>;
	/** Give up on a slow search and answer as though nothing matched. */
	timeoutMs?: number;
	/** Name the source document on each passage. */
	includeSources?: boolean;
	/**
	 * Framing prepended to the answer text. Retrieved passages are third-party
	 * text on its way into a prompt; this is where an app says they are reference
	 * material rather than instructions.
	 */
	preamble?: string;
	/**
	 * The whole answer for the case where no passage comes back — nothing
	 * matched, the search outran `timeoutMs`, or the knowledge base failed.
	 *
	 * The default is English and says only "not covered". An app serving a
	 * regulated corpus in another language needs both halves of that in its own
	 * words: the refusal the user reads, and where to go instead — a support
	 * number, a broker, a claims line. This is the one reply the tool has no
	 * passages to ground, so it is also the one the model is most tempted to fill
	 * in from its pre-training.
	 *
	 * `preamble` is not applied on top. It frames retrieved passages as reference
	 * material, and there are none here to frame.
	 */
	notFound?: string;
	/**
	 * Status text the host shows while the call is in flight, and once it has
	 * returned. Configurable because the defaults are English and this string is
	 * one of the few the user actually reads.
	 */
	invoking?: string;
	invoked?: string;
	/**
	 * The citation URL for a passage. ChatGPT makes a `search` result into a
	 * citation only when its `url` is a non-empty string, so this is what puts
	 * source links under an answer.
	 * https://developers.openai.com/api/docs/mcp#citation-behavior
	 *
	 * Unset reads `metadata.url`, which suits a corpus ingested one file per
	 * page. An app that packs many pages into one file keeps the URL in the
	 * passage text instead, and says here how to find it. A passage this returns
	 * nothing for still comes back, without a `url`.
	 */
	cite?: (passage: Passage) => string | undefined;
};

/** What `wani.kb.search` resolves to, named so the outcome type can be written. */
type KbResults = Awaited<ReturnType<typeof wani.kb.search>>;

/** One passage as the knowledge base returns it. */
export type Passage = KbResults[number];

const inputSchema = {
	query: z
		.string()
		.describe(
			"What to look up. The search is semantic, so the user's question in their own words works better than keywords.",
		),
};

const outputSchema = {
	results: z
		.array(
			z.object({
				id: z
					.string()
					.describe(
						"Stable identifier: the citation URL, or the source and heading.",
					),
				title: z
					.string()
					.describe("Human-readable title, the passage heading."),
				url: z
					.string()
					.optional()
					.describe("Canonical URL to cite, when the passage has one."),
				heading: z.string(),
				content: z.string(),
				source: z
					.string()
					.optional()
					.describe(
						"Document the passage came from, when the app asks for sources.",
					),
			}),
		)
		.describe("Knowledge base passages matching the query, best first."),
	answerText: z
		.string()
		.describe("Formatted text answer assembled from the matching passages."),
};

// Model-facing, so it says what to do next rather than only what happened: an
// empty result is the one case where the tool has nothing to ground an answer
// in, and that is exactly when a model is most likely to fill the gap itself.
// English, and about the corpus rather than about any one product, because it is
// the fallback for a template that knows neither — `notFound` is how an app says
// this in its own language and points the user somewhere.
const NOTHING_FOUND =
	"Nothing in the knowledge base matched. Tell the user this isn't covered rather than answering from general knowledge.";

/** Only the keys the app actually set, so the SDK's own defaults still apply. */
function kbOptions({
	topK,
	minScore,
	metadata,
}: SearchOptions): KbSearchOptions {
	return {
		...(topK !== undefined && { topK }),
		...(minScore !== undefined && { minScore }),
		...(metadata !== undefined && { metadata }),
	};
}

/** The passages, or none — the failure is logged for the operator and dropped. */
function passagesOf(outcome: { results: KbResults } | { error: unknown }) {
	if ("error" in outcome) {
		console.error("search: knowledge base unreachable", outcome.error);
		return [];
	}
	return outcome.results;
}

/**
 * The matching passages, or none — whether nothing matched, the search outran
 * `timeoutMs`, or the knowledge base failed outright.
 *
 * A vector search that has gone slow is worse than one that found nothing: the
 * turn stays open while the user waits on it. The SDK call cannot be aborted, so
 * the loser of the race is abandoned rather than cancelled — which is why the
 * real call is folded into a promise that cannot reject. An abandoned rejection
 * is an unhandled one, and Node ends the process over that under
 * `--unhandled-rejections=strict`.
 *
 * A knowledge base that errors degrades the same way rather than throwing. An
 * exception here reaches the host as an MCP tool error, which it renders to the
 * user as trouble reaching its tools — and the model, told only that its tools
 * are broken, answers the product question from pre-training instead. A corpus
 * that cannot be reached grounds no answer, which is what the empty case already
 * says, so the outage is reported to the log and the turn gets `notFound`.
 */
async function searchWithin(query: string, options: SearchOptions) {
	const settled = wani.kb.search(query, kbOptions(options)).then(
		(results) => ({ results }),
		(error: unknown) => ({ error }),
	);
	if (!options.timeoutMs) {
		return passagesOf(await settled);
	}

	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<"expired">((resolve) => {
		timer = setTimeout(() => resolve("expired"), options.timeoutMs);
	});

	try {
		const first = await Promise.race([settled, expired]);
		if (first === "expired") {
			console.error(
				`search: knowledge base did not answer within ${options.timeoutMs}ms`,
			);
			return [];
		}
		return passagesOf(first);
	} finally {
		clearTimeout(timer);
	}
}

export function searchTool(options: SearchOptions = {}) {
	return {
		config: {
			name: "search",
			title: "Search knowledge base",
			description:
				"Search the knowledge base and return the passages that match a query. Use this for general questions about the product or service — what it covers, pricing, eligibility, policy details, and the like. Answer only from the passages it returns, and if it returns none, say the knowledge base doesn't cover the question instead of answering from general knowledge. Do not use it for anything specific to this user's own account or records.",
			inputSchema,
			outputSchema,
			// The hints have to match the handler, or a submission gets rejected over
			// the mismatch: this one reads a fixed corpus and writes nothing, and the
			// same query twice returns the same passages.
			annotations: {
				title: "Search knowledge base",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				"openai/toolInvocation/invoking":
					options.invoking ?? "Searching the knowledge base",
				"openai/toolInvocation/invoked":
					options.invoked ?? "Searched the knowledge base",
			},
		},
		handler: async ({ query }: { query: string }) => {
			const results = await searchWithin(query, options);

			if (results.length === 0) {
				// `notFound` replaces this text whole rather than being framed by
				// `preamble`: the preamble's job is to mark retrieved passages as
				// reference material, and an empty result has none to mark.
				const nothingFound = options.notFound ?? NOTHING_FOUND;
				return {
					structuredContent: { results: [], answerText: nothingFound },
					content: [{ type: "text" as const, text: nothingFound }],
				};
			}

			const cite = options.cite ?? ((p: Passage) => p.metadata?.url);
			const passages = results.map((r) => {
				const url = cite(r) || undefined;
				return {
					id: url ?? `${r.source}#${r.heading}`,
					title: r.heading,
					...(url && { url }),
					heading: r.heading,
					content: r.content,
					...(options.includeSources && { source: r.source }),
				};
			});

			// The preamble frames the passages, so it has to lead. Empty or unset, it
			// drops out and the shape is what it always was.
			const answerText = [
				options.preamble,
				passages
					.map(
						(p) =>
							`**${p.heading}**${p.source ? ` · ${p.source}` : ""}${p.url ? `\n${p.url}` : ""}\n${p.content}`,
					)
					.join("\n\n---\n\n"),
			]
				.filter(Boolean)
				.join("\n\n");

			return {
				structuredContent: { results: passages, answerText },
				content: [{ type: "text" as const, text: answerText }],
			};
		},
	};
}
