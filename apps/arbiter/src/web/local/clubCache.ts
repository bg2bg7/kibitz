import {
  DEFAULT_PLAYER_GROUP,
  isPlayerGroup,
  type Assistant,
  type Club,
  type ClubAccess,
  type Player,
} from "../../shared/arbiter.js";

const DB_NAME = "kibitz-arbiter";
const DB_VERSION = 2;
const STORE_NAME = "appState";
const CACHE_KEY = "arbiter-club-cache";
const LEGACY_KEY = "arbiter-state";

export interface CachedClubSnapshot {
  viewerSub: string;
  clubs: Club[];
}

interface StoredClubCache {
  key: typeof CACHE_KEY;
  schemaVersion: 1;
  viewerSub: string;
  clubs: Club[];
  savedAt: string;
}

const CLUB_ACCESS: readonly ClubAccess[] = ["admin", "coach", "assistant"];

const memoryFallback = new Map<string, StoredClubCache>();

let writeChain: Promise<void> = Promise.resolve();

export function isCacheAvailable(): boolean {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const store = db.objectStoreNames.contains(STORE_NAME)
        ? req.transaction?.objectStore(STORE_NAME)
        : db.createObjectStore(STORE_NAME, { keyPath: "key" });
      // The pre-0.2 client stored its writable state under this key; the cache is read-only.
      store?.delete(LEGACY_KEY);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB."));
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.length > 0 ? value : null;
}

function isClubAccess(value: unknown): value is ClubAccess {
  return typeof value === "string" && (CLUB_ACCESS as readonly string[]).includes(value);
}

function parseAssistant(value: unknown): Assistant | null {
  const record = asRecord(value);
  if (!record) return null;
  const userId = nonEmptyString(record["userId"]);
  const handle = nonEmptyString(record["handle"]);
  if (userId === null || handle === null) return null;
  return { userId, handle };
}

function parsePlayer(value: unknown, clubId: string): Player | null {
  const record = asRecord(value);
  if (!record) return null;
  const id = nonEmptyString(record["id"]);
  const fullName = nonEmptyString(record["fullName"]);
  if (id === null || fullName === null) return null;

  const group = isPlayerGroup(record["group"]) ? record["group"] : DEFAULT_PLAYER_GROUP;
  const rawRating = record["rating"];
  const rating = typeof rawRating === "number" && Number.isFinite(rawRating) ? rawRating : null;

  return {
    id,
    clubId,
    fullName,
    kibitzId: typeof record["kibitzId"] === "string" ? record["kibitzId"] : "",
    rating,
    group,
  };
}

function parseClub(value: unknown): Club | null {
  const record = asRecord(value);
  if (!record) return null;

  const id = nonEmptyString(record["id"]);
  const name = nonEmptyString(record["name"]);
  const coachUserId = nonEmptyString(record["coachUserId"]);
  const coachHandle = nonEmptyString(record["coachHandle"]);
  const access = record["access"];
  if (
    id === null ||
    name === null ||
    coachUserId === null ||
    coachHandle === null ||
    !isClubAccess(access)
  ) {
    return null;
  }

  const rawAssistants = record["assistants"];
  const assistants = Array.isArray(rawAssistants)
    ? rawAssistants.map(parseAssistant).filter((entry): entry is Assistant => entry !== null)
    : [];

  const rawPlayers = record["players"];
  const players = Array.isArray(rawPlayers)
    ? rawPlayers
        .map((entry) => parsePlayer(entry, id))
        .filter((entry): entry is Player => entry !== null)
    : [];

  return {
    id,
    name,
    coachUserId,
    coachHandle,
    access,
    assistants,
    players,
    createdAt: typeof record["createdAt"] === "string" ? record["createdAt"] : "",
    updatedAt: typeof record["updatedAt"] === "string" ? record["updatedAt"] : "",
  };
}

export function parseCachedClubs(value: unknown): CachedClubSnapshot | null {
  const record = asRecord(value);
  if (!record) return null;
  if (record["schemaVersion"] !== 1) return null;

  const viewerSub = nonEmptyString(record["viewerSub"]);
  const rawClubs = record["clubs"];
  if (viewerSub === null || !Array.isArray(rawClubs)) return null;

  const clubs = rawClubs.map(parseClub).filter((club): club is Club => club !== null);
  return { viewerSub, clubs };
}

async function performSave(record: StoredClubCache): Promise<void> {
  if (!isCacheAvailable()) {
    memoryFallback.set(record.key, record);
    return;
  }

  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to save the club cache."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
  } finally {
    db.close();
  }
}

async function performDelete(): Promise<void> {
  memoryFallback.delete(CACHE_KEY);
  if (!isCacheAvailable()) return;

  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to clear the club cache."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
  } finally {
    db.close();
  }
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const next = writeChain.then(task);
  writeChain = next.catch(() => undefined);
  return next;
}

export function saveClubCache(viewerSub: string, clubs: Club[]): Promise<void> {
  const record: StoredClubCache = {
    key: CACHE_KEY,
    schemaVersion: 1,
    viewerSub,
    clubs,
    savedAt: new Date().toISOString(),
  };
  return enqueue(() => performSave(record));
}

export function clearClubCache(): Promise<void> {
  return enqueue(performDelete);
}

export async function loadClubCache(): Promise<CachedClubSnapshot | null> {
  if (!isCacheAvailable()) {
    return parseCachedClubs(memoryFallback.get(CACHE_KEY) ?? null);
  }

  const db = await openDb();
  let record: unknown;
  try {
    record = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(CACHE_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Failed to load the club cache."));
      tx.onerror = () => reject(tx.error ?? new Error("Failed to load the club cache."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
  } finally {
    db.close();
  }

  return parseCachedClubs(record);
}
