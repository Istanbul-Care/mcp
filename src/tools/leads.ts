/**
 * A brand's leads, every form at once (WEB #144).
 *
 * list_form_submissions reads one form's leads and needs that form's id; the
 * popup, hero, WhatsApp and calculator leads all sit in the brand's contact
 * form, told apart only by their source, so "how many popup leads last week,
 * per language?" could not be asked. list_leads reads the backend's
 * /admin/leads (rows) and /admin/leads/counts (counts): every channel, the
 * multi-step forms included, with the same filters for both.
 *
 * Read only. What a caller sees is their panel role's: contact-form leads
 * need what the panel's Form Submissions page needs, multi-step leads what
 * the multi-step list needs; a kind the role may not read is left out and
 * named in not_permitted.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get } from "../api/client.js";
import type { Envelope } from "../api/types.js";
import { ok, fail, guard, projectParam } from "./helpers.js";

export const LEAD_CHANNELS = [
  "contact_form",
  "popup",
  "whatsapp_redirect",
  "sticky_whatsapp",
  "whatsapp_link",
  "graft_calculator",
  "chatbot",
  "before_after_ai",
  "multi_step",
] as const;
export const LEAD_QUALITIES = ["real", "test", "spam", "duplicate", "unchecked"] as const;
export const LEAD_ATTRIBUTIONS = [
  "ads",
  "seo-organic",
  "seo-refferal",
  "seo-referral",
  "seo-llm",
  "seo-blog-service",
  "seo-all",
  "direct",
  "none",
] as const;
export const LEAD_TRAFFIC_TYPES = ["ads", "seo", "social", "referral", "email", "direct", "other", "none"] as const;
export const LEAD_TRAFFIC_SOURCES = ["google", "facebook", "other", "none"] as const;
export const LEAD_DIMENSIONS = [
  "day",
  "week",
  "month",
  "hour",
  "weekday",
  "channel",
  "form_source",
  "form",
  "kind",
  "language",
  "country",
  "quality",
  "attribution",
  "traffic_type",
  "traffic_source",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "referrer_host",
  "service_category",
  "zapier",
] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

const LIST_RULE =
  "One value or several (a list, or comma-joined) — any of them matches; a value starting with " +
  '"!" leaves that one out instead.';

function listOf(what: string) {
  return z
    .union([z.string(), z.array(z.string()).min(1)])
    .optional()
    .describe(`${what} ${LIST_RULE}`);
}

const formIds = (what: string) =>
  z
    .union([z.number().int().positive(), z.array(z.number().int().positive()).min(1)])
    .optional()
    .describe(what);

/** A list parameter as the API takes it: comma-joined, blanks dropped. */
export function joinList(value: string | string[] | number | number[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  const parts = (Array.isArray(value) ? value : String(value).split(","))
    .map((part) => String(part).trim())
    .filter(Boolean);
  return parts.length ? parts.join(",") : undefined;
}

/** A value outside a fixed set, as an error message; null when all are known. */
export function unknownValue(name: string, value: string | undefined, allowed: readonly string[]): string | null {
  if (!value) return null;
  for (const part of value.split(",")) {
    const bare = part.trim().replace(/^!/, "").trim().toLowerCase();
    if (bare && !allowed.includes(bare)) {
      return `${name}: '${bare}' is not one of ${allowed.join(", ")} (a leading ! leaves a value out).`;
    }
  }
  return null;
}

/** Leave out what says nothing, so a page of leads costs fewer tokens. */
export function compactLead(lead: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(lead)) {
    if (value === null || value === undefined || value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) continue;
    out[key] = value;
  }
  return out;
}

interface LeadListData {
  leads?: Array<Record<string, unknown>>;
  total?: number;
  page?: number;
  limit?: number;
  total_pages?: number;
  not_permitted?: string[];
}

interface LeadCountData {
  group_by?: string[];
  total?: number;
  groups?: Array<Record<string, unknown>>;
  truncated?: boolean;
  not_permitted?: string[];
}

function permissionNote(kinds: string[] | undefined): Record<string, unknown> {
  if (!kinds?.length) return {};
  return {
    not_permitted: kinds,
    note:
      `Your panel role may not read ${kinds.join(" / ")} leads, so they are left out. ` +
      "An admin decides that in the panel's roles.",
  };
}

export function registerLeadTools(server: McpServer): void {
  server.registerTool(
    "list_leads",
    {
      title: "Read and count a brand's leads",
      description:
        "A brand's leads from EVERY form at once — no form id needed: the form on a page or in a " +
        "hero (channel contact_form), the popup form (popup), the WhatsApp lead gate " +
        "(whatsapp_redirect: the form before WhatsApp opens, sticky_whatsapp: the corner button, " +
        "whatsapp_link: a WhatsApp link in a text or menu), the graft calculator, the chatbot, the " +
        "before/after AI and the multi-step forms (multi_step). Newest first, up to 100 a page. " +
        "With group_by it returns COUNTS instead of rows — e.g. \"how many popup leads last week per " +
        'language" is channel "popup", date_from / date_to, group_by ["language"]; "leads per day ' +
        'this month by channel" is group_by ["day", "channel"]. Filters combine (all must hold); ' +
        "days and weeks are Istanbul time, as in the daily lead report. Left out, quality takes " +
        'every lead, test and spam included: pass quality "real" to count as the report does. ' +
        "Rows carry the visitor's contact details as the panel's Form Submissions page does (your " +
        "panel role decides what you may read; nothing here bypasses it); keep them out of anything " +
        "shared. A lead's photos show only as their count and slots. Read only. Requires login. " +
        "For one form's leads as the panel lists them, list_form_submissions.",
      inputSchema: {
        project: projectParam,
        group_by: z
          .array(z.enum(LEAD_DIMENSIONS))
          .min(1)
          .max(3)
          .optional()
          .describe(
            "Counts instead of rows, split by up to three: day | week (the Monday it starts) | month | " +
              "hour | weekday (Istanbul time); channel; form_source (the first source, a page address " +
              "without its query); form; kind (contact / multi_step); language; country; quality " +
              "(real / test / spam / duplicate, as the report reads them); attribution; traffic_type; " +
              "traffic_source; utm_source; utm_medium; utm_campaign; referrer_host; service_category; " +
              "zapier. null in a group = not recorded. page, limit and sort are ignored.",
          ),
        date_from: z
          .string()
          .regex(DATE, "YYYY-MM-DD")
          .optional()
          .describe("From this day (YYYY-MM-DD, Istanbul time)."),
        date_to: z
          .string()
          .regex(DATE, "YYYY-MM-DD")
          .optional()
          .describe("Up to and including this day (YYYY-MM-DD, Istanbul time)."),
        since: z
          .string()
          .regex(MOMENT, "ISO 8601, e.g. 2026-12-01T09:00 or 2026-12-01T06:00:00Z")
          .optional()
          .describe("Created at or after this moment (ISO 8601; without an offset Istanbul time). For a time of day; whole days: date_from."),
        until: z
          .string()
          .regex(MOMENT, "ISO 8601, e.g. 2026-12-01T18:00")
          .optional()
          .describe("Created before this moment (ISO 8601; without an offset Istanbul time)."),
        channel: listOf(
          "What produced the lead: contact_form (the ordinary form on a page or in a hero) | popup | " +
            "whatsapp_redirect | sticky_whatsapp | whatsapp_link | graft_calculator | chatbot | " +
            'before_after_ai | multi_step. A visitor who came back through another form matches each. "!multi_step" = only the contact-form table.',
        ),
        language: listOf("Language the lead was sent in (en, de, it, pt-pt…)."),
        country: listOf('Visitor\'s country from the IP, ISO-2 (TR, DE, GB…); "none" = unknown.'),
        quality: listOf(
          "real (what the daily report counts: unchecked included, a same-day earlier duplicate not) | " +
            'test | spam | duplicate | unchecked. "!test" and "!spam" keep the unchecked ones.',
        ),
        attribution: listOf(
          "Where the lead came from, as visitor tracking decides it: ads | seo-organic | seo-refferal " +
            "(a link we placed) | seo-llm (an AI assistant) | seo-blog-service (landed straight on " +
            "content) | seo-all (any seo-*) | direct | none (from before tracking).",
        ),
        traffic_type: listOf(
          "ads | seo | social | referral | email | direct | other | none — read from click ids, UTM and the referrer.",
        ),
        traffic_source: listOf(
          "google (a Google ad click id came with it) | facebook (fbclid or a Meta cookie) | other | none.",
        ),
        click_id: z
          .enum(["gclid", "fbclid", "any", "none"])
          .optional()
          .describe(
            "gclid: a Google ad click (gclid / gbraid / wbraid) came with the lead; fbclid: Meta's click " +
              "id (known for the leads that went on to Zapier); any; none.",
          ),
        utm_source: z.string().optional().describe("Part of the lead's utm_source, case ignored."),
        utm_medium: z.string().optional().describe("Part of utm_medium, case ignored (cpc, backlink…)."),
        utm_campaign: z.string().optional().describe("Part of utm_campaign, case ignored."),
        has_utm: z.boolean().optional().describe("true: any UTM tag came with the lead; false: none did."),
        referrer: z
          .string()
          .optional()
          .describe("Part of the landing referrer — the site the visitor came from (google, chatgpt, instagram…)."),
        page_url: z
          .string()
          .optional()
          .describe(
            "Part of the lead's source, case ignored: for the ordinary form the address of the page it " +
              "was sent from (\"/de/\", \"hair-transplant\", \"/blog/\").",
          ),
        form_source: z
          .string()
          .optional()
          .describe("One exact source as stored (popup, whatsapp_redirect, a full page URL). Usually channel or page_url is what you want."),
        service_category: listOf('The service the visitor picked — its option code, exact; "none" = not picked.'),
        has_photos: z.boolean().optional().describe("true: the visitor added photos for the free hair analysis."),
        has_email: z.boolean().optional().describe("true: an e-mail was given; false: none."),
        zapier: z
          .enum(["sent", "not_sent"])
          .optional()
          .describe("sent: Zapier took it on to the CRM; not_sent: held back (test/spam), failed or not tried. Contact-form leads only."),
        search: z
          .string()
          .optional()
          .describe(
            "Name, phone (however typed: spaces, +, a leading 0 ignored), e-mail, service, message, a " +
              "multi-step answer, or the whole id the lead went to Zapier with.",
          ),
        contact_form_id: formIds("Only these contact forms' leads. Left out (with multi_page_form_id), every form's."),
        multi_page_form_id: formIds("Only these multi-step forms' leads."),
        sort: z.enum(["newest", "oldest"]).optional().describe("Rows only. Default newest."),
        limit: z.number().int().min(1).max(100).optional().describe("Rows per page (default 20, at most 100)."),
        page: z.number().int().min(1).optional().describe("Which page of rows (from 1)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) =>
      guard(async () => {
        const { project, group_by } = args;
        const query: Record<string, string | number | boolean | undefined> = {
          contact_form_id: joinList(args.contact_form_id),
          multi_page_form_id: joinList(args.multi_page_form_id),
          date_from: args.date_from,
          date_to: args.date_to,
          since: args.since,
          until: args.until,
          channel: joinList(args.channel),
          language: joinList(args.language),
          country: joinList(args.country),
          quality: joinList(args.quality),
          attribution: joinList(args.attribution),
          traffic_type: joinList(args.traffic_type),
          traffic_source: joinList(args.traffic_source),
          service_category: joinList(args.service_category),
          click_id: args.click_id,
          utm_source: args.utm_source,
          utm_medium: args.utm_medium,
          utm_campaign: args.utm_campaign,
          has_utm: args.has_utm,
          referrer: args.referrer,
          page_url: args.page_url,
          form_source: args.form_source,
          has_photos: args.has_photos,
          has_email: args.has_email,
          zapier: args.zapier,
          search: args.search,
        };
        const problem =
          unknownValue("channel", query.channel as string | undefined, LEAD_CHANNELS) ??
          unknownValue("quality", query.quality as string | undefined, LEAD_QUALITIES) ??
          unknownValue("attribution", query.attribution as string | undefined, LEAD_ATTRIBUTIONS) ??
          unknownValue("traffic_type", query.traffic_type as string | undefined, LEAD_TRAFFIC_TYPES) ??
          unknownValue("traffic_source", query.traffic_source as string | undefined, LEAD_TRAFFIC_SOURCES);
        if (problem) return fail(problem);
        if (args.date_from && args.date_to && args.date_from > args.date_to) {
          return fail(`date_from (${args.date_from}) is after date_to (${args.date_to}).`);
        }

        if (group_by?.length) {
          const response = await get<Envelope<LeadCountData>>(project, "/admin/leads/counts", {
            ...query,
            group_by: group_by.join(","),
          });
          const data = response.data ?? {};
          return ok({
            project,
            group_by: data.group_by ?? group_by,
            total: data.total ?? 0,
            groups: data.groups ?? [],
            ...(data.truncated ? { truncated: true, truncated_note: "Only the first 1000 groups; narrow the filters or group by less." } : {}),
            ...permissionNote(data.not_permitted),
          });
        }

        const response = await get<Envelope<LeadListData>>(project, "/admin/leads", {
          ...query,
          sort: args.sort,
          limit: args.limit ?? 20,
          page: args.page,
        });
        const data = response.data ?? {};
        return ok({
          project,
          total: data.total ?? 0,
          page: data.page ?? args.page ?? 1,
          limit: data.limit ?? args.limit ?? 20,
          total_pages: data.total_pages ?? 0,
          ...permissionNote(data.not_permitted),
          leads: (data.leads ?? []).map(compactLead),
        });
      }),
  );
}
