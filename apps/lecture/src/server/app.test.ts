import { resolveAuthConfig, signSessionToken } from "@suite/auth-core";
import { PGNA_FORMAT_VERSION, PGNA_MIME_TYPE, packPgnaArchive, unpackPgnaArchive } from "@suite/pgna";
import { describe, expect, it } from "vitest";
import { createLectureApp, type CreateLectureAppOptions } from "./app.js";
import { InMemoryPgnaObjectStore } from "./objectStore.js";
import { InMemoryStudyRepository, seedDemoLecturePrimer } from "./repository.js";

const TEST_AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "shared-cross-service-test-secret-over-32-bytes",
});

const COACH_ID = "22222222-2222-4222-8222-222222222222";
const STUDENT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_STUDENT_ID = "44444444-4444-4444-8444-444444444444";
const MODERATOR_ID = "55555555-5555-4555-8555-555555555555";
const ADMIN_ID = "66666666-6666-4666-8666-666666666666";
const PROGRAM_ID = "77777777-7777-4777-8777-777777777777";
const FOREIGN_PROGRAM_ID = "88888888-8888-4888-8888-888888888888";
const UNKNOWN_PROGRAM_ID = "99999999-9999-4999-8999-999999999999";
const ORIGIN = "http://localhost:5174";

async function createSamplePgnaBytes(title = "Sicilian Najdorf Intro"): Promise<Uint8Array> {
  const packed = await packPgnaArchive({
    manifest: {
      format: "pgna",
      version: PGNA_FORMAT_VERSION,
      pgnPath: "study.pgn",
      timelinePath: "timeline.json",
      title,
      clips: {},
    },
    pgnText: `[Event "${title}"]\n[Result "*"]\n\n1. e4 { Control the center [%at #1] } 1... c5 { Sicilian [%at #2] } *`,
  });
  return packed.zipBytes;
}

function createApp(options: CreateLectureAppOptions = {}) {
  return createLectureApp({
    authConfig: TEST_AUTH_CONFIG,
    rateLimits: { enabled: false },
    ...options,
  });
}

async function tokenFor(input: {
  sub: string;
  handle: string;
  role: "admin" | "moderator" | "coach" | "student";
  ver?: number;
}): Promise<string> {
  const { token } = await signSessionToken(
    {
      sub: input.sub,
      handle: input.handle,
      role: input.role,
      programIds: [],
      ver: input.ver ?? 0,
    },
    TEST_AUTH_CONFIG,
  );
  return token;
}

function formFor(
  bytes: Uint8Array,
  opts: {
    title?: string;
    tags?: string;
    visibility?: string;
    programId?: string;
    filename?: string;
  } = {},
): FormData {
  const form = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.append("file", new Blob([copy], { type: PGNA_MIME_TYPE }), opts.filename ?? "study.pgna");
  form.append("title", opts.title ?? "Sicilian Najdorf Intro");
  form.append("description", "Sharp opening ideas for Black.");
  if (opts.tags !== undefined) form.append("tags", opts.tags);
  if (opts.visibility !== undefined) form.append("visibility", opts.visibility);
  if (opts.programId !== undefined) form.append("programId", opts.programId);
  return form;
}

interface Setup {
  repository: InMemoryStudyRepository;
  objectStore: InMemoryPgnaObjectStore;
  app: ReturnType<typeof createLectureApp>;
  coachToken: string;
  studentToken: string;
  otherStudentToken: string;
  moderatorToken: string;
  adminToken: string;
}

async function setup(options: CreateLectureAppOptions = {}): Promise<Setup> {
  const repository = new InMemoryStudyRepository();
  const objectStore = new InMemoryPgnaObjectStore();
  repository.registerAccount({ id: COACH_ID, handle: "coach_alice", role: "coach" });
  repository.registerAccount({ id: STUDENT_ID, handle: "student_sam", role: "student" });
  repository.registerAccount({
    id: OTHER_STUDENT_ID,
    handle: "student_kai",
    role: "student",
  });
  repository.registerAccount({
    id: MODERATOR_ID,
    handle: "moderator_mia",
    role: "moderator",
  });
  repository.registerAccount({ id: ADMIN_ID, handle: "admin_ada", role: "admin" });

  const app = createApp({ repository, objectStore, ...options });
  return {
    repository,
    objectStore,
    app,
    coachToken: await tokenFor({ sub: COACH_ID, handle: "coach_alice", role: "coach" }),
    studentToken: await tokenFor({ sub: STUDENT_ID, handle: "student_sam", role: "student" }),
    otherStudentToken: await tokenFor({
      sub: OTHER_STUDENT_ID,
      handle: "student_kai",
      role: "student",
    }),
    moderatorToken: await tokenFor({
      sub: MODERATOR_ID,
      handle: "moderator_mia",
      role: "moderator",
    }),
    adminToken: await tokenFor({ sub: ADMIN_ID, handle: "admin_ada", role: "admin" }),
  };
}

describe("@suite/lecture server", () => {
  it("exposes /health and open public primers while verifying KibitzID sessions for assignments", async () => {
    const { app, studentToken } = await setup();

    const health = await app.request("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", service: "lecture" });

    const primers = await app.request("/api/primers");
    expect(primers.status).toBe(200);

    const assignmentsUnauth = await app.request("/api/assignments");
    expect(assignmentsUnauth.status).toBe(401);

    const assignmentsViaCookie = await app.request("/api/assignments", {
      headers: {
        cookie: `kibitz_session=${studentToken}`,
        origin: "http://localhost:5172",
      },
    });
    expect(assignmentsViaCookie.status).toBe(200);
    expect(assignmentsViaCookie.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:5172",
    );
    expect(assignmentsViaCookie.headers.get("access-control-allow-credentials")).toBe("true");
    const body = (await assignmentsViaCookie.json()) as {
      viewer: { handle: string; role: string };
      interactionPolicy: string;
    };
    expect(body.viewer.handle).toBe("student_sam");
    expect(body.interactionPolicy).toBe("emoji_only");
  });

  it("publishes tagged PGNAs via KibitzID session cookie, moderates them, organizes account pages by tags, and serves unauthenticated browser & viewer", async () => {
    const { repository, app, coachToken, studentToken, moderatorToken } = await setup();

    const { token: staleToken } = await signSessionToken(
      {
        sub: "00000000-0000-4000-8000-000000000000",
        handle: "admin",
        role: "admin",
        programIds: [],
      },
      TEST_AUTH_CONFIG,
    );

    const pgnaBytes = await createSamplePgnaBytes("Sicilian Najdorf Intro");
    const makeForm = (opts: {
      bytes?: Uint8Array;
      title?: string;
      tags?: string;
      visibility?: string;
      programId?: string;
    }) => formFor(opts.bytes ?? pgnaBytes, opts);

    // Unauthenticated publish -> 401 (trusted origin, no session).
    const unauthPublish = await app.request("/api/studies", {
      method: "POST",
      headers: { origin: ORIGIN },
      body: makeForm({}),
    });
    expect(unauthPublish.status).toBe(401);

    // Orphaned/stale session UUID not in users table -> 401 + clear cookie
    const stalePublish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${staleToken}`, origin: ORIGIN },
      body: makeForm({}),
    });
    expect(stalePublish.status).toBe(401);
    expect(stalePublish.headers.get("set-cookie")).toContain("Max-Age=0");

    // Student publish -> 403
    const studentPublish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${studentToken}`, origin: ORIGIN },
      body: makeForm({}),
    });
    expect(studentPublish.status).toBe(403);

    // Invalid PGNA bytes -> 400
    const badZipPublish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: makeForm({ bytes: new Uint8Array([1, 2, 3, 4]) }),
    });
    expect(badZipPublish.status).toBe(400);

    // Publish public tagged study 1 (ordinary coach -> pending moderation)
    const pub1 = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: makeForm({
        title: "Sicilian Najdorf Intro",
        tags: JSON.stringify(["Openings", "Sicilian", "openings"]),
      }),
    });
    expect(pub1.status).toBe(201);
    const pub1Json = (await pub1.json()) as {
      id: string;
      study: { id: string; tags: string[]; ownerHandle: string; moderationStatus: string };
    };
    expect(pub1Json.study.ownerHandle).toBe("coach_alice");
    expect(pub1Json.study.tags).toEqual(["openings", "sicilian"]);
    expect(pub1Json.study.moderationStatus).toBe("pending");

    // Publish public tagged study 2 (shares "openings", adds "tactics")
    const pub2 = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: makeForm({
        title: "Fried Liver Attack",
        tags: "openings, tactics",
      }),
    });
    expect(pub2.status).toBe(201);
    const pub2Json = (await pub2.json()) as { id: string };

    // Publish a private study (should NOT appear to unauthenticated callers)
    const pubPrivate = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: makeForm({
        title: "Secret Tournament Prep",
        tags: JSON.stringify(["prep"]),
        visibility: "private",
      }),
    });
    expect(pubPrivate.status).toBe(201);
    const pubPrivateJson = (await pubPrivate.json()) as { id: string };

    // A coach's public uploads are pending and invisible until a moderator approves them.
    const pendingList = (await (await app.request("/api/studies")).json()) as {
      studies: unknown[];
    };
    expect(pendingList.studies).toHaveLength(0);

    for (const id of [pub1Json.id, pub2Json.id]) {
      const approve = await app.request(`/api/studies/${id}/moderation`, {
        method: "PATCH",
        headers: {
          cookie: `kibitz_session=${moderatorToken}`,
          "content-type": "application/json",
          origin: ORIGIN,
        },
        body: JSON.stringify({ status: "approved" }),
      });
      expect(approve.status).toBe(200);
    }

    // Unauthenticated GET /api/studies shows only public approved studies
    const listAnon = await app.request("/api/studies");
    expect(listAnon.status).toBe(200);
    const listAnonJson = (await listAnon.json()) as {
      studies: Array<{ title: string }>;
      tags: Array<{ tag: string; count: number }>;
      truncated: boolean;
    };
    expect(listAnonJson.studies.map((s) => s.title).sort()).toEqual([
      "Fried Liver Attack",
      "Sicilian Najdorf Intro",
    ]);
    expect(listAnonJson.tags[0]).toEqual({ tag: "openings", count: 2 });
    expect(listAnonJson.truncated).toBe(false);

    // Tag / author / free-text filters work without login
    const byTag = (await (await app.request("/api/studies?tag=tactics")).json()) as {
      studies: Array<{ title: string }>;
    };
    expect(byTag.studies.map((s) => s.title)).toEqual(["Fried Liver Attack"]);

    const byAuthor = (await (
      await app.request("/api/studies?author=@coach_alice")
    ).json()) as { studies: Array<{ title: string }> };
    expect(byAuthor.studies).toHaveLength(2);

    const byQuery = (await (await app.request("/api/studies?q=najdorf")).json()) as {
      studies: Array<{ title: string }>;
    };
    expect(byQuery.studies.map((s) => s.title)).toEqual(["Sicilian Najdorf Intro"]);

    // Account Lecture page organized by tags (unauthenticated!)
    const accountAnon = await app.request("/api/accounts/coach_alice/studies");
    expect(accountAnon.status).toBe(200);
    const accountAnonJson = (await accountAnon.json()) as {
      account: { handle: string; role: string };
      isOwner: boolean;
      studies: Array<{ title: string }>;
      tagGroups: Array<{ tag: string; count: number; studies: Array<{ title: string }> }>;
    };
    expect(accountAnonJson.account).toEqual({ handle: "coach_alice", role: "coach" });
    expect(accountAnonJson.isOwner).toBe(false);
    expect(accountAnonJson.studies).toHaveLength(2);
    expect(accountAnonJson.tagGroups.map((g) => [g.tag, g.count])).toEqual([
      ["openings", 2],
      ["sicilian", 1],
      ["tactics", 1],
    ]);

    // Owner viewing own account page sees private study too
    const accountOwner = await app.request("/api/accounts/coach_alice/studies", {
      headers: { cookie: `kibitz_session=${coachToken}` },
    });
    const accountOwnerJson = (await accountOwner.json()) as {
      isOwner: boolean;
      studies: Array<{ title: string }>;
    };
    expect(accountOwnerJson.isOwner).toBe(true);
    expect(accountOwnerJson.studies).toHaveLength(3);

    // Student privacy invariant: anonymous cannot view a student's /@handle page
    const studentProfileAnon = await app.request("/api/accounts/student_sam/studies");
    expect(studentProfileAnon.status).toBe(404);

    // Unauthenticated viewer can fetch public study detail + archive bytes and unpack PGNA
    const detailRes = await app.request(`/api/studies/${pub1Json.id}`);
    expect(detailRes.status).toBe(200);

    const archiveRes = await app.request(`/api/studies/${pub1Json.id}/archive`);
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.headers.get("content-type")).toBe(PGNA_MIME_TYPE);
    const downloadedBytes = new Uint8Array(await archiveRes.arrayBuffer());
    const unpacked = await unpackPgnaArchive(downloadedBytes);
    expect(unpacked.manifest.title).toBe("Sicilian Najdorf Intro");
    expect(unpacked.timeline.entries).toHaveLength(2);

    // Anonymous cannot view private study detail or archive
    expect((await app.request(`/api/studies/${pubPrivateJson.id}`)).status).toBe(404);
    expect((await app.request(`/api/studies/${pubPrivateJson.id}/archive`)).status).toBe(404);

    // Owner can update tags via PATCH
    const patchRes = await app.request(`/api/studies/${pub1Json.id}`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${coachToken}`,
        "Content-Type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ tags: ["sharp-openings", "najdorf"] }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { study: { tags: string[] } };
    expect(patchJson.study.tags).toEqual(["sharp-openings", "najdorf"]);

    // Non-owner cannot delete
    const forbiddenDel = await app.request(`/api/studies/${pub1Json.id}`, {
      method: "DELETE",
      headers: { cookie: `kibitz_session=${studentToken}`, origin: ORIGIN },
    });
    expect(forbiddenDel.status).toBe(403);

    // Owner deletes study -> gone from both repo and object store
    const ownerDel = await app.request(`/api/studies/${pub1Json.id}`, {
      method: "DELETE",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
    });
    expect(ownerDel.status).toBe(200);
    expect((await app.request(`/api/studies/${pub1Json.id}`)).status).toBe(404);
    expect(repository.storageKind).toBe("memory");
    expect(await repository.getStudyById(pub2Json.id)).not.toBeNull();
  });

  it("authorizes coach-linked and program studies only for their audience", async () => {
    const { repository, app, studentToken, otherStudentToken, adminToken } = await setup();
    const bytes = await createSamplePgnaBytes("Linked study");

    repository.addCoachStudentLink({
      coachUserId: COACH_ID,
      studentUserId: STUDENT_ID,
      revokedAt: null,
    });
    repository.seedProgram(PROGRAM_ID);
    repository.addProgramMembership({
      programId: PROGRAM_ID,
      userId: STUDENT_ID,
      role: "student",
    });
    repository.addProgramMembership({
      programId: PROGRAM_ID,
      userId: COACH_ID,
      role: "coach",
    });

    const coachOnly = await app.request("/api/studies", {
      method: "POST",
      headers: {
        cookie: `kibitz_session=${await tokenFor({ sub: COACH_ID, handle: "coach_alice", role: "coach" })}`,
        origin: ORIGIN,
      },
      body: formFor(bytes, { title: "Coach Only", visibility: "coach_students" }),
    });
    expect(coachOnly.status).toBe(201);
    const coachOnlyJson = (await coachOnly.json()) as { id: string };

    const programStudy = await app.request("/api/studies", {
      method: "POST",
      headers: {
        cookie: `kibitz_session=${await tokenFor({ sub: COACH_ID, handle: "coach_alice", role: "coach" })}`,
        origin: ORIGIN,
      },
      body: formFor(bytes, {
        title: "Program Study",
        visibility: "program",
        programId: PROGRAM_ID,
      }),
    });
    expect(programStudy.status).toBe(201);
    const programJson = (await programStudy.json()) as { id: string };

    const privateStudy = await app.request("/api/studies", {
      method: "POST",
      headers: {
        cookie: `kibitz_session=${await tokenFor({ sub: COACH_ID, handle: "coach_alice", role: "coach" })}`,
        origin: ORIGIN,
      },
      body: formFor(bytes, { title: "Private Notes", visibility: "private" }),
    });
    const privateJson = (await privateStudy.json()) as { id: string };

    // Linked student can read coach_students; unlinked cannot.
    expect(
      (
        await app.request(`/api/studies/${coachOnlyJson.id}`, {
          headers: { cookie: `kibitz_session=${studentToken}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/studies/${coachOnlyJson.id}/archive`, {
          headers: { cookie: `kibitz_session=${studentToken}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/studies/${coachOnlyJson.id}`, {
          headers: { cookie: `kibitz_session=${otherStudentToken}` },
        })
      ).status,
    ).toBe(404);

    // Program member can read; non-member cannot.
    expect(
      (
        await app.request(`/api/studies/${programJson.id}`, {
          headers: { cookie: `kibitz_session=${studentToken}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/studies/${programJson.id}`, {
          headers: { cookie: `kibitz_session=${otherStudentToken}` },
        })
      ).status,
    ).toBe(404);

    // Private is owner/admin only.
    expect(
      (
        await app.request(`/api/studies/${privateJson.id}`, {
          headers: { cookie: `kibitz_session=${studentToken}` },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/studies/${privateJson.id}`, {
          headers: { cookie: `kibitz_session=${adminToken}` },
        })
      ).status,
    ).toBe(200);
  });

  it("keeps rejected public studies out of the anonymous library", async () => {
    const { app, coachToken, moderatorToken, studentToken } = await setup();
    const bytes = await createSamplePgnaBytes("Pending lecture");
    const publish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { title: "Pending lecture" }),
    });
    expect(publish.status).toBe(201);
    const { id } = (await publish.json()) as { id: string };

    const reject = await app.request(`/api/studies/${id}/moderation`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${moderatorToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ status: "rejected" }),
    });
    expect(reject.status).toBe(200);
    expect(((await reject.json()) as { study: { moderationStatus: string } }).study.moderationStatus).toBe(
      "rejected",
    );

    expect((await (await app.request("/api/studies")).json()) as { studies: unknown[] }).toStrictEqual({
      studies: [],
      tags: [],
      authors: [],
      truncated: false,
    });

    // Students cannot moderate.
    const studentModerate = await app.request(`/api/studies/${id}/moderation`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${studentToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ status: "approved" }),
    });
    expect(studentModerate.status).toBe(403);
  });

  it("resets moderation to pending when an ordinary coach re-publishes visibility", async () => {
    const { app, coachToken, moderatorToken } = await setup();
    const bytes = await createSamplePgnaBytes("Visibility flip");
    const publish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { title: "Visibility flip", visibility: "private" }),
    });
    const { id } = (await publish.json()) as { id: string };

    const flip = await app.request(`/api/studies/${id}`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${coachToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ visibility: "public_moderated" }),
    });
    expect(flip.status).toBe(200);
    expect(((await flip.json()) as { study: { moderationStatus: string } }).study.moderationStatus).toBe(
      "pending",
    );

    const approve = await app.request(`/api/studies/${id}/moderation`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${moderatorToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ status: "approved" }),
    });
    expect(approve.status).toBe(200);
    expect(
      ((await approve.json()) as { study: { moderationStatus: string } }).study.moderationStatus,
    ).toBe("approved");
  });

  it("validates program scope, visibility, size, and payload fields on upload", async () => {
    const { repository, app, coachToken, studentToken } = await setup();
    const bytes = await createSamplePgnaBytes("Program upload");
    repository.seedProgram(FOREIGN_PROGRAM_ID);

    const foreignProgram = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, {
        title: "Foreign program",
        visibility: "program",
        programId: FOREIGN_PROGRAM_ID,
      }),
    });
    expect(foreignProgram.status).toBe(403);

    const unknownProgram = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { programId: UNKNOWN_PROGRAM_ID }),
    });
    expect(unknownProgram.status).toBe(403);

    const malformedProgram = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { programId: "not-a-uuid" }),
    });
    expect(malformedProgram.status).toBe(400);

    const programWithoutId = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { visibility: "program" }),
    });
    expect(programWithoutId.status).toBe(400);
    expect(await programWithoutId.json()).toEqual({
      error: "Program visibility requires a programId.",
    });

    const invalidVisibility = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { visibility: "everyone" }),
    });
    expect(invalidVisibility.status).toBe(400);

    const invalidTags = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { tags: JSON.stringify(["ok", "bad tag!"]) }),
    });
    expect(invalidTags.status).toBe(400);

    const emptyFile = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(new Uint8Array(0), {}),
    });
    expect(emptyFile.status).toBe(400);

    // Students cannot publish at all, even with a valid program.
    const studentProgram = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${studentToken}`, origin: ORIGIN },
      body: formFor(bytes, { programId: FOREIGN_PROGRAM_ID }),
    });
    expect(studentProgram.status).toBe(403);

    // Oversized uploads are rejected before validation when maxUploadBytes is configured.
    const smallLimit = createApp({
      repository,
      rateLimits: { enabled: false },
      maxUploadBytes: 1024,
    });
    const oversized = await smallLimit.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(new Uint8Array(2048), { title: "Too big" }),
    });
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({
      error: "Uploaded .pgna archive exceeds the 1024 bytes limit.",
    });
  });

  it("lets admins edit and delete other owners' studies while students cannot", async () => {
    const { app, coachToken, studentToken, adminToken } = await setup();
    const bytes = await createSamplePgnaBytes("Admin managed");
    const publish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, { title: "Admin managed", visibility: "private" }),
    });
    const { id } = (await publish.json()) as { id: string };

    const adminPatch = await app.request(`/api/studies/${id}`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${adminToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ title: "Admin renamed" }),
    });
    expect(adminPatch.status).toBe(200);

    const studentPatch = await app.request(`/api/studies/${id}`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${studentToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ title: "Student rename" }),
    });
    expect(studentPatch.status).toBe(403);

    const adminDelete = await app.request(`/api/studies/${id}`, {
      method: "DELETE",
      headers: { cookie: `kibitz_session=${adminToken}`, origin: ORIGIN },
    });
    expect(adminDelete.status).toBe(200);
  });

  it("rejects stale tokenVersion sessions on publish, patch, and delete", async () => {
    const { repository, app } = await setup();
    repository.registerAccount({
      id: COACH_ID,
      handle: "coach_alice",
      role: "coach",
      tokenVersion: 1,
    });
    const staleToken = await tokenFor({
      sub: COACH_ID,
      handle: "coach_alice",
      role: "coach",
      ver: 0,
    });
    const bytes = await createSamplePgnaBytes("Stale");
    const publish = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${staleToken}`, origin: ORIGIN },
      body: formFor(bytes, {}),
    });
    expect(publish.status).toBe(401);

    // Seed a study directly so PATCH/DELETE exercise the stale check rather than 404.
    const study = await repository.createStudy({
      ownerUserId: COACH_ID,
      ownerHandle: "coach_alice",
      ownerRole: "coach",
      title: "Existing",
      description: "",
      tags: [],
      pgnaObjectKey: "studies/x.pgna",
      visibility: "private",
      moderationStatus: "pending",
    });
    const patch = await app.request(`/api/studies/${study.id}`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${staleToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ title: "Nope" }),
    });
    expect(patch.status).toBe(401);

    const del = await app.request(`/api/studies/${study.id}`, {
      method: "DELETE",
      headers: { cookie: `kibitz_session=${staleToken}`, origin: ORIGIN },
    });
    expect(del.status).toBe(401);
  });

  it("seeds a valid playable PGNA demo primer in zero-DB dev mode", async () => {
    const repository = new InMemoryStudyRepository();
    const objectStore = new InMemoryPgnaObjectStore();
    const seeded = await seedDemoLecturePrimer(repository, objectStore);
    const app = createApp({ repository, objectStore });

    const archiveRes = await app.request(`/api/studies/${seeded.id}/archive`);
    expect(archiveRes.status).toBe(200);
    const unpacked = await unpackPgnaArchive(new Uint8Array(await archiveRes.arrayBuffer()));
    expect(unpacked.manifest.title).toContain("Italian Game Essentials");
    expect(unpacked.timeline.entries.length).toBeGreaterThanOrEqual(5);
  });

  it("lets moderators inspect pending public studies and re-queues approved public studies when owners edit metadata", async () => {
    const { repository, objectStore, app, coachToken, moderatorToken, studentToken } = await setup();
    const bytes = await createSamplePgnaBytes("Endgame Principles");

    const upload = await app.request("/api/studies", {
      method: "POST",
      headers: { cookie: `kibitz_session=${coachToken}`, origin: ORIGIN },
      body: formFor(bytes, {
        title: "Endgame Principles",
        visibility: "public_moderated",
      }),
    });
    expect(upload.status).toBe(201);
    const { id } = (await upload.json()) as { id: string };

    const modRead = await app.request(`/api/studies/${id}`, {
      headers: { cookie: `kibitz_session=${moderatorToken}` },
    });
    expect(modRead.status).toBe(200);

    const approve = await app.request(`/api/studies/${id}/moderation`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${moderatorToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ status: "approved" }),
    });
    expect(approve.status).toBe(200);

    const editMetadata = await app.request(`/api/studies/${id}`, {
      method: "PATCH",
      headers: {
        cookie: `kibitz_session=${coachToken}`,
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({ title: "Unmoderated Edited Title" }),
    });
    expect(editMetadata.status).toBe(200);
    const updatedBody = (await editMetadata.json()) as {
      study: { moderationStatus: string };
    };
    expect(updatedBody.study.moderationStatus).toBe("pending");

    const studentAfterEdit = await app.request(`/api/studies/${id}`, {
      headers: { cookie: `kibitz_session=${studentToken}` },
    });
    expect(studentAfterEdit.status).toBe(404);

    // Ensure repository + objectStore stay healthy
    expect(await objectStore.get((await repository.getStudyById(id))!.pgnaObjectKey)).not.toBeNull();
  });
});
