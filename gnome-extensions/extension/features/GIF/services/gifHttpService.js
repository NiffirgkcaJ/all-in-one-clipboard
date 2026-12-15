import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup';

import { IOJson } from '../../../shared/utilities/utilityIO.js';
import { Logger } from '../../../shared/utilities/utilityLogger.js';

import { GifProvider } from '../constants/gifConstants.js';

/**
 * Custom error class for HTTP errors.
 */
export class GifHttpError extends Error {
    /**
     * @param {string} message Error description.
     * @param {object} [details={}] Additional error context.
     */
    constructor(message, details = {}) {
        super(message);
        this.name = 'GifHttpError';
        this.details = details;
    }
}

/**
 * GifHttpService
 *
 * Shares one HTTP session across GIF requests and tracks each retry independently.
 */
export class GifHttpService {
    // ========================================================================
    // Initialization
    // ========================================================================

    /**
     * Creates the shared HTTP session and tracks pending retries.
     */
    constructor() {
        this._httpSession = new Soup.Session();
        this._pendingRetries = new Map();
    }

    // ========================================================================
    // Public API
    // ========================================================================

    /**
     * Returns the HTTP session shared by GIF requests.
     * @returns {Soup.Session} The shared HTTP session.
     */
    getSession() {
        return this._httpSession;
    }

    /**
     * Fetches JSON from a URL with automatic retry on transient errors.
     * @param {string} url The URL to fetch.
     * @param {Gio.Cancellable|null} [cancellable=null] Optional cancellable.
     * @returns {Promise<object>} Parsed JSON response.
     */
    async fetchJson(url, cancellable = null) {
        return this._fetchWithRetry(url, cancellable, 0);
    }

    // ========================================================================
    // Internal Logic
    // ========================================================================

    /**
     * Retries server and transient network errors with exponential backoff.
     * @param {string} url The URL to fetch.
     * @param {Gio.Cancellable|null} cancellable Optional cancellable.
     * @param {number} attempt Zero-based attempt number.
     * @returns {Promise<object>} Parsed JSON response.
     * @private
     */
    async _fetchWithRetry(url, cancellable, attempt) {
        const maxRetries = GifProvider.MAX_RETRIES;
        const baseDelayMs = GifProvider.RETRY_BASE_DELAY_MS;

        try {
            return await this._fetchOnce(url, cancellable);
        } catch (e) {
            if (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                throw e;
            }

            const status = e.details?.status;
            const isTransientIoError = Object.keys(GifProvider.RETRY_TRANSIENT_IO_ERROR_NAMES).some((errorName) => {
                const errorCode = Gio.IOErrorEnum[errorName];
                return typeof errorCode === 'number' && e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, errorCode);
            });
            const isRetryable = (typeof status === 'number' && status >= GifProvider.SERVER_ERROR_THRESHOLD) || isTransientIoError;

            if (!isRetryable || attempt >= maxRetries) throw e;

            await this._scheduleRetry(baseDelayMs * Math.pow(2, attempt), cancellable);
            return this._fetchWithRetry(url, cancellable, attempt + 1);
        }
    }

    /**
     * Schedules a retry for one request.
     * @param {number} delay Retry delay in milliseconds.
     * @param {Gio.Cancellable|null} cancellable Request cancellation token.
     * @returns {Promise<void>} Resolves when the request can retry.
     * @private
     */
    async _scheduleRetry(delay, cancellable) {
        if (!this._httpSession) {
            throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'GIF session closed.');
        }

        let cancelSignalId = 0;

        try {
            await new Promise((resolve, reject) => {
                const timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                    this._pendingRetries.delete(timeoutId);
                    resolve();
                    return GLib.SOURCE_REMOVE;
                });

                this._pendingRetries.set(timeoutId, reject);
                if (cancellable) {
                    cancelSignalId = cancellable.connect(() => this._cancelRetry(timeoutId));
                }
            });
        } finally {
            // Disconnecting inside the cancellation callback would deadlock.
            if (cancelSignalId) cancellable.disconnect(cancelSignalId);
        }
    }

    /**
     * Removes a pending timeout and rejects the request waiting for it.
     * @param {number} timeoutId Retry timeout source ID.
     * @private
     */
    _cancelRetry(timeoutId) {
        const reject = this._pendingRetries.get(timeoutId);
        if (!reject) return;

        GLib.Source.remove(timeoutId);
        this._pendingRetries.delete(timeoutId);
        reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'GIF request cancelled.'));
    }

    /**
     * Executes a single HTTP GET request and parses the JSON response.
     * @param {string} url The URL to fetch.
     * @param {Gio.Cancellable|null} [cancellable=null] Optional cancellable.
     * @returns {Promise<object>} Parsed JSON response.
     * @private
     */
    async _fetchOnce(url, cancellable = null) {
        const message = new Soup.Message({
            method: 'GET',
            uri: GLib.Uri.parse(url, GLib.UriFlags.NONE),
        });

        const bytes = await new Promise((resolve, reject) => {
            this._httpSession.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable, (source, res) => {
                const status = message.get_status();
                if (status >= GifProvider.HTTP_ERROR_THRESHOLD) {
                    reject(new GifHttpError(`HTTP ${status}`, { status }));
                    return;
                }
                try {
                    resolve(source.send_and_read_finish(res));
                } catch (e) {
                    if (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                        reject(e);
                    } else {
                        reject(new GifHttpError(e.message));
                    }
                }
            });
        });

        Logger.assert(bytes, 'No data received', 'GifHttpService', GifHttpError);
        const parsed = IOJson.parseBytes(bytes.get_data());
        Logger.assert(parsed, 'Invalid JSON response', 'GifHttpService', GifHttpError);
        return parsed;
    }

    // ========================================================================
    // Lifecycle
    // ========================================================================

    /**
     * Cancels pending retries and aborts the HTTP session.
     */
    destroy() {
        for (const timeoutId of this._pendingRetries.keys()) {
            this._cancelRetry(timeoutId);
        }

        if (this._httpSession) {
            this._httpSession.abort();
            this._httpSession = null;
        }
    }
}
