/**
 * Media — the image/video library.
 *
 * The backend is fully upload-capable (`POST /admin/media` for files,
 * `/admin/media/external` for external URLs / videos), it just had no MCP
 * surface. These tools give the agent that surface: browse the library, upload a
 * local image, or reference an external video, then use the returned id as a
 * post's `featured_image_id` or an in-page image.
 *
 * Alt text: the upload takes the default-language `alt` directly. Alt in OTHER
 * languages is a translation surface — fill it with translation_worklist /
 * save_translations (type "media"), same as any other translatable row.
 */

import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { get, post, put, postForm, putForm } from "../api/client.js";
import type { Envelope } from "../api/types.js";
import { ok, fail, guard, projectParam } from "./helpers.js";

interface MediaItem {
  id: number;
  media_type: string;
  url?: string | null;
  thumbnail_url?: string | null;
  original_filename?: string | null;
  stored_filename?: string | null;
  width?: number | null;
  height?: number | null;
  size_bytes?: number | null;
}

interface MediaListResponse {
  status: string;
  data: MediaItem[];
  total: number;
  page: number;
  total_pages: number;
}

/** Guess a MIME type from the file extension for the multipart part. */
const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".pdf": "application/pdf",
};

function mimeFor(path: string): string {
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? "application/octet-stream";
}

function summarise(item: MediaItem): Record<string, unknown> {
  return {
    id: item.id,
    type: item.media_type,
    url: item.url,
    thumbnail_url: item.thumbnail_url,
    filename: item.original_filename,
    ...(item.stored_filename ? { stored_as: item.stored_filename } : {}),
    ...(item.width && item.height ? { dimensions: `${item.width}x${item.height}` } : {}),
    ...((item as { duration_seconds?: number | null }).duration_seconds
      ? { duration_seconds: (item as { duration_seconds?: number | null }).duration_seconds }
      : {}),
  };
}

export function registerMediaTools(server: McpServer): void {
  server.registerTool(
    "list_media",
    {
      title: "Browse the media library",
      description:
        "Lists images and videos in a brand's media library, so an existing asset can be " +
        "reused (as a post's featured image or an in-page image) instead of re-uploading. " +
        "Search by filename/alt. Requires login.",
      inputSchema: {
        project: projectParam,
        search: z.string().optional().describe("Matches filename or alt text."),
        media_type: z.enum(["image", "video"]).optional(),
        limit: z.number().int().min(1).max(100).default(20),
        page: z.number().int().min(1).default(1),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ project, ...query }) =>
      guard(async () => {
        const response = await get<MediaListResponse>(project, "/admin/media", query);
        // Media list puts the rows in `data` and pagination beside it.
        const items = Array.isArray(response.data) ? response.data : [];
        return ok({
          project,
          total: response.total,
          page: response.page,
          total_pages: response.total_pages,
          media: items.map(summarise),
        });
      }),
  );

  server.registerTool(
    "upload_media",
    {
      title: "Upload an image or a video to the media library",
      description:
        "Uploads a local image or video file into a brand's media library and returns its id. " +
        "An image becomes e.g. a post's featured_image_id or an in-page image (converted to " +
        "WebP by default). A video needs a cover picture, as in the panel: pass " +
        "thumbnail_path — the site shows it until the visitor presses play (e.g. on a " +
        "promotional landing). Provide alt text in the brand's default language here; other " +
        "languages are filled later via the translation tools (type 'media'). Requires login.",
      inputSchema: {
        project: projectParam,
        file_path: z
          .string()
          .describe("Absolute path to the image or video file on this machine."),
        thumbnail_path: z
          .string()
          .optional()
          .describe(
            "Absolute path to the cover image for a video (required for videos, ignored for images).",
          ),
        alt: z
          .string()
          .optional()
          .describe("Alt text in the brand's default language. Strongly recommended for SEO."),
        name: z.string().optional().describe("Display name; defaults to the filename."),
        convert_to_webp: z.boolean().default(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, file_path, thumbnail_path, alt, name, convert_to_webp }) =>
      guard(async () => {

        const mime = mimeFor(file_path);
        const isVideo = mime.startsWith("video/");
        if (isVideo && !thumbnail_path) {
          return fail(
            "A video needs a cover picture: pass thumbnail_path (an image file). The site " +
              "shows it until the visitor presses play.",
          );
        }

        const files: Array<[string, string, string]> = [["file", file_path, mime]];
        if (isVideo && thumbnail_path) {
          files.push(["thumbnail_file", thumbnail_path, mimeFor(thumbnail_path)]);
        }
        const form = new FormData();
        for (const [field, path, type] of files) {
          let bytes: Buffer;
          try {
            bytes = readFileSync(path);
          } catch (error) {
            return fail(
              `Cannot read '${path}': ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          form.append(field, new Blob([bytes], { type }), basename(path));
        }
        const filename = basename(file_path);
        if (alt) form.append("alt", alt);
        form.append("name", name ?? filename);
        if (!isVideo) form.append("convert_to_webp", String(convert_to_webp));

        const response = await postForm<Envelope<MediaItem>>(project, "/admin/media", form);
        return ok({
          project,
          uploaded: true,
          ...summarise(response.data),
          ...(alt ? {} : { note: "No alt text set — add one for SEO/accessibility." }),
        });
      }),
  );

  server.registerTool(
    "set_media_thumbnail",
    {
      title: "Set or replace a media item's thumbnail",
      description:
        "Sets or replaces the cover picture of a media item — a video file, or a YouTube / " +
        "TikTok media added with add_external_media. The site shows it until the visitor " +
        "presses play, e.g. as a promotional landing's video cover. Every replacement gets a " +
        "new address, so the site shows the new picture at once, and the pages that show " +
        "the media are refreshed. list_media shows each item's current thumbnail_url. " +
        "Requires login.",
      inputSchema: {
        project: projectParam,
        media_id: z.number().int().describe("The media item (from list_media or upload_media)."),
        file_path: z.string().describe("Absolute path to the cover image on this machine."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, media_id, file_path }) =>
      guard(async () => {
        let bytes: Buffer;
        try {
          bytes = readFileSync(file_path);
        } catch (error) {
          return fail(
            `Cannot read '${file_path}': ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const form = new FormData();
        form.append("thumbnail_file", new Blob([bytes], { type: mimeFor(file_path) }), basename(file_path));
        const response = await putForm<Envelope<MediaItem>>(
          project,
          `/admin/media/${media_id}/thumbnail`,
          form,
        );
        return ok({ project, thumbnail_set: true, ...summarise(response.data) });
      }),
  );

  server.registerTool(
    "add_external_media",
    {
      title: "Reference an external video or image URL",
      description:
        "Registers an external URL (e.g. a YouTube video, or an image already hosted " +
        "elsewhere) as a media item without downloading it. Returns the media id. For " +
        "uploading a local image file, use upload_media instead. Requires login.",
      inputSchema: {
        project: projectParam,
        external_url: z.string().url().describe("The external URL, e.g. a YouTube link."),
        media_type: z
          .enum(["video", "image"])
          .default("video")
          .describe(
            "For a youtube.* or tiktok.* media the site stores the BARE video id, not the " +
              "watch URL — it interpolates the value into the embed path.",
          ),
        alt: z.string().optional().describe("Alt text / description in the default language."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ project, external_url, media_type, alt }) =>
      guard(async () => {

        const form = new FormData();
        // The endpoint takes a JSON blob under the `request` multipart field.
        form.append("request", JSON.stringify({ external_url, media_type, alt: alt ?? null }));

        const response = await postForm<Envelope<MediaItem>>(
          project,
          "/admin/media/external",
          form,
        );
        return ok({ project, added: true, ...summarise(response.data) });
      }),
  );

  server.registerTool(
    "set_media_duration",
    {
      title: "Set a video's length",
      description:
        "Sets the length of a video in the media library (an uploaded file or a YouTube / " +
        "TikTok media). The site shows it on the video library's cards, a video page's line " +
        "and its VideoObject data. YouTube does not hand the length over, so set it from the " +
        "video's own page. Requires login.",
      inputSchema: {
        project: projectParam,
        media_id: z.number().int().describe("The video (from list_media or add_external_media)."),
        duration_seconds: z.number().int().positive().max(86400).describe("e.g. 260 for 4:20."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ project, media_id, duration_seconds }) =>
      guard(async () => {
        const response = await put<Envelope<MediaItem>>(project, `/admin/media/${media_id}`, {
          duration_seconds,
        });
        return ok({ project, updated: true, ...summarise(response.data) });
      }),
  );

  server.registerTool(
    "rename_media",
    {
      title: "Give a stored file a new name",
      description:
        "Renames an uploaded file (image, video, PDF) — its name is part of its address, " +
        "e.g. /media/ic/images/2026/12/<name>.webp. Write it in the brand's main language " +
        "as a short description (e.g. 'fue-hair-transplant-result'); it is lower-cased, spaces " +
        "become hyphens and the extension is kept. One file serves every language, so the " +
        "name cannot differ per language — per-language words belong in the alt text " +
        "(translation_worklist / save_translations, type 'media'). The old address keeps " +
        "working (the file stays stored under it too); addresses written in posts, pages, " +
        "cards and schemas are changed to the new one and those pages are rendered again. " +
        "409 when another file already has that name. External videos cannot be renamed. " +
        "Requires login.",
      inputSchema: {
        project: projectParam,
        media_id: z.number().int().describe("The file (from list_media)."),
        name: z
          .string()
          .min(1)
          .max(150)
          .describe("New name without the extension, e.g. 'dhi-hair-transplant-procedure'."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ project, media_id, name }) =>
      guard(async () => {
        const response = await post<
          Envelope<MediaItem> & {
            old_filename: string;
            new_filename: string;
            old_url_kept: boolean;
            references_updated: number;
            references_by_field?: Record<string, number>;
            refreshed?: Record<string, number>;
          }
        >(project, `/admin/media/${media_id}/rename`, { name });
        return ok({
          project,
          renamed: response.old_filename !== response.new_filename,
          old_filename: response.old_filename,
          new_filename: response.new_filename,
          old_url_kept: response.old_url_kept,
          references_updated: response.references_updated,
          references_by_field: response.references_by_field ?? {},
          refreshed: response.refreshed ?? {},
          ...summarise(response.data),
        });
      }),
  );
}
