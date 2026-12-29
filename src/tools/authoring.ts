import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { del, get, post, put } from "../api/client.js";
import type { Envelope, PostDetail, SeoAuditData } from "../api/types.js";
import { getSession } from "../auth/session.js";
import { coerceSlug } from "../lib/slug.js";
import { reviewerParam, selfReviewProblem } from "../lib/review.js";
import { authorParam, isPanelAccount, NO_DEFAULT_AUTHOR_NOTE } from "../lib/author.js";
import { ok, fail, guard, projectParam } from "./helpers.js";

const BLOCKING_CHECKS = new Set([
  "focus_in_seo_title",
  "focus_in_meta_description",
  "focus_in_slug",
  "focus_used_in_content",
  "content_length",
  "has_internal_links",
  "images_have_alt",
]);

const translationFields = {
  title: z.string().min(1).max(255),
  slug: z
    .string()
    .min(1)
    .max(255)
    .describe("Lowercase ASCII, hyphens only — the leaf slug, without any /blog/ prefix."),
  excerpt: z.string().min(1),
  content: z.string().min(1).describe("Post body as HTML."),
  meta_title: z.string().max(255).optional(),
  meta_description: z.string().max(255).optional(),
  focus_keyword: z
    .string()
    .max(255)
    .optional()
    .describe(
      "One keyword, or several separated by '|'. The site splits on the pipe — a " +
        "comma-separated list is read as a single long keyword.",
    ),
  canonical_url: z.string().max(255).optional(),
  robots_index: z.boolean().default(true),
  robots_follow: z.boolean().default(true),
  related_description: z.string().max(500).optional(),
};

export function registerAuthoringTools(server: McpServer): void {
  server.registerTool(
    "create_post_draft",
    {
      title: "Create a blog post (draft)",
      description:
        "Creates a new blog post in ONE language as a draft. It never publishes — status is " +
        "always 'draft', so the post is invisible on the public site until publish_post is " +
        "called. Add other languages with add_translation or auto_translate. The slug " +
        "is the bare leaf (no /blog/ prefix); the site composes the routable path. Requires login.",
      inputSchema: {
        project: projectParam,
        language_id: z
          .number()
          .int()
          .describe("Language of this first translation. See list_languages."),
        ...translationFields,
        featured_image_id: z.number().int().optional(),
        banner_image_id: z.number().int().optional(),
        category_ids: z.array(z.number().int()).optional(),
        tag_ids: z.array(z.number().int()).optional(),
        author_id: authorParam
          .optional()
          .describe(
            "Public byline (the author shown on the site — separate from the record's " +
              "creator): the person who wrote the post. Left out, the logged-in account — " +
              "unless that is a panel account (admin, site_admin, a bot), which the site never " +
              "shows as author: then the post has no author. null: no author (the site names " +
              "the brand in the structured data). Pass a user id to credit someone else.",
          ),
        reviewer_id: reviewerParam
          .optional()
          .describe(
            "Who reviewed the post: a panel user OTHER than its author (with author_id left out, " +
              "the logged-in account is the author, so not you either). Leave it out (or null) " +
              "for a post nobody else checked — the site then shows no reviewer.",
          ),
        allow_comments: z.boolean().default(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, language_id, featured_image_id, banner_image_id, category_ids, tag_ids, author_id, reviewer_id, allow_comments, ...translation }) =>
      guard(async () => {

        // Left out: the logged-in person — never a panel account (WEB #153).
        const me = getSession(project)?.user;
        const noDefault = author_id === undefined && !!me && isPanelAccount(me);
        const resolvedAuthorId =
          author_id === undefined ? (noDefault ? undefined : me?.id) : (author_id ?? undefined);
        const selfReview = selfReviewProblem(resolvedAuthorId, reviewer_id);
        if (selfReview) return fail(selfReview);

        const { slug: cleanSlug, corrected: slugCorrected } = coerceSlug(translation.slug);
        translation.slug = cleanSlug;

        const response = await post<Envelope<PostDetail>>(project, "/admin/posts", {
          translation: { language_id, ...translation },
          featured_image_id,
          banner_image_id,
          category_ids,
          tag_ids,
          author_id: resolvedAuthorId,
          reviewer_id: reviewer_id ?? undefined,
          allow_comments,
          status: "draft",
        });

        const created = response.data;
        return ok({
          project,
          created: true,
          post_id: created.id,
          status: created.status,
          author_id: resolvedAuthorId ?? null,
          ...(noDefault ? { author_note: NO_DEFAULT_AUTHOR_NOTE } : {}),
          ...(slugCorrected ? { slug_corrected_to: cleanSlug } : {}),
          next_steps: [
            "Add other languages: add_translation or auto_translate",
            `Check quality: seo_audit_post({ project: "${project}", post_id: ${created.id} })`,
            `Go live once the audit passes: publish_post`,
          ],
        });
      }),
  );

  server.registerTool(
    "add_translation",
    {
      title: "Add a language to a post",
      description:
        "Adds one more language translation to an existing post. Use for hand-written " +
        "translations; for machine translation use auto_translate instead. Requires " +
        "login.",
      inputSchema: {
        project: projectParam,
        post_id: z.number().int(),
        language_id: z.number().int(),
        ...translationFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, post_id, language_id, ...translation }) =>
      guard(async () => {

        const { slug: cleanSlug, corrected } = coerceSlug(translation.slug);
        translation.slug = cleanSlug;

        await post(project, `/admin/posts/${post_id}/translations`, {
          language_id,
          ...translation,
        });
        return ok({
          project,
          post_id,
          language_id,
          added: true,
          ...(corrected ? { slug_corrected_to: cleanSlug } : {}),
        });
      }),
  );

  server.registerTool(
    "update_post_translation",
    {
      title: "Edit one translation of a post",
      description:
        "Updates the fields of a single existing translation. Only pass what changes — " +
        "omitted fields are left as-is. Does not change publish status. Requires login.",
      inputSchema: {
        project: projectParam,
        post_id: z.number().int(),
        language_id: z.number().int(),
        title: z.string().min(1).max(255).optional(),
        slug: z.string().min(1).max(255).optional(),
        excerpt: z.string().optional(),
        content: z.string().optional(),
        meta_title: z.string().max(255).optional(),
        meta_description: z.string().max(255).optional(),
        focus_keyword: z.string().max(255).optional(),
        canonical_url: z.string().max(255).optional(),
        robots_index: z.boolean().optional(),
        robots_follow: z.boolean().optional(),
        related_description: z.string().max(500).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, post_id, language_id, ...fields }) =>
      guard(async () => {

        let slugCorrected: string | undefined;
        if (fields.slug !== undefined) {
          const { slug: cleanSlug, corrected } = coerceSlug(fields.slug);
          fields.slug = cleanSlug;
          if (corrected) slugCorrected = cleanSlug;
        }

        await put(
          project,
          `/admin/posts/${post_id}/translations/${language_id}`,
          fields,
        );
        return ok({
          project,
          post_id,
          language_id,
          updated: true,
          ...(slugCorrected ? { slug_corrected_to: slugCorrected } : {}),
        });
      }),
  );

  server.registerTool(
    "set_post_metadata",
    {
      title: "Set a post's categories, tags, related posts or images",
      description:
        "Updates the post-level (not per-translation) fields: categories, tags, related " +
        "posts, images, author, reviewer. Arrays REPLACE the existing set — pass the full " +
        "list, or an empty array to clear. author_id: null removes the author (the site then " +
        "shows none); reviewer_id: null removes the reviewer; the reviewer is never the " +
        "author (refused, also when the new author is the current reviewer). Does not change " +
        "publish status. Requires login.",
      inputSchema: {
        project: projectParam,
        post_id: z.number().int(),
        category_ids: z.array(z.number().int()).optional(),
        tag_ids: z.array(z.number().int()).optional(),
        related_post_ids: z
          .array(z.number().int())
          .optional()
          .describe("Ordered; replaces the current related-post list."),
        featured_image_id: z.number().int().nullable().optional(),
        banner_image_id: z.number().int().nullable().optional(),
        author_id: authorParam.optional(),
        reviewer_id: reviewerParam.optional(),
        allow_comments: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, post_id, ...fields }) =>
      guard(async () => {
        const selfReview = selfReviewProblem(fields.author_id, fields.reviewer_id);
        if (selfReview) return fail(selfReview);

        await put(project, `/admin/posts/${post_id}`, fields);
        return ok({ project, post_id, updated: true });
      }),
  );

  server.registerTool(
    "publish_post",
    {
      title: "Publish (or schedule) a post — SEO-gated",
      description:
        "Takes a draft live. Before flipping status it runs the SEO audit and REFUSES if any " +
        "blocking check fails, so a thin or broken post cannot reach the public site. Pass " +
        "force:true to publish anyway (records why in the response). To schedule instead of " +
        "publishing now, pass scheduled_at as an ISO timestamp. A post without a physician's " +
        "recorded review may be published (WEB #139): the site then shows no reviewer; to " +
        "show \"Medically reviewed by\", record it with record_post_review. Requires login.",
      inputSchema: {
        project: projectParam,
        post_id: z.number().int(),
        scheduled_at: z
          .string()
          .optional()
          .describe("ISO 8601 timestamp to schedule for; omit to publish immediately."),
        force: z
          .boolean()
          .default(false)
          .describe("Bypass the SEO gate. Use only deliberately."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, post_id, scheduled_at, force }) =>
      guard(async () => {

        let auditSummary: unknown = "skipped (force=true)";
        if (!force) {
          const audit = await get<Envelope<SeoAuditData>>(
            project,
            `/admin/posts/${post_id}/seo-audit`,
          );
          const failing = audit.data.results
            .map((translation) => ({
              language: translation.language.code,
              blocking: translation.checks
                .filter((check) => !check.passed && BLOCKING_CHECKS.has(check.name))
                .map((check) => check.name),
            }))
            .filter((entry) => entry.blocking.length > 0);

          if (failing.length > 0) {
            return fail(
              JSON.stringify(
                {
                  project,
                  post_id,
                  published: false,
                  reason: "SEO audit has blocking failures — not published.",
                  failing,
                  hint:
                    "Fix these and retry, or call publish_post with force:true to override.",
                },
                null,
                2,
              ),
            );
          }
          auditSummary = "passed";
        }

        const status = scheduled_at ? "scheduled" : "published";
        await put(project, `/admin/posts/${post_id}`, { status, scheduled_at });

        return ok({
          project,
          post_id,
          published: !scheduled_at,
          scheduled: Boolean(scheduled_at),
          status,
          scheduled_at: scheduled_at ?? null,
          seo_gate: auditSummary,
          forced: force,
        });
      }),
  );

  server.registerTool(
    "record_post_review",
    {
      title: "Record a physician's review of a post",
      description:
        "Records that a physician reviewed the post (WEB #115): from then on the site " +
        "names them as the post's reviewer (the \"reviewed by\" line, reviewedBy and " +
        "lastReviewed = this date). Publishing does not wait for it (WEB #139): without one " +
        "the post shows no reviewer. The reviewer must be a panel user marked Physician and not the " +
        "post's author; reviewer_id left out uses the post's own reviewer. Record a review " +
        "only once the physician has actually reviewed the post. Requires login.",
      inputSchema: {
        project: projectParam,
        post_id: z.number().int(),
        reviewer_id: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("The physician who reviewed it; left out, the post's own reviewer."),
        reviewed_at: z
          .string()
          .optional()
          .describe("When they reviewed it (ISO 8601); left out, now. Not in the future."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, post_id, reviewer_id, reviewed_at }) =>
      guard(async () => {
        const body: Record<string, unknown> = {};
        if (reviewer_id !== undefined) body.reviewer_id = reviewer_id;
        if (reviewed_at !== undefined) body.reviewed_at = reviewed_at;
        const response = await post<Envelope<PostDetail>>(
          project,
          `/admin/posts/${post_id}/review`,
          body,
        );
        const saved = response.data;
        return ok({
          project,
          post_id,
          reviewer: saved.reviewer_name ?? null,
          reviewer_id: saved.reviewer_id ?? null,
          reviewed_at: saved.reviewed_at ?? null,
          status: saved.status,
          next:
            saved.status === "draft"
              ? "The post can now be published or scheduled: publish_post."
              : "The site shows the reviewer once the post's pages refresh.",
        });
      }),
  );

  server.registerTool(
    "clear_post_review",
    {
      title: "Take back a post's recorded review",
      description:
        "Removes a post's recorded review (WEB #115): the reviewer stays named, but the site " +
        "shows no reviewer, reviewedBy or lastReviewed for it until a review is recorded " +
        "again. A live post stays live. Requires login.",
      inputSchema: {
        project: projectParam,
        post_id: z.number().int(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, post_id }) =>
      guard(async () => {
        const response = await del<Envelope<PostDetail>>(
          project,
          `/admin/posts/${post_id}/review`,
        );
        return ok({
          project,
          post_id,
          reviewer_id: response.data.reviewer_id ?? null,
          reviewed_at: response.data.reviewed_at ?? null,
        });
      }),
  );

  server.registerTool(
    "unpublish_post",
    {
      title: "Return a post to draft",
      description:
        "Flips a published or scheduled post back to draft, removing it from the public " +
        "site without deleting it. The reversible counterpart to publish_post. Requires " +
        "login.",
      inputSchema: { project: projectParam, post_id: z.number().int() },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ project, post_id }) =>
      guard(async () => {

        await put(project, `/admin/posts/${post_id}`, { status: "draft" });
        return ok({ project, post_id, status: "draft", unpublished: true });
      }),
  );
}
