import GLib from 'gi://GLib';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { Logger } from '../../../shared/utilities/utilityLogger.js';
import { FileItem, FilePath } from '../../../shared/constants/storagePaths.js';
import { IOFile, IOJson, IOText } from '../../../shared/utilities/utilityIO.js';

// Configuration
const PRUNE_BATCH_SIZE = 5;
const STORAGE_DIRECTORY_KEYS = ['imagesDir', 'imagePreviewsDir', 'textsDir', 'linkPreviewsDir'];

// Configuration Keys
const CLIPBOARD_HISTORY_MAX_ITEMS_KEY = 'clipboard-history-max-items';

/**
 * ClipboardStorage
 *
 * Handles all disk I/O operations, history pruning, and data integrity healing for the clipboard manager.
 */
export class ClipboardStorage {
    // ========================================================================
    // Initialization
    // ========================================================================

    /**
     * Initialize storage paths and settings.
     *
     * @param {Gio.Settings} settings Extension settings.
     * @param {ClipboardRegistry} clipboardRegistry Clipboard registry.
     */
    constructor(settings, clipboardRegistry) {
        this._settings = settings;
        this._clipboardRegistry = clipboardRegistry;

        this._linkPreviewsDir = FilePath.LINK_PREVIEWS;
        this._imagesDir = FilePath.IMAGES;
        this._imagePreviewsDir = FilePath.IMAGE_PREVIEWS;
        this._textsDir = FilePath.TEXTS;
        this._historyFilePath = FileItem.CLIPBOARD_HISTORY;
        this._pinnedFilePath = FileItem.CLIPBOARD_PINNED;
        this._writablePaths = new Set();

        this._previewWarmupId = 0;
        this._previewWarmupQueue = null;
        this._previewWarmupActive = false;
        this._pruneIdleIds = new Set();

        this._ensureDirectories();
    }

    /**
     * Ensure all required storage directories exist.
     *
     * @private
     */
    _ensureDirectories() {
        STORAGE_DIRECTORY_KEYS.forEach((key) => {
            IOFile.mkdir(this[key]);
        });
    }

    // ========================================================================
    // Getters
    // ========================================================================

    /**
     * Get the directory path for link previews.
     *
     * @returns {string} Directory path.
     */
    get linkPreviewsDir() {
        return this._linkPreviewsDir;
    }

    /**
     * Get the directory path for captured images.
     *
     * @returns {string} Directory path.
     */
    get imagesDir() {
        return this._imagesDir;
    }

    /**
     * Get the directory path for image previews.
     *
     * @returns {string} Directory path.
     */
    get imagePreviewsDir() {
        return this._imagePreviewsDir;
    }

    /**
     * Get the directory path for full text content.
     *
     * @returns {string} Directory path.
     */
    get textsDir() {
        return this._textsDir;
    }

    /**
     * Check whether both history and pinned items can be saved.
     *
     * @returns {boolean} True when both lists loaded successfully and storage is active.
     */
    get canSaveAll() {
        return this._settings !== null && this._writablePaths.has(this._historyFilePath) && this._writablePaths.has(this._pinnedFilePath);
    }

    // ========================================================================
    // Loading & Saving
    // ========================================================================

    /**
     * Load clipboard history and pinned items from disk.
     *
     * @returns {Promise<{history: Array|null, pinned: Array|null}>} Saved lists, with null for an unreadable list.
     */
    async loadAll() {
        this._writablePaths.clear();
        const [history, pinned] = await Promise.all([this._loadItems(this._historyFilePath), this._loadItems(this._pinnedFilePath)]);

        if (history) this._writablePaths.add(this._historyFilePath);
        if (pinned) this._writablePaths.add(this._pinnedFilePath);

        return { history, pinned };
    }

    /**
     * Save clipboard history and pinned items to disk.
     *
     * @param {Array} history History items.
     * @param {Array} pinned Pinned items.
     */
    async saveAll(history, pinned) {
        await Promise.all([this.saveHistory(history), this.savePinned(pinned)]);
    }

    /**
     * Save clipboard history to disk.
     *
     * @param {Array} history History items.
     */
    async saveHistory(history) {
        await this._saveItems(this._historyFilePath, history);
    }

    /**
     * Save pinned items to disk.
     *
     * @param {Array} pinned Pinned items.
     */
    async savePinned(pinned) {
        await this._saveItems(this._pinnedFilePath, pinned);
    }

    /**
     * Load a saved list, treating only a missing file as empty.
     *
     * @param {string} path Saved list path.
     * @returns {Promise<Array|null>} Items or null if the list could not be loaded.
     * @private
     */
    async _loadItems(path) {
        const { contents, missing } = await IOFile.readWithStatus(path);
        if (missing) return [];

        const items = IOJson.parseBytes(contents);
        return Array.isArray(items) ? items : null;
    }

    /**
     * Save a list only after loading it successfully.
     *
     * @param {string} path Saved list path.
     * @param {Array} items Items to save.
     * @private
     */
    async _saveItems(path, items) {
        if (!this._settings || !this._writablePaths.has(path)) return;

        await IOFile.writeJson(path, items);
    }

    // ========================================================================
    // Content Retrieval
    // ========================================================================

    /**
     * Read raw bytes from a file.
     *
     * @param {string} path File path.
     * @returns {Promise<Uint8Array|null>} File content or null if reading failed.
     */
    async readRaw(path) {
        return await IOFile.read(path);
    }

    /**
     * Get full content for a text or code item from disk.
     *
     * @param {string} id Item ID.
     * @param {Array} allItems Combined history and pinned items.
     * @returns {Promise<string|null>} Full content or null if not found.
     */
    async getContent(id, allItems) {
        const item = allItems.find((i) => i.id === id);

        if (!item) return null;

        const hasFullContent = this._clipboardRegistry.hasFullContent(item.type);
        if (!hasFullContent) return item.text || null;

        if (item.has_full_content) {
            try {
                const fullPath = GLib.build_filenamev([this._textsDir, `${item.id}.txt`]);
                const bytes = await IOFile.read(fullPath);
                return bytes ? IOText.parseBytes(bytes) : null;
            } catch {
                return null;
            }
        }

        return item.text || null;
    }

    // ========================================================================
    // Maintenance & Pruning
    // ========================================================================

    /**
     * Remove oldest items from history and clean up their associated files.
     *
     * @param {Array} history The history list to prune.
     */
    pruneHistory(history) {
        const maxHistory = this._settings.get_int(CLIPBOARD_HISTORY_MAX_ITEMS_KEY);
        if (history.length <= maxHistory) return;

        const itemsToRemove = [];
        while (history.length > maxHistory) {
            itemsToRemove.push(history.pop());
        }

        let idleId = 0;
        const processBatch = () => {
            const batch = itemsToRemove.splice(0, PRUNE_BATCH_SIZE);
            batch.forEach((item) => this.deleteItemFiles(item));

            if (itemsToRemove.length > 0) {
                return GLib.SOURCE_CONTINUE;
            }

            this._pruneIdleIds.delete(idleId);
            return GLib.SOURCE_REMOVE;
        };

        idleId = GLib.idle_add(GLib.PRIORITY_LOW, processBatch);
        this._pruneIdleIds.add(idleId);
    }

    /**
     * Delete all files associated with a specific clipboard item.
     *
     * @param {Object} item The item whose files should be deleted.
     */
    deleteItemFiles(item) {
        if (!item) return;

        this._clipboardRegistry.deleteItemFiles(item, this);
    }

    /**
     * Delete a file if it exists.
     *
     * @param {string} dirPath Directory path.
     * @param {string} filename File name.
     */
    deleteFile(dirPath, filename) {
        if (!filename) return;
        const fullPath = GLib.build_filenamev([dirPath, filename]);
        IOFile.delete(fullPath).catch(() => {});
    }

    // ========================================================================
    // Data Integrity & Healing
    // ========================================================================

    /**
     * Verify the integrity of clipboard items and attempt to heal any missing data.
     *
     * @param {Array} history History items.
     * @param {Array} pinned Pinned items.
     * @param {Soup.Session} httpSession HTTP session for network operations.
     * @returns {Promise<boolean>} True if any items were modified or healed.
     */
    async verifyAndHealData(history, pinned, httpSession) {
        let changed = false;
        const allItems = [...history, ...pinned];

        const processChunk = async (items, chunkSize) => {
            if (items.length === 0) return false;
            const chunk = items.slice(0, chunkSize);
            const rest = items.slice(chunkSize);
            const results = await Promise.all(chunk.map((item) => this._processItem(item, httpSession)));
            const chunkChanged = results.some((r) => r);
            const restChanged = await processChunk(rest, chunkSize);
            return chunkChanged || restChanged;
        };

        if (await processChunk(allItems, 5)) changed = true;

        return changed;
    }

    /**
     * Process an item for verification and healing.
     *
     * @param {Object} item Clipboard item.
     * @param {Soup.Session} httpSession HTTP session.
     * @returns {Promise<boolean>} True if the item was modified.
     * @private
     */
    async _processItem(item, httpSession) {
        const { healed, isCorrupted } = await this._clipboardRegistry.verifyAndHealItem(item, {
            storage: this,
            httpSession,
        });

        if (healed) return true;

        const wasCorrupted = item.is_corrupted || false;
        if (isCorrupted !== wasCorrupted) {
            item.is_corrupted = isCorrupted;
            return true;
        }

        return false;
    }

    /**
     * Check if a specific file exists on disk.
     *
     * @param {string} dirPath Directory path.
     * @param {string} filename File name.
     * @returns {boolean} True if the file exists.
     */
    checkFileExists(dirPath, filename) {
        if (!filename) return true;
        return IOFile.existsSync(GLib.build_filenamev([dirPath, filename]));
    }

    // ========================================================================
    // Background Operations
    // ========================================================================

    /**
     * Gradually generate missing image previews in the background.
     *
     * @param {Array} history History items.
     * @param {Array} pinned Pinned items.
     * @param {Function} onComplete Callback function for when warmup is complete.
     */
    scheduleImagePreviewWarmup(history, pinned, onComplete) {
        if (this._previewWarmupActive) return;

        const queue = this._clipboardRegistry.getPreviewWarmupItems([...pinned, ...history]);
        if (queue.length === 0) return;

        this._previewWarmupQueue = queue;
        this._previewWarmupActive = true;
        let didUpdate = false;

        const processNext = async () => {
            if (!this._previewWarmupQueue || this._previewWarmupQueue.length === 0) {
                this._previewWarmupActive = false;
                this._previewWarmupQueue = null;
                if (didUpdate && onComplete) onComplete();
                return;
            }

            const item = this._previewWarmupQueue.shift();
            if (item) {
                try {
                    const updated = await this._clipboardRegistry.warmupItemAsync(item, {
                        storage: this,
                    });
                    if (updated) didUpdate = true;
                } catch (e) {
                    Logger.error(`Warmup item failed: ${e.message}`, 'ClipboardStorage');
                }
            }

            const idleId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
                this._previewWarmupId = 0;
                processNext();
                return GLib.SOURCE_REMOVE;
            });
            this._previewWarmupId = idleId;
        };

        processNext();
    }

    /**
     * Remove orphaned files only when all directory scans and file references are complete.
     *
     * @param {Array} history History items.
     * @param {Array} pinned Pinned items.
     * @returns {Promise<void>} Resolves when cleanup finishes.
     */
    async runGarbageCollection(history, pinned) {
        try {
            const directories = await Promise.all(STORAGE_DIRECTORY_KEYS.map(async (key) => ({ key, files: await IOFile.list(this[key]) })));
            if (!this._settings || directories.some(({ files }) => !files)) return;

            // Items can be added while the directory scans are pending.
            const validFilesMap = this._clipboardRegistry.getReferencedFiles([...history, ...pinned]);
            if (!validFilesMap) return;

            const deletePromises = [];
            for (const { key, files } of directories) {
                const validFiles = validFilesMap.get(key);
                for (const file of files) {
                    if (!validFiles?.has(file.name)) {
                        deletePromises.push(IOFile.delete(file.path));
                    }
                }
            }
            await Promise.all(deletePromises);
        } catch (e) {
            Logger.error(`GC Error: ${e.message}`);
        }
    }

    // ========================================================================
    // Lifecycle
    // ========================================================================

    /**
     * Clean up resources and stop background operations before destruction.
     */
    destroy() {
        for (const idleId of this._pruneIdleIds) {
            GLib.source_remove(idleId);
        }
        this._pruneIdleIds.clear();

        if (this._previewWarmupId) {
            GLib.source_remove(this._previewWarmupId);
            this._previewWarmupId = 0;
        }

        this._previewWarmupQueue = null;
        this._previewWarmupActive = false;
        this._settings = null;
    }
}
