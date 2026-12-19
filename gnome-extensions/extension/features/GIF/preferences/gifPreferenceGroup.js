import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { Logger } from '../../../shared/utilities/utilityLogger.js';
import { createPreferenceSignals, createStringComboRow, getRangeFromSchema } from '../../../shared/preferences/preferenceUtilities.js';

import { getGifCacheManager } from '../logic/gifCacheManager.js';
import { GifProviderRegistry } from '../logic/gifProviderRegistry.js';

/**
 * Adds the "GIF Settings" preferences group to the page.
 *
 * @param {Object} params
 * @param {Adw.PreferencesPage} params.page The preferences page to add the group to.
 * @param {Gio.Settings} params.settings The Gio.Settings instance.
 * @param {Adw.PreferencesWindow} params.window The preferences window instance.
 * @param {string} params.path The extension path.
 * @param {Gio.File} params.dir The extension directory file object.
 */
export function addPreferenceGifSettings({ page, settings, window, path, dir }) {
    const signals = createPreferenceSignals(window);
    const group = new Adw.PreferencesGroup({
        title: _('GIF Settings'),
        description: _('To search for GIFs, you must select a provider and provide your own API key.'),
    });
    page.add(group);

    // GIF Provider
    const providers = [{ id: 'none', name: _('Disabled'), hasProxy: false }];
    const providerModel = new Gtk.StringList({ strings: providers.map((provider) => provider.name) });
    let isUpdatingProviderRow = false;

    const providerRow = new Adw.ComboRow({
        title: _('GIF Provider'),
        subtitle: _('Select the service to use for fetching GIFs.'),
        model: providerModel,
    });
    group.add(providerRow);

    const updateProviderFromSettings = () => {
        const providerId = settings.get_string('gif-provider');
        const index = providers.findIndex((provider) => provider.id === providerId);
        const selectedIndex = index === -1 ? 0 : index;

        if (providerRow.selected !== selectedIndex) {
            isUpdatingProviderRow = true;
            providerRow.selected = selectedIndex;
            isUpdatingProviderRow = false;
        }
    };

    const loadProviderModel = async () => {
        const registry = new GifProviderRegistry(path || dir.get_path(), null, settings);
        await registry.loadProviders();

        if (!window.get_realized()) return;

        registry.getAvailableProviders().forEach((provider) => {
            providers.push(provider);
            providerModel.append(provider.name);
        });
        updateProviderFromSettings();
    };

    signals.connect(settings, 'changed::gif-provider', updateProviderFromSettings);
    updateProviderFromSettings();

    signals.connect(providerRow, 'notify::selected', () => {
        if (isUpdatingProviderRow) return;

        const provider = providers[providerRow.selected];
        if (provider && settings.get_string('gif-provider') !== provider.id) {
            settings.set_string('gif-provider', provider.id);
        }
    });

    signals.connect(window, 'realize', () => {
        loadProviderModel().catch((e) => Logger.warn(`Failed to load GIF providers in preferences: ${e.message}`));
    });

    // API Key
    const apiKeyRow = new Adw.PasswordEntryRow({
        title: _('API Key'),
    });
    group.add(apiKeyRow);

    settings.bind('gif-custom-api-key', apiKeyRow, 'text', Gio.SettingsBindFlags.DEFAULT);

    const updateApiKeyRow = () => {
        const provider = providers[providerRow.selected];
        apiKeyRow.set_visible(provider.id !== 'none');

        if (provider.hasProxy) {
            apiKeyRow.set_title(_('API Key (Optional)'));
            apiKeyRow.set_tooltip_text(_('Leave blank to use the built-in default key.'));
        } else {
            apiKeyRow.set_title(_('API Key (Required)'));
            apiKeyRow.set_tooltip_text(_('You must provide an API key to use this provider.'));
        }
    };

    signals.connect(providerRow, 'notify::selected', updateApiKeyRow);
    updateApiKeyRow();

    // Paste Behavior
    const pasteBehaviorRow = createStringComboRow({
        settings,
        signals,
        key: 'gif-paste-behavior',
        title: _('Paste Behavior'),
        subtitle: _('Choose how GIFs are pasted.'),
        options: [
            { id: 'link', label: _('Paste Link') },
            { id: 'image', label: _('Paste Image') },
        ],
    });
    group.add(pasteBehaviorRow);

    // GIF Preview Cache Limit
    const cacheLimitExpander = new Adw.ExpanderRow({
        title: _('Limit GIF Preview Cache Size'),
        subtitle: _('Turn off for an unlimited cache size.'),
        show_enable_switch: true,
    });
    group.add(cacheLimitExpander);

    const cacheKey = 'gif-cache-limit-mb';
    const cacheDefault = settings.get_default_value(cacheKey).get_int32();
    const cacheRange = getRangeFromSchema(settings, cacheKey);
    const CACHE_MINIMUM_NUMBER = 25;
    const CACHE_INCREMENT_NUMBER = 25;

    const cacheLimitRow = new Adw.SpinRow({
        title: _('Cache Size Limit (MB)'),
        subtitle: _('Range: %d-%d MB. Default: %d MB.').format(CACHE_MINIMUM_NUMBER, cacheRange.max, cacheDefault),
        adjustment: new Gtk.Adjustment({
            lower: CACHE_MINIMUM_NUMBER,
            upper: cacheRange.max,
            step_increment: CACHE_INCREMENT_NUMBER,
        }),
    });

    cacheLimitExpander.add_row(cacheLimitRow);

    let isUpdatingFromSettings = false;

    const updateUIFromSettings = () => {
        isUpdatingFromSettings = true;
        const limit = settings.get_int('gif-cache-limit-mb');

        cacheLimitExpander.set_enable_expansion(limit > 0);

        if (limit > 0) {
            cacheLimitRow.adjustment.set_value(limit);
        }

        isUpdatingFromSettings = false;
    };

    signals.connect(cacheLimitExpander, 'notify::enable-expansion', () => {
        if (isUpdatingFromSettings) return;

        let newLimit;
        if (cacheLimitExpander.enable_expansion) {
            newLimit = cacheLimitRow.adjustment.get_value();
        } else {
            newLimit = 0;
        }
        settings.set_int('gif-cache-limit-mb', newLimit);

        const uuid = dir.get_parent().get_basename();
        const gifCacheManager = getGifCacheManager(uuid, settings);
        gifCacheManager.runCleanupImmediately();
    });

    signals.connect(cacheLimitRow.adjustment, 'value-changed', () => {
        if (isUpdatingFromSettings) return;
        if (cacheLimitExpander.enable_expansion) {
            const newLimit = cacheLimitRow.adjustment.get_value();
            settings.set_int('gif-cache-limit-mb', newLimit);

            const uuid = dir.get_parent().get_basename();
            getGifCacheManager(uuid, settings).runCleanupImmediately();
        }
    });

    signals.connect(settings, 'changed::gif-cache-limit-mb', () => {
        updateUIFromSettings();

        const uuid = dir.get_parent().get_basename();
        getGifCacheManager(uuid, settings).runCleanupImmediately();
    });

    updateUIFromSettings();
}
