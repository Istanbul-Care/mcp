/**
 * No bulk writes while Google's core update rolls out (WEB #118).
 *
 * From the start of a core update until seven days after it ends, the API
 * refuses bulk writes (bulk updates of posts, pages and services, bulk
 * replace, relink) with 423 and says until when; GET /admin/core-update
 * tells whether the lock is on, from Google's own Search Status Dashboard.
 * translate_everything has no single bulk endpoint (it queues one job per
 * record), so it asks that endpoint itself before starting. Every one of
 * these tools takes `force` for a fix that cannot wait; single saves always
 * go through.
 */

import { z } from "zod";

import { get } from "../api/client.js";
import type { ProjectId } from "../config/projects.js";

export const forceParam = z
  .boolean()
  .optional()
  .describe(
    "Write even while a Google core update is rolling out. From an update's start until 7 days " +
      "after it ends, bulk writes are paused so a wave of changed pages does not muddy how the " +
      "update reads the site (WEB #118) — the tool then answers with the update's name and when " +
      "writes open again. Pass true only for a fix that cannot wait; otherwise change records " +
      "one by one or wait.",
  );

/** The path with ?force=true when the caller forces the write. */
export function forcedPath(path: string, force?: boolean): string {
  if (!force) return path;
  return `${path}${path.includes("?") ? "&" : "?"}force=true`;
}

export interface CoreUpdateStatus {
  locked: boolean;
  update?: string;
  began?: string;
  ended?: string | null;
  locked_until?: string | null;
  message?: string;
}

/**
 * Why a bulk write cannot start now, or null. An API without the endpoint
 * (not yet deployed) or an unreadable answer locks nothing: the API's own
 * 423 still guards the endpoints that have it.
 */
export async function coreUpdateLock(project: ProjectId): Promise<CoreUpdateStatus | null> {
  try {
    const res = await get<{ data?: CoreUpdateStatus }>(project, "/admin/core-update");
    return res?.data?.locked ? res.data : null;
  } catch {
    return null;
  }
}
