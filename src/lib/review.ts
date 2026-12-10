/**
 * A blog post's reviewer and review (WEB #200, #115, #116).
 *
 * The reviewer is a physician, other than the author, who checked what the
 * author wrote. Naming them is not a review: the review is recorded
 * (record_post_review), and only then does the site show the reviewer, the
 * "reviewed by" line and reviewedBy / lastReviewed — and only then can the
 * post be published or scheduled. The author as their own reviewer is no
 * review: the API refuses to save it. A new reviewer starts unreviewed.
 */

import { z } from "zod";

export const reviewerParam = z
  .number()
  .int()
  .positive()
  .nullable()
  .describe(
    "Who reviews the post: a physician (panel user marked Physician) OTHER than its author — " +
      "the API refuses the author as their own reviewer. Naming a reviewer is not a review: " +
      "record theirs with record_post_review, which the site needs to show the reviewer and the " +
      "post needs to be published or scheduled. A different reviewer clears a recorded review. " +
      "null removes the reviewer; left out keeps it.",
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

/** What get_post says about a post's review: the author as reviewer, or a
 *  reviewer named without a recorded review. */
export function reviewNote(
  authorId: number | null | undefined,
  reviewerId: number | null | undefined,
  reviewedAt?: string | null,
  status?: string,
): string | undefined {
  if (reviewerId != null && reviewerId === authorId) {
    return (
      "The author is also named as reviewer, which is no review: the site shows no reviewer " +
      "for this post. Fix it with set_post_metadata — reviewer_id another user, or null."
    );
  }
  if (reviewedAt) return undefined;
  const live = status === "published" || status === "scheduled";
  if (reviewerId == null) {
    // A live post without a reviewer: nothing to fix, the site shows none.
    return live
      ? undefined
      : "No reviewer yet. A post is published or scheduled only after a physician's review " +
          "is recorded: record_post_review with the physician's reviewer_id.";
  }
  return (
    "The reviewer is named but their review is not recorded, so the site shows no reviewer" +
    (live ? "." : " and the post cannot be published or scheduled yet.") +
    " Once they have reviewed it: record_post_review."
  );
}
