// Whereabouts’ storage keys ('wa-…'), kept apart from the other games on the site.
import { keysFor } from '../../common/storage.js';

export const KEYS = keysFor('wa-');
// localStorage: the host's settings, so their next room starts with them
export const PREFS_KEY = 'wa-prefs';
