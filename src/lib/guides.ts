import type { ProjectId } from "../config/projects.js";

export const WRITING_GUIDE = `# How to write a blog post with this server

This is the editorial playbook; the server's tools are the hands. Never build a
slug or an internal URL by hand — call generate_slug and resolve_internal_link.

## Workflow (in order)

1. Know the brand: call get_brand_guide({project}) for audience, tone, linking
   targets and compliance rules. Do not invent clinical facts, prices, or
   guarantees.
2. Sign in: login() returns a URL — give it to the person; they sign in on that page.
   What you may change is whatever their admin-panel role allows; the backend checks every call.
4. Research: search_content to avoid duplicates and find internal-link targets;
   list_post_categories / list_tags for ids (create_post_category / create_tag if
   missing); list_languages for language ids.
5. Draft in the brand's primary language, aimed at the quality bar below:
   - slug: generate_slug({text: title})
   - internal links: search_content -> resolve_internal_link({project, href,
     target_language}); put the returned URL in the <a href>. At least one.
   - external link: at least one reputable, non-competitor source.
   - images: every <img> needs meaningful alt text.
   - structure: exactly one <h1>, then <h2>/<h3> sections.
   - create_post_draft({project, language_id, title, slug, excerpt, content,
     focus_keyword, meta_title, meta_description, category_ids, tag_ids}).
     Always a draft; author byline defaults to the logged-in account, unless
     that is a panel (admin) account: then pass author_id, the person who
     wrote it — the site never shows an admin account as author.
6. Audit + fix: seo_audit_post until publish_ready:true; audit_post for slug +
   links; fix a slug with update_post_translation, links with fix_post_links
   (dry_run:true first, then dry_run:false).
7. Translate (optional): auto_translate -> poll auto_translate_status ->
   review; auto_translate_rollback undoes a run. To fill a language across the
   whole brand at once, use translate_everything instead.
8. Physician review (optional for going live, WEB #139): once a physician (a
   panel user marked Physician, not the author) has reviewed the post, record
   it: record_post_review. Only then does the site name the reviewer
   (reviewedBy, lastReviewed). Naming a reviewer alone is no review; a post
   without a recorded review is published like any other and shows none.
9. Publish: publish_post (re-runs the SEO gate; refuses if a blocking check
   fails). Pass scheduled_at to schedule. unpublish_post reverts to draft.

## Quality bar (the SEO audit's blocking checks)

- focus keyword in meta title (meta title <= 60 chars)
- focus keyword in meta description (meta description <= 160 chars)
- focus keyword in slug
- focus keyword used in body >= 2 times for a 300+ word post
- content length >= 800 words
- at least one internal link (via resolve_internal_link)
- every image has alt text
- exactly one H1; at least one H2/H3

Advisory (fix if easy, non-blocking): focus keyword in the first 150 characters;
at least one external link.

## Hard rules

- Never hand-build a slug or internal URL — use generate_slug /
  resolve_internal_link.
- Never publish without a clean seo_audit_post.
- One focus keyword per post; title, meta, slug and opening line must agree.
- No medical/dental guarantees, specific outcomes, graft/tooth counts, or prices
  unless the brand guide permits; never invent clinical facts.
- Write only in the brand's active languages (list_languages).

## Conventions nothing validates

These are the rules the database does not enforce and the panel does not
explain. Breaking one produces no error anywhere — the page simply renders
the wrong thing.

**Link values that are instructions, not URLs.** \`cta_url\`, \`consultation\`,
anything starting with \`modal-dialog-\`, and the rich-text anchors
\`#get-free-consultation\` / \`#dialog=get-free-consultation\`. Call
get_link_conventions before writing any button_url or menu URL. They work on
card, hero, CTA and footer-bottom links, and **do not work** in the header
menu or the top footer sections, where they 404 — except that a header button
(a menu item with \`button_style\`) opens \`consultation\` and \`modal-dialog-…\` forms.

**Fixed vocabularies.** Card type, hero/footer/slider/before-after/FAQ style,
page header design, menu item type, header button style, mega menu display,
link icon, media type, form field type. Call get_vocabularies;
the write tools reject a value the site cannot render.

**Position that carries meaning.**
- \`order\` is one sequence across *all* section types on a page, not per type.
- In the consultation wizard, the option with \`sort_order = 1\` means "woman"
  on the gender page and "No" on the had-a-transplant page, and the second one
  is what makes the wizard skip a step.
- Wizard page order is semantic: gender, hair loss, duration, had-transplant,
  when, then the contact fields. Inserting a page mislabels every stored answer.
- A medical-history option must read exactly \`yes\` to reveal its follow-up
  fields. Translating it to Evet/Ja/Oui hides them permanently.
- The form page titled exactly \`name\` supplies the lead's name.
- Only the first process and the first contact form on a page render.

**Structure that is per-language, not per-brand.** Two collections hang off a
*translation* rather than off the row everyone thinks owns them:
- A footer's **sections** belong to a footer translation. The Italian footer's
  columns are separate rows from the English ones, so adding a link column in
  English adds nothing to any other language.
- A multi-step form's **pages** belong to a form translation. A step added in
  one language leaves the others with a shorter form and no warning.
Read the parent with get_component first and use the translation id from it.

**Prices live on the translation.** A package tier's \`price\` and \`currency\`
are translated fields. Setting a price in English does not set it in Italian —
that language keeps whatever it had, or shows nothing.

**A slider needs its own style.** With no style set, the site guesses from the
slides, and in the mixed case it gathers the timeline half by looking for slide
type \`image\`. A styleless slider holding real \`timeline\` slides next to
\`showcase\` ones renders the showcase slides and silently drops the rest.

**A style_5 before/after needs its lists first.** Its cases are shown from
several angles with a category filter, and both are lists the brand keeps, a
name per language: create_before_after_angle (Front, Left, Right, Top…) and
create_before_after_category (FUE, DHI, Afro, Women…). Then give each case
(create_gallery_item / update_gallery_item) its own pair's \`angle_id\`, its
other angles as \`views\` (each angle once per case), its \`category_ids\` and
\`months_after\`. On update \`views\` and \`category_ids\` replace the whole stored
list. Deleting an angle in use needs \`force\` and takes the cases' views at it
away (the media files stay); a category in use, the same, and its cases just
leave it.

**Two-step children.** A process step is created with only a number and a
position; without a following step translation it renders blank. The same is
true of any child whose create call takes no \`translation\`.

**Deactivate, don't delete.** \`deactivate_*\` is reversible and keeps every
translation; \`delete_*\` is not. If the URL had traffic, pair the takedown with
create_redirect — a 301 to where the content moved, or, when it is gone for
good with nowhere to send it (a doctor who left the clinic), method "410" with
no target, so the address answers 410 Gone — and if the page is only
temporarily wrong, leave it up and turn robots_index off with the bulk tools
instead.

**Layout side effects.** Enabling page content, a blog layout, or adding a card
of type \`content\` removes the page's standalone contact form, because those
layouts render the form themselves.

**Formats inside text columns.** A \`word_cloud\` card's description must be a
JSON array of {title, description}. \`focus_keyword\` must hold exactly ONE
keyword: the SEO audit matches the whole stored string against the title, the
description, the slug and the opening of the body, so any comma- or
pipe-separated list fails all five checks forever. \`currency\` must be an ISO-4217 code or the price
renders with no symbol. For \`youtube.*\` and \`tiktok.*\` media the stored url
must be the bare video id.

**Two deliberate oddities — do not "correct" them.** The attribution value
\`seo-refferal\` is misspelled to match the backend, and \`graftCalculator\` is
the only camelCase key in an otherwise snake_case page payload.`;

export interface BrandGuide {
  name: string;
  primary_language: string;
  summary: string;
  audience: string;
  tone: string;
  topics: string;
  linking_targets: string[];
  never_say: string[];
  todos: string[];
}

export const BRAND_GUIDES: Partial<Record<ProjectId, BrandGuide>> = {
  "istanbul-care": {
    name: "Istanbul Care (IC)",
    primary_language: "en",
    summary:
      "Medical-tourism clinic in Istanbul, Turkey, best known for hair " +
      "transplantation (FUE, DHI, Sapphire FUE) with related aesthetic and dental " +
      "treatments. Serves international patients.",
    audience:
      "International prospective patients (Europe-heavy) researching hair loss and " +
      "hair-transplant options in Turkey; often early in the decision, comparing " +
      "techniques, cost and countries. Value reassurance and clear expectations.",
    tone:
      "Warm, reassuring, expert but plain-spoken. Second person. Short paragraphs. " +
      "Explain jargon (FUE, DHI, grafts) on first use. Confident without hype.",
    topics:
      "Hair-transplant techniques and comparisons; candidacy and planning; recovery " +
      "and aftercare; hair-loss causes; cost/country comparisons; before-and-after " +
      "expectations; women's, beard, eyebrow, afro transplants; dental/aesthetic " +
      "crossover when relevant.",
    linking_targets: [
      "The relevant hair-transplant service page (FUE/DHI/Sapphire/women/afro/beard/eyebrow) — find via search_content, link via resolve_internal_link",
      "Related published blog posts (search_content or the post's related_posts)",
      "A consultation / contact CTA near the end",
    ],
    never_say: [
      "Guarantees of specific results or exact graft counts — use ranges and 'depending on assessment'",
      "Prices in the blog body — direct to the service page or a consultation",
      "Comparative claims against named competitor clinics",
      "Personal medical instructions — always 'our medical team will assess…'",
    ],
    todos: [
      "Confirm additional service lines, accreditations, and team facts with the brand owner before citing them",
    ],
  },
  "albanian-hair-klinik": {
    name: "Albania Hair Clinic (AHC)",
    primary_language: "en",
    summary:
      "Hair-transplantation clinic based in ALBANIA (not Turkey) serving " +
      "international patients (FUE / DHI and related techniques).",
    audience:
      "International patients considering a hair transplant in Albania — often " +
      "cost-conscious, comparing destinations (Albania vs Turkey vs home country). " +
      "Want clear expectations on technique, cost drivers, travel and recovery.",
    tone:
      "Warm, approachable, trustworthy. Second person. Plain language; define terms " +
      "once. Emphasise the Albania destination without disparaging other countries " +
      "by name.",
    topics:
      "Hair-transplant techniques and candidacy; recovery/aftercare; hair-loss " +
      "causes; destination/travel considerations for Albania; before-and-after " +
      "expectations.",
    linking_targets: [
      "The relevant AHC hair-transplant service page (via search_content + resolve_internal_link)",
      "Related published AHC blog posts",
      "A consultation / contact CTA",
    ],
    never_say: [
      "Result or graft-count guarantees — use ranges and 'subject to assessment'",
      "Prices in the blog body — point to the service page / consultation",
      "Named-competitor comparisons",
      "Personal medical instructions",
    ],
    todos: [
      "Location is Albania — never reuse Istanbul Care's location, copy or facts",
      "Confirm services, accreditations and facility facts with the brand owner",
    ],
  },
  "ic-dental-group": {
    name: "IC Dental Group (Dental)",
    primary_language: "en",
    summary:
      "Dental-treatment clinic in the Istanbul Care family: implants, All-on-4 / " +
      "All-on-X, veneers and crowns for international patients. DENTAL only — no " +
      "hair-transplant topics.",
    audience:
      "International patients researching dental work abroad — implants, full-arch " +
      "restoration, smile makeovers, crowns/veneers. Weigh cost, materials " +
      "(zirconia, titanium), durability, treatment time and number of trips.",
    tone:
      "Reassuring, precise, professional. Second person. Define dental terms " +
      "(All-on-X, abutment, zirconia) on first use. Emphasise comfort, planning and " +
      "clear timelines.",
    topics:
      "Implant types and candidacy; All-on-4 / All-on-X full-arch restoration; " +
      "veneers and crowns; smile makeovers; aftercare and longevity; treatment-" +
      "abroad logistics; materials comparisons (non-competitor).",
    linking_targets: [
      "The relevant dental service page (implants, All-on-X, veneers, crowns…) via search_content + resolve_internal_link",
      "Related published dental blog posts",
      "A consultation / contact CTA",
    ],
    never_say: [
      "Guarantees of implant success rates, tooth counts, or 'permanent/forever' — use ranges and 'depending on clinical assessment'",
      "Prices in the blog body — direct to the service page / consultation",
      "Named-competitor comparisons",
      "Personal dental instructions — always 'our dental team will assess…'",
    ],
    todos: [
      "DENTAL brand — never carry over hair-transplant topics or copy",
      "Confirm exact service list, materials and accreditations with the brand owner",
    ],
  },
};
