import { Logger } from '../utilities/utilityLogger.js';

const menuRegistry = new Map();

// ========================================================================
// Internal Loaders
// ========================================================================

/**
 * Loads the menu definition for a canonical tab ID.
 * Feature directories preserve capitalization while module names start with a lowercase word.
 *
 * @param {string} sectionId Canonical tab ID from the schema.
 * @returns {Promise<object|null>} Section definition or null.
 */
async function loadMenuDefinition(sectionId) {
    if (!/^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/.test(sectionId)) {
        Logger.warn(`Ignoring invalid menu section ID '${sectionId}'.`);
        return null;
    }

    const [firstWord, ...remainingWords] = sectionId.split(' ');
    const directory = sectionId.replaceAll(' ', '');
    const moduleName = firstWord.toLowerCase() + remainingWords.join('');
    const exportName = `MenuDefinition${moduleName[0].toUpperCase()}${moduleName.slice(1)}`;

    try {
        const module = await import(`../../features/${directory}/integrations/${moduleName}MenuDefinition.js`);
        const definition = module[exportName];
        if (definition?.id !== sectionId) {
            Logger.warn(`Expected '${exportName}' with ID '${sectionId}' in '${moduleName}MenuDefinition.js'.`);
            return null;
        }
        return definition;
    } catch (e) {
        Logger.error(`Failed to load main menu definition '${sectionId}': ${e.message}`);
        return null;
    }
}

// ========================================================================
// Registration
// ========================================================================

/**
 * Registers menu sections in schema order regardless of the user's display order.
 *
 * @param {Gio.Settings} settings Extension settings.
 * @returns {Promise<void>} Resolves when registration completes.
 */
export async function initializeMenuRegistry(settings) {
    const sectionIds = settings.settings_schema.get_key('tab-order').get_default_value().get_strv();
    const definitions = await Promise.all(sectionIds.map(loadMenuDefinition));

    menuRegistry.clear();
    for (const definition of definitions) {
        if (definition) {
            menuRegistry.set(definition.id, definition);
        }
    }
}

// ========================================================================
// Queries
// ========================================================================

/**
 * Returns a section definition by ID.
 *
 * @param {string} sectionId Section ID.
 * @returns {object|null} Section definition or null.
 */
export function getMenuSectionById(sectionId) {
    if (!sectionId) {
        return null;
    }

    const directMatch = menuRegistry.get(sectionId);
    if (directMatch) {
        return directMatch;
    }

    const cleanKey = String(sectionId).replace(/\s+/g, '').toLowerCase();
    for (const [key, section] of menuRegistry.entries()) {
        if (key.replace(/\s+/g, '').toLowerCase() === cleanKey) {
            return section;
        }
    }

    return null;
}

/**
 * Returns ordered section definitions that are currently available.
 *
 * @returns {Array<object>} Ordered section definitions.
 */
export function getMenuOrderedSections() {
    return Array.from(menuRegistry.values());
}

/**
 * Resolves a section definition by canonical ID or localized title.
 *
 * @param {string} identifier Canonical ID or localized title.
 * @returns {object|null} Section definition or null.
 */
export function resolveMenuSection(identifier) {
    if (!identifier || typeof identifier !== 'string') {
        return null;
    }

    const byId = getMenuSectionById(identifier);
    if (byId) {
        return byId;
    }

    const lowerIdentifier = identifier.toLowerCase();
    return getMenuOrderedSections().find((section) => typeof section.name === 'function' && section.name().toLowerCase() === lowerIdentifier) ?? null;
}

/**
 * Returns a section definition by resolving its localized title.
 *
 * @param {string} translatedName Localized name.
 * @returns {object|null} Section definition or null.
 */
export function getMenuSectionByLocalizedName(translatedName) {
    return resolveMenuSection(translatedName);
}
