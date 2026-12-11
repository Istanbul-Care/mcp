/**
 * Google reviews — the reviews the site shows in its reviews block (WEB #192).
 *
 * The site shows every review in the page's language, never saying it was
 * translated (Ali, 2026-12-11). The backend translates new and changed
 * reviews by itself within a few minutes (DeepSeek); these tools read the
 * reviews with every language's text, save a person's correction, and ask
 * for a fresh machine translation.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get, post, put } from "../api/client.js";
import { ok, fail, guard, projectParam } from "./helpers.js";

type TranslationStatus = "auto" | "edited" | "pending" | "outdated" | "missing";

interface ReviewTranslation {
  language_id: number;
  language_code: string;
  language_name: string;
  comment: string | null;
  status: TranslationStatus;
  updated_at: string | null;
}

interface Review {
  id: number;
  review_id: string;
  author_name: string;
  rating: number;
  comment: string;
  publish_time: string;
  profile_photo_url: string | null;
  relative_time_description: string | null;
  is_visible: boolean;
  created_at: string;
  updated_at: string;
  translations?: ReviewTranslation[];
}

interface ReviewEnvelope {
  status: string;
  data: Review;
}

interface ReviewListEnvelope {
  status: string;
  data: { reviews: Review[]; total: number; page: number; limit: number; total_pages: number };
}

export const STATUS_MEANING: Record<TranslationStatus, string> = {
  auto: "machine translation of the review as it reads now",
  edited: "a person's correction; kept until the review's own text changes or a re-translation is asked",
  pending: "a fresh machine translation is on its way (a minute or two); the site shows this text until then",
  outdated: "made from an earlier text of the review; redone shortly — the site shows the original meanwhile",
  missing: "not translated yet (a hidden review is translated once shown) — the site shows the original meanwhile",
};

const languageCode = z
  .string()
  .min(2)
  .max(10)
  .describe("A language code of the brand, e.g. fr, it, pt-pt (list_languages).");

const code = (value: string) => value.trim().toLowerCase();

/** A review as the agent reads it: the original and each language's text. */
export function shapeReview(review: Review, language?: string) {
  const wanted = language ? code(language) : undefined;
  const translations = (review.translations ?? [])
    .filter((t) => !wanted || t.language_code.toLowerCase() === wanted)
    .map((t) => ({
      language: t.language_code,
      status: t.status,
      text: t.comment,
      shown_on_site: t.status === "auto" || t.status === "edited" || t.status === "pending"
        ? t.comment
        : review.comment,
    }));
  const total = review.translations?.length ?? 0;
  const waiting = (review.translations ?? [])
    .filter((t) => !["auto", "edited", "pending"].includes(t.status))
    .map((t) => t.language_code);
  return {
    id: review.id,
    author_name: review.author_name,
    rating: review.rating,
    visible: review.is_visible,
    publish_time: review.publish_time,
    original: review.comment,
    languages: `${total - waiting.length}/${total}`,
    ...(waiting.length ? { waiting } : {}),
    translations,
  };
}

export function registerReviewTools(server: McpServer): void {
  server.registerTool(
    "list_google_reviews",
    {
      title: "List the Google reviews with their translations",
      description:
        "The brand's Google reviews (newest first) as the site uses them: the reviewer's original " +
        "words and, per active language, the text the site shows on that language's pages " +
        "(`shown_on_site`) and its status — auto (machine), edited (a person's correction), " +
        "pending (re-translating), outdated / missing (the site shows the original until the " +
        "backend translates it, within a few minutes for a visible review). The site never says a " +
        "review was translated. `language` narrows the translations to one language. Requires login.",
      inputSchema: {
        project: projectParam,
        language: languageCode.optional(),
        visible_only: z.boolean().optional().describe("Only the reviews the site shows."),
        search: z.string().optional().describe("Part of the author's name or the original text."),
        page: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, language, visible_only, search, page, limit }) =>
      guard(async () => {
        const response = await get<ReviewListEnvelope>(project, "/admin/google-reviews", {
          page: page ?? 1,
          limit: limit ?? 20,
          sort_by: "publish_time",
          sort_order: "desc",
          ...(visible_only ? { is_visible: true } : {}),
          ...(search ? { search } : {}),
        });
        const { reviews, total, total_pages } = response.data;
        return ok({
          project,
          total,
          page: response.data.page,
          total_pages,
          statuses: STATUS_MEANING,
          reviews: reviews.map((review) => shapeReview(review, language)),
        });
      }),
  );

  server.registerTool(
    "get_google_review",
    {
      title: "Read one Google review with its translations",
      description:
        "One review by its numeric id (from list_google_reviews): the original and every active " +
        "language's text and status. Requires login.",
      inputSchema: {
        project: projectParam,
        id: z.number().int().positive().describe("The review's numeric id."),
        language: languageCode.optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, id, language }) =>
      guard(async () => {
        const response = await get<ReviewEnvelope>(project, `/admin/google-reviews/${id}`);
        return ok({ project, statuses: STATUS_MEANING, review: shapeReview(response.data, language) });
      }),
  );

  server.registerTool(
    "save_google_review_translation",
    {
      title: "Correct a Google review's translation",
      description:
        "Saves a person's wording of the review in one language. The site shows it on that " +
        "language's pages, as the review itself (no 'translated' note), and the pages showing " +
        "reviews in that language refresh. It stays until the review's own text changes or " +
        "retranslate_google_review is asked for that language. Keep the reviewer's meaning, tone " +
        "and first person; add nothing. Requires login.",
      inputSchema: {
        project: projectParam,
        id: z.number().int().positive().describe("The review's numeric id."),
        language: languageCode,
        text: z.string().trim().min(1).describe("The review in that language."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, id, language, text }) =>
      guard(async () => {
        const body = text.trim();
        if (!body) return fail("The translation cannot be empty.");
        const lang = code(language);
        const response = await put<ReviewEnvelope>(
          project,
          `/admin/google-reviews/${id}/translations/${encodeURIComponent(lang)}`,
          { comment: body },
        );
        return ok({ project, saved: lang, review: shapeReview(response.data, lang) });
      }),
  );

  server.registerTool(
    "retranslate_google_review",
    {
      title: "Translate a Google review afresh",
      description:
        "Asks the backend for a new machine translation of the review in `languages` (all active " +
        "languages when left out). A correction there is replaced. It runs in the background " +
        "within a minute or two (status `pending` until then; the site keeps showing the current " +
        "text) — read it back with get_google_review. Requires login.",
      inputSchema: {
        project: projectParam,
        id: z.number().int().positive().describe("The review's numeric id."),
        languages: z.array(languageCode).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, id, languages }) =>
      guard(async () => {
        const codes = (languages ?? []).map(code);
        const response = await post<ReviewEnvelope>(
          project,
          `/admin/google-reviews/${id}/retranslate`,
          codes.length ? { language_codes: codes } : {},
        );
        return ok({ project, queued: codes.length ? codes : "all", review: shapeReview(response.data) });
      }),
  );
}
