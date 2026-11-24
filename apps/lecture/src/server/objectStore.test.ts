import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LocalDiskPgnaObjectStore,
  S3PgnaObjectStore,
  resolveS3ConfigFromEnv,
} from "./objectStore.js";

const S3_CONFIG = {
  endpoint: "https://s3.example.com",
  region: "us-east-1",
  bucket: "kibitz-pgna",
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "secret-example",
  forcePathStyle: true,
};

describe("@suite/lecture object stores", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("round-trips local disk objects and rejects traversal keys", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "kibitz-objects-"));
    tempDirs.push(dir);
    const store = new LocalDiskPgnaObjectStore(dir);

    const bytes = new Uint8Array([1, 2, 3, 4]);
    await store.put("studies/coach/study.pgna", bytes, "application/x-pgna");
    expect(await store.get("studies/coach/study.pgna")).toEqual(bytes);
    expect(await store.get("studies/missing.pgna")).toBeNull();

    await store.delete("studies/coach/study.pgna");
    expect(await store.get("studies/coach/study.pgna")).toBeNull();
    await expect(store.delete("studies/coach/study.pgna")).resolves.toBeUndefined();

    await expect(store.put("studies/../../etc/passwd", bytes, "text/plain")).rejects.toThrow(
      /Invalid object key/,
    );
    await expect(store.put("studies\\..\\x", bytes, "text/plain")).rejects.toThrow(
      /Invalid object key/,
    );
  });

  it("signs S3 PUT/GET/DELETE requests with SigV4 and path-style URLs", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      const method = init?.method ?? "GET";
      if (method === "GET" && calls.length === 2) {
        return new Response("missing", { status: 404 });
      }
      if (method === "DELETE") {
        return new Response(null, { status: 404 });
      }
      return new Response(null, { status: 200 });
    };
    const store = new S3PgnaObjectStore({ ...S3_CONFIG, fetchImpl });

    const body = new Uint8Array([10, 20, 30]);
    await store.put("studies/a b.pgna", body, "application/x-pgna");

    const putCall = calls[0];
    expect(putCall?.url).toBe("https://s3.example.com/kibitz-pgna/studies/a%20b.pgna");
    const putHeaders = putCall?.init?.headers as Record<string, string>;
    expect(putHeaders["Authorization"]).toMatch(/^AWS4-HMAC-SHA256 Credential=/);
    expect(putHeaders["Authorization"]).toContain("/us-east-1/s3/aws4_request");
    expect(putHeaders["x-amz-content-sha256"]).toBe(
      createHash("sha256").update(body).digest("hex"),
    );

    expect(await store.get("studies/a b.pgna")).toBeNull();
    const getHeaders = calls[1]?.init?.headers as Record<string, string>;
    expect(getHeaders["x-amz-content-sha256"]).toBe(
      createHash("sha256").update("").digest("hex"),
    );

    await expect(store.delete("studies/a b.pgna")).resolves.toBeUndefined();
    const deleteHeaders = calls[2]?.init?.headers as Record<string, string>;
    expect(deleteHeaders["Authorization"]).toContain("AWS4-HMAC-SHA256");
  });

  it("resolves S3 config only when every credential is present", () => {
    expect(
      resolveS3ConfigFromEnv({
        S3_ENDPOINT: "https://s3.example.com",
        S3_BUCKET: "bucket",
        S3_ACCESS_KEY_ID: "key",
      }),
    ).toBeNull();

    expect(
      resolveS3ConfigFromEnv({
        S3_ENDPOINT: "https://s3.example.com",
        S3_BUCKET: "bucket",
        S3_ACCESS_KEY_ID: "key",
        S3_SECRET_ACCESS_KEY: "secret",
      }),
    ).toMatchObject({ forcePathStyle: true, region: "us-east-1" });

    expect(
      resolveS3ConfigFromEnv({
        S3_ENDPOINT: "https://s3.example.com",
        S3_BUCKET: "bucket",
        S3_ACCESS_KEY_ID: "key",
        S3_SECRET_ACCESS_KEY: "secret",
        S3_FORCE_PATH_STYLE: "false",
      })?.forcePathStyle,
    ).toBe(false);
  });
});
