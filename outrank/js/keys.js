// Outrank's storage keys ('or-…'), kept apart from the other games on the site.
import { keysFor } from '../../common/storage.js';

export const KEYS = keysFor('or-');
// localStorage: whether this browser confirms moves with a second tap (see confirmOn in ui.js)
export const CONFIRM_KEY = 'or-confirm';
// localStorage: how each daily deal played in this browser went, by date (see daily.js)
export const DAILY_KEY = 'or-daily';
