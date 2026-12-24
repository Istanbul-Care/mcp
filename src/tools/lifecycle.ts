/**
 * Taking content down, putting it back, and moving many rows at once.
 *
 * The panel has two different ways to remove something and they are not
 * interchangeable:
 *
 *   deactivate  — a soft delete. The row stays, its URL stops resolving
 *                 (the backend nulls every full_path so the page 404s before
 *                 the next recompute), and restore brings it back intact.
 *   delete      — permanent, with the translations and the relations.
 *
 * Anything an editor might want back is a deactivate. Delete is for content
 * that was never meant to exist. Either way the page cache is invalidated by
 * the backend, so nothing here needs a cache step afterwards.
 *
 * Taking a page down is also an SEO decision: a URL that used to rank should
 * get a redirect (create_redirect) rather than a bare 404, or a 410 when the
 * content is gone for good with nowhere to send it (a doctor who left:
 * create_redirect with method "410", WEB #204). A page that is only
 * temporarily wrong is better left up with robots_index off — which is what
 * the bulk tools at the bottom are for.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerWrite } from "./helpers.js";
import { reviewerParam, selfReviewProblem } from "../lib/review.js";
import { authorParam } from "../lib/author.js";
import { forceParam, forcedPath } from "../lib/core-update.js";
import {
  priceFromParam,
  priceCurrencyParam,
  bannerVideoParam,
  bannerVideoMobileParam,
} from "./services.js";

const languageId = z
  .number()
  .int()
  .describe("Numeric language id — call list_languages, not a language code.");

interface Kind {
  /** Singular, for tool names and the id parameter. */
  entity: string;
  /** URL segment. */
  collection: string;
  /** Human label. */
  label: string;
}

const KINDS: Kind[] = [
  { entity: "post", collection: "posts", label: "blog post" },
  { entity: "page", collection: "pages", label: "page" },
  { entity: "service", collection: "services", label: "service" },
];

export function registerLifecycleTools(server: McpServer): void {
  for (const { entity, collection, label } of KINDS) {
    const idParam = `${entity}_id`;

    registerWrite(server, {
      name: `deactivate_${entity}`,
      title: `Take a ${label} offline`,
      description:
        `Soft-deletes the ${label}: it disappears from the site and its URL stops resolving, ` +
        `but every translation is kept and restore_${entity} brings it back. This is what to ` +
        `use unless the content was a mistake. If the URL had traffic, add a redirect to ` +
        `wherever the content moved — or, if it is gone for good with nowhere to send it ` +
        `(e.g. a doctor who left), create_redirect with method "410" so the address answers ` +
        `410 Gone.`,
      params: { [idParam]: z.number().int() },
      method: "post",
      path: (a) => `/admin/${collection}/${a[idParam]}/deactivate`,
      destructive: true,
      echo: [idParam],
    });

    registerWrite(server, {
      name: `restore_${entity}`,
      title: `Put a ${label} back online`,
      description: `Undoes deactivate_${entity}: the ${label} and its URL come back.`,
      params: { [idParam]: z.number().int() },
      method: "post",
      path: (a) => `/admin/${collection}/${a[idParam]}/restore`,
      echo: [idParam],
    });

    registerWrite(server, {
      name: `delete_${entity}`,
      title: `Delete a ${label} permanently`,
      description:
        `Removes the ${label} and every translation of it for good. There is no undo — ` +
        `prefer deactivate_${entity} for anything that was once live.`,
      params: { [idParam]: z.number().int() },
      method: "delete",
      path: (a) => `/admin/${collection}/${a[idParam]}`,
      destructive: true,
      echo: [idParam],
    });
  }

  // ---- Services: the half posts already had ------------------------------
  registerWrite(server, {
    name: "update_service",
    title: "Update a service",
    description:
      "Edits a service's own fields: publication status, categories, images, the cards that " +
      "make up its body, its position, its author (author_id), its card price (price_from, price_currency) and its own " +
      "banner videos (banner_video_id wide for computers, banner_video_mobile_id upright for " +
      "phones) — for these one sent, even as null, changes it; one left out keeps it. Text is " +
      "per-language — use update_service_translation. Publishing is just status: 'published'.",
    params: {
      service_id: z.number().int(),
      status: z.enum(["draft", "published", "scheduled"]).optional(),
      scheduled_at: z
        .string()
        .optional()
        .describe("ISO timestamp. Required when status is 'scheduled'."),
      category_ids: z.array(z.number().int()).optional().describe("Replaces the whole set."),
      card_ids: z
        .array(z.number().int())
        .optional()
        .describe("Replaces the whole set, in this order."),
      featured_image_id: z.number().int().optional(),
      banner_image_id: z.number().int().optional(),
      banner_video_id: bannerVideoParam
        .nullable()
        .optional()
        .describe(`${bannerVideoParam.description} null removes it.`),
      banner_video_mobile_id: bannerVideoMobileParam
        .nullable()
        .optional()
        .describe(`${bannerVideoMobileParam.description} null removes it.`),
      allow_comments: z.boolean().optional(),
      sort_order: z.number().int().optional(),
      price_from: priceFromParam.nullable().optional().describe(
        `${priceFromParam.description} null removes it.`,
      ),
      price_currency: priceCurrencyParam
        .nullable()
        .optional()
        .describe("ISO 4217 code of price_from: 'EUR', 'GBP', 'USD'. null means EUR."),
      author_id: z
        .number()
        .int()
        .optional()
        .describe(
          "The panel user named as the treatment's author on its page and in its structured data (WEB #181) — " +
            "a real person (e.g. the doctor who wrote or owns the text), never a bot account. Admins only; left out keeps it.",
        ),
    },
    method: "put",
    path: (a) => `/admin/services/${a.service_id}`,
    body: (a) => ({
      status: a.status,
      scheduled_at: a.scheduled_at,
      category_ids: a.category_ids,
      card_ids: a.card_ids,
      featured_image_id: a.featured_image_id,
      banner_image_id: a.banner_image_id,
      banner_video_id: a.banner_video_id,
      banner_video_mobile_id: a.banner_video_mobile_id,
      allow_comments: a.allow_comments,
      sort_order: a.sort_order,
      price_from: a.price_from,
      price_currency: a.price_currency,
      author_id: a.author_id,
    }),
    checks: (a) =>
      a.status === "scheduled" && !a.scheduled_at
        ? "status 'scheduled' needs scheduled_at, or the service never goes live."
        : null,
    echo: ["service_id"],
  });

  registerWrite(server, {
    name: "publish_service",
    title: "Publish a service",
    description:
      "Flips a service to published. Run audit_service first — the same SEO checks that " +
      "gate a blog post apply here.",
    params: { service_id: z.number().int() },
    method: "put",
    path: (a) => `/admin/services/${a.service_id}`,
    body: () => ({ status: "published" }),
    echo: ["service_id"],
  });

  registerWrite(server, {
    name: "unpublish_service",
    title: "Unpublish a service",
    description:
      "Returns a service to draft. The row and its translations stay; the URL stops " +
      "resolving.",
    params: { service_id: z.number().int() },
    method: "put",
    path: (a) => `/admin/services/${a.service_id}`,
    body: () => ({ status: "draft" }),
    destructive: true,
    echo: ["service_id"],
  });

  // ---- Bulk edits ---------------------------------------------------------
  registerWrite(server, {
    name: "bulk_update_posts",
    title: "Change many blog posts at once",
    description:
      "Applies the same change to a list of posts — status, categories, author, reviewer, or " +
      "the robots flags. Anything per-language (title, excerpt, robots) needs language_id. " +
      "author_id: null removes the author and reviewer_id: null removes the reviewer from " +
      "every listed post (left out keeps them). A post whose author " +
      "would be its own reviewer is not changed. The response names the ids that failed and " +
      "why (failed_reasons), so check it rather than assuming all of them landed. Paused " +
      "while a Google core update rolls out (see force).",
    params: {
      post_ids: z.array(z.number().int()).min(1),
      status: z.enum(["draft", "published", "scheduled"]).optional(),
      scheduled_at: z.string().optional(),
      category_ids: z.array(z.number().int()).optional(),
      author_id: authorParam.optional(),
      reviewer_id: reviewerParam.optional(),
      robots_index: z.boolean().optional().describe("false = tell search engines not to index."),
      robots_follow: z.boolean().optional(),
      language_id: z
        .number()
        .int()
        .optional()
        .describe("Required with robots_index or robots_follow."),
      force: forceParam,
    },
    method: "put",
    path: (a) => forcedPath("/admin/posts/bulk-update", a.force),
    body: (a) => ({
      post_ids: a.post_ids,
      status: a.status,
      scheduled_at: a.scheduled_at,
      category_ids: a.category_ids,
      author_id: a.author_id,
      reviewer_id: a.reviewer_id,
      robots_index: a.robots_index,
      robots_follow: a.robots_follow,
      language_id: a.language_id,
    }),
    checks: (a) =>
      selfReviewProblem(a.author_id, a.reviewer_id) ??
      ((a.robots_index !== undefined || a.robots_follow !== undefined) &&
      a.language_id === undefined
        ? "The robots flags are per-language — pass language_id."
        : null),
    result: (r) => ({
      updated_count: r?.updated_count,
      failed_ids: r?.failed_ids ?? [],
      ...(r?.failed_reasons ? { failed_reasons: r.failed_reasons } : {}),
    }),
  });

  registerWrite(server, {
    name: "bulk_update_pages",
    title: "Change many pages' robots flags",
    description:
      "Sets robots_index / robots_follow on a list of pages, for one language. This is the " +
      "gentle way to take a page out of search without taking it off the site. Paused while " +
      "a Google core update rolls out (see force).",
    params: {
      page_ids: z.array(z.number().int()).min(1),
      robots_index: z.boolean().optional(),
      robots_follow: z.boolean().optional(),
      language_id: languageId,
      force: forceParam,
    },
    method: "put",
    path: (a) => forcedPath("/admin/pages/bulk-update", a.force),
    body: (a) => ({
      page_ids: a.page_ids,
      robots_index: a.robots_index,
      robots_follow: a.robots_follow,
      language_id: a.language_id,
    }),
  });

  registerWrite(server, {
    name: "bulk_update_services",
    title: "Change many services at once",
    description:
      "Applies a status change or the robots flags to a list of services. The robots flags " +
      "are per-language. Paused while a Google core update rolls out (see force).",
    params: {
      service_ids: z.array(z.number().int()).min(1),
      status: z.enum(["draft", "published", "scheduled"]).optional(),
      scheduled_at: z.string().optional(),
      robots_index: z.boolean().optional(),
      robots_follow: z.boolean().optional(),
      language_id: z
        .number()
        .int()
        .optional()
        .describe("Required with robots_index or robots_follow."),
      force: forceParam,
    },
    method: "put",
    path: (a) => forcedPath("/admin/services/bulk-update", a.force),
    body: (a) => ({
      service_ids: a.service_ids,
      status: a.status,
      scheduled_at: a.scheduled_at,
      robots_index: a.robots_index,
      robots_follow: a.robots_follow,
      language_id: a.language_id,
    }),
    checks: (a) =>
      (a.robots_index !== undefined || a.robots_follow !== undefined) &&
      a.language_id === undefined
        ? "The robots flags are per-language — pass language_id."
        : null,
  });
}
