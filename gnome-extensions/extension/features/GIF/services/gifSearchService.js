import GObject from 'gi://GObject';

import { Debouncer } from '../../../shared/utilities/utilityDebouncer.js';

import { GifUI } from '../constants/gifConstants.js';

/**
 * GifSearchService
 *
 * Manages search input and displays results for the active GIF query.
 *
 * @fires search-cleared Emitted when the selected category should be restored.
 */
export const GifSearchService = GObject.registerClass(
    {
        Signals: {
            'search-cleared': {},
        },
    },
    class GifSearchService extends GObject.Object {
        // ========================================================================
        // Initialization
        // ========================================================================

        /**
         * @param {object} options Options for initialization.
         * @param {SearchComponent} options.searchComponent The UI search component.
         * @param {GifFetchService} options.fetchService The data fetch service.
         * @param {GifContentView} options.contentView The main grid view.
         */
        constructor({ searchComponent, fetchService, contentView }) {
            super();
            this._searchComponent = searchComponent;
            this._fetchService = fetchService;
            this._contentView = contentView;

            this._searchQuery = null;
            this._suppressSearchInput = false;

            this._searchDebouncer = new Debouncer((query) => this._performSearch(query), GifUI.SEARCH_DEBOUNCE_TIME_MS);
            this._connectSignals();
        }

        // ========================================================================
        // Connections
        // ========================================================================

        /**
         * Connects search input and result signals.
         * @private
         */
        _connectSignals() {
            this._searchComponent.connectObject('search-changed', (emitter, searchText) => this._onSearchInputChanged(searchText), this);
            this._fetchService.connectObject('results-loaded', (emitter, data) => this._onResultsLoaded(data), this);
        }

        /**
         * Disconnects search input and result signals.
         * @private
         */
        _disconnectSignals() {
            this._searchComponent.disconnectObject(this);
            this._fetchService.disconnectObject(this);
        }

        // ========================================================================
        // Public API
        // ========================================================================

        /**
         * Applies an externally provided search query.
         * @param {string} query The search query.
         * @returns {Promise<boolean>} True if successful.
         */
        async applyExternalSearch(query) {
            const normalizedQuery = typeof query === 'string' ? query.trim() : '';
            if (!normalizedQuery) return this.clearExternalSearch();
            if (!this._searchComponent.getWidget().visible) return false;

            this._setSearchQuery(normalizedQuery);
            await this._performSearch(normalizedQuery);
            return true;
        }

        /**
         * Clears the active search state.
         * @returns {boolean} True if search was cleared.
         */
        clearExternalSearch() {
            if (!this._searchComponent.getWidget().visible) return false;

            this.clearSearch();
            return true;
        }

        /**
         * Handles the menu closing event.
         */
        onMenuClosed() {
            if (this.isActive()) {
                this.clearSearch({ restoreCategory: false });
            }
        }

        /**
         * Clears pending input and cancels the active search.
         * @param {object} [options] Search clearing options.
         * @param {boolean} [options.restoreCategory=true] Restore the selected category unless switching categories or closing the menu.
         */
        clearSearch({ restoreCategory = true } = {}) {
            const wasActive = this.isActive();
            this._setSearchQuery('');
            if (!wasActive) return;

            this._fetchService.cancelSession();
            if (restoreCategory) this.emit('search-cleared');
        }

        /**
         * Checks if search is currently active.
         * @returns {boolean} True if search is active.
         */
        isActive() {
            return !!this._searchQuery;
        }

        // ========================================================================
        // Signal Handlers
        // ========================================================================

        /**
         * Processes search text changes.
         * @param {string} searchText The raw search text.
         * @private
         */
        _onSearchInputChanged(searchText) {
            if (this._suppressSearchInput) return;

            const query = searchText.trim();

            if (query) {
                this._searchQuery = query;
                this._searchDebouncer.trigger(query);
            } else {
                this.clearSearch();
            }
        }

        /**
         * Displays results for the active search.
         * @param {object} data The search result data.
         * @private
         */
        _onResultsLoaded({ results, isAppend, queryText }) {
            if (!this.isActive() || queryText !== this._searchQuery) return;

            if (results.length > 0) {
                this._contentView.renderGrid(results, !isAppend);
            } else if (!isAppend) {
                this._contentView.showInfoState(`No results found for '${queryText}'.`);
            }
        }

        // ========================================================================
        // Internal Logic
        // ========================================================================

        /**
         * Updates the field without scheduling a second search.
         * Stores the active query or null when the field is empty.
         * @param {string} query The query to display.
         * @private
         */
        _setSearchQuery(query) {
            this._searchDebouncer.cancel();
            this._searchQuery = query || null;
            this._suppressSearchInput = true;
            this._searchComponent.setSearchText(query);
            this._suppressSearchInput = false;
        }

        /**
         * Starts a fetch session for a typed or external query.
         * @param {string} query The search query.
         * @returns {Promise<void>} Resolves when the request finishes.
         * @private
         */
        _performSearch(query) {
            const session = this._fetchService.startSession();
            return this._fetchService.fetchSearch(query, session);
        }

        // ========================================================================
        // Lifecycle
        // ========================================================================

        /**
         * Cancels pending input and disconnects search signals.
         */
        destroy() {
            this._searchDebouncer.destroy();
            this._disconnectSignals();

            this._searchDebouncer = null;
            this._searchComponent = null;
            this._fetchService = null;
            this._contentView = null;
        }
    },
);
