/**
 * The complete set of texts Hall may exchange in a game: there is no free-text chat.
 * These arrays are the only phrases the UI offers and the only phrases the bot replies with.
 */
export const OPENING_PHRASES = [
  "Good luck!",
  "Have fun!",
  "Nice opening.",
  "Take your time.",
] as const;

export const POSTGAME_PHRASES = [
  "Good game!",
  "Well played.",
  "Thanks for the game.",
  "Rematch?",
] as const;

export type OpeningPhrase = (typeof OPENING_PHRASES)[number];
export type PostgamePhrase = (typeof POSTGAME_PHRASES)[number];

export function isOpeningPhrase(text: string): text is OpeningPhrase {
  return (OPENING_PHRASES as readonly string[]).includes(text);
}

export function isPostgamePhrase(text: string): text is PostgamePhrase {
  return (POSTGAME_PHRASES as readonly string[]).includes(text);
}
