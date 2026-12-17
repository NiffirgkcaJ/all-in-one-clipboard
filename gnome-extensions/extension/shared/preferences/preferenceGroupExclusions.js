import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createPreferenceSignals } from './preferenceUtilities.js';

/**
 * Adds the "Exclusions Management" preferences group to the page.
 *
 * @param {Object} params
 * @param {Adw.PreferencesPage} params.page The preferences page to add the group to.
 * @param {Gio.Settings} params.settings The Gio.Settings instance.
 * @param {Adw.PreferencesWindow} params.window The preferences window instance.
 */
export function addPreferenceExclusions({ page, settings, window }) {
    const signals = createPreferenceSignals(window);
    const group = new Adw.PreferencesGroup({
        title: _('Exclusions Management'),
        description: _('Manage content that should be ignored by the clipboard manager.'),
    });
    page.add(group);

    // Enhanced Exclusion Detection
    const atspiRow = new Adw.SwitchRow({
        title: _('Enhanced Exclusion Detection'),
        subtitle: _('Detects excluded applications inside browser windows and enables the system accessibility service if needed.'),
    });
    group.add(atspiRow);
    settings.bind('enable-atspi-exclusion', atspiRow, 'active', Gio.SettingsBindFlags.DEFAULT);

    signals.connect(atspiRow, 'notify::active', () => {
        const a11ySettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        a11ySettings.set_boolean('toolkit-accessibility', atspiRow.active);
    });

    // Applications
    const appExclusionExpander = new Adw.ExpanderRow({
        title: _('Applications'),
        subtitle: _('Prevent specific applications from being captured.'),
    });
    group.add(appExclusionExpander);
    _setupExclusionList(appExclusionExpander, settings, window, signals, 'excluded-applications', _('Application Name or ID'));

    // Addresses
    const contentExclusionExpander = new Adw.ExpanderRow({
        title: _('Addresses'),
        subtitle: _('Prevent specific links or emails from being crawled.'),
    });
    group.add(contentExclusionExpander);
    _setupExclusionList(contentExclusionExpander, settings, window, signals, 'excluded-addresses', _('Link or Email Address'));

    // Paths
    const pathExclusionExpander = new Adw.ExpanderRow({
        title: _('Paths'),
        subtitle: _('Prevent specific files, directories, or URI patterns from being captured.'),
    });
    group.add(pathExclusionExpander);
    _setupExclusionList(pathExclusionExpander, settings, window, signals, 'excluded-paths', _('/path/to/folder or file://...'));
}

/**
 * Adds an exclusion list to an expander row.
 *
 * @param {Adw.ExpanderRow} expander The expander row for the list.
 * @param {Gio.Settings} settings The Gio.Settings instance.
 * @param {Adw.PreferencesWindow} window The preferences window instance.
 * @param {ReturnType<typeof createPreferenceSignals>} signals The signal handlers for the group.
 * @param {string} key The GSettings key.
 * @param {string} placeholder The placeholder text for the add entry.
 * @private
 */
function _setupExclusionList(expander, settings, window, signals, key, placeholder) {
    const rowSignals = createPreferenceSignals(window);

    const createRow = (value) => {
        const row = new Adw.ActionRow({
            title: value,
        });

        const removeButton = new Gtk.Button({
            icon_name: 'user-trash-symbolic',
            css_classes: ['destructive-action', 'flat'],
            valign: Gtk.Align.CENTER,
        });

        rowSignals.connect(removeButton, 'clicked', () => {
            const currentList = settings.get_strv(key);
            const newList = currentList.filter((c) => c !== value);
            settings.set_strv(key, newList);
        });

        row.add_suffix(removeButton);
        return row;
    };

    const rows = [];
    const refreshList = () => {
        rowSignals.disconnectAll();
        rows.forEach((row) => expander.remove(row));
        rows.length = 0;

        const list = settings.get_strv(key);
        list.forEach((value) => {
            const row = createRow(value);
            expander.add_row(row);
            rows.push(row);
        });
    };

    signals.connect(settings, `changed::${key}`, refreshList);

    // Add New Exclusion Row
    const addRow = new Adw.ActionRow({
        title: _('Add New Exclusion'),
    });

    const entry = new Gtk.Entry({
        placeholder_text: placeholder,
        valign: Gtk.Align.CENTER,
        hexpand: true,
    });

    const addButton = new Gtk.Button({
        icon_name: 'list-add-symbolic',
        css_classes: ['suggested-action', 'flat'],
        valign: Gtk.Align.CENTER,
    });

    const addAction = () => {
        const text = entry.get_text().trim();
        if (text) {
            const currentList = settings.get_strv(key);
            if (!currentList.includes(text)) {
                settings.set_strv(key, [...currentList, text]);
                entry.set_text('');
            }
        }
    };

    signals.connect(addButton, 'clicked', addAction);
    signals.connect(entry, 'activate', addAction);

    addRow.add_prefix(entry);
    addRow.add_suffix(addButton);

    expander.add_row(addRow);

    refreshList();
}
