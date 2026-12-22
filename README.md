# Istanbul Care Content MCP

MCP server for the multi-brand content admin behind Istanbul Care and its sibling
clinics. Gives an agent typed access to the blog admin API, the SEO audit, and —
importantly — the only correct way to build an internal URL.

Covers the 9 brands in `src/config/projects.ts`, including IC, AHC
(`albanian-hair-klinik`) and Dental (`ic-dental-group`). A brand belongs here
only while the shared backend serves it: Capelli Port and Royal Hair Dominic
were both listed until their projects were cancelled, and a dead entry costs an
agent a full timeout rather than an error. Two live entries — `capelli-albanian`
and `emperial-hair-clinic` — have no domain yet, so their public-URL tools have
nothing to resolve against; the config says so next to each.

## Status

Auth, the read side, authoring, SEO and translation are all in. What a
sign-in may change is decided by that account's role in the admin panel — the
backend checks it on every call, and this server adds no second gate.

## Install

One line, wherever Claude runs:

```
claude mcp add ic-content -s user -- npx -y github:Istanbul-Care/mcp
```

That is the whole setup. No clone, no build step, no credentials in the
command — npx fetches the repo, builds it, and runs it.

For Claude Desktop, the same thing as a config entry:

```json
{
  "mcpServers": {
    "ic-content": { "command": "npx", "args": ["-y", "github:Istanbul-Care/mcp"] }
  }
}
```

Working on the server itself? Clone it and point at `dist/index.js` instead;
`npm install` builds on its own.

## Signing in

Ask Claude to sign you in. It calls `login`, which starts a sign-in page on
127.0.0.1 and hands back the URL; you open it, type your e-mail, password and
the one-time code from your inbox **into that page**, and close the tab.

Nothing you type there passes through the conversation, so no password or code
is ever written into a chat transcript.

**One sign-in covers every brand.** The tenants share a JWT secret and the
token carries your e-mail, which each tenant resolves against its own users
table — so after signing in once, `login` reports exactly which brands accepted
your account and which have no user with that address. Claude will tell you
plainly when you ask it to touch a brand you have no account on; that needs an
admin to add you, and no amount of retrying changes it.

The token is cached at `~/.ic-content-mcp/sessions.json` (0600, in a 0700
directory) so restarting does not cost you another code. When the account
needs no one-time code, the password you typed on the page is kept next to it
(also 0600) and the server signs itself back in when the 24-hour token
expires — so after the first sign-in there is no second one. `auth_status` shows
what is live, `logout` drops it. `login_with_password` still exists for
headless use, where there is no browser to open.

## Permissions

There is no permission layer in this server. What you can read and change is
exactly what your admin-panel role allows; the backend enforces that on every
request, and a refusal from it is reported as such.

Use your own account rather than a shared one. Every request the server makes
is recorded in the backend's `activity_logs` with the user id, the endpoint and
the request body; one shared login collapses that audit trail exactly where an
agent is doing the writing.

## Tools

| Tool | Auth | What it does |
|---|---|---|
| `list_projects` | – | Brands, API hosts, public URLs, default locale |
| `get_link_conventions` | – | Reserved link values, and which fields honour them |
| `get_vocabularies` | – | Every field where only a listed value renders |
| `list_languages` | – | Active languages + the ids translations key off |
| `search_content` | – | Published posts/services/pages by title and slug |
| `resolve_internal_link` | – | A slug/path/URL → its SEO-correct URL in one language |
| `localize_content_links` | – | Rewrites every internal anchor in an HTML block |
| `login` / `submit_otp` / `auth_status` / `logout` | – | Session handling |
| `list_post_categories` | ✓ | Categories with all translations, and each one's own sitemap (`sitemap_name`, `sitemap_page_id`) |
| `list_service_categories` | ✓ | Service categories with all translations and their parent — the ids for a page's services section |
| `list_tags` | ✓ | Tags with all translations |
| `list_posts` | ✓ | Posts including drafts and scheduled |
| `get_post` | ✓ | One post in full, all translations |
| `seo_audit_post` | ✓ | The backend's SEO checks, split into blocking vs advisory |
| `create_post_draft` / `update_post_translation` / `add_translation` / `set_post_metadata` | ✓ | Author a post (draft-first); `author_id: null` removes the author (the site then shows none), and a draft made while signed in with an admin account gets no author by default — the site never shows an admin account as author |
| `publish_post` / `unpublish_post` | ✓ | Go live (SEO-gated; the API also needs a physician's recorded review) / return to draft |
| `record_post_review` / `clear_post_review` | ✓ | Record that a physician (a user marked Physician, not the author) reviewed a post — the site names the reviewer only then, and the post can only then be published or scheduled / take the record back |
| `auto_translate` / `_status` / `_rollback` | ✓ | Machine-translate one post, service or page |
| `translation_coverage` | ✓ | What is untranslated, across all 34 surfaces |
| `translate_everything` / `_status` | ✓ | Brand-wide sweep, throttled |
| `translation_worklist` / `save_translations` | ✓ | The surfaces no backend endpoint translates |
| `create_post_category` / `add_category_translation` | ✓ | Create/translate a category |
| `update_post_category` / `update_service_category` | ✓ | Set or remove a category's icon — shown beside it where a header menu lists categories; `update_post_category` also gives a blog category its own sitemap (`sitemap_name`: its posts move to `<name>-sitemap.xml`; `sitemap_page_id`: the page listing them, which heads that sitemap) |
| `create_tag` / `add_tag_translation` | ✓ | Create/translate a tag |
| `list_post_faqs` / `add_post_faq` / `add_faq_translation` / `delete_faq` | ✓ | A post's FAQ block + FAQPage schema |
| `list_page_faqs` / `add_page_faq` / `update_faq` | ✓ | A page's FAQs (its `page_faq` block) the same way; an FAQ's `category_ids` (on add, or `update_faq`, which also moves its `sort_order`) are the tabs of the page FAQ style `split_faq` — two columns, the heading and a WhatsApp card left, the questions right under All + each category |
| `list_faq_categories` / `create_faq_category` / `update_faq_category` / `delete_faq_category` | ✓ | The brand's FAQ categories: a name (and slug, made from the name when left out) per language, an order and a parent; create takes every language at once, update changes the languages sent and adds new ones; deleting one leaves its FAQs in place |
| `list_seo_schemas` / `set_post_seo_schema` | ✓ | Structured data (JSON-LD) |
| `read_public_page` | – | A published page by slug path, with its real body HTML and full section payloads |
| `list_pages` / `get_page` | ✓ | Pages with translations / one page's structure and SEO fields |
| `create_page` / `update_page` | ✓ | Create a page (optionally with its `content` HTML + `page_content` block in one call) / compose its body; both also set the page's header design (`header_style`: classic, transparent, or mega — the transparent bar whose top items open a photo mega menu) and switch the page's sticky WhatsApp button (`sticky_whatsapp`: on/off + a link per language); `update_page` sets the services section's `style` (1: tall cards with category tabs, 2: categories side by side, 3: the v8 "Our treatments", 4: a grid of whole-card links with the service's price), `category_ids` (only those, in that order) and `service_ids` (these services, in this order, at most 24 — wins over the categories), the blog listing's `style` (1: two-column cards, 2: editorial list, 3: magazine with load more, 4: small cards, 5: the v8 list, 6: the latest posts only — picture cards with category, date and reading time, no paging — and a "See all articles" link to `see_all_url`), the reviews block's `style` (1: the turning deck with platform tabs, 2: the v8 design — white review cards on the brand's navy under a Google rating line with `read_all_url`, and up to four figures: the rating, `since_year`, `countries_text`, `follow_up_text`), and the social media block's `style` (1: the brand's embeds as they are, 2: the patient stories — round faces from the YouTube embeds beside a phone that plays the one picked, with the person's name, the video's title, a tag and a country chip, "Chat on WhatsApp" and "See all reviews" to `see_all_url`); each of these blocks is replaced whole, so send all its fields |
| `fold_page_cards` | ✓ | Move a page's prose cards into its `page_content` body, byte for byte (previews by default) |
| `set_page_content` | ✓ | Write a page's body HTML for one language + enable/position the `page_content` block |
| `get_card` / `get_page_cards` | ✓ | One card in full / a page's cards in render order, with their text and images |
| `get_component` | ✓ | One hero/slider/package/footer/form in full, with every child id |
| `update_hero` / `update_slider` / `update_process` / `update_price_compare` / `update_promotional_landing` / `update_before_after` | ✓ | Edit a component after it exists |
| `create_process` / `update_process` / `update_process_translation` / `create_process_step` / `update_process_step` | ✓ | A "how it works" block: `style` 1 (the recovery roadmap) or 2 (the v8 journey on the brand's navy: `eyebrow` over the title, a straight line of numbered steps, each a card with its photo); a step's photo (`image_id`) is the step's, the same in every language; inline steps on `create_process` carry their first-language text flat (`title`, `description`, `icon`) |
| `create_hero_feature` / `create_slide` / `create_slide_feature` / `create_process_step` / `create_price_compare_country` / `create_promo_feature` / `create_gallery_item` | ✓ | Add one child row (each with `update_*` and `delete_*`) |
| `create_before_after` / `update_before_after` / `create_gallery_item` / `update_gallery_item` | ✓ | A before/after gallery and its cases; `style` `style_5` shows each case from several angles with a category filter, using the case's `angle_id` (its own pair's angle), `views` (its other angles, each with a before and an after photo, each angle once per case), `category_ids` and `months_after`; `style_7` is the PRIMA \| DOPO compare slider (a line the visitor drags across each case's own pair, tabs from the before/after categories, technique · grafts · months after under it, "See all results" to `results_page_id`); on update `angle_id` / `months_after` null clears them, and `views` / `category_ids` replace the whole stored list |
| `list_before_after_angles` / `create_before_after_angle` / `update_before_after_angle` / `delete_before_after_angle` | ✓ | The brand's angles (Front, Left, Right, Top…), a name per language and an order — create them before the cases point at them; one in use is deleted only with `force` (the cases' views at it go, the media files stay) |
| `list_before_after_categories` / `create_before_after_category` / `update_before_after_category` / `delete_before_after_category` | ✓ | The brand's before/after categories (FUE, DHI, Afro, Women…) the style_5 gallery filters by, the same shape; `force` deletes one in use (its cases just leave it) |
| `create_package` / `update_package` | ✓ | A pricing package; `style` 1 (or unset: the original cards) or 2 (the v8 price table: the packages side by side, name, price, line and button lined up across all, then each one's offers, the recommended section highlighted) |
| `create_package_section` / `create_offer` | ✓ | Build a pricing table tier by tier (price and currency are per-language) |
| `list_links` / `create_link` / `update_link` / `delete_link` | ✓ | The reusable CTA buttons other blocks point at |
| `create_global_setting` / `update_global_setting` | ✓ | The brand's site-wide settings, and its Instagram / TikTok / YouTube embeds (`embed_media`, shown by a page's social media block; for the patient stories each carries `person_name` (full name), `title` (the line under it), `tag` (a chip, e.g. "Long FUE"), `country_code` (ISO alpha-2, the country chip), with `poster_id` as the face and the phone's cover; `duration_seconds` is kept but not shown). A save replaces the whole embed list, so send every item with all its fields (`get_component` global_setting first). When the popup opens (WEB #179): `popup_delay_home_seconds` (default 30) and `popup_delay_seconds` (default 15) are the wait on the home page and on every other page (0–600 s); after it the popup opens on the first of the page read to `popup_scroll_percent` (default 50, 0–100; 0 = right after the wait), the pointer leaving towards the tabs, or a form left unsent — never on time alone; `get_component` global_setting shows the three |
| `set_popup_features` | ✓ | The classic popup's fixed lines in one language, by place (`item_1`, `item_2`, `trust_line`, `cards_title`, `card_1`..`card_4`): a text replaces the site's own, `""` hides that line or card, `null` gives the site's own back, places left out stay. A language row added later starts with the site's own texts (WEB #163) |
| `create_header` / `update_header` / `delete_header` | ✓ | The nav shell the menu items hang off |
| `list_headers` / `add_header_item` / `update_header_item` / `delete_header_item` | ✓ | The menu: items, dropdown children, an icon (`icon_media_id`), a top-level link shown as a button (`button_style` filled / green / outline / icon — `icon` is a round button with only the icon, e.g. a `tel:` link; `button_show_on`); for the mega design (page `header_style` `mega`) a photo (`image_media_id`) and how the item shows in the open menu (`mega_display`: column / promo right under a top item, feature / tile / link inside a column) |
| `add_header_item_translation` / `update_header_item_translation` | ✓ | A menu item's label and link in one language, plus the mega menu texts (`description`, `highlight`, `cta_label`); on update what you leave out is kept, null or `""` clears a mega text |
| `update_footer_translation` | ✓ | The footer's own contact button in one language: its words and where it goes (`cta_button_url`; null or `""` removes it and the site shows no button; `#` is refused); `save_footer` takes the language's own `cta_button_url` too |
| `list_footers` / `create_footer` / `create_footer_translation` / `create_footer_section` / `create_footer_item` | ✓ | A footer, then its columns **per language**; a section's `group` is a link column (`top_section`) or the contact items (`bottom_section`), and the v8 footer also reads `licence`, `accreditation`, `about` (the text under the logo), `hours` (opening hours, with a clock), `cta` (a strip above the footer: title = text, first item with a url = button) and `map` (a map picture — the section's icon — opening the first item's url) |
| `update_multi_page_form` / `create_form_page` / `create_form_field` / `create_form_option` | ✓ | The consultation wizard's steps, inputs and choices (steps are per-language) |
| `create_contact_form` / `update_contact_form` | ✓ | A contact form's settings: `style` (1 the standard form, 2 the v8 two-step card) and `field_settings` — each field required, optional or hidden, and `photos` optional (up to 3 photos, front / top / back, for a free hair analysis) or hidden (the default) |
| `list_form_submissions` | ✓ | The leads ONE multi-step form (`multi_page_form_id`) or ONE contact form (`contact_form_id`) has collected, as the panel lists them, no filters — to check a form is wired up; a lead's photos show as their count and slots, never as links |
| `list_leads` | ✓ | A brand's leads from every form at once, no form id needed — `channel` contact_form (a page or hero form), popup, whatsapp_redirect, sticky_whatsapp, whatsapp_link, graft_calculator, chatbot, before_after_ai, multi_step — newest first; with `group_by` (up to three of day / week / month / hour / weekday, channel, form_source, form, kind, language, country, quality, attribution, traffic_type / _source, utm_*, referrer_host, service_category, zapier) it returns counts instead. Filters: `date_from` / `date_to` (Istanbul days) or `since` / `until`, `language`, `country`, `quality` (`real` counts as the daily report does; left out = every lead), `attribution`, `traffic_type`, `traffic_source`, `click_id`, `utm_*` / `referrer` / `page_url` (part of), `has_utm`, `has_photos`, `has_email`, `service_category`, `zapier`, `search`, form ids. List filters take several values, a leading `!` leaves one out, `none` = not recorded. Read only; contact details shown as in the panel, and your panel role decides which kinds you see (`not_permitted`) |
| `list_content_backups` / `list_backup_parts` / `backup_content` / `restore_content_backup` / `delete_content_backup` | ✓ | Backups of chosen parts of pages, services and blog posts, as many as needed in one backup (WEB #173/#229). `list_backup_parts` finds an item (`type` + `q`) and lists its parts (`type` + `id`): everything on it, its title, text, images, Google title and description, FAQ, each block and each built-in section. `backup_content` takes `items: [{type, id, sections}]`. A restore brings deleted parts (or a whole deleted item) back with the same ids and returns changed ones to how they were, never moves an address or touches forms, and first saves the current state as a backup (so it can be undone); restore and delete need `confirm: true` after asking the person twice. Open only to the account the brand's server names in `CONTENT_SNAPSHOTS_EMAIL` — others get 403 |
| `set_content_date` / `check_language_consistency` | ✓ | The "Updated" date of a page, service or post (WEB #203): it moves by itself only when a save changes a number or price, adds a paragraph, section or FAQ, adds or removes a link, or changes the meta title / description — in that language only, never for wording, spelling, translation, names, pictures or layout. `set_content_date` (`type`, `id`, `language` **or** `all_languages: true`, optional `date` YYYY-MM-DD / ISO; without `date` = updated now; never in the future) puts a wrongly moved date back or marks a real update; `get_page` / `get_service` / `get_post` show each language's `content_updated_at`. `check_language_consistency` (`type`, `id`, optional `reference_language`, `language`) lists per language the prices, graft counts, durations, percentages, years, figures, package names, doctors and guarantee mentions that are `missing` or `extra` against the reference, with where each was found (text, hero, card, package section, offer, FAQ) — read only, fixed patterns |
| `list_google_reviews` / `get_google_review` / `save_google_review_translation` / `retranslate_google_review` | ✓ | The Google reviews of the reviews block with each language's text and status (`auto`, `edited`, `pending`, `outdated`, `missing`) and what the site shows on that language's pages — every review in the page's language, never marked as translated; the backend translates new and changed reviews itself within minutes. Save a person's wording for one language (kept until the review's own text changes), or ask for a fresh machine translation (WEB #192) |
| `deactivate_*` / `restore_*` / `delete_*` (post, page, service) | ✓ | Reversible takedown, undo, and permanent removal |
| `list_redirects` / `create_redirect` / `update_redirect` / `delete_redirect` | ✓ | Old address → new address (`method` 301 by default, 302/303/307/308), written as a visitor sees them; or `method` `"410"` with no `target_url`: the address answers 410 Gone — for pages removed for good, e.g. a doctor who left the clinic (a target with 410 is refused; `update_redirect` with `method: "410"` drops the target). `list_redirects` filters by `method` (`"410"`: the gone addresses, `target_url` null) and `search` |
| `update_service` / `publish_service` / `unpublish_service` | ✓ | What posts already had, for services; `create_service` / `update_service` also set the card price (`price_from` in whole units, `price_currency` ISO 4217 — empty is EUR; on update null clears), which `get_service` / `list_services` show and the services section style 4 prints as "from 1,450 €"; and the service's own banner videos (`banner_video_id` wide for computers, `banner_video_mobile_id` upright — a Short — for phones; videos of the media library, null clears) |
| `bulk_update_posts` / `bulk_update_pages` / `bulk_update_services` | ✓ | Status and robots flags across a list of ids (posts: also author and reviewer — `author_id: null` / `reviewer_id: null` removes it; failed ids come back with the reason) |
| `relink_redirected_links` / `get_relink_job` | ✓ | Every stored link to an address that has a redirect → the address the redirect ends at (posts, pages, cards, FAQs, menus, footers, buttons, canonicals); dry run by default, as a job; reports the redirects left out (to a home page, another language, another site, a 410 Gone address) and the links to 410 Gone addresses, which are never rewritten (`gone_linked`, `gone_linked_examples`: remove them). A redirect saved with `create_redirect` / `update_redirect` relinks its own old address by itself |
| `bulk_search_content` / `bulk_replace_content` / `get_bulk_job` / `get_bulk_job_registry` | ✓ | Find or replace plain text across all of a brand's content (dry run by default; slugs never rewritten; a real replace refreshes what each changed record shows, as its panel save does — `refreshed` counts them by kind) |

`✓` needs login.

**Google core updates.** From the start of a Google core update until seven
days after it ends, bulk writes are paused: `bulk_update_posts` / `_pages` /
`_services`, a real (not dry) `bulk_replace_content` or
`relink_redirected_links`, and `translate_everything` answer with the update's
name and when writes open again (the API's 423, read from Google's Search
Status Dashboard). Single saves always go through. Each of these tools takes
`force: true` for a fix that cannot wait.

## Turning a page's cards into its rich-text body

Pages used to be composed as a stack of content cards — one card per section,
each holding a heading and a slab of HTML. The `cards_to_page_content` prompt
folds that stack into the page's single `page_content` block, one language at a
time:

```
/ic-content:cards_to_page_content  project=istanbul-care  page_id=249
```

The texts are MOVED, not rewritten: each card's `description` is already HTML
and passes through untouched, its `title` becomes an `<h2>`, and the cards keep
their render order. Widget cards (`whatsapp`, `media_slider`, `vertical_slider`,
`testimonial_gallery`, `word_cloud`) mean nothing outside their own rendering,
so they stay attached. Folded cards are detached from the page after you
confirm — never deleted, since they may be attached elsewhere. Pass
`keep_cards=yes` to write the body and leave the cards in place for comparison.

The assembly is done by `fold_page_cards`, in code rather than by the agent —
retyping thousands of characters of HTML is how wording quietly drifts. It
defaults to `dry_run`, so the first call always previews. The other tools are
usable on their own: `get_page_cards` reads a page's cards in render order with
their full text, `get_card` reads one card, and `set_page_content` writes a
page's body HTML for one language (re-sending the rest of the translation
unchanged) for the cases where you do want to hand-author it.

Once the source language is in, `auto_translate` fills the rest from it —
with `overwrite: true`, since the other languages already have a translation row
and would otherwise keep an empty body.

## Translating a brand into a language

The client-facing entry point is the `translate_brand` prompt — in Claude Code
that is a slash command:

```
/ic-content:translate_brand  project=istanbul-care  language=ar
```

Nothing about it is Arabic-specific; `language=el` next month is the same call.

Underneath it, a brand's content splits in two:

- **Posts, services and pages** have a backend endpoint that runs the
  translation server-side (DeepSeek), re-localises internal links, caps meta at
  SEO sizes and emits ASCII slugs. `translate_everything` queues those.
- **The other 31 surfaces** — taxonomy, FAQs, cards, heroes, sliders, packages,
  price comparisons, processes, promotional landings, before/afters (and their
  angle and category names), forms, menus, global settings, CTA link buttons,
  image alt text — have translation CRUD and nothing else. No endpoint translates them, so the agent
  holding the session is the translator: `translation_worklist` hands it the
  source strings, `save_translations` writes its rendering back. This is the
  idiomatic MCP split — the server is the hands, the model is the translator.
  (For an unattended, no-agent bulk pass, the right move is a backend
  auto-translate endpoint for these types, like posts/services/pages already
  have — not a second LLM inside the MCP.)

  Four of these don't go through a `/translations` endpoint at all: **CTA links**,
  **before/after-AI steps** and the **before/after angles and categories** carry
  their languages inside the row, written by PUTting the whole set back
  (`save_translations` re-sends the other languages so they aren't dropped). **Image alt text** is the one high-volume surface — the
  media library is far larger than the content, so translating it is best run as
  its own pass (`types: ["media"]`) rather than folded into a content sweep.

- **The footer is a third case.** It is a nested tree — CTA button, sections,
  items — so it is not a `SURFACES` row and `translation_worklist` never returns
  it. It has its own pair, `footer_worklist` / `save_footer`, which clones the
  section/item structure from the source language and applies your text against
  the same `source_section_id` / `source_item_id` keys. `translation_coverage`
  reports it as type `footer` so a sweep that ignores it is visible rather than
  silent: an untranslated footer shows on every page of the site, which makes it
  both the most conspicuous gap and the easiest one to leave behind.

- **The contact form's service dropdown is a fourth case.** Those options are
  not the `service_category` taxonomy — they hang off the contact form, one row
  per form and language, so nothing in `SURFACES` reaches them. Use
  `contact_form_options_worklist` / `save_contact_form_options`, translating only
  `name`: `code` is the value submitted with the lead and is identical in every
  language, so rewriting it breaks lead routing and Zapier mapping.
  `translation_coverage` reports it as type `contact_form_options`, because the
  public API returns an *empty list* rather than an error for a language with no
  rows — the form renders with a dropdown that has nothing in it, and a lead
  arrives with no service category attached.

`save_translations` deliberately does not accept everything. Slugs are derived
from the translated title the way the backend derives them, internal URLs are
re-pointed at the target language through the slug lookup, and non-prose columns
(prices, currencies, icons, image ids, phone numbers, social handles) are copied
off the source row. An agent that "translates" a phone number is a bug, so those
fields are never handed to it.

### Why the sweep is throttled

`POST /auto-translate` hands the work to FastAPI's in-process `BackgroundTasks`.
There is no Celery, no Redis, no queue — and no concurrency cap, with a 180s
DeepSeek timeout per call. A hundred simultaneous jobs would sit on the API
worker for the rest of the afternoon. So `translate_everything` keeps a small
number in flight (default 2) and each `translate_everything_status` poll starts
the next ones. **The sweep does not advance on its own** — stop polling and it
stalls with work still queued. Batch state lives in
`~/.ic-content-mcp/translate-batches.json` (override with `ICMCP_STATE_DIR`) so a
poll still works after the server restarts.

### Keeping the registry honest

`src/lib/translatable.ts` lists every place content carries a per-language row:
how to enumerate it, where to write it, and what each field is (prose, HTML,
slug, URL, or copy-verbatim). That registry is what makes "everywhere" mean
everywhere — and what goes stale the moment the backend grows a column.

```bash
npm run build && npm run check:translatable
```

diffs it against the live API's OpenAPI spec (`../ICFrontend/api.yml` by default;
pass another path as an argument) and fails on drift. Surfaces left out on
purpose are recorded in `UNCOVERED` with the reason, so "not covered" is a
decision rather than an oversight. Today that is one entry: the footer, which
is a nested tree and has its own `footer_worklist` / `save_footer` pair
instead. A single field a sweep leaves alone on purpose goes in its surface's
`untranslated` with the reason (today the global setting's `popup_features`,
set with `set_popup_features`).

## Conventions the server enforces

Some values an editor types are read by the site as instructions rather than
content, and nothing validates them — not the panel, not the API, not the
column. A near miss renders a 404, or a modal that never opens, with no error
anywhere. Two tools carry the rules:

- `get_link_conventions` — the reserved link values: `cta_url`, the
  `modal-dialog-` prefix (whose whole value doubles as the form's `form_code`),
  the rich-text lead anchors, and the WhatsApp hosts that gate a lead form.
  It also names the fields where these do **not** work: the header menu and
  the top footer sections render through a plain link, so the same string that
  opens a modal on a card button 404s in the navigation. A header button (a
  menu item with `button_style`) is the exception: it opens `consultation` and
  `modal-dialog-…` forms.
- `get_vocabularies` — every field where only a listed value renders: card and
  hero styles, page header designs, menu item types, header button styles and
  mega menu displays, link icons, media types, form field types. The
  write tools reject a value the site cannot use, such as a style the admin
  panel once offered but the site never rendered (`coverflow`).

Parsed text columns are checked too: a word-cloud card's JSON badges, the
pipe-separated focus keyword, ISO-4217 currencies, bare video ids for
`youtube.*` / `tiktok.*` media, and structured data carrying its own
`@context`.

Three structural conventions are documented in `get_writing_guide` because no
validator can catch them:

- **A footer's columns and a form's steps hang off a *translation*, not off the
  footer or the form.** Adding a column in English adds nothing to Italian.
- **A package tier's price and currency are translated fields.** A price set in
  one language is not the price shown in another.
- **A slider with no `style` guesses from its slides** — and in the mixed case
  it collects the timeline half by looking for slide type `image`, so real
  `timeline` slides vanish.

## Why `resolve_internal_link` exists

A blog post's public URL is **not** `/<slug>`. It is the brand's `{blog_slug}`
container template with the slug substituted, and a service's is its full
category chain — both differ per language, and both live in the database. Hand-built
URLs are how dead internal links get shipped.

```
resolve_internal_link({
  project: "istanbul-care",
  href: "https://istanbul-care.com/hair-transplant-turkey-cost-2026/",
  target_language: "de",
})
→ /de/blog/haartransplantation-in-der-turkei-kostet-2026-…/
```

Note what that example fixes: the input has no `/blog/` prefix at all. Such links
exist in production content today, and asking for them in their *own* language
still repairs them, because the resolver falls back to the lookup's `matched_slug`
rather than only handling cross-language cases.

## Verify

```bash
node scripts/smoke.mjs istanbul-care
```

Drives the built server over stdio as a real MCP client and exercises every
no-login tool against the live API.
