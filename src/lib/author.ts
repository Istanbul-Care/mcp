/**
 * A blog post's author (WEB #153).
 *
 * The author is the person who wrote the post. A post may have none: the site
 * then shows no author and names the brand in the post's structured data.
 * The panel's own accounts — the admin / site_admin users the team signs in
 * with, "System Administrator", the SEO bot — are never shown as an author,
 * whatever a post stores; drafting while signed in as one of them is how
 * Luneste's posts 1-4 came to say "System Administrator".
 */

import { z } from "zod";

export const authorParam = z
  .number()
  .int()
  .positive()
  .nullable()
  .describe(
    "Who wrote the post: a panel user who is a person (a doctor, the brand's content " +
      "account). null removes the author (the site then shows none and names the brand in " +
      "the structured data); left out keeps it. Admin accounts are never shown as author.",
  );

// As the API decides (ICBackend app/core/post_author.py).
const PANEL_ROLES = new Set(["admin", "site_admin"]);
const PANEL_NAMES = new Set([
  "system administrator",
  "administrator",
  "admin",
  "system",
  "site admin",
  "super admin",
  "superadmin",
  "root",
  "agency",
  "seo automation bot",
]);

/** A panel admin or service account, not a person who writes posts. */
export function isPanelAccount(user: { role?: string | null; full_name?: string | null }): boolean {
  if (PANEL_ROLES.has(user.role ?? "")) return true;
  const name = (user.full_name ?? "")
    .normalize("NFC")
    .replace(/[​-‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return !name || PANEL_NAMES.has(name) || /\bbot\b/.test(name);
}

/** What create_post_draft says when it left the author empty. */
export const NO_DEFAULT_AUTHOR_NOTE =
  "No author set: you are signed in with a panel account, which the site never shows as an " +
  "author. Set the person who wrote the post with set_post_metadata (author_id), or leave it " +
  "without one.";
