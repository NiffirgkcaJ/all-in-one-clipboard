import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import { Logger } from '../../../shared/utilities/utilityLogger.js';

/**
 * GifFetchService
 *
 * Manages provider categories separately from paginated GIF results.
 *
 * @fires results-loaded Emitted with results, the append flag, and the query text.
 * @fires error-occurred Emitted with the error message.
 * @fires loading-state-changed Emitted when a request starts or stops.
 */
export const GifFetchService = GObject.registerClass(
    {
        Signals: {
            'results-loaded': { param_types: [GObject.TYPE_JSOBJECT] },
            'error-occurred': { param_types: [GObject.TYPE_STRING] },
            'loading-state-changed': { param_types: [GObject.TYPE_BOOLEAN, GObject.TYPE_BOOLEAN] },
        },
    },
    class GifFetchService extends GObject.Object {
        // ========================================================================
        // Initialization
        // ========================================================================

        /**
         * @param {GifManager} gifManager The GIF data manager.
         */
        constructor(gifManager) {
            super();
            this._gifManager = gifManager;
            this._currentSession = null;
            this._categorySession = null;
            this._isLoading = false;
            this._paginationQuery = null;
            this._nextOffset = null;
        }

        // ========================================================================
        // Public API
        // ========================================================================

        /**
         * Starts a session for a new search or category.
         * @returns {Gio.Cancellable} The active session.
         */
        startSession() {
            this.cancelSession();
            this._currentSession = new Gio.Cancellable();
            return this._currentSession;
        }

        /**
         * Cancels the active session and clears its pagination state.
         */
        cancelSession() {
            if (this._currentSession) {
                this._currentSession.cancel();
                this._currentSession = null;
            }

            this._isLoading = false;
            this._paginationQuery = null;
            this._nextOffset = null;
        }

        /**
         * Returns the session used for pagination.
         * @returns {Gio.Cancellable|null} The active session or null.
         */
        getCurrentSession() {
            return this._currentSession;
        }

        /**
         * Starts a session for the provider's category list.
         * @returns {Gio.Cancellable} The active category session.
         */
        startCategorySession() {
            this.cancelCategorySession();
            this._categorySession = new Gio.Cancellable();
            return this._categorySession;
        }

        /**
         * Cancels the active category session.
         */
        cancelCategorySession() {
            if (this._categorySession) {
                this._categorySession.cancel();
                this._categorySession = null;
            }
        }

        /**
         * Fetches available categories from the provider.
         * @param {Gio.Cancellable} session The active category session.
         * @returns {Promise<Array|null>} The fetched categories or null.
         */
        async fetchCategories(session) {
            try {
                return await this._gifManager.getCategories(session);
            } catch (e) {
                if (session.is_cancelled()) return null;

                Logger.warn(`Could not fetch GIF categories: ${e.message}`);
                return null;
            }
        }

        /**
         * Fetches trending GIFs from the beginning.
         * @param {Gio.Cancellable} session The active session.
         * @returns {Promise<void>} Resolves when the request finishes.
         */
        async fetchTrending(session) {
            await this._performFetch(null, null, session);
        }

        /**
         * Fetches GIFs based on a new search query.
         * @param {string} query The search query.
         * @param {Gio.Cancellable} session The active session.
         * @returns {Promise<void>} Resolves when the request finishes.
         */
        async fetchSearch(query, session) {
            await this._performFetch(query, null, session);
        }

        /**
         * Fetches the next page of trending or search results.
         * @param {Gio.Cancellable|null} session The active session or null.
         * @returns {Promise<void>} Resolves when the request finishes.
         */
        async fetchMore(session) {
            if (this._isLoading || !this._nextOffset) return;

            await this._performFetch(this._paginationQuery, this._nextOffset, session);
        }

        // ========================================================================
        // Internal Logic
        // ========================================================================

        /**
         * Checks whether the request belongs to the active session.
         * @param {Gio.Cancellable|null} session The request session.
         * @returns {boolean} True if the session is active.
         * @private
         */
        _isSessionValid(session) {
            return session !== null && session === this._currentSession && !session.is_cancelled();
        }

        /**
         * Fetches a page of trending or search results.
         * @param {string|null} query Search query, or null for trending.
         * @param {string|number|null} currentOffset Offset for the requested page.
         * @param {Gio.Cancellable|null} session The active session or null.
         * @returns {Promise<void>} Resolves when the request finishes.
         * @private
         */
        async _performFetch(query, currentOffset, session) {
            if (!this._isSessionValid(session)) return;

            const isAppend = !!currentOffset;
            this._isLoading = true;
            this.emit('loading-state-changed', true, isAppend);

            try {
                const request = query ? this._gifManager.search(query, currentOffset, session) : this._gifManager.getTrending(currentOffset, session);
                const { results, nextOffset } = await request;

                if (!this._isSessionValid(session)) return;

                this._paginationQuery = query;
                this._nextOffset = nextOffset;
                this.emit('results-loaded', {
                    results,
                    isAppend,
                    queryText: query,
                });
            } catch (e) {
                if (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
                if (this._isSessionValid(session)) {
                    this.emit('error-occurred', e.message);
                }
            } finally {
                if (this._isSessionValid(session)) {
                    this._isLoading = false;
                    this.emit('loading-state-changed', false, isAppend);
                }
            }
        }

        // ========================================================================
        // Lifecycle
        // ========================================================================

        /**
         * Cancels both sessions and releases the manager.
         */
        destroy() {
            this.cancelSession();
            this.cancelCategorySession();
            this._gifManager = null;
        }
    },
);
