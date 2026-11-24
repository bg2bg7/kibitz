import { resolveApiUrl } from "@suite/ui";
import type {
  Club,
  ClubCreateInput,
  ClubUpdateInput,
  ClubsResponse,
  Player,
  PlayerDraft,
} from "../shared/arbiter.js";
import type {
  HallTournamentSummary,
  RatingBatchResponse,
  RatingGameInput,
  RatingGameRecord,
} from "../shared/ratings.js";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

export function getArbiterApiBaseUrl(): string {
  return resolveApiUrl("arbiter", { env: VITE_ENV });
}

/** HTTP failure from the Arbiter API. `status` is 0 when the network itself failed. */
export class ArbiterApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ArbiterApiError";
    this.status = status;
  }
}

function readError(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || !("error" in payload)) return null;
  const error = payload.error;
  return typeof error === "string" && error.length > 0 ? error : null;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${getArbiterApiBaseUrl()}${path}`, {
      method,
      credentials: "include",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ArbiterApiError("Could not reach the Arbiter API. Check your connection.", 0);
  }

  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message = readError(payload) ?? `Arbiter API request failed (HTTP ${response.status}).`;
    throw new ArbiterApiError(message, response.status);
  }

  if (payload === null || typeof payload !== "object") {
    throw new ArbiterApiError("Arbiter API returned an unreadable response.", response.status);
  }
  return payload as T;
}

export async function fetchClubs(): Promise<ClubsResponse> {
  return request<ClubsResponse>("GET", "/api/clubs");
}

export async function createClub(input: ClubCreateInput): Promise<Club> {
  const body = await request<{ club: Club }>("POST", "/api/clubs", input);
  return body.club;
}

export async function updateClub(clubId: string, input: ClubUpdateInput): Promise<Club> {
  const body = await request<{ club: Club }>(
    "PATCH",
    `/api/clubs/${encodeURIComponent(clubId)}`,
    input,
  );
  return body.club;
}

export async function deleteClub(clubId: string): Promise<void> {
  await request<{ ok: true }>("DELETE", `/api/clubs/${encodeURIComponent(clubId)}`);
}

export async function addAssistant(clubId: string, handle: string): Promise<Club> {
  const body = await request<{ club: Club }>(
    "POST",
    `/api/clubs/${encodeURIComponent(clubId)}/assistants`,
    { handle },
  );
  return body.club;
}

export async function removeAssistant(clubId: string, userId: string): Promise<Club> {
  const body = await request<{ club: Club }>(
    "DELETE",
    `/api/clubs/${encodeURIComponent(clubId)}/assistants/${encodeURIComponent(userId)}`,
  );
  return body.club;
}

export async function createPlayer(clubId: string, draft: PlayerDraft): Promise<Player> {
  const body = await request<{ player: Player }>(
    "POST",
    `/api/clubs/${encodeURIComponent(clubId)}/players`,
    draft,
  );
  return body.player;
}

export async function updatePlayer(
  clubId: string,
  playerId: string,
  draft: PlayerDraft,
): Promise<Player> {
  const body = await request<{ player: Player }>(
    "PATCH",
    `/api/clubs/${encodeURIComponent(clubId)}/players/${encodeURIComponent(playerId)}`,
    draft,
  );
  return body.player;
}

export async function deletePlayer(clubId: string, playerId: string): Promise<void> {
  await request<{ ok: true }>(
    "DELETE",
    `/api/clubs/${encodeURIComponent(clubId)}/players/${encodeURIComponent(playerId)}`,
  );
}

export async function fetchRatingGames(clubId: string): Promise<RatingGameRecord[]> {
  const body = await request<{ games: RatingGameRecord[] }>(
    "GET",
    `/api/clubs/${encodeURIComponent(clubId)}/rating-games`,
  );
  return body.games;
}

export async function fetchHallTournaments(clubId: string): Promise<HallTournamentSummary[]> {
  const body = await request<{ tournaments: HallTournamentSummary[] }>(
    "GET",
    `/api/clubs/${encodeURIComponent(clubId)}/hall-tournaments`,
  );
  return body.tournaments;
}

export async function rateHallTournament(
  clubId: string,
  tournamentId: string,
): Promise<RatingBatchResponse> {
  return request<RatingBatchResponse>(
    "POST",
    `/api/clubs/${encodeURIComponent(clubId)}/rating-batches/hall`,
    { tournamentId },
  );
}

export async function rateFreePlayBatch(
  clubId: string,
  games: ReadonlyArray<Pick<RatingGameInput, "whitePlayerId" | "blackPlayerId" | "result">>,
): Promise<RatingBatchResponse> {
  return request<RatingBatchResponse>(
    "POST",
    `/api/clubs/${encodeURIComponent(clubId)}/rating-batches/free-play`,
    { games },
  );
}
