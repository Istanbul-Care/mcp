import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get, post, put, del, request } from "../api/client.js";
import type { Envelope } from "../api/types.js";
import type { ProjectId } from "../config/projects.js";
import { coerceSlug, slugify } from "../lib/slug.js";
import { ok, fail, guard, projectParam, getActiveLanguages } from "./helpers.js";

interface CreatedFaq {
  id: number;
}

interface FaqListData {
  faqs: Array<{
    id: number;
    owner_type: string;
    owner_id: number | null;
    sort_order?: number;
    categories?: Array<{ id: number; name: string }>;
    translations: Array<{
      language: { code: string };
      question: string;
      answer: string;
    }>;
  }>;
  total: number;
}

interface FaqCategoryTranslation {
  language: { id: number; code: string };
  name: string;
  slug: string;
  description?: string | null;
}

interface FaqCategory {
  id: number;
  parent_id: number | null;
  order: number;
  translations: FaqCategoryTranslation[];
}

interface FaqCategoryListData {
  categories: FaqCategory[];
  total: number;
}

/**
 * A FAQ's categories (WEB #179): the brand's FAQ categories, which the page
 * FAQ block's split_faq style shows as tabs (All + each category of the
 * page's FAQs). The backend adds a category's parents with it.
 */
const faqCategoryIds = z
  .array(z.number().int().positive())
  .describe(
    "FAQ categories (ids from list_faq_categories) — the tabs of the page FAQ block's split_faq " +
      "style. A category's parent categories are added with it.",
  );

/** Who an FAQ belongs to: a post's FAQ block, or a page's page_faq block. */
const OWNERS = [
  {
    type: "post",
    idParam: "post_id",
    listTitle: "List a post's FAQs",
    listDescription: "The FAQs attached to a blog post, with every translation and their FAQ categories.",
    addTitle: "Add an FAQ to a post",
    addDescription:
      "Creates one question/answer bound to a blog post, in a single language. Call it once " +
      "per FAQ; add other languages with add_faq_translation. The FAQ feeds both the on-page " +
      "block and the post's FAQPage structured data.",
    owner: "The owning post.",
  },
  {
    type: "page",
    idParam: "page_id",
    listTitle: "List a page's FAQs",
    listDescription:
      "The FAQs of a page — what its page_faq block shows — with every translation and their " +
      "FAQ categories (the split_faq style's tabs).",
    addTitle: "Add an FAQ to a page",
    addDescription:
      "Creates one question/answer on a page, in a single language. Call it once per FAQ; add " +
      "other languages with add_faq_translation. The page's page_faq block shows it (switch the " +
      "block on with update_page) and it feeds the page's FAQPage structured data; with the " +
      "split_faq style its category_ids are the tabs.",
    owner: "The owning page.",
  },
] as const;

export function registerFaqTools(server: McpServer): void {
  for (const owner of OWNERS) {
    server.registerTool(
      `list_${owner.type}_faqs`,
      {
        title: owner.listTitle,
        description: `${owner.listDescription} Requires login.`,
        inputSchema: {
          project: projectParam,
          [owner.idParam]: z.number().int(),
          language_id: z.number().int().optional(),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async (args: Record<string, any>) =>
        guard(async () => {
          const project = args.project as ProjectId;
          const ownerId = args[owner.idParam] as number;
          const response = await get<Envelope<FaqListData>>(project, "/admin/faqs", {
            owner_type: owner.type,
            owner_id: ownerId,
            language_id: args.language_id,
            limit: 100,
          });
          return ok({
            project,
            [owner.idParam]: ownerId,
            total: response.data.total,
            faqs: response.data.faqs.map((faq) => ({
              id: faq.id,
              sort_order: faq.sort_order,
              categories: (faq.categories ?? []).map((c) => ({ id: c.id, name: c.name })),
              translations: faq.translations.map((translation) => ({
                language: translation.language.code,
                question: translation.question,
                answer: translation.answer,
              })),
            })),
          });
        }),
    );

    server.registerTool(
      `add_${owner.type}_faq`,
      {
        title: owner.addTitle,
        description: `${owner.addDescription} Requires login.`,
        inputSchema: {
          project: projectParam,
          [owner.idParam]: z.number().int().describe(owner.owner),
          language_id: z
            .number()
            .int()
            .optional()
            .describe("Language of this first translation; defaults to the brand's default."),
          question: z.string().min(1).max(500),
          answer: z.string().min(1),
          sort_order: z.number().int().min(0).default(0),
          category_ids: faqCategoryIds.optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      },
      async (args: Record<string, any>) =>
        guard(async () => {
          const { project, [owner.idParam]: ownerId, ...body } = args;
          const response = await post<Envelope<CreatedFaq>>(project, "/admin/faqs", {
            owner_type: owner.type,
            owner_id: ownerId,
            ...body,
          });
          return ok({ project, [owner.idParam]: ownerId, faq_id: response.data.id, created: true });
        }),
    );
  }

  server.registerTool(
    "update_faq",
    {
      title: "Update an FAQ's categories or position",
      description:
        "Changes one FAQ (a post's or a page's): its FAQ categories (category_ids REPLACES the " +
        "whole set, [] removes them all) and its sort_order. Only what you pass changes. The " +
        "question and answer are per language: use the translation tools (type 'faq'). " +
        "Requires login.",
      inputSchema: {
        project: projectParam,
        faq_id: z.number().int().describe("From list_post_faqs / list_page_faqs."),
        category_ids: faqCategoryIds.optional(),
        sort_order: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, faq_id, category_ids, sort_order }) =>
      guard(async () => {
        if (category_ids === undefined && sort_order === undefined) {
          return fail("Nothing to change: pass category_ids or sort_order.");
        }
        const response = await put<Envelope<FaqListData["faqs"][number]>>(
          project,
          `/admin/faqs/${faq_id}`,
          {
            ...(category_ids === undefined ? {} : { category_ids }),
            ...(sort_order === undefined ? {} : { sort_order }),
          },
        );
        return ok({
          project,
          faq_id,
          updated: true,
          categories: (response.data?.categories ?? []).map((c) => ({ id: c.id, name: c.name })),
        });
      }),
  );

  server.registerTool(
    "add_faq_translation",
    {
      title: "Translate an FAQ",
      description:
        "Adds a question/answer for another language to an existing FAQ. Requires login.",
      inputSchema: {
        project: projectParam,
        faq_id: z.number().int(),
        language_id: z.number().int(),
        question: z.string().min(1).max(500),
        answer: z.string().min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, faq_id, ...body }) =>
      guard(async () => {
        await post(project, `/admin/faqs/${faq_id}/translations`, body);
        return ok({ project, faq_id, language_id: body.language_id, added: true });
      }),
  );

  server.registerTool(
    "delete_faq",
    {
      title: "Delete an FAQ",
      description:
        "Removes an FAQ (all its languages) from its post or page. Requires login.",
      inputSchema: { project: projectParam, faq_id: z.number().int() },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ project, faq_id }) =>
      guard(async () => {
        await request(project, "DELETE", `/admin/faqs/${faq_id}`);
        return ok({ project, faq_id, deleted: true });
      }),
  );

  registerFaqCategoryTools(server);
}

/* ------------------------------------------------------------------ *
 * FAQ categories (WEB #179).
 *
 * The brand's FAQ categories: a name, slug and description per language, an
 * order and an optional parent. The page FAQ block's split_faq style shows
 * the categories of the page's FAQs as tabs. Each language is its own
 * translation row (POST /translations to add one, PUT to change it), and a
 * slug is unique across every FAQ category and language.
 * ------------------------------------------------------------------ */

const categoryName = z
  .string()
  .min(1)
  .max(255)
  .describe("The name in that language — the tab's label, e.g. 'Costs'.");

const categoryTranslationIn = (create: boolean) =>
  z.object({
    language_id: z.number().int().describe("list_languages."),
    name: create ? categoryName : categoryName.optional(),
    slug: z
      .string()
      .min(1)
      .max(255)
      .optional()
      .describe(
        "Lowercase ASCII, hyphens only. Left out: made from the name" +
          (create ? " (with the language code added when two languages would share it)" : "") +
          ". Unique across every FAQ category and language.",
      ),
    description: z.string().max(500).optional(),
  });

const categoryOrder = z.number().int().min(0).describe("Lower sorts first.");

/** The slug a translation gets when none is given: the name's, made unique within the call. */
function defaultSlug(name: string, code: string, used: Set<string>): string {
  const base = slugify(name) || `faq-category-${code}`;
  return used.has(base) ? `${base}-${code}` : base;
}

function summarise(category: FaqCategory) {
  return {
    id: category.id,
    parent_id: category.parent_id,
    order: category.order,
    translations: (category.translations ?? []).map((t) => ({
      language: t.language.code,
      language_id: t.language.id,
      name: t.name,
      slug: t.slug,
      description: t.description ?? null,
    })),
  };
}

async function languageCodes(project: ProjectId): Promise<Map<number, string>> {
  const languages = await getActiveLanguages(project, { fresh: true });
  return new Map(languages.map((language) => [language.id, language.code.toLowerCase()]));
}

function registerFaqCategoryTools(server: McpServer): void {
  server.registerTool(
    "list_faq_categories",
    {
      title: "List FAQ categories",
      description:
        "The brand's FAQ categories, each with its id, parent, order and every language's name " +
        "and slug — the ids for an FAQ's category_ids (add_page_faq / add_post_faq / update_faq), " +
        "which the page FAQ block's split_faq style shows as tabs. Requires login.",
      inputSchema: {
        project: projectParam,
        search: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(100),
        page: z.number().int().min(1).default(1),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, search, limit, page }) =>
      guard(async () => {
        const response = await get<Envelope<FaqCategoryListData>>(project, "/admin/faq-categories", {
          search,
          limit,
          page,
          sort_by: "id",
          sort_order: "asc",
        });
        const categories = [...(response.data.categories ?? [])].sort(
          (a, b) => a.order - b.order || a.id - b.id,
        );
        return ok({ project, total: response.data.total, categories: categories.map(summarise) });
      }),
  );

  server.registerTool(
    "create_faq_category",
    {
      title: "Create an FAQ category",
      description:
        "Adds one of the brand's FAQ categories with its name in each language you give (at least " +
        "one; the first is created with the category, the others are added to it). Only use it when " +
        "list_faq_categories shows the category does not exist. Put FAQs in it with category_ids " +
        "(add_page_faq / add_post_faq / update_faq). Requires login.",
      inputSchema: {
        project: projectParam,
        translations: z.array(categoryTranslationIn(true)).min(1).describe("A name per language."),
        parent_id: z.number().int().positive().optional().describe("Nest it under another FAQ category."),
        order: categoryOrder.optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, translations, parent_id, order }) =>
      guard(async () => {
        const codes = await languageCodes(project);
        const unknown = translations.filter((t) => !codes.has(t.language_id)).map((t) => t.language_id);
        if (unknown.length > 0) {
          return fail(`Not an active language id on '${project}': ${unknown.join(", ")}. See list_languages.`);
        }
        const languages = translations.map((t) => t.language_id);
        if (new Set(languages).size !== languages.length) {
          return fail("Each language once: two translations have the same language_id.");
        }

        const used = new Set<string>();
        const rows = translations.map((t) => {
          const slug = t.slug
            ? coerceSlug(t.slug).slug
            : defaultSlug(t.name as string, codes.get(t.language_id)!, used);
          used.add(slug);
          return { ...t, slug };
        });

        const first = rows[0]!;
        const rest = rows.slice(1);
        const created = await post<Envelope<FaqCategory>>(project, "/admin/faq-categories", {
          language_id: first.language_id,
          name: first.name,
          slug: first.slug,
          description: first.description,
          parent_id,
          order,
        });
        const categoryId = created.data.id;

        const failed: Array<{ language_id: number; error: string }> = [];
        for (const row of rest) {
          try {
            await post(project, `/admin/faq-categories/${categoryId}/translations`, {
              language_id: row.language_id,
              name: row.name,
              slug: row.slug,
              description: row.description,
            });
          } catch (error) {
            failed.push({
              language_id: row.language_id,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }

        return ok({
          project,
          created: true,
          category_id: categoryId,
          slugs: Object.fromEntries(rows.map((r) => [codes.get(r.language_id)!, r.slug])),
          ...(failed.length > 0
            ? {
                failed,
                note: "The category exists; add the failed languages with update_faq_category.",
              }
            : {}),
        });
      }),
  );

  server.registerTool(
    "update_faq_category",
    {
      title: "Update an FAQ category",
      description:
        "Renames, reorders or nests one of the brand's FAQ categories. A translation for a language " +
        "the category already has changes only the fields you send; one for a new language is " +
        "added (it needs a name). Languages not sent are kept. Requires login.",
      inputSchema: {
        project: projectParam,
        category_id: z.number().int().describe("From list_faq_categories."),
        parent_id: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Nest it under another FAQ category (this tool cannot take the parent away)."),
        order: categoryOrder.optional(),
        translations: z.array(categoryTranslationIn(false)).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, category_id, parent_id, order, translations }) =>
      guard(async () => {
        if (parent_id === undefined && order === undefined && !translations?.length) {
          return fail("Nothing to change: pass parent_id, order or translations.");
        }
        const base = `/admin/faq-categories/${category_id}`;
        const current = await get<Envelope<FaqCategory>>(project, base);
        const have = new Set((current.data.translations ?? []).map((t) => t.language.id));

        const added = (translations ?? []).filter((t) => !have.has(t.language_id));
        const nameless = added.filter((t) => !t.name).map((t) => t.language_id);
        if (nameless.length > 0) {
          return fail(
            `Language ${nameless.join(", ")} is new to this category, so it needs a name.`,
          );
        }

        if (parent_id !== undefined || order !== undefined) {
          await put(project, base, {
            ...(parent_id === undefined ? {} : { parent_id }),
            ...(order === undefined ? {} : { order }),
          });
        }

        const codes = added.length > 0 ? await languageCodes(project) : new Map<number, string>();
        const used = new Set((current.data.translations ?? []).map((t) => t.slug));
        const changed: number[] = [];
        const failed: Array<{ language_id: number; error: string }> = [];
        for (const t of translations ?? []) {
          try {
            if (have.has(t.language_id)) {
              await put(project, `${base}/translations/${t.language_id}`, {
                ...(t.name === undefined ? {} : { name: t.name }),
                ...(t.slug === undefined ? {} : { slug: coerceSlug(t.slug).slug }),
                ...(t.description === undefined ? {} : { description: t.description }),
              });
            } else {
              const code = codes.get(t.language_id) ?? String(t.language_id);
              const slug = t.slug ? coerceSlug(t.slug).slug : defaultSlug(t.name as string, code, used);
              used.add(slug);
              await post(project, `${base}/translations`, {
                language_id: t.language_id,
                name: t.name,
                slug,
                description: t.description,
              });
            }
            changed.push(t.language_id);
          } catch (error) {
            failed.push({
              language_id: t.language_id,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }

        return ok({
          project,
          category_id,
          updated: true,
          ...(translations?.length ? { languages_saved: changed } : {}),
          ...(failed.length > 0 ? { failed } : {}),
        });
      }),
  );

  server.registerTool(
    "delete_faq_category",
    {
      title: "Delete an FAQ category",
      description:
        "Removes one of the brand's FAQ categories with all its languages. The FAQs in it stay; " +
        "they just leave it (and its tab goes from split_faq). Requires login.",
      inputSchema: {
        project: projectParam,
        category_id: z.number().int().describe("From list_faq_categories."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ project, category_id }) =>
      guard(async () => {
        await del(project, `/admin/faq-categories/${category_id}`);
        return ok({ project, category_id, deleted: true });
      }),
  );
}
