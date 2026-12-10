// Whereabouts’ storage keys ('wa-…'), kept apart from the other games on the site.
import { keysFor } from '../../common/storage.js';

export const KEYS = keysFor('wa-');
// localStorage: the host's settings, so their next room starts with them
export const PREFS_KEY = 'wa-prefs';
// sessionStorage: this tab's own marks on the list of places and on the other players, for the round in hand (see notes.js)
export const NOTES_KEY = 'wa-notes';
