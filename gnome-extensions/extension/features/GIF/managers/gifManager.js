import GObject from 'gi://GObject';

import { Logger } from '../../../shared/utilities/utilityLogger.js';

import { GifProviderRegistry } from '../logic/gifProviderRegistry.js';
import { GifSettings } from '../constants/gifConstants.js';

/**
 * GifManager
 *
 * Loads GIF providers from the registry and routes requests to the active provider.
 */
export const GifManager = GObject.registerClass(
    class GifManager extends GObject.Object {
        // ========================================================================
        // Initialization
        // ========================================================================

        /**
         * Initializes the GIF manager.
         * @param {Gio.Settings} settings Extension settings object.
         * @param {string} extensionUUID Extension UUID.
         * @param {string} extensionPath Path to extension root.
         * @param {GifHttpService} httpService The shared HTTP service.
         */
        constructor(settings, extensionUUID, extensionPath, httpService) {
            super();
            this._settings = settings;
            this._uuid = extensionUUID;
            this._registry = new GifProviderRegistry(extensionPath, httpService, settings);
            this._activeProvider = null;

            this._readyPromise = this._initialize();
            this._connectSignals();
        }

        /**
         * Loads provider definitions and activates the configured provider.
         * @returns {Promise<void>} Resolves when the manager is ready.
         * @private
         */
        async _initialize() {
            await this._registry.loadProviders();

            if (!this._registry) {
                return;
            }

            this._loadActiveProvider();
        }

        // ========================================================================
        // Connections
        // ========================================================================

        /**
         * Connects the provider setting.
         * @private
         */
        _connectSignals() {
            this._settings.connectObject(`changed::${GifSettings.PROVIDER_KEY}`, () => this._onProviderChanged(), this);
        }

        /**
         * Disconnects the provider setting.
         * @private
         */
        _disconnectSignals() {
            this._settings.disconnectObject(this);
        }

        // ========================================================================
        // Public API
        // ========================================================================

        /**
         * Waits for the active provider to finish loading.
         * @returns {Promise<void>} Resolves when provider definitions are available.
         */
        async ensureReady() {
            await this._readyPromise;
        }

        /**
         * Fetches GIF categories.
         * @param {Gio.Cancellable|null} [cancellable=null] Optional cancellable.
         * @returns {Promise<Array<{name: string, searchTerm: string}>>} Available categories.
         */
        async getCategories(cancellable = null) {
            await this.ensureReady();

            if (!this._activeProvider) return [];

            try {
                const categories = await this._activeProvider.getCategories(cancellable);
                return categories.map((c) => ({
                    name: c.name,
                    searchTerm: c.keyword || c.name,
                }));
            } catch (e) {
                Logger.error(`Categories failed: ${e.message}`);
                return [];
            }
        }

        /**
         * Fetches trending GIFs.
         * @param {string|number|null} [currentOffset=null] Offset for the requested page.
         * @param {Gio.Cancellable|null} [cancellable=null] Optional cancellable.
         * @returns {Promise<{results: Array, nextOffset: string|number|null}>} Trending results.
         */
        async getTrending(currentOffset = null, cancellable = null) {
            await this.ensureReady();

            if (!this._activeProvider) return { results: [], nextOffset: null };

            try {
                const response = await this._activeProvider.getTrending(currentOffset, cancellable);
                return {
                    results: response.results,
                    nextOffset: response.next_offset,
                };
            } catch (e) {
                if (!cancellable || !cancellable.is_cancelled()) {
                    Logger.error(`Trending failed: ${e.message}`);
                }
                throw e;
            }
        }

        /**
         * Searches for GIFs with the active provider.
         * @param {string} query The search term.
         * @param {string|number|null} [currentOffset=null] Offset for the requested page.
         * @param {Gio.Cancellable|null} [cancellable=null] Optional cancellable.
         * @returns {Promise<{results: Array, nextOffset: string|number|null}>} Search results.
         */
        async search(query, currentOffset = null, cancellable = null) {
            await this.ensureReady();

            if (!this._activeProvider) return { results: [], nextOffset: null };

            try {
                const response = await this._activeProvider.search(query, currentOffset, cancellable);
                return {
                    results: response.results,
                    nextOffset: response.next_offset,
                };
            } catch (e) {
                if (!cancellable || !cancellable.is_cancelled()) {
                    Logger.error(`Search failed: ${e.message}`);
                }
                throw e;
            }
        }

        /**
         * Gets the attribution configuration for the active provider.
         * @returns {object|null} Attribution object with search_icon, or null.
         */
        getActiveProviderAttribution() {
            const providerId = this._settings.get_string(GifSettings.PROVIDER_KEY);
            const def = this._registry.getProviderDefinition(providerId);
            return def?.attribution || null;
        }

        /**
         * Gets the display name of the active provider.
         * @returns {string|null} Provider name or null.
         */
        getActiveProviderName() {
            const providerId = this._settings.get_string(GifSettings.PROVIDER_KEY);
            const def = this._registry.getProviderDefinition(providerId);
            return def?.name || null;
        }

        /**
         * Gets the available providers.
         * @returns {Array<{id: string, name: string}>} Available providers.
         */
        getAvailableProviders() {
            return this._registry.getAvailableProviders();
        }

        // ========================================================================
        // Signal Handlers
        // ========================================================================

        /**
         * Queues a provider reload after the pending load finishes.
         * @private
         */
        _onProviderChanged() {
            this._readyPromise = this._readyPromise.then(() => this._loadActiveProvider()).catch((e) => Logger.warn(`Failed to reload GIF provider: ${e.message}`));
        }

        // ========================================================================
        // Internal Logic
        // ========================================================================

        /**
         * Loads the provider specified in settings.
         * @private
         */
        _loadActiveProvider() {
            const providerId = this._settings.get_string(GifSettings.PROVIDER_KEY);

            this._unloadActiveProvider();

            if (providerId === 'none') return;

            this._activeProvider = this._registry.createProvider(providerId);

            if (!this._activeProvider) {
                Logger.warn(`Provider '${providerId}' not found in registry.`);
            }
        }

        /**
         * Releases the active provider.
         * @private
         */
        _unloadActiveProvider() {
            if (this._activeProvider) {
                this._activeProvider.destroy();
                this._activeProvider = null;
            }
        }

        // ========================================================================
        // Lifecycle
        // ========================================================================

        /**
         * Disconnects provider changes and releases the registry.
         */
        destroy() {
            this._disconnectSignals();
            this._unloadActiveProvider();

            this._registry = null;
            this._settings = null;
        }
    },
);
