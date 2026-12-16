import { Logger } from '../../../shared/utilities/utilityLogger.js';

import { getClipboardOrder } from '../definitions/clipboardOrder.js';
import { defaultItemActions, ensureClipboardDefinition } from './clipboardDefinition.js';

/**
 * ClipboardRegistry
 *
 * Dynamically loads clipboard definitions and executes their declared hooks.
 */
export class ClipboardRegistry {
    // ========================================================================
    // Initialization
    // ========================================================================

    /**
     * Create a Clipboard registry.
     *
     * @param {Array<object>} definitionEntries Ordered definition entries.
     * @param {Gio.Settings|null} settings Extension settings instance.
     */
    constructor(definitionEntries = getClipboardOrder(), settings = null) {
        this._definitionEntries = definitionEntries;
        this._settings = settings;
        this._definitions = new Map();
        this._initializePromise = null;
    }

    /**
     * Initialize and load all clipboard definitions.
     *
     * @returns {Promise<void>} Initialization promise.
     */
    async initialize() {
        if (this._initializePromise) {
            return this._initializePromise;
        }

        this._initializePromise = (async () => {
            this._definitions.clear();

            const loadedDefinitions = await Promise.all(this._definitionEntries.map((definitionEntry) => this._loadDefinition(definitionEntry)));

            loadedDefinitions.filter(Boolean).forEach((definition) => {
                this._definitions.set(definition.id, definition);
            });
        })();

        return this._initializePromise;
    }

    // ========================================================================
    // Queries
    // ========================================================================

    /**
     * Get a definition by item type.
     *
     * @param {string} id Definition ID.
     * @returns {ClipboardDefinition|null} Definition or null.
     */
    getDefinition(id) {
        return this._definitions.get(id) || null;
    }

    /**
     * Get style configuration for a clipboard item.
     *
     * @param {Object} item Clipboard item.
     * @returns {Object|null} The style configuration.
     */
    getItemStyle(item) {
        const type = item.type;
        if (!type) return null;
        const definition = this.getDefinition(type);
        return definition ? definition.styling : null;
    }

    /**
     * Get search terms for an item type.
     *
     * @param {Object} item Clipboard item.
     * @returns {Array<string>} List of searchable strings.
     */
    getSearchTerms(item) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.getSearchTerms) {
            return definition.getSearchTerms(item);
        }
        return [item.text, item.preview];
    }

    /**
     * Get the paste shortcut for an item type.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} [options] Copy options.
     * @returns {'ctrl-v'|'shift-insert'|null} The paste shortcut.
     */
    getPasteShortcut(item, options = {}) {
        const definition = this.getDefinition(item?.type);
        if (!definition || !definition.copyOptions || !definition.copyOptions.getPasteShortcut) {
            Logger.error(`ClipboardRegistry: Definition for type '${item?.type}' is missing copyOptions.getPasteShortcut.`);
            return null;
        }
        const shortcut = definition.copyOptions.getPasteShortcut;
        if (typeof shortcut === 'function') {
            const context = {
                ...options,
                settings: options.settings || this._settings,
            };
            return shortcut(item, context);
        }
        return shortcut;
    }

    // ========================================================================
    // Copy Operations
    // ========================================================================

    /**
     * Copy an item using its declared definition copy options.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} [options] Options containing storage, manager, and settings.
     * @returns {Promise<boolean>} True if successful.
     */
    async copyItemToClipboard(item, options = {}) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.copyOptions && definition.copyOptions.copyItemToClipboard) {
            const context = {
                ...options,
                registry: this,
                settings: options.settings || this._settings,
            };
            return await definition.copyOptions.copyItemToClipboard(item, context);
        }
        return false;
    }

    /**
     * Get a multi-step copy queue if supported by the item definition.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} [options] Options containing storage, manager, and settings.
     * @returns {Promise<Array<Object>|null>} Array of queue action items or null.
     */
    async getCopyQueue(item, options = {}) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.copyOptions && definition.copyOptions.getCopyQueue) {
            const context = {
                ...options,
                registry: this,
                settings: options.settings || this._settings,
            };
            return await definition.copyOptions.getCopyQueue(item, context);
        }
        return null;
    }

    /**
     * Get the copy mode for an item type.
     *
     * @param {Object} item Clipboard item.
     * @returns {'string'|'blob'} Copy mode.
     */
    getCopyMode(item) {
        const definition = this.getDefinition(item.type);
        return definition && definition.copyOptions ? definition.copyOptions.copyMode || 'string' : 'string';
    }

    /**
     * Serialize an item to its string representation.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} [options] Options containing textContents, manager, and settings.
     * @returns {Promise<string>} The serialized content string.
     */
    async serializeItem(item, options = {}) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.copyOptions && definition.copyOptions.serializeItem) {
            const context = {
                ...options,
                registry: this,
                settings: options.settings || this._settings,
            };
            return await definition.copyOptions.serializeItem(item, context);
        }
        return '';
    }

    /**
     * Copy a batch of items using their declared definition copy options.
     *
     * @param {Array<Object>} items Clipboard items.
     * @param {Object} [options] Options containing storage, manager, and settings.
     * @returns {Promise<boolean>} True if handled as a batch.
     */
    async copyBatchToClipboard(items, options = {}) {
        if (!items || items.length === 0) return false;
        const firstType = items[0]?.type;
        const definition = this.getDefinition(firstType);
        if (definition && definition.copyOptions && definition.copyOptions.copyBatchToClipboard) {
            const context = {
                ...options,
                registry: this,
                settings: options.settings || this._settings,
            };
            return await definition.copyOptions.copyBatchToClipboard(items, context);
        }
        return false;
    }

    // ========================================================================
    // View Configuration
    // ========================================================================

    /**
     * Configure the view representation of an item.
     *
     * @param {Object} config The view config to populate.
     * @param {Object} item Clipboard item.
     * @param {Object} options View context.
     */
    configureView(config, item, options = {}) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.configureView) {
            definition.configureView(config, item, {
                ...options,
                definition,
                settings: options.settings || this._settings,
            });
        } else {
            config.text = item.preview || item.text || '';
        }
    }

    /**
     * Create action buttons for an item through its definition or default actions.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} options Action options.
     * @returns {Array<St.Button>} Action buttons.
     */
    createItemActions(item, options) {
        const definition = this.getDefinition(item?.type);
        if (definition && definition.createActions) {
            return definition.createActions(item, options);
        }
        return defaultItemActions.createActions(item, options);
    }

    /**
     * Resolve the number of action buttons for an item.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} options Action options.
     * @returns {number} The count of action buttons.
     */
    resolveItemActionCount(item, options) {
        const definition = this.getDefinition(item?.type);
        if (definition && definition.getActionCount) {
            return definition.getActionCount(item, options);
        }
        return defaultItemActions.getActionCount(item, options);
    }

    /**
     * Build a view fingerprint through an item's definition.
     *
     * @param {Object} config View config.
     * @param {Object} item Clipboard item.
     * @param {Object} options Render options.
     * @returns {string} View fingerprint.
     */
    getViewFingerprint(config, item, options = {}) {
        const configFingerprint = config._fingerprint || '';
        const definition = this.getDefinition(item.type);
        const viewFingerprint =
            definition && definition.getViewFingerprint
                ? definition.getViewFingerprint(config, item, {
                      ...options,
                      definition,
                      settings: options.settings || this._settings,
                  })
                : config.text || '';
        return [configFingerprint, viewFingerprint].join('|');
    }

    /**
     * Get optional grid badge metadata through an item's definition.
     *
     * @param {Object} config View config.
     * @param {Object} item Clipboard item.
     * @param {Object} options Render options.
     * @returns {Object|null} Badge metadata or null.
     */
    getGridBadge(config, item, options = {}) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.getGridBadge) {
            return definition.getGridBadge(config, item, {
                ...options,
                definition,
                settings: options.settings || this._settings,
            });
        }
        return null;
    }

    /**
     * Get shell-level view metadata through an item's definition.
     *
     * @param {Object} config View config.
     * @param {Object} item Clipboard item.
     * @param {Object} options Render options.
     * @returns {Object} View metadata.
     */
    getViewMetadata(config, item, options = {}) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.getViewMetadata) {
            return (
                definition.getViewMetadata(config, item, {
                    ...options,
                    definition,
                    settings: options.settings || this._settings,
                }) || {}
            );
        }
        return {};
    }

    // ========================================================================
    // Content Processing
    // ========================================================================

    /**
     * Extract clipboard content through registered definitions.
     *
     * @param {object} context Extraction context.
     * @returns {Promise<Object|null>} Extracted result or null.
     */
    async extractClipboardContent(context = {}) {
        await this.initialize();

        const extracted = await this._runExtractionAtIndex(this._getPriorityHookDefinitions('extract'), 0, context);
        if (!extracted) return null;

        const rootIntents = await this._resolveIntentCandidates(extracted, context);
        if (rootIntents.some((intent) => intent.suppressed)) {
            return { ...extracted, suppressed: true };
        }

        const allIntents = await this._resolveIntentDescendants(rootIntents, context);
        const sourceDefinition = this.getDefinition(extracted.type);
        const promotionField = sourceDefinition?.fullSpanIntentField;
        if (promotionField && typeof extracted[promotionField] === 'string') {
            const carrierContent = extracted[promotionField];
            const fullSpanIntents = rootIntents.filter((intent) => {
                const providerDef = this.getDefinition(intent.type);
                return providerDef?.intentField === promotionField && this._coversFullSource(intent, carrierContent);
            });
            if (fullSpanIntents.length === 1) {
                const [promotedIntent] = this._cleanIntentSpans(fullSpanIntents);
                const remainingIntents = allIntents.filter((intent) => intent.hash !== promotedIntent.hash);
                return {
                    ...promotedIntent,
                    intents: this._cleanIntentSpans(remainingIntents),
                };
            }
        }

        extracted.intents = this._cleanIntentSpans(allIntents);
        return extracted;
    }

    /**
     * Resolve actionable intent items from content across all registered definitions.
     *
     * @param {object} result Processor result to scan for intents.
     * @param {object} context Intent resolution context containing settings.
     * @returns {Promise<Array<object>>} List of resolved intent results.
     */
    async resolveIntents(result, context = {}) {
        const candidates = await this._resolveIntentCandidates(result, context);
        return this._cleanIntentSpans(candidates);
    }

    /**
     * Resolve intent candidates while retaining spans for ordering and promotion.
     *
     * @param {object} result Source carrier or intent result to scan.
     * @param {object} context Intent resolution context.
     * @returns {Promise<Array<object>>} Intent candidates with source spans.
     * @private
     */
    async _resolveIntentCandidates(result, context = {}) {
        if (!result) return [];

        const settings = context.settings ?? this._settings;

        await this.initialize();

        // Applicability
        const definitions = this._getPeerHookDefinitions('extractIntents').filter((definition) => {
            if (!context.allowSelf && definition.id === result.type) return false;
            if (result.type && definition.intentSources && !definition.intentSources.includes(result.type)) return false;
            if (definition.intentField && !result[definition.intentField]) return false;
            if (!this._shouldResolveIntentProvider(definition, result, settings)) return false;
            return true;
        });

        // Intent Execution
        const intentPromises = definitions.map(async (definition) => {
            try {
                const results = await definition.extractIntents(result, { ...context, definition, settings });
                const candidates = Array.isArray(results) ? results : [];
                const items = this._applyIntentSettings(definition, result, candidates, settings);
                return { providerId: definition.id, items };
            } catch (e) {
                Logger.warn(`Failed to resolve intents for definition ${definition.id}: ${e.message}`);
                return { providerId: definition.id, items: [] };
            }
        });

        const providerBatches = await Promise.all(intentPromises);

        // Validation
        const validIntents = [];
        for (const { providerId, items } of providerBatches) {
            for (const intent of items) {
                if (!intent || typeof intent.type !== 'string' || typeof intent.hash !== 'string') {
                    Logger.warn(`Discarded intent from provider ${providerId}: missing required type or hash.`);
                    continue;
                }

                const targetDefinition = this.getDefinition(intent.type);
                if (!targetDefinition || typeof targetDefinition.createItem !== 'function') {
                    Logger.warn(`Discarded intent from provider ${providerId}: unhandled target definition ${intent.type}.`);
                    continue;
                }

                validIntents.push(intent);
            }
        }

        // Natural Appearance Ordering
        validIntents.sort((a, b) => {
            const startA = a.startIndex ?? Number.MAX_SAFE_INTEGER;
            const startB = b.startIndex ?? Number.MAX_SAFE_INTEGER;
            if (startA !== startB) {
                return startA - startB;
            }

            const lenA = (a.endIndex ?? startA) - startA;
            const lenB = (b.endIndex ?? startB) - startB;
            if (lenA !== lenB) {
                return lenB - lenA;
            }

            return a.type.localeCompare(b.type);
        });

        // Content Deduplication
        const seenHashes = new Set();
        const finalIntents = [];
        for (const intent of validIntents) {
            if (seenHashes.has(intent.hash)) continue;
            seenHashes.add(intent.hash);
            finalIntents.push(intent);
        }

        return finalIntents;
    }

    /**
     * Apply per-source extraction settings while preserving full-span classification candidates.
     *
     * @param {ClipboardDefinition} definition Intent provider definition.
     * @param {object} source Source carrier being scanned.
     * @param {Array<object>} candidates Extracted intent candidates.
     * @param {Gio.Settings|null} settings Extension settings.
     * @returns {Array<object>} Candidates enabled for this source.
     * @private
     */
    _applyIntentSettings(definition, source, candidates, settings) {
        const sourceContent = definition.intentField ? source[definition.intentField] : null;
        const carrierField = this.getDefinition(source.type)?.fullSpanIntentField;
        const isPromotableCarrier = Boolean(carrierField && carrierField === definition.intentField && typeof sourceContent === 'string');
        const { fullSpanCandidates, embeddedCandidates } = this._partitionIntentCandidates(candidates, sourceContent, isPromotableCarrier);

        const policy = definition.intentSettings[source.type];
        let enabledCandidates = embeddedCandidates;
        if (policy?.enabledSetting && (!settings || !settings.get_boolean(policy.enabledSetting))) {
            enabledCandidates = [];
        }

        enabledCandidates.sort((a, b) => a.startIndex - b.startIndex || b.endIndex - a.endIndex);
        if (policy?.limitEnabledSetting && policy?.limitSetting && settings?.get_boolean(policy.limitEnabledSetting)) {
            const limit = settings.get_int(policy.limitSetting);
            enabledCandidates = enabledCandidates.slice(0, Math.max(0, limit));
        }

        return [...fullSpanCandidates, ...enabledCandidates];
    }

    /**
     * Skip disabled embedded extractors unless the source can still be classified as a primary item.
     *
     * @param {ClipboardDefinition} definition Intent provider definition.
     * @param {object} source Source carrier being scanned.
     * @param {Gio.Settings|null} settings Extension settings.
     * @returns {boolean} Whether extraction should run.
     * @private
     */
    _shouldResolveIntentProvider(definition, source, settings) {
        const policy = definition.intentSettings[source.type];
        if (!policy?.enabledSetting || settings?.get_boolean(policy.enabledSetting)) return true;

        const carrierField = this.getDefinition(source.type)?.fullSpanIntentField;
        return Boolean(carrierField && carrierField === definition.intentField);
    }

    /**
     * Partition candidates into full-source and embedded matches.
     *
     * @param {Array<object>} candidates Extracted intent candidates.
     * @param {string|null} sourceContent Source field value.
     * @param {boolean} isPromotableCarrier Whether full-source matches can become primary.
     * @returns {{fullSpanCandidates: Array<object>, embeddedCandidates: Array<object>}} Candidate groups.
     * @private
     */
    _partitionIntentCandidates(candidates, sourceContent, isPromotableCarrier) {
        const fullSpanCandidates = [];
        const embeddedCandidates = [];

        for (const candidate of candidates) {
            if (!candidate || typeof candidate.hash !== 'string' || !this._hasValidIntentSpan(candidate, sourceContent)) continue;

            if (isPromotableCarrier && this._coversFullSource(candidate, sourceContent)) {
                fullSpanCandidates.push(candidate);
            } else {
                embeddedCandidates.push(candidate);
            }
        }

        return { fullSpanCandidates, embeddedCandidates };
    }

    /**
     * Validate that a candidate span is inside its source field.
     *
     * @param {object} candidate Intent candidate.
     * @param {string|null} sourceContent Source field value.
     * @returns {boolean} True when the span is valid.
     * @private
     */
    _hasValidIntentSpan(candidate, sourceContent) {
        return (
            typeof sourceContent === 'string' &&
            typeof candidate.startIndex === 'number' &&
            typeof candidate.endIndex === 'number' &&
            candidate.startIndex >= 0 &&
            candidate.endIndex >= candidate.startIndex &&
            candidate.endIndex <= sourceContent.length
        );
    }

    /**
     * Check whether a candidate covers the complete non-whitespace source content.
     *
     * @param {object} candidate Intent candidate with source offsets.
     * @param {string} sourceContent Source content.
     * @returns {boolean} True when the candidate spans all non-whitespace source content.
     * @private
     */
    _coversFullSource(candidate, sourceContent) {
        if (!candidate || typeof sourceContent !== 'string') return false;
        const trimmedSource = sourceContent.trim();
        if (!trimmedSource) return false;

        const sourceStart = sourceContent.indexOf(trimmedSource);
        const sourceEnd = sourceStart + trimmedSource.length;
        return candidate.startIndex <= sourceStart && candidate.endIndex >= sourceEnd;
    }

    /**
     * Resolve intent descendants through the same provider pipeline.
     *
     * @param {Array<object>} roots Initial intent candidates.
     * @param {object} context Resolution context.
     * @returns {Promise<Array<object>>} Root and descendant intents.
     * @private
     */
    async _resolveIntentDescendants(roots, context) {
        const results = [...roots];
        const seenHashes = new Set(roots.map((intent) => intent.hash));
        const visitedSources = new Set();
        const expand = async (sources) => {
            const candidates = sources.filter((source) => {
                if (source.suppressed) return false;
                const sourceKey = `${source.type}:${source.hash}`;
                if (visitedSources.has(sourceKey)) return false;
                visitedSources.add(sourceKey);
                return true;
            });
            if (candidates.length === 0) return;

            const batches = await Promise.all(candidates.map((source) => this._resolveIntentCandidates(source, context)));
            const descendants = batches.flat().filter((intent) => {
                if (seenHashes.has(intent.hash)) return false;
                seenHashes.add(intent.hash);
                results.push(intent);
                return true;
            });

            await expand(descendants);
        };

        await expand(roots);

        return results;
    }

    /**
     * Remove resolver-only source offsets before item routing.
     *
     * @param {Array<object>} intents Intent candidates.
     * @returns {Array<object>} Clean intent results.
     * @private
     */
    _cleanIntentSpans(intents) {
        return intents.map(({ startIndex: _startIndex, endIndex: _endIndex, ...intent }) => intent);
    }

    /**
     * Create a clipboard item from a processor result.
     *
     * @param {Object} result Processor result.
     * @param {ClipboardStorage} storage Clipboard storage.
     * @returns {Promise<Object|null>} Clipboard item or null.
     */
    async createItemFromResult(result, storage) {
        await this.initialize();

        const definition = this.getDefinition(result.type);
        if (!definition || !definition.createItem) return null;

        return await definition.createItem(result, {
            definition,
            storage,
        });
    }

    /**
     * Run enrichment hooks for an item.
     *
     * @param {Object} item Clipboard item.
     * @param {object} context Enrichment context.
     * @returns {Promise<void>}
     */
    async enrichItem(item, context = {}) {
        await this.initialize();

        const definition = this.getDefinition(item.type);
        if (!definition) return;

        const enrichHooks = definition.enrichItem;
        if (enrichHooks.length === 0) return;

        await Promise.all(enrichHooks.map((hook) => hook(item, { ...context, definition })));
    }

    // ========================================================================
    // Maintenance
    // ========================================================================

    /**
     * Delete files associated with an item.
     *
     * @param {Object} item Clipboard item.
     * @param {ClipboardStorage} storage Clipboard storage.
     */
    deleteItemFiles(item, storage) {
        const definition = this.getDefinition(item.type);
        if (definition && definition.storageOptions && definition.storageOptions.deleteItemFiles) {
            definition.storageOptions.deleteItemFiles(item, storage);
        }
    }

    /**
     * Get the files referenced by all clipboard items.
     *
     * @param {Array<Object>} items Clipboard items.
     * @returns {Map<string, Set<string>>|null} Filenames by directory key or null if the collection is incomplete.
     */
    getReferencedFiles(items) {
        if (this._definitionEntries.some((definitionEntry) => !this.getDefinition(definitionEntry?.id))) return null;

        const validFilesMap = new Map();
        for (const item of items) {
            if (!item?.id) return null;

            const definition = this.getDefinition(item.type);
            if (!definition) return null;
            if (!definition.storageOptions) continue;
            if (!definition.storageOptions.collectGarbageFiles) return null;

            definition.storageOptions.collectGarbageFiles(item, validFilesMap);
        }

        return validFilesMap;
    }

    /**
     * Check if an item has full content backed by storage.
     *
     * @param {string} type Item type.
     * @returns {boolean} True if it has full content.
     */
    hasFullContent(type) {
        const definition = this.getDefinition(type);
        return definition?.hasFullContent || false;
    }

    /**
     * Apply fresh item fields onto an existing item while preserving identity.
     *
     * @param {Object} item Clipboard item.
     * @param {Object} freshItem Newly created item instance.
     * @private
     */
    _applyFreshItemFields(item, freshItem) {
        const preservedId = item.id;
        const preservedTimestamp = item.timestamp;
        const preservedPinned = item.is_pinned;

        Object.keys(item).forEach((key) => {
            if (key !== 'id' && key !== 'timestamp' && key !== 'is_pinned') {
                delete item[key];
            }
        });

        Object.assign(item, freshItem, {
            id: preservedId,
            timestamp: preservedTimestamp,
            ...(preservedPinned !== undefined ? { is_pinned: preservedPinned } : {}),
        });
    }

    /**
     * Resolve the primary content string of an item dynamically.
     *
     * @param {Object} item Clipboard item.
     * @param {ClipboardDefinition|null} definition Source definition if known.
     * @returns {string|null} Resolved content string.
     * @private
     */
    _resolveItemContent(item, definition = null) {
        if (definition) {
            const content = definition.resolveContent(item);
            if (content) return content;
        }

        const priorityDefinitions = this._getPriorityHookDefinitions('resolveContent');
        for (const candidateDefinition of priorityDefinitions) {
            const content = candidateDefinition.resolveContent(item);
            if (content) return content;
        }

        return item.preview || null;
    }

    /**
     * Reassign a broken item using the intent engines while preserving identity.
     *
     * @param {Object} item Clipboard item.
     * @param {object} context Healing context.
     * @param {ClipboardDefinition|null} [sourceDefinition] Optional source definition.
     * @returns {Promise<boolean>} True when the item was reassigned.
     * @private
     */
    async _reassignBrokenItem(item, context, sourceDefinition = null) {
        const definition = sourceDefinition || this.getDefinition(item.type);
        const content = this._resolveItemContent(item, definition);
        if (!content) return false;

        // Carrier Construction
        const carrier = {};
        for (const registeredDefinition of this._definitions.values()) {
            if (registeredDefinition.intentField) {
                carrier[registeredDefinition.intentField] = content;
            }
        }

        const candidates = await this._resolveIntentCandidates(carrier, { ...context, allowSelf: true });
        if (!Array.isArray(candidates) || candidates.length === 0) return false;

        // Candidate Resolution
        const hashMatches = candidates.filter((candidate) => candidate.hash && candidate.hash === item.hash);
        const matched = hashMatches.length === 1 ? hashMatches[0] : candidates.length === 1 ? candidates[0] : null;
        if (!matched) return false;

        const targetDefinition = this.getDefinition(matched.type || (definition ? definition.id : null));
        if (!targetDefinition || typeof targetDefinition.createItem !== 'function') return false;

        const freshItem = await targetDefinition.createItem(
            { ...matched, id: item.id },
            {
                definition: targetDefinition,
                storage: context.storage,
                id: item.id,
            },
        );
        if (!freshItem) return false;

        this._applyFreshItemFields(item, freshItem);
        return true;
    }

    /**
     * Verify and heal an item through its definition.
     *
     * @param {Object} item Clipboard item.
     * @param {object} context Healing context.
     * @returns {Promise<Object>} Healing result.
     */
    async verifyAndHealItem(item, context = {}) {
        await this.initialize();

        const definition = this.getDefinition(item.type);
        let healed = false;

        // Engine Reassignment
        if (!definition || definition.isBrokenItem(item)) {
            const reassigned = await this._reassignBrokenItem(item, context, definition);
            if (reassigned) {
                healed = true;
            } else {
                return { healed, isCorrupted: true };
            }
        }

        // Asset Integrity Healing
        const activeDefinition = this.getDefinition(item.type);
        if (activeDefinition && activeDefinition.healItem) {
            const result = await activeDefinition.healItem(item, {
                ...context,
                definition: activeDefinition,
            });
            if (result.healed) {
                healed = true;
            }
            if (result.isCorrupted) {
                return { healed, isCorrupted: true };
            }
        }

        return { healed, isCorrupted: false };
    }

    /**
     * Get items that should run preview warmup.
     *
     * @param {Array<Object>} items Candidate items.
     * @returns {Array<Object>} Items requiring warmup.
     */
    getPreviewWarmupItems(items = []) {
        return items.filter((item) => {
            const definition = this.getDefinition(item.type);
            return definition ? definition.shouldWarmupItem(item, { definition }) : false;
        });
    }

    /**
     * Warm up a single item through its definition.
     *
     * @param {Object} item Clipboard item.
     * @param {object} context Warmup context.
     * @returns {boolean} True when item changed.
     */
    warmupItem(item, context = {}) {
        const definition = this.getDefinition(item.type);
        if (!definition) return false;
        return definition.warmupItem(item, { ...context, definition });
    }

    /**
     * Warm up a single item asynchronously through its definition.
     *
     * @param {Object} item Clipboard item.
     * @param {object} context Warmup context.
     * @returns {Promise<boolean>} True when item changed.
     */
    async warmupItemAsync(item, context = {}) {
        await this.initialize();
        const definition = this.getDefinition(item.type);
        if (!definition) return false;
        if (definition.warmupItemAsync) {
            return await definition.warmupItemAsync(item, { ...context, definition });
        }
        return definition.warmupItem(item, { ...context, definition });
    }

    // ========================================================================
    // Internal Loaders
    // ========================================================================

    /**
     * Load and normalize one clipboard definition module.
     *
     * @param {object} definitionEntry Definition order entry.
     * @returns {Promise<ClipboardDefinition|null>} Loaded definition or null.
     * @private
     */
    async _loadDefinition(definitionEntry) {
        const definitionId = definitionEntry?.id;
        const modulePath = definitionEntry?.modulePath;
        const exportName = definitionEntry?.exportName;

        if (!definitionId || !modulePath || !exportName) {
            Logger.warn(`Ignoring invalid clipboard definition '${definitionId || '<unknown>'}'.`);
            return null;
        }

        try {
            const module = await import(modulePath);
            const loadedDefinition = module[exportName](definitionEntry);

            if (!loadedDefinition) {
                Logger.warn(`Clipboard definition '${definitionId}' did not export a usable definition.`);
                return null;
            }

            const definition = ensureClipboardDefinition({
                ...definitionEntry,
                ...loadedDefinition,
                id: loadedDefinition.id || definitionEntry.id,
            });

            await definition.initialize();

            return definition;
        } catch (e) {
            const message = e?.message ?? String(e);
            Logger.warn(`Failed to load clipboard definition '${definitionId}': ${message}`);
            return null;
        }
    }

    /**
     * Run extract hooks in priority order.
     *
     * @param {Array<ClipboardDefinition>} definitions Definitions with extract hooks.
     * @param {number} index Current index.
     * @param {object} context Extraction context.
     * @returns {Promise<Object|null>} Extracted result or null.
     * @private
     */
    async _runExtractionAtIndex(definitions, index, context) {
        if (index >= definitions.length) return null;

        const definition = definitions[index];
        const result = await definition.extract({ ...context, definition });
        if (result) return result;

        return await this._runExtractionAtIndex(definitions, index + 1, context);
    }

    /**
     * Get definitions that implement an ingress hook ordered by priority.
     *
     * @param {string} hookName Hook name.
     * @returns {Array<ClipboardDefinition>} Priority sorted definitions.
     * @private
     */
    _getPriorityHookDefinitions(hookName) {
        return [...this._definitions.values()].filter((definition) => definition[hookName]).sort((a, b) => (a.priority || 0) - (b.priority || 0));
    }

    /**
     * Get definitions that implement a peer hook without priority ordering.
     *
     * @param {string} hookName Hook name.
     * @returns {Array<ClipboardDefinition>} Registered peer definitions.
     * @private
     */
    _getPeerHookDefinitions(hookName) {
        return [...this._definitions.values()].filter((definition) => definition[hookName]);
    }

    // ========================================================================
    // Lifecycle
    // ========================================================================

    /**
     * Destroy loaded definitions and clear registry state.
     */
    destroy() {
        for (const definition of this._definitions.values()) {
            definition.destroy();
        }

        this._definitions.clear();
        this._initializePromise = null;
    }
}
