/**
 * Content backups (WEB #173 / #229) — named copies of a page, or of one block
 * on a page, or of a set of them, that can be restored with one click.
 *
 * The backend opens these only to the account named in its settings
 * (CONTENT_SNAPSHOTS_EMAIL); anyone else gets 403, which these tools pass on
 * as is. A copy holds the page's settings and inline sections, its texts in
 * every language, which blocks sit on it in which order, and each block's own
 * rows. A restore never moves an address or changes search settings, never
 * touches forms (only where they sit), and first saves the current state as a
 * copy of its own, so it can be undone.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get, post, del } from "../api/client.js";
import { ok, fail, guard, projectParam } from "./helpers.js";

const BASE = "/admin/content-snapshots";

const BLOCK_KINDS = [
  "hero",
  "card",
  "process",
  "contact_form",
  "before_after",
  "slider",
  "package",
  "price_compare",
  "promotional_landing",
  "multi_page_form",
  "google_map_section",
] as const;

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
        "The saved copies (backups) of pages and blocks, newest first: name, whole page or " +
        "which block, who saved it and when, its blocks and languages, when it was last " +
        "restored. Filter by page_id. Pass page_blocks=true with a page_id to also get the " +
        "page's blocks (kind, id, name, order) — what can be backed up one by one. Open only to " +
        "the account the brand's server names; anyone else gets 403. Requires login.",
      inputSchema: {
        project: projectParam,
        page_id: z.number().int().positive().optional(),
        include_auto: z
          .boolean()
          .optional()
          .describe("Also the copies saved automatically before a restore (default true)."),
        page_blocks: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, page_id, include_auto, page_blocks }) =>
      guard(async () => {
        if (page_blocks && !page_id) return fail("page_blocks needs a page_id.");
        const query: Record<string, string | number | boolean | undefined> = {
          page_id,
          include_auto: include_auto === false ? false : undefined,
        };
        const list = await get<Envelope<{ snapshots: unknown[]; total: number }>>(
          project,
          BASE,
          query,
        );
        const out: Record<string, unknown> = { project, ...list.data };
        if (page_blocks && page_id) {
          const blocks = await get<Envelope<unknown>>(project, `${BASE}/pages/${page_id}/blocks`);
          out.page = blocks.data;
        }
        return ok(out);
      }),
  );

  server.registerTool(
    "backup_content",
    {
      title: "Save a content backup",
      description:
        "Saves a named copy of a whole page (omit block_kind/block_id) or of one block on it " +
        "(see list_content_backups with page_blocks=true for the blocks). For a section spread " +
        "over several pages pass `parts` instead of page_id: one backup of all of them, put " +
        "back together in one restore. Nothing on the site " +
        "changes. The panel asks twice before saving; ask the person to confirm before calling. " +
        "Open only to the account the brand's server names. Requires login.",
      inputSchema: {
        project: projectParam,
        page_id: z.number().int().positive().optional(),
        parts: z
          .array(
            z.object({
              page_id: z.number().int().positive(),
              block_kind: z.enum(BLOCK_KINDS).optional(),
              block_id: z.number().int().positive().optional(),
            }),
          )
          .min(1)
          .max(30)
          .optional()
          .describe("Several pages/blocks saved and restored together; instead of page_id."),
        label: z.string().min(1).max(255).describe("A name the person will recognise later."),
        block_kind: z.enum(BLOCK_KINDS).optional(),
        block_id: z.number().int().positive().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, page_id, parts, label, block_kind, block_id }) =>
      guard(async () => {
        if ((page_id === undefined) === (parts === undefined)) {
          return fail("Pass page_id for one page or block, or parts for several — not both.");
        }
        if (parts && (block_kind !== undefined || block_id !== undefined)) {
          return fail("With parts, give block_kind and block_id inside each part.");
        }
        const pieces = parts ?? [{ page_id, block_kind, block_id }];
        if (pieces.some((p) => (p.block_kind === undefined) !== (p.block_id === undefined))) {
          return fail("A block backup needs both block_kind and block_id; omit both for the whole page.");
        }
        const body: Record<string, unknown> = parts ? { parts, label } : { page_id, label };
        if (block_kind) {
          body.block_kind = block_kind;
          body.block_id = block_id;
        }
        const res = await post<Envelope<unknown>>(project, BASE, body);
        return ok({ project, saved: true, backup: res.data });
      }),
  );

  server.registerTool(
    "restore_content_backup",
    {
      title: "Restore a content backup",
      description:
        "Puts the page, the block or every part of a set back to a saved copy on the LIVE site: its texts in every " +
        "language and, for a whole page, its blocks and their order. Changes made since inside " +
        "it are undone; blocks put on the page later are taken off it (not deleted). Addresses, " +
        "search settings and forms are never changed. The current state is saved as a backup " +
        "first (its id comes back), so it can be undone. Ask the person twice before calling " +
        "(the panel does), then pass confirm=true. Open only to the account the brand's server " +
        "names. Requires login.",
      inputSchema: {
        project: projectParam,
        backup_id: z.number().int().positive(),
        confirm: z
          .boolean()
          .describe("Must be true: the person confirmed twice that the live page changes now."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ project, backup_id, confirm }) =>
      guard(async () => {
        if (confirm !== true) {
          return fail(
            "Not restored: ask the person twice whether the live page should go back to this " +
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
