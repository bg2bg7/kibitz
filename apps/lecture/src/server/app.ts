import { randomUUID } from "node:crypto";
import {
  buildClearSessionCookieHeader,
  canStudentReadStudy,
  computeEffectiveStudentAccess,
  normalizeHandle,
  resolveAuthConfig,
  type EffectiveStudentAccess,
  type SessionJwtConfig,
  type SessionPayload,
  type UserRole,
} from "@suite/auth-core";
import { PGNA_MIME_TYPE, validatePgnaZip } from "@suite/pgna";
import {
  clientIp,
  createWindowRateLimiter,
  rateLimitMiddleware,
  requestBodyLimit,
  resolveSessionUser,
  suiteHttp,
  tooManyRequests,
  type WindowRateLimiter,
} from "@suite/server-kit";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { InMemoryPgnaObjectStore, type PgnaObjectStore } from "./objectStore.js";
import {
  InMemoryStudyRepository,
  type AccountProfile,
  type StudyRecord,
  type StudyRepository,
  type StudyVisibility,
} from "./repository.js";
import {
  collectTagCounts,
  groupStudiesByTag,
  normalizeStudyTags,
  normalizeTag,
  parseRawTagsField,
} from "./tags.js";

const MAX_PGNA_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const MAX_STUDIES_SERVED = 500;

const StudyVisibilitySchema = z.enum([
  "public_moderated",
  "coach_students",
  "program",
  "private",
]);

const UpdateStudyBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  tags: z.array(z.string()).optional(),
  visibility: StudyVisibilitySchema.optional(),
});

const ModerationBodySchema = z.object({
  status: z.enum(["approved", "rejected"]),
});

export interface StudyDto {
  id: string;
  title: string;
  description: string;
  tags: string[];
  ownerHandle: string;
  ownerRole: UserRole;
  visibility: StudyVisibility;
  moderationStatus: "pending" | "approved" | "rejected";
  archivePath: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateLectureAppOptions {
  authConfig?: SessionJwtConfig;
  repository?: StudyRepository;
  objectStore?: PgnaObjectStore;
  maxUploadBytes?: number;
  rateLimits?: { enabled?: boolean; now?: () => number };
  trustProxy?: boolean;
}

type LectureEnv = { Variables: { lectureOwnerAccount: AccountProfile } };

function canPublishRole(role: UserRole): boolean {
  return role === "coach" || role === "moderator" || role === "admin";
}

function isPrivilegedRole(role: UserRole): boolean {
  return role === "moderator" || role === "admin";
}

function toStudyDto(record: StudyRecord): StudyDto {
  return {
    id: record.id,
    title: record.title,
    description: record.description,
    tags: [...record.tags],
    ownerHandle: record.ownerHandle,
    ownerRole: record.ownerRole,
    visibility: record.visibility,
    moderationStatus: record.moderationStatus,
    archivePath: `/api/studies/${encodeURIComponent(record.id)}/archive`,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "study";
}

function canViewerReadStudy(
  study: StudyRecord,
  viewer: SessionPayload | null,
  effectiveAccess: EffectiveStudentAccess | null,
): boolean {
  if (study.visibility === "public_moderated" && study.moderationStatus === "approved") {
    return true;
  }
  if (!viewer) {
    return false;
  }
  if (viewer.sub === study.ownerUserId || viewer.role === "admin") {
    return true;
  }
  if (viewer.role === "moderator" && study.visibility === "public_moderated") {
    return true;
  }
  if (effectiveAccess) {
    return canStudentReadStudy(effectiveAccess, {
      id: study.id,
      ownerUserId: study.ownerUserId,
      programId: study.programId,
      visibility: study.visibility,
      moderationStatus: study.moderationStatus,
    });
  }
  return false;
}

export function createLectureApp(options: CreateLectureAppOptions = {}) {
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const repository = options.repository ?? new InMemoryStudyRepository();
  const objectStore = options.objectStore ?? new InMemoryPgnaObjectStore();
  const maxUploadBytes = options.maxUploadBytes ?? MAX_PGNA_UPLOAD_BYTES;
  const trustProxy = options.trustProxy ?? process.env["TRUST_PROXY"] === "true";
  const rateLimitsEnabled = options.rateLimits?.enabled ?? true;
  const now = options.rateLimits?.now;
  const app = new Hono<LectureEnv>();

  const globalLimiter = createWindowRateLimiter({ windowMs: MINUTE_MS, max: 300, now });
  const publishLimiter = createWindowRateLimiter({ windowMs: HOUR_MS, max: 12, now });

  app.use(
    "*",
    suiteHttp({
      authConfig,
      methods: "GET, POST, PATCH, DELETE, OPTIONS",
      secure: process.env.NODE_ENV === "production",
    }),
  );
  if (rateLimitsEnabled) {
    app.use(
      "*",
      rateLimitMiddleware(globalLimiter, (c) => clientIp(c, { trustProxy })),
    );
  }

  function enforce(limiter: WindowRateLimiter, key: string, c: Context): Response | null {
    if (!rateLimitsEnabled) {
      return null;
    }
    const decision = limiter.consume(key);
    return decision.allowed ? null : tooManyRequests(c, decision.retryAfterSeconds);
  }

  async function authenticateOptional(c: Context): Promise<SessionPayload | null> {
    return resolveSessionUser(
      {
        authorization: c.req.header("authorization"),
        cookie: c.req.header("cookie"),
      },
      authConfig,
      (userId) => repository.findAccountById(userId),
    );
  }

  async function resolveEffectiveAccess(
    viewer: SessionPayload | null,
  ): Promise<EffectiveStudentAccess | null> {
    if (!viewer) return null;
    const ctx = await repository.getViewerAccessContext(viewer.sub);
    return computeEffectiveStudentAccess(viewer.sub, ctx.coachLinks, ctx.programMemberships);
  }

  const requirePublisher: MiddlewareHandler<LectureEnv> = async (c, next) => {
    const session = await authenticateOptional(c);
    if (!session) {
      if (c.req.header("cookie")) {
        c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
      }
      return c.json({ error: "Sign in with Kibitz ID to publish a .pgna lecture." }, 401);
    }

    const ownerAccount = await repository.findAccountById(session.sub);
    if (!ownerAccount) {
      c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
      return c.json(
        {
          error:
            "Your Kibitz ID session is no longer valid (account not found). Please sign in again.",
        },
        401,
      );
    }

    if (!canPublishRole(ownerAccount.role)) {
      return c.json(
        { error: "Only coach, moderator, or admin accounts may publish .pgna studies." },
        403,
      );
    }

    const limited = enforce(publishLimiter, session.sub, c);
    if (limited) return limited;

    c.set("lectureOwnerAccount", ownerAccount);
    await next();
  };

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "lecture",
    }),
  );

  app.get("/api/primers", async (c) => {
    const publicStudies = await repository.listVisibleStudies({
      viewerUserId: null,
      viewerRole: null,
      activeCoachIds: [],
      programIds: [],
      limit: MAX_STUDIES_SERVED,
    });

    if (publicStudies.length > 0) {
      return c.json({
        visibility: "public_moderated",
        items: publicStudies.map((s) => ({
          id: s.id,
          title: s.title,
          ownerHandle: s.ownerHandle,
          tags: s.tags,
          format: "pgna-v1.0",
          requiresAuth: false,
        })),
      });
    }

    return c.json({
      visibility: "public_moderated",
      items: [
        {
          id: "primer-italian-800-1200",
          title: "Italian Game Essentials (800-1200 Primer)",
          format: "pgna-v1.0",
          requiresAuth: false,
        },
      ],
    });
  });

  app.get("/api/assignments", async (c) => {
    const session = await authenticateOptional(c);
    if (!session) {
      return c.json({ error: "Authentication required for coach assignments." }, 401);
    }
    return c.json({
      viewer: {
        sub: session.sub,
        handle: session.handle,
        role: session.role,
      },
      items: [],
      interactionPolicy: "emoji_only",
    });
  });

  /**
   * Publishes a validated PGNA v1.0 archive from Scribe with user-chosen tags.
   * Requires an authenticated coach, moderator, or admin Kibitz ID session.
   */
  app.post(
    "/api/studies",
    requirePublisher,
    requestBodyLimit(maxUploadBytes + 2 * 1024 * 1024),
    async (c) => {
      const ownerAccount = c.get("lectureOwnerAccount");

      let formData: FormData;
      try {
        formData = await c.req.formData();
      } catch {
        return c.json({ error: "Expected multipart/form-data upload with a .pgna file." }, 400);
      }

      const fileEntry = formData.get("file");
      if (!fileEntry || typeof fileEntry === "string") {
        return c.json({ error: 'Missing required "file" field containing a .pgna archive.' }, 400);
      }

      if (fileEntry.size === 0) {
        return c.json({ error: "Uploaded .pgna archive is empty." }, 400);
      }
      if (fileEntry.size > maxUploadBytes) {
        const limitLabel =
          maxUploadBytes >= 1024 * 1024
            ? `${Math.floor(maxUploadBytes / (1024 * 1024))} MB`
            : `${maxUploadBytes} bytes`;
        return c.json(
          { error: `Uploaded .pgna archive exceeds the ${limitLabel} limit.` },
          413,
        );
      }

      const bytes = new Uint8Array(await fileEntry.arrayBuffer());
      const validation = await validatePgnaZip(bytes);
      if (!validation.valid) {
        const firstError = validation.diagnostics.find((d) => d.severity === "error");
        return c.json(
          {
            error: `Invalid PGNA v1.0 archive: ${firstError?.code ?? "INVALID"} — ${firstError?.message ?? "validation failed"}`,
            diagnostics: validation.diagnostics,
          },
          400,
        );
      }

      const rawTitle = String(formData.get("title") ?? "").trim();
      const title = (rawTitle || "Untitled PGNA Study").slice(0, 200);
      const description = String(formData.get("description") ?? "").slice(0, 4000);

      const rawVisibility = String(formData.get("visibility") ?? "public_moderated").trim();
      const parsedVisibility = StudyVisibilitySchema.safeParse(rawVisibility || "public_moderated");
      if (!parsedVisibility.success) {
        return c.json({ error: `Unsupported visibility "${rawVisibility}".` }, 400);
      }
      const visibility = parsedVisibility.data;

      const rawProgramId = formData.get("programId");
      const rawProgramIdText =
        typeof rawProgramId === "string" && rawProgramId.trim() ? rawProgramId.trim() : null;
      let programId: string | null = null;
      if (rawProgramIdText) {
        const parsedProgramId = z.string().uuid().safeParse(rawProgramIdText);
        if (!parsedProgramId.success) {
          return c.json({ error: "programId must be a UUID." }, 400);
        }
        programId = parsedProgramId.data;
        if (ownerAccount.role !== "admin") {
          const access = await repository.getViewerAccessContext(ownerAccount.id);
          const isAuthorizedMember = access.programMemberships.some(
            (membership) =>
              membership.programId === programId &&
              (membership.role === "director" || membership.role === "coach"),
          );
          if (!isAuthorizedMember) {
            return c.json(
              { error: "Only admins can publish to programs they do not belong to." },
              403,
            );
          }
        }
        if (!(await repository.programExists(programId))) {
          return c.json({ error: "Unknown program." }, 400);
        }
      }

      if (visibility === "program" && !programId) {
        return c.json({ error: "Program visibility requires a programId." }, 400);
      }

      const rawTags = parseRawTagsField(formData.get("tags"));
      const normalizedTags = normalizeStudyTags(rawTags);
      if (normalizedTags.invalid.length > 0) {
        return c.json(
          {
            error: `Invalid tag(s): ${normalizedTags.invalid.join(", ")}. Tags must be 1–32 characters using letters, numbers, spaces, hyphens, or underscores.`,
          },
          400,
        );
      }

      // Public uploads from ordinary coaches start in the moderator queue. Moderators and admins
      // publish directly. Non-public studies are always pending until explicitly moderated.
      const moderationStatus =
        visibility === "public_moderated" && isPrivilegedRole(ownerAccount.role)
          ? "approved"
          : "pending";

      const studyId = randomUUID();
      const objectKey = `studies/${ownerAccount.id}/${studyId}.pgna`;

      try {
        await objectStore.put(objectKey, bytes, PGNA_MIME_TYPE);
      } catch (err) {
        console.error("[lecture] failed to persist .pgna archive:", err);
        return c.json({ error: "Failed to persist .pgna archive." }, 502);
      }

      try {
        const created = await repository.createStudy({
          id: studyId,
          ownerUserId: ownerAccount.id,
          ownerHandle: ownerAccount.handle,
          ownerRole: ownerAccount.role,
          programId,
          title,
          description,
          tags: normalizedTags.tags,
          pgnaObjectKey: objectKey,
          visibility,
          moderationStatus,
        });

        const dto = toStudyDto(created);
        return c.json(
          {
            id: dto.id,
            studyId: dto.id,
            study: dto,
          },
          201,
        );
      } catch (err) {
        await objectStore.delete(objectKey).catch(() => undefined);
        console.error("[lecture] failed to save study metadata:", err);
        const cause = err instanceof Error ? (err as { cause?: unknown }).cause : undefined;
        const pgCode =
          typeof cause === "object" && cause !== null && "code" in cause
            ? (cause as { code?: unknown }).code
            : undefined;
        if (pgCode === "23503") {
          c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
          return c.json(
            {
              error:
                "Your Kibitz ID session is no longer valid (account not found). Please sign in again.",
            },
            401,
          );
        }
        return c.json({ error: "Failed to save study metadata." }, 500);
      }
    },
  );

  /**
   * Lists studies visible to the caller (no login required for public approved studies).
   * Supports optional `?tag=`, `?author=`, and `?q=` query filters.
   */
  app.get("/api/studies", async (c) => {
    const viewer = await authenticateOptional(c);
    const effectiveAccess = await resolveEffectiveAccess(viewer);

    const rows = await repository.listVisibleStudies({
      viewerUserId: viewer?.sub ?? null,
      viewerRole: viewer?.role ?? null,
      activeCoachIds: effectiveAccess ? [...effectiveAccess.activeCoachIds] : [],
      programIds: effectiveAccess ? [...effectiveAccess.programIds] : [],
      limit: MAX_STUDIES_SERVED + 1,
    });
    const truncated = rows.length > MAX_STUDIES_SERVED;
    const visible = rows
      .slice(0, MAX_STUDIES_SERVED)
      .filter((study) => canViewerReadStudy(study, viewer, effectiveAccess));

    const tagCounts = collectTagCounts(visible);

    const authorCounts = new Map<string, { handle: string; role: UserRole; count: number }>();
    for (const study of visible) {
      if (study.ownerRole === "student" && viewer?.sub !== study.ownerUserId) {
        continue;
      }
      const key = normalizeHandle(study.ownerHandle);
      const existing = authorCounts.get(key);
      if (existing) {
        existing.count++;
      } else {
        authorCounts.set(key, {
          handle: study.ownerHandle,
          role: study.ownerRole,
          count: 1,
        });
      }
    }
    const authors = [...authorCounts.values()].sort(
      (a, b) => b.count - a.count || a.handle.localeCompare(b.handle),
    );

    const rawTag = c.req.query("tag");
    const tagFilter = rawTag ? normalizeTag(rawTag) : null;
    const rawAuthor = c.req.query("author")?.trim().replace(/^@+/, "");
    const authorFilter = rawAuthor ? normalizeHandle(rawAuthor) : null;
    const queryFilter = c.req.query("q")?.trim().toLowerCase() ?? "";

    const filtered = visible.filter((study) => {
      if (rawTag && !tagFilter) {
        return false;
      }
      if (tagFilter && !study.tags.includes(tagFilter)) {
        return false;
      }
      if (authorFilter && normalizeHandle(study.ownerHandle) !== authorFilter) {
        return false;
      }
      if (queryFilter) {
        const haystack = [
          study.title,
          study.description,
          study.ownerHandle,
          ...study.tags,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(queryFilter)) {
          return false;
        }
      }
      return true;
    });

    return c.json({
      studies: filtered.map(toStudyDto),
      tags: tagCounts,
      authors,
      truncated,
    });
  });

  /**
   * Returns an account's Lecture page organized by tags (no login required for public accounts).
   * Enforces student safety (COPPA): student accounts never expose public profiles (404 to others).
   */
  app.get("/api/accounts/:handle/studies", async (c) => {
    const rawHandle = c.req.param("handle").trim().replace(/^@+/, "");
    if (!rawHandle) {
      return c.json({ error: "Account handle is required." }, 400);
    }

    const viewer = await authenticateOptional(c);
    const account = await repository.findAccountByHandle(rawHandle);
    if (!account) {
      return c.json({ error: `Account "@${rawHandle}" not found.` }, 404);
    }

    const isOwner = viewer?.sub === account.id;
    const isAdmin = viewer?.role === "admin";
    if (account.role === "student" && !isOwner && !isAdmin) {
      return c.json({ error: `Account "@${rawHandle}" not found.` }, 404);
    }

    const effectiveAccess = await resolveEffectiveAccess(viewer);
    const owned = await repository.listStudiesByOwnerId(account.id);
    const visibleDtos = owned
      .filter((study) => canViewerReadStudy(study, viewer, effectiveAccess))
      .map(toStudyDto);

    const grouped = groupStudiesByTag(visibleDtos);

    return c.json({
      account: {
        handle: account.handle,
        role: account.role,
      },
      isOwner,
      studies: visibleDtos,
      tagGroups: grouped.tagGroups,
      untagged: grouped.untagged,
      tags: grouped.tags,
    });
  });

  /**
   * Returns metadata for a single study (no login required for public approved studies).
   */
  app.get("/api/studies/:id", async (c) => {
    const studyId = c.req.param("id");
    const viewer = await authenticateOptional(c);
    const study = await repository.getStudyById(studyId);
    if (!study) {
      return c.json({ error: "Study not found." }, 404);
    }

    const effectiveAccess = await resolveEffectiveAccess(viewer);
    if (!canViewerReadStudy(study, viewer, effectiveAccess)) {
      return c.json({ error: "Study not found." }, 404);
    }

    const canEdit = Boolean(viewer && (viewer.sub === study.ownerUserId || viewer.role === "admin"));
    return c.json({
      study: toStudyDto(study),
      canEdit,
    });
  });

  /**
   * Streams the raw `.pgna` binary archive for playback or download (no login required for public studies).
   */
  app.get("/api/studies/:id/archive", async (c) => {
    const studyId = c.req.param("id");
    const viewer = await authenticateOptional(c);
    const study = await repository.getStudyById(studyId);
    if (!study) {
      return c.json({ error: "Study not found." }, 404);
    }

    const effectiveAccess = await resolveEffectiveAccess(viewer);
    if (!canViewerReadStudy(study, viewer, effectiveAccess)) {
      return c.json({ error: "Study not found." }, 404);
    }

    const bytes = await objectStore.get(study.pgnaObjectKey);
    if (!bytes) {
      return c.json({ error: "PGNA archive file missing from storage." }, 404);
    }

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const filename = `${slugifyFilename(study.title)}.pgna`;
    const isPublic =
      study.visibility === "public_moderated" && study.moderationStatus === "approved";

    return new Response(copy, {
      status: 200,
      headers: {
        "Content-Type": PGNA_MIME_TYPE,
        "Content-Disposition": `inline; filename="${filename}"`,
        "Content-Length": String(copy.byteLength),
        "Cache-Control": isPublic ? "public, max-age=60" : "private, no-store",
      },
    });
  });

  /**
   * Updates study metadata/tags/visibility (owner or admin only).
   */
  app.patch("/api/studies/:id", requestBodyLimit(), async (c) => {
    const session = await authenticateOptional(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }

    const studyId = c.req.param("id");
    const existing = await repository.getStudyById(studyId);
    if (!existing) {
      return c.json({ error: "Study not found." }, 404);
    }

    const actor = await repository.findAccountById(session.sub);
    if (!actor) {
      c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
      return c.json({ error: "Authentication required." }, 401);
    }
    if (existing.ownerUserId !== actor.id && actor.role !== "admin") {
      return c.json({ error: "Only the study owner or an admin may update this study." }, 403);
    }

    const parsed = UpdateStudyBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Invalid study update payload." }, 400);
    }

    let nextTags: string[] | undefined;
    if (parsed.data.tags !== undefined) {
      const normalized = normalizeStudyTags(parsed.data.tags);
      if (normalized.invalid.length > 0) {
        return c.json(
          {
            error: `Invalid tag(s): ${normalized.invalid.join(", ")}.`,
          },
          400,
        );
      }
      nextTags = normalized.tags;
    }

    const nextVisibility = parsed.data.visibility;
    if (nextVisibility === "program" && existing.programId === null) {
      return c.json({ error: "Program visibility requires a programId." }, 400);
    }

    const effectiveVisibility = nextVisibility ?? existing.visibility;
    const publicMetadataChanged =
      parsed.data.title !== undefined ||
      parsed.data.description !== undefined ||
      nextTags !== undefined;

    let nextModeration: "pending" | "approved" | undefined;
    if (nextVisibility === "public_moderated") {
      nextModeration = isPrivilegedRole(actor.role) ? "approved" : "pending";
    } else if (
      effectiveVisibility === "public_moderated" &&
      publicMetadataChanged &&
      !isPrivilegedRole(actor.role)
    ) {
      nextModeration = "pending";
    }

    const updated = await repository.updateStudy(studyId, {
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
      ...(nextTags !== undefined ? { tags: nextTags } : {}),
      ...(nextVisibility !== undefined ? { visibility: nextVisibility } : {}),
      ...(nextModeration !== undefined ? { moderationStatus: nextModeration } : {}),
    });

    if (!updated) {
      return c.json({ error: "Study not found." }, 404);
    }

    return c.json({ study: toStudyDto(updated) });
  });

  /**
   * Moderates a public study (moderator/admin only). Only `public_moderated` studies are eligible.
   */
  app.patch("/api/studies/:id/moderation", requestBodyLimit(), async (c) => {
    const session = await authenticateOptional(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }

    const actor = await repository.findAccountById(session.sub);
    if (!actor) {
      c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
      return c.json({ error: "Authentication required." }, 401);
    }
    if (!isPrivilegedRole(actor.role)) {
      return c.json({ error: "Only moderators and admins can moderate studies." }, 403);
    }

    const studyId = c.req.param("id");
    const existing = await repository.getStudyById(studyId);
    if (!existing) {
      return c.json({ error: "Study not found." }, 404);
    }
    if (existing.visibility !== "public_moderated") {
      return c.json({ error: "Only public moderated studies can be moderated." }, 400);
    }

    const parsed = ModerationBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'Moderation status must be "approved" or "rejected".' }, 400);
    }

    const updated = await repository.updateStudy(studyId, {
      moderationStatus: parsed.data.status,
    });
    if (!updated) {
      return c.json({ error: "Study not found." }, 404);
    }

    return c.json({ study: toStudyDto(updated) });
  });

  /**
   * Deletes a study and its `.pgna` blob (owner or admin only).
   */
  app.delete("/api/studies/:id", async (c) => {
    const session = await authenticateOptional(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }

    const studyId = c.req.param("id");
    const existing = await repository.getStudyById(studyId);
    if (!existing) {
      return c.json({ error: "Study not found." }, 404);
    }
    if (existing.ownerUserId !== session.sub && session.role !== "admin") {
      return c.json({ error: "Only the study owner or an admin may delete this study." }, 403);
    }

    const deleted = await repository.deleteStudy(studyId);
    if (deleted) {
      await objectStore.delete(deleted.pgnaObjectKey).catch(() => undefined);
    }

    return c.json({ deleted: true, id: studyId });
  });

  return app;
}
