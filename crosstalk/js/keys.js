// Crosstalk's storage keys ('ct-…'), kept apart from the other games on the site.
import { keysFor } from '../../common/storage.js';

export const KEYS = keysFor('ct-');
// localStorage: the host's word list and settings, so their next room starts with them
export const PREFS_KEY = 'ct-prefs';
