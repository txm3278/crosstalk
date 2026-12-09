// Crosstalk's storage keys ('ct-…'), on top of the site's shared storage helpers.
import { keysFor } from '../../common/storage.js';

export * from '../../common/storage.js';
export const KEYS = keysFor('ct-');
