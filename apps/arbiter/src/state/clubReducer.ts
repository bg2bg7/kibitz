import type { Club, Player, PlayerDraft } from "../domain/club";

export interface ArbiterState {
  clubs: Club[];
  activeClubId: string | null;
}

export const EMPTY_ARBITER_STATE: ArbiterState = { clubs: [], activeClubId: null };

export type ArbiterAction =
  | { type: "hydrate"; clubs: Club[]; activeClubId: string | null }
  | { type: "addClub"; club: Club }
  | { type: "renameClub"; clubId: string; name: string }
  | { type: "deleteClub"; clubId: string }
  | { type: "selectClub"; clubId: string }
  | { type: "addPlayer"; clubId: string; player: Player }
  | { type: "updatePlayer"; clubId: string; playerId: string; draft: PlayerDraft }
  | { type: "deletePlayer"; clubId: string; playerId: string };

export function clubReducer(state: ArbiterState, action: ArbiterAction): ArbiterState {
  switch (action.type) {
    case "hydrate": {
      const activeClubId =
        action.activeClubId !== null && action.clubs.some((c) => c.id === action.activeClubId)
          ? action.activeClubId
          : (action.clubs[0]?.id ?? null);
      return { clubs: action.clubs, activeClubId };
    }
    case "addClub":
      return { clubs: [...state.clubs, action.club], activeClubId: action.club.id };
    case "renameClub": {
      const name = action.name.trim();
      if (!name) return state;
      if (!state.clubs.some((club) => club.id === action.clubId)) return state;
      return {
        ...state,
        clubs: state.clubs.map((club) => (club.id === action.clubId ? { ...club, name } : club)),
      };
    }
    case "deleteClub": {
      if (!state.clubs.some((club) => club.id === action.clubId)) return state;
      const clubs = state.clubs.filter((club) => club.id !== action.clubId);
      const activeClubId =
        state.activeClubId === action.clubId ? (clubs[0]?.id ?? null) : state.activeClubId;
      return { clubs, activeClubId };
    }
    case "selectClub":
      if (!state.clubs.some((club) => club.id === action.clubId)) return state;
      return { ...state, activeClubId: action.clubId };
    case "addPlayer": {
      if (!state.clubs.some((club) => club.id === action.clubId)) return state;
      return {
        ...state,
        clubs: state.clubs.map((club) =>
          club.id === action.clubId ? { ...club, players: [...club.players, action.player] } : club,
        ),
      };
    }
    case "updatePlayer": {
      const club = state.clubs.find((c) => c.id === action.clubId);
      if (!club || !club.players.some((player) => player.id === action.playerId)) return state;
      return {
        ...state,
        clubs: state.clubs.map((c) =>
          c.id === action.clubId
            ? {
                ...c,
                players: c.players.map((player) =>
                  player.id === action.playerId ? { ...player, ...action.draft } : player,
                ),
              }
            : c,
        ),
      };
    }
    case "deletePlayer": {
      const club = state.clubs.find((c) => c.id === action.clubId);
      if (!club || !club.players.some((player) => player.id === action.playerId)) return state;
      return {
        ...state,
        clubs: state.clubs.map((c) =>
          c.id === action.clubId
            ? { ...c, players: c.players.filter((player) => player.id !== action.playerId) }
            : c,
        ),
      };
    }
  }
}

export function findActiveClub(state: ArbiterState): Club | null {
  if (state.activeClubId === null) return null;
  return state.clubs.find((club) => club.id === state.activeClubId) ?? null;
}
