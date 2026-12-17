import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createPreferenceSignals, createStringComboRow, getRangeFromSchema } from '../../../shared/preferences/preferenceUtilities.js';

import { addClipboardContentPrefs } from './clipboardContentPrefs.js';
import { addClipboardListViewSizingPrefs } from './clipboardListViewSizingPrefs.js';

/**
 * Adds the "Clipboard Settings" preferences group to the page.
 *
 * @param {Object} params Configuration parameters.
 * @param {Adw.PreferencesPage} params.page The preferences page to add the group to.
 * @param {Gio.Settings} params.settings The Gio.Settings instance.
 * @param {Adw.PreferencesWindow} params.window The preferences window instance.
 */
export function addPreferenceClipboardSettings({ page, settings, window }) {
    const signals = createPreferenceSignals(window);
    const group = new Adw.PreferencesGroup({
        title: _('Clipboard Settings'),
        description: _('Settings for the clipboard feature.'),
    });
    page.add(group);

    // Maximum Clipboard History
    const key = 'clipboard-history-max-items';
    const historyDefault = settings.get_default_value(key).get_int32();
    const historyRange = getRangeFromSchema(settings, key);
    const HISTORY_INCREMENT_NUMBER = 5;

    const maxItemsRow = new Adw.SpinRow({
        title: _('Maximum Clipboard History'),
        subtitle: _('Number of items to keep in history (%d-%d). Default: %d.').format(historyRange.min, historyRange.max, historyDefault),
        adjustment: new Gtk.Adjustment({
            lower: historyRange.min,
            upper: historyRange.max,
            step_increment: HISTORY_INCREMENT_NUMBER,
        }),
    });
    group.add(maxItemsRow);
    settings.bind(key, maxItemsRow.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);

    // Move to Top on Copy
    const updateRecencyRow = new Adw.SwitchRow({
        title: _('Move Item to Top on Copy'),
        subtitle: _('When copying an item from history, make it the most recent.'),
    });
    group.add(updateRecencyRow);
    settings.bind('update-recency-on-copy', updateRecencyRow, 'active', Gio.SettingsBindFlags.DEFAULT);

    // Unpin on Paste
    const unpinOnPasteRow = new Adw.SwitchRow({
        title: _('Unpin Item on Paste'),
        subtitle: _('Automatically unpin an item when it is pasted.'),
    });
    group.add(unpinOnPasteRow);
    settings.bind('unpin-on-paste', unpinOnPasteRow, 'active', Gio.SettingsBindFlags.DEFAULT);

    // Show Action Bar
    const showActionBarRow = new Adw.SwitchRow({
        title: _('Show Clipboard Action Bar'),
        subtitle: _('Show the toolbar above the clipboard list.'),
    });
    group.add(showActionBarRow);
    settings.bind('clipboard-show-action-bar', showActionBarRow, 'active', Gio.SettingsBindFlags.DEFAULT);

    // Merge Selected Items
    const mergeSelectionExpander = new Adw.ExpanderRow({
        title: _('Merge Selected Items'),
        subtitle: _('Allow selecting and merging multiple items using checkboxes.'),
        show_enable_switch: true,
    });
    group.add(mergeSelectionExpander);

    settings.bind('enable-clipboard-merge-selection', mergeSelectionExpander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);

    const syncExpanderSensitivity = () => {
        const sensitive = settings.get_boolean('clipboard-show-action-bar');
        mergeSelectionExpander.sensitive = sensitive;
    };
    syncExpanderSensitivity();
    signals.connect(settings, 'changed::clipboard-show-action-bar', syncExpanderSensitivity);

    const syncExpandedState = () => {
        if ((!mergeSelectionExpander.enable_expansion || !mergeSelectionExpander.sensitive) && mergeSelectionExpander.expanded) {
            mergeSelectionExpander.expanded = false;
        }
    };
    syncExpandedState();
    signals.connect(mergeSelectionExpander, 'notify::enable-expansion', syncExpandedState);
    signals.connect(mergeSelectionExpander, 'notify::sensitive', syncExpandedState);

    // Delimiter
    const delimiterRow = createStringComboRow({
        settings,
        signals,
        key: 'clipboard-merge-selection-delimiter-type',
        title: _('Delimiter'),
        subtitle: _('Delimiter used to separate text items when merging.'),
        options: [
            { id: 'newline', label: _('Newline') },
            { id: 'double-newline', label: _('Double Newline') },
            { id: 'space', label: _('Space') },
            { id: 'comma', label: _('Comma') },
            { id: 'tab', label: _('Tab') },
            { id: 'custom', label: _('Custom') },
        ],
    });
    mergeSelectionExpander.add_row(delimiterRow);

    // Custom Delimiter
    const customDelimiterRow = new Adw.EntryRow({
        title: _('Custom Delimiter'),
    });
    mergeSelectionExpander.add_row(customDelimiterRow);
    settings.bind('clipboard-merge-selection-delimiter-custom', customDelimiterRow, 'text', Gio.SettingsBindFlags.DEFAULT);

    const updateCustomVisibility = () => {
        customDelimiterRow.visible = settings.get_string('clipboard-merge-selection-delimiter-type') === 'custom';
    };

    signals.connect(delimiterRow, 'notify::selected', updateCustomVisibility);
    updateCustomVisibility();

    // Insertion Order
    const orderRow = createStringComboRow({
        settings,
        signals,
        key: 'clipboard-merge-selection-order',
        title: _('Insertion Order'),
        subtitle: _('Order of items when merging selection.'),
        options: [
            { id: 'selection', label: _('Selection Order') },
            { id: 'chronological', label: _('Chronological Order') },
        ],
    });
    mergeSelectionExpander.add_row(orderRow);

    // Content Settings
    addClipboardContentPrefs({ group, settings, window });

    // Clipboard Layout Mode
    const layoutRow = createStringComboRow({
        settings,
        signals,
        key: 'clipboard-layout-mode',
        title: _('Clipboard Layout'),
        subtitle: _('Display clipboard history as a list or a grid.'),
        options: [
            { id: 'list', label: _('List') },
            { id: 'grid', label: _('Grid') },
        ],
    });
    group.add(layoutRow);

    // List View Sizing
    addClipboardListViewSizingPrefs({ group, settings, window });
}
