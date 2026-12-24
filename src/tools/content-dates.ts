/**
 * The "Updated" date of pages, services and blog posts, and the facts their
 * languages must agree on (WEB #203).
 *
 * The site shows a URL's "Updated" date (also schema.org dateModified and the
 * sitemap's lastmod) per language. The backend moves it by itself only when a
 * save changes what counts — a number or price, a new paragraph or section, a
 * link added or removed, the meta title or description — in that language
 * only; wording, spelling, translation fixes, names, pictures and layout never
 * move it. `set_content_date` is the hand override: put back a date a save
 * moved wrongly, or mark a real update the rule did not see. On 2026-12-21 a
 * doctor's job title re-saved in 10 languages had dated IC's cost page and
 * ~30 package pages (WEB #180). Since 24.12 the date moves at most once a
 * week: a counted change saved within 7 days of its last move waits in
 * content_held_at and the backend moves the date when the week is over.
 *
 * `check_language_consistency` lists, per language, the prices, graft counts,
 * durations, package names, doctors and guarantee mentions that differ from
 * the reference language — read only, by fixed patterns (no AI).
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get, put } from "../api/client.js";
import { ok, fail, guard, projectParam, resolveLanguageIds } from "./helpers.js";

const ITEM_TYPES = ["page", "service", "post"] as const;
type ItemType = (typeof ITEM_TYPES)[number];

const PATH: Record<ItemType, string> = {
  page: "/admin/pages",
  service: "/admin/services",
  post: "/admin/posts",
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

interface Envelope<T> {
  status?: string;
  message?: string;
  data: T;
}

interface ContentDateData {
  type: ItemType;
  id: number;
  date: string;
  translations: Array<{
    language_id: number;
    language_code: string | null;
    content_updated_at: string | null;
    changed: boolean;
  }>;
}

/** A day alone is noon UTC, so it reads as that day in every time zone. */
export function toApiDate(value: string): string {
  return DAY.test(value) ? `${value}T12:00:00Z` : value;
}

export function registerContentDateTools(server: McpServer): void {
  server.registerTool(
    "set_content_date",
    {
      title: "Set the \"Updated\" date",
      description:
        "Sets the \"Updated\" date the site shows for a page, service or blog post in one " +
        "language (also its schema.org dateModified and sitemap lastmod). You rarely need " +
        "this: the date moves by itself when a save changes a number or price, adds a " +
        "paragraph, section or FAQ, adds or removes a link, or changes the meta title or " +
        "description — in that language only — and never for wording, spelling, translation " +
        "fixes, a name or job title, pictures or layout — and at most once a week: a change " +
        "saved within 7 days of the date's last move waits (get_* show it as content_held_at) " +
        "and the date moves by itself when that week is over (WEB #180). A date set here is " +
        "never held and drops a waiting change. Use it (1) to PUT BACK a date a save " +
        "moved wrongly: `date` = the day it showed before (get_page / get_service / get_post " +
        "show each language's content_updated_at); (2) to MARK AS UPDATED NOW a real update " +
        "the rule did not see: leave out `date`. Give `language` for one language, or " +
        "`all_languages: true` — only when the person asked for every language; never both. " +
        "The date can not be in the future. Ask the person before changing a live date. " +
        "Requires login.",
      inputSchema: {
        project: projectParam,
        type: z.enum(ITEM_TYPES).describe("page, service or post (blog post)."),
        id: z.number().int().positive().describe("The page / service / post id."),
        language: z
          .string()
          .min(2)
          .max(10)
          .optional()
          .describe("Language code (e.g. 'de') whose date to set. Leave out with all_languages."),
        all_languages: z
          .boolean()
          .optional()
          .describe("true: set the date of EVERY language of it. Only when asked for explicitly."),
        date: z
          .string()
          .optional()
          .describe(
            "The date to set: YYYY-MM-DD (shown as that day) or an ISO date-time. Leave out " +
              "to mark it as updated now.",
          ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ project, type, id, language, all_languages, date }) =>
      guard(async () => {
        if (!!language === !!all_languages) {
          return fail(
            "Give either `language` (one language) or `all_languages: true` (every language) — " +
              "exactly one of them.",
          );
        }
        if (date !== undefined && !DAY.test(date) && !DATE_TIME.test(date)) {
          return fail(`'${date}' is not a date: use YYYY-MM-DD or an ISO date-time.`);
        }
        const body: Record<string, unknown> = {};
        if (all_languages) body.all_languages = true;
        else {
          const ids = await resolveLanguageIds(project, [language as string]);
          body.language_id = ids.get((language as string).toLowerCase());
        }
        if (date !== undefined) body.date = toApiDate(date);
        const res = await put<Envelope<ContentDateData>>(
          project,
          `${PATH[type]}/${id}/content-date`,
          body,
        );
        return ok({
          project,
          message: res.message,
          type,
          id,
          translations: (res.data?.translations ?? []).map((t) => ({
            language: t.language_code ?? t.language_id,
            content_updated_at: t.content_updated_at,
            changed: t.changed,
          })),
        });
      }),
  );

  server.registerTool(
    "check_language_consistency",
    {
      title: "Check that every language states the same facts",
      description:
        "For one page, service or blog post (start with the home, cost and treatment pages), " +
        "compares every language with a reference language (the brand's default unless " +
        "`reference_language` is given) on the facts that must agree: prices with their " +
        "currency, graft counts, durations (\"4–12 mo\"), percentages, years and other figures, " +
        "package names, doctors' names and guarantee mentions — in its own text and in what is " +
        "shown on it (pages: heroes, cards, package sections and prices, offers, FAQs; " +
        "services: cards, FAQs; posts: FAQs). Per language: each fact `missing` (the reference " +
        "states it, this language does not) or `extra` (only this language states it), with " +
        "where it was found (\"card 12\", \"package section 30 price\", \"text\", \"FAQ 300\"), " +
        "and `untranslated_blocks` (blocks with no text in that language). Read only; fixed " +
        "patterns, so a figure written in words is not seen and a 'missing' fact may just be " +
        "phrased differently — check before editing. Requires login.",
      inputSchema: {
        project: projectParam,
        type: z.enum(ITEM_TYPES).describe("page, service or post (blog post)."),
        id: z.number().int().positive().describe("The page / service / post id."),
        reference_language: z
          .string()
          .min(2)
          .max(10)
          .optional()
          .describe("Language code to compare with (default: the brand's default language)."),
        language: z
          .string()
          .min(2)
          .max(10)
          .optional()
          .describe("Check only this language code."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, type, id, reference_language, language }) =>
      guard(async () => {
        const res = await get<Envelope<Record<string, unknown>>>(
          project,
          `${PATH[type]}/${id}/language-consistency`,
          { reference: reference_language, language },
        );
        return ok({ project, ...res.data });
      }),
  );
}
