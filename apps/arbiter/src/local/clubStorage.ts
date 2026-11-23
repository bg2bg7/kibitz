import {
  DEFAULT_PLAYER_GROUP,
  isPlayerGroup,
  type Club,
  type Player,
} from "../domain/club";
import type { ArbiterState } from "../state/clubReducer";

const DB_NAME = "kibitz-arbiter";
const DB_VERSION = 1;
const STORE_NAME = "appState";
const STATE_KEY = "arbiter-state";

interface StoredArbiterState {
  key: typeof STATE_KEY;
  schemaVersion: 1;
  clubs: Club[];
  activeClubId: string | null;
  updatedAt: string;
}

const memoryFallback = new Map<string, StoredArbiterState>();

let writeChain: Promise<void> = Promise.resolve();

export function isLocalPersistenceAvailable(): boolean {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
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

function parsePlayer(value: unknown): Player | null {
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
    fullName,
    kibitzId: typeof record["kibitzId"] === "string" ? record["kibitzId"] : "",
    group,
    rating,
    notes: typeof record["notes"] === "string" ? record["notes"] : "",
  };
}

function parseClub(value: unknown): Club | null {
  const record = asRecord(value);
  if (!record) return null;
  const id = nonEmptyString(record["id"]);
  const name = nonEmptyString(record["name"]);
  if (id === null || name === null) return null;

  const rawPlayers = record["players"];
  const players = Array.isArray(rawPlayers)
    ? rawPlayers.map(parsePlayer).filter((player): player is Player => player !== null)
    : [];

  return { id, name, players };
}

export function parseArbiterState(value: unknown): ArbiterState | null {
  const record = asRecord(value);
  if (!record) return null;
  if (record["schemaVersion"] !== 1) return null;
  const rawClubs = record["clubs"];
  if (!Array.isArray(rawClubs)) return null;

  const clubs = rawClubs.map(parseClub).filter((club): club is Club => club !== null);
  const storedActiveId = record["activeClubId"];
  const activeClubId =
    typeof storedActiveId === "string" && clubs.some((club) => club.id === storedActiveId)
      ? storedActiveId
      : (clubs[0]?.id ?? null);

  return { clubs, activeClubId };
}

async function performSave(record: StoredArbiterState): Promise<void> {
  if (!isLocalPersistenceAvailable()) {
    memoryFallback.set(record.key, record);
    return;
  }

  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to save local club data."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
  } finally {
    db.close();
  }
}

export function saveArbiterState(state: ArbiterState): Promise<void> {
  const record: StoredArbiterState = {
    key: STATE_KEY,
    schemaVersion: 1,
    clubs: state.clubs,
    activeClubId: state.activeClubId,
    updatedAt: new Date().toISOString(),
  };
  const task = writeChain.then(() => performSave(record));
  writeChain = task.catch(() => undefined);
  return task;
}

export async function loadArbiterState(): Promise<ArbiterState | null> {
  if (!isLocalPersistenceAvailable()) {
    return parseArbiterState(memoryFallback.get(STATE_KEY) ?? null);
  }

  const db = await openDb();
  let record: unknown;
  try {
    record = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Failed to load local club data."));
      tx.onerror = () => reject(tx.error ?? new Error("Failed to load local club data."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
  } finally {
    db.close();
  }

  return parseArbiterState(record);
}
