/**
 * Content backups (WEB #173 / #229) — chosen parts of pages, services and blog
 * posts saved under one name and put back with one restore.
 *
 * The backend opens these only to the account named in its settings
 * (CONTENT_SNAPSHOTS_EMAIL); anyone else gets 403, which these tools pass on
 * as is. The steps are the panel's: find a page / service / post, list its
 * parts, choose, repeat for others, save. A restore brings deleted parts back
 * and returns changed ones to how they were; it never moves an address or
 * touches forms (only where they sit), and first saves the current state as a
 * backup of its own, so it can be undone.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get, post, del } from "../api/client.js";
import { ok, fail, guard, projectParam } from "./helpers.js";

const BASE = "/admin/content-snapshots";

const ITEM_TYPES = ["page", "service", "post"] as const;

interface Envelope<T> {
  status?: string;
  message?: string;
  data: T;
}

export function registerContentBackupTools(server: McpServer): void {
  server.registerTool(
    "list_content_backups",
    {
      title: "List content backups",
      description:
        "The saved backups, newest first: name, which pages / services / blog posts and which " +
        "parts of them each holds, who saved it and when, when it was last restored. Open only " +
        "to the account the brand's server names; anyone else gets 403. Requires login.",
      inputSchema: {
        project: projectParam,
        include_auto: z
          .boolean()
          .optional()
          .describe("Also the copies saved automatically before a restore (default true)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, include_auto }) =>
      guard(async () => {
        const list = await get<Envelope<{ snapshots: unknown[]; total: number }>>(project, BASE, {
          include_auto: include_auto === false ? false : undefined,
        });
        return ok({ project, ...list.data });
      }),
  );

  server.registerTool(
    "list_backup_parts",
    {
      title: "What can be backed up",
      description:
        "Step before backup_content. With `id`: the parts of that page, service or blog post " +
        "that can be backed up, in the order it shows them — each with the part id to pass on " +
        '("all" = everything on it, "title", "content", "faq", "block:card:1205", ' +
        '"section:reviews_config", …), a name, and on how many other pages a shared block also ' +
        "sits (a restore changes it there too). Without `id`: search by `q` (title words, a " +
        "link or an id) to find the page, service or post. Open only to the account the " +
        "brand's server names. Requires login.",
      inputSchema: {
        project: projectParam,
        type: z.enum(ITEM_TYPES),
        id: z.number().int().positive().optional(),
        q: z.string().max(500).optional().describe("Title words, a link or an id; without `id`."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, type, id, q }) =>
      guard(async () => {
        const res = id
          ? await get<Envelope<object>>(project, `${BASE}/items/${type}/${id}/sections`)
          : await get<Envelope<object>>(project, `${BASE}/items`, { type, q: q || undefined });
        return ok({ project, ...res.data });
      }),
  );

  server.registerTool(
    "backup_content",
    {
      title: "Save a content backup",
      description:
        "Saves the chosen parts of one or more pages, services and blog posts as one backup, " +
        "put back together in one restore. Take the part ids from list_backup_parts. Ask the " +
        "person which parts they want, whether anything else goes into the same backup, and " +
        "what to call it. Nothing on the site changes. Every backup is independent; take as " +
        "many as needed. Open only to the account the brand's server names. Requires login.",
      inputSchema: {
        project: projectParam,
        label: z.string().min(1).max(255).describe("A name the person will recognise later."),
        items: z
          .array(
            z.object({
              type: z.enum(ITEM_TYPES),
              id: z.number().int().positive(),
              sections: z
                .array(z.string().min(1))
                .min(1)
                .max(200)
                .describe('Part ids from list_backup_parts; ["all"] = everything on it.'),
            }),
          )
          .min(1)
          .max(30),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, label, items }) =>
      guard(async () => {
        const res = await post<Envelope<unknown>>(project, BASE, { label, items });
        return ok({ project, saved: true, backup: res.data });
      }),
  );

  server.registerTool(
    "restore_content_backup",
    {
      title: "Restore a content backup",
      description:
        "Puts everything a backup holds back on the LIVE site, in every language: parts deleted " +
        "since come back in their old place, changed ones return to how they were, and a " +
        "deleted page, service or post comes back when the backup holds everything on it. What " +
        "the backup does not hold is left alone. Addresses, search settings, the published " +
        "status and forms are never changed. The current state is saved as a backup first (its " +
        "id comes back), so it can be undone; `notes` says what could not be put back. Ask the " +
        "person twice before calling (the panel does), then pass confirm=true. Open only to " +
        "the account the brand's server names. Requires login.",
      inputSchema: {
        project: projectParam,
        backup_id: z.number().int().positive(),
        confirm: z
          .boolean()
          .describe("Must be true: the person confirmed twice that the live site changes now."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ project, backup_id, confirm }) =>
      guard(async () => {
        if (confirm !== true) {
          return fail(
            "Not restored: ask the person twice whether the live site should go back to this " +
              "backup, then call again with confirm=true.",
          );
        }
        const res = await post<Envelope<unknown>>(project, `${BASE}/${backup_id}/restore`, {
          confirm: true,
        });
        return ok({ project, message: res.message, result: res.data });
      }),
  );

  server.registerTool(
    "delete_content_backup",
    {
      title: "Delete a content backup",
      description:
        "Deletes a saved copy. The site does not change, but the copy cannot be brought back. " +
        "Ask the person twice before calling, then pass confirm=true. Open only to the account " +
        "the brand's server names. Requires login.",
      inputSchema: {
        project: projectParam,
        backup_id: z.number().int().positive(),
        confirm: z.boolean().describe("Must be true: the person confirmed twice."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ project, backup_id, confirm }) =>
      guard(async () => {
        if (confirm !== true) {
          return fail("Not deleted: ask the person twice, then call again with confirm=true.");
        }
        await del(project, `${BASE}/${backup_id}`);
        return ok({ project, deleted: backup_id });
      }),
  );
}
