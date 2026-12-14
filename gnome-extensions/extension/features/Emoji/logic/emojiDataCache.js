import { IOResource } from '../../../shared/utilities/utilityIO.js';
import { Logger } from '../../../shared/utilities/utilityLogger.js';
import { ResourceItem } from '../../../shared/constants/storagePaths.js';

import { EmojiJsonParser } from '../parsers/emojiJsonParser.js';

// Unicode Control Characters
const ZWJ_CHAR = '\u200D';
const VS16_CHAR = '\uFE0F';

// ========================================================================
// State
// ========================================================================

let _cachePromise = null;

/**
 * Loads the skin tone support and localized category names shared by the Emoji tab.
 *
 * @returns {Promise<{skinnableChars: Set<string>, categoryNames: Map<string, string>}>} The cached emoji metadata.
 */
export function getEmojiMetadata() {
    if (_cachePromise) {
        return _cachePromise;
    }

    _cachePromise = (async () => {
        try {
            const rawData = await IOResource.readJson(ResourceItem.EMOJI);
            Logger.assert(rawData, 'Failed to load emojis.json from GResource.', 'EmojiDataCache');

            const parser = new EmojiJsonParser();
            const emojiData = parser.parse(rawData);

            const skinnableChars = new Set();
            const categoryNames = new Map();
            for (const item of emojiData) {
                categoryNames.set(item.categorySlug, item.category);
                if (item.skinToneSupport && !item.char.includes(ZWJ_CHAR)) {
                    const baseChar = item.char.endsWith(VS16_CHAR) ? item.char.slice(0, -1) : item.char;
                    skinnableChars.add(baseChar);
                }
            }

            return { skinnableChars, categoryNames };
        } catch (e) {
            Logger.error(`Failed to load emoji metadata: ${e.message}`);
            _cachePromise = null;
            return { skinnableChars: new Set(), categoryNames: new Map() };
        }
    })();

    return _cachePromise;
}

/**
 * Clears the cached emoji metadata.
 * This should be called from the main extension's disable() method.
 * It ensures a clean state on extension reload, which is crucial for development.
 */
export function destroyEmojiMetadataCache() {
    _cachePromise = null;
}
