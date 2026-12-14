import { dgettext } from 'gettext';

import { Logger } from '../../../shared/utilities/utilityLogger.js';

// Private Constant
const DATA_DOMAIN = 'all-in-one-clipboard-content';

/**
 * EmojiJsonParser
 *
 * Parses the categorized emojis.json format into a flat list of standardized emoji objects.
 * Applies localization to category names, emoji names, and keywords.
 */
export class EmojiJsonParser {
    // ========================================================================
    // Initialization
    // ========================================================================

    /**
     * Initializes the parser.
     *
     * @param {string} [extensionUUID] The UUID of the extension, for logging purposes.
     */
    constructor(extensionUUID = 'EmojiJsonParser') {
        this._uuid = extensionUUID;
    }

    /**
     * Transforms the raw parsed data from the emojis.json file.
     *
     * @param {Object} jsonData The object parsed directly from emojis.json.
     * @returns {Array<Object>} The emoji items with stable category slugs and localized display names.
     */
    parse(jsonData) {
        const rawCategoryData = jsonData.data;
        const standardizedData = [];

        if (!Array.isArray(rawCategoryData)) {
            Logger.error(`Input data is not an array of categories.`);
            return [];
        }

        for (const category of rawCategoryData) {
            if (!category || typeof category.name !== 'string' || typeof category.slug !== 'string' || !category.slug.trim() || !Array.isArray(category.emojis)) {
                continue;
            }

            const categorySlug = category.slug.trim();
            const categoryName = dgettext(DATA_DOMAIN, category.name.trim());

            for (const rawEmojiEntry of category.emojis) {
                if (rawEmojiEntry && typeof rawEmojiEntry.emoji === 'string' && typeof rawEmojiEntry.name === 'string') {
                    const codepoints = rawEmojiEntry.codepoints || [];
                    const strippedCodepoints = codepoints.map((c) => c.replace(/^u\+/i, ''));

                    standardizedData.push({
                        char: rawEmojiEntry.emoji,
                        name: dgettext(DATA_DOMAIN, rawEmojiEntry.name),
                        category: categoryName,
                        categorySlug,
                        skinToneSupport: rawEmojiEntry.skin_tone_support || false,
                        keywords: [...codepoints, ...strippedCodepoints, ...(Array.isArray(rawEmojiEntry.keywords) ? rawEmojiEntry.keywords.map((k) => dgettext(DATA_DOMAIN, k)) : [])],
                        codepoints: codepoints,
                    });
                }
            }
        }
        return standardizedData;
    }
}
