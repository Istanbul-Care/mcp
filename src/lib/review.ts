/**
 * A blog post's reviewer (WEB #200, #115).
 *
 * The reviewer is a second person who checked what the author wrote. The
 * author as their own reviewer is no review: the API refuses to save it, and
 * the site shows no reviewer for a post stored that way. A post nobody else
 * checked has no reviewer (null), and the site then shows none — no
 * "reviewed by" line and no reviewedBy in its structured data.
 */

import { z } from "zod";

export const reviewerParam = z
  .number()
  .int()
  .positive()
  .nullable()
  .describe(
    "Who reviewed the post: a panel user OTHER than its author — the API refuses the author " +
      "as their own reviewer. null removes the reviewer (a post nobody else checked: the site " +
      "then shows no reviewer and no reviewedBy); left out keeps it.",
  );

/** Why this author and reviewer cannot be saved together, or null. */
export function selfReviewProblem(
  authorId: number | null | undefined,
  reviewerId: number | null | undefined,
): string | null {
  if (reviewerId != null && reviewerId === authorId) {
    return (
      `The reviewer must be someone other than the author (user ${reviewerId} is both). ` +
      "Pass another user as reviewer_id, or reviewer_id: null for a post nobody else reviewed."
    );
  }
  return null;
}

/** What get_post says about a post whose author is named as its reviewer. */
export function reviewNote(
  authorId: number | null | undefined,
  reviewerId: number | null | undefined,
): string | undefined {
  if (reviewerId == null || reviewerId !== authorId) return undefined;
  return (
    "The author is also named as reviewer, which is no review: the site shows no reviewer " +
    "for this post. Fix it with set_post_metadata — reviewer_id another user, or null."
  );
}
