import Clutter from 'gi://Clutter';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ResourcePath } from '../../../shared/constants/storagePaths.js';

import { GifSettings, GifUI } from '../constants/gifConstants.js';

/**
 * GifRuntimeService
 *
 * Coordinates GIF categories, provider branding, and online and offline modes.
 * Delegates searches to GifSearchService and selections to GifSelectionService.
 */
export class GifRuntimeService {
    // ========================================================================
    // Initialization
    // ========================================================================

    /**
     * @param {Gio.Settings} settings Extension settings.
     * @param {object} components UI components and services.
     * @param {GifHeaderView} components.headerView The header view.
     * @param {GifContentView} components.contentView The main content view.
     * @param {SearchComponent} components.searchComponent The search component.
     * @param {St.BoxLayout} components.infoBar The info bar for offline mode.
     * @param {GifManager} components.gifManager The data manager.
     * @param {GifFetchService} components.fetchService The data fetch service.
     * @param {GifSearchService} components.searchService The search service.
     * @param {GifSelectionService} components.selectionService The selection service.
     */
    constructor(settings, components) {
        this._settings = settings;

        this._headerView = components.headerView;
        this._contentView = components.contentView;
        this._searchComponent = components.searchComponent;
        this._infoBar = components.infoBar;
        this._gifManager = components.gifManager;
        this._fetchService = components.fetchService;
        this._searchService = components.searchService;
        this._selectionService = components.selectionService;

        this._provider = this._settings.get_string(GifSettings.PROVIDER_KEY);
        this._connectSignals();
    }

    // ========================================================================
    // Connections
    // ========================================================================

    /**
     * Connects provider, category, search, fetch, and content signals.
     * @private
     */
    _connectSignals() {
        this._settings.connectObject(`changed::${GifSettings.PROVIDER_KEY}`, () => this._onProviderChanged(), this._contentView);
        this._headerView.connectObject('category-changed', () => this._onCategoryChanged(), this._contentView);
        this._searchService.connectObject('search-cleared', () => this._loadActiveCategory(), this._contentView);
        this._fetchService.connectObject(
            'results-loaded',
            (emitter, data) => this._onResultsLoaded(data),
            'loading-state-changed',
            (emitter, isLoading, isAppend) => this._onLoadingStateChanged(isLoading, isAppend),
            'error-occurred',
            (emitter, message) => this._contentView.showErrorState(message),
            this._contentView,
        );
        this._contentView.connectObject(
            'item-activated',
            (emitter, itemData) => this._selectionService.handleSelection(itemData),
            'load-more',
            () => this._onLoadMore(),
            this._contentView,
        );
    }

    /**
     * Disconnects provider, category, search, fetch, and content signals.
     * @private
     */
    _disconnectSignals() {
        this._settings.disconnectObject(this._contentView);
        this._headerView.disconnectObject(this._contentView);
        this._searchService.disconnectObject(this._contentView);
        this._fetchService.disconnectObject(this._contentView);
        this._contentView.disconnectObject(this._contentView);
    }

    // ========================================================================
    // Public API
    // ========================================================================

    /**
     * Loads provider branding, recents, and available categories.
     * @returns {Promise<void>} Resolves when the initial load finishes.
     */
    async loadInitialData() {
        const session = this._fetchService.startCategorySession();

        try {
            await this._gifManager.ensureReady();
            if (!this._headerView || session.is_cancelled()) return;

            this._updateProviderBranding();
            this._headerView.clearCategories();

            this._selectionService.initializeRecents(() => {
                const category = this._headerView.getActiveCategory();
                if (category?.id === 'recents') {
                    this._displayRecents();
                }
            });
            this._headerView.addRecentsButton();

            if (this._provider === 'none') {
                this._setOfflineMode();
                return;
            }

            this._setOnlineMode();
            this._headerView.addTrendingButton();

            const trendingData = this._headerView.getCategoryData('trending');
            if (trendingData) {
                this._headerView.setActiveCategory(trendingData);
            } else {
                this._contentView.showInfoState(_('No categories available.'));
            }

            const categories = await this._fetchService.fetchCategories(session);
            if (!this._headerView || session.is_cancelled() || !categories) return;

            for (const category of categories) {
                this._headerView.addCategoryButton(category);
            }
        } catch (e) {
            if (!this._contentView || session.is_cancelled()) return;

            this._contentView.showErrorState(e.message);
        }
    }

    /**
     * Refreshes the provider or active category when the tab opens.
     */
    onTabSelected() {
        const currentProvider = this._settings.get_string(GifSettings.PROVIDER_KEY);

        if (this._provider !== currentProvider) {
            this._provider = currentProvider;
            this.loadInitialData();
        } else {
            const category = this._headerView.getActiveCategory();
            if (category && !this._searchService.isActive()) {
                this._headerView.setActiveCategory(category);
            }
        }

        this._focusSearchOrFirstItem();
    }

    /**
     * Routes category shortcuts to the header.
     * @param {Clutter.Event} event The key press event.
     * @returns {number} Clutter event propagation flag.
     */
    handleGlobalEvent(event) {
        if (this._headerView && this._headerView.handleGlobalCategoryCycle(event)) {
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // ========================================================================
    // Signal Handlers
    // ========================================================================

    /**
     * Cancels pending results and reloads the provider now or when the hidden tab reopens.
     * @private
     */
    _onProviderChanged() {
        if (this._searchService.isActive()) {
            this._searchService.clearSearch({ restoreCategory: false });
        } else {
            this._fetchService.cancelSession();
        }

        if (!this._contentView.mapped) {
            this._fetchService.cancelCategorySession();
            this._provider = null;
            return;
        }

        this._provider = this._settings.get_string(GifSettings.PROVIDER_KEY);
        this.loadInitialData();
    }

    /**
     * Clears the search without restoring the previous category.
     * @private
     */
    _onCategoryChanged() {
        this._searchService.clearSearch({ restoreCategory: false });
        this._loadActiveCategory();

        if (this._contentView.mapped) {
            this._focusSearchOrFirstItem();
        }
    }

    /**
     * Displays results for the active category.
     * @param {object} data The loaded data.
     * @private
     */
    _onResultsLoaded({ results, isAppend }) {
        if (this._searchService.isActive()) return;

        if (results.length > 0) {
            this._contentView.renderGrid(results, !isAppend);
        } else if (!isAppend) {
            this._contentView.showInfoState(_('No trending GIFs found.'));
        }
    }

    /**
     * Updates the loading indicator for the requested page.
     * @param {boolean} isLoading Whether data is loading.
     * @param {boolean} isAppend Whether this is a pagination append.
     * @private
     */
    _onLoadingStateChanged(isLoading, isAppend) {
        if (isLoading) {
            if (!isAppend) {
                this._contentView.showLoadingState();
            } else {
                this._contentView.showSpinner(true);
            }
        } else {
            this._contentView.showSpinner(false);
        }
    }

    /**
     * Fetches the next page for an online category or search.
     * @private
     */
    _onLoadMore() {
        const category = this._headerView.getActiveCategory();
        if (category?.id === 'recents') return;

        this._fetchService.fetchMore(this._fetchService.getCurrentSession());
    }

    // ========================================================================
    // Internal Logic
    // ========================================================================

    /**
     * Updates provider branding elements on the search bar.
     * @private
     */
    _updateProviderBranding() {
        const attribution = this._gifManager.getActiveProviderAttribution();
        const providerName = this._gifManager.getActiveProviderName();
        const brandPath = `${ResourcePath.LOGOS}/${this._provider}`;

        if (attribution?.search_icon) {
            this._searchComponent.setHint({
                text: _('Search'),
                logo: { icon: attribution.search_icon, height: attribution.search_icon_height ?? GifUI.DEFAULT_LOGO_HEIGHT, basePath: brandPath },
                spacing: GifUI.SEARCH_HINT_SPACING,
            });
        } else {
            this._searchComponent.setHint({
                text: providerName ? _('Search %s...').format(providerName) : _('Search...'),
            });
        }
    }

    /**
     * Sets the UI to offline mode.
     * @private
     */
    _setOfflineMode() {
        this._infoBar.visible = true;
        this._setSearchVisibility(false);

        const recentsData = this._headerView.getCategoryData('recents');
        if (recentsData) {
            this._headerView.setActiveCategory(recentsData);
        }
    }

    /**
     * Sets the UI to online mode.
     * @private
     */
    _setOnlineMode() {
        this._infoBar.visible = false;
        this._setSearchVisibility(true);
    }

    /**
     * Sets visibility of the search bar.
     * @param {boolean} isVisible Whether the search bar should be visible.
     * @private
     */
    _setSearchVisibility(isVisible) {
        const widget = this._searchComponent.getWidget();
        if (widget) {
            widget.visible = !!isVisible;
            widget.can_focus = !!isVisible;
        }
    }

    /**
     * Focuses the search field or the first available item.
     * @private
     */
    _focusSearchOrFirstItem() {
        const searchWidget = this._searchComponent.getWidget();
        if (searchWidget?.visible) {
            this._searchComponent.grabFocus();
        } else if (!this._contentView.focusFirstItem()) {
            this._headerView.focusFirst();
        }
    }

    /**
     * Loads the selected category after a category change or a cleared search.
     * @private
     */
    _loadActiveCategory() {
        const category = this._headerView.getActiveCategory();
        if (!category) return;

        if (category.id === 'recents') {
            this._displayRecents();
            return;
        }

        const session = this._fetchService.startSession();
        if (category.id === 'trending') {
            this._fetchService.fetchTrending(session);
        } else {
            this._fetchService.fetchSearch(category.searchTerm, session);
        }
    }

    /**
     * Displays recents from the selection service.
     * @private
     */
    _displayRecents() {
        this._fetchService.cancelSession();

        const recents = this._selectionService.getRecents();

        if (recents.length > 0) {
            this._contentView.renderGrid(recents, true);
            this._contentView.showSpinner(false);
        } else {
            this._contentView.showInfoState(_('No recent GIFs.'));
        }
    }

    // ========================================================================
    // Lifecycle
    // ========================================================================

    /**
     * Disconnects signals and releases the views and services.
     */
    destroy() {
        this._disconnectSignals();

        this._settings = null;
        this._headerView = null;
        this._contentView = null;
        this._searchComponent = null;
        this._infoBar = null;
        this._gifManager = null;
        this._fetchService = null;
        this._searchService = null;
        this._selectionService = null;
    }
}
