import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

// ========================================================================
// Signal Utilities
// ========================================================================

/**
 * Tracks signal handlers until their rows are replaced or the window closes.
 *
 * @param {Gtk.Window} window The window that owns the signal handlers.
 * @returns {{connect: Function, disconnectAll: Function}} The signal handlers for the group.
 */
export function createPreferenceSignals(window) {
    const connections = [];

    const connect = (source, signal, callback) => {
        const id = source.connect(signal, callback);
        connections.push({ source, id });
    };

    const disconnectAll = () => {
        for (const { source, id } of connections) {
            source.disconnect(id);
        }
        connections.length = 0;
    };

    window.connect('unrealize', disconnectAll);
    return { connect, disconnectAll };
}

// ========================================================================
// Navigation Utilities
// ========================================================================

/**
 * Creates a navigation subpage with a standard toolbar and scroll container.
 *
 * @param {Object} params Configuration parameters.
 * @param {string} params.title Window and page title.
 * @param {string} params.tag Unique navigation tag.
 * @returns {Object} Navigation page and preferences page child.
 */
export function createNavigationPage({ title, tag }) {
    const page = new Adw.NavigationPage({ title, tag });
    const toolbar = new Adw.ToolbarView();
    page.set_child(toolbar);

    const header = new Adw.HeaderBar({
        title_widget: new Adw.WindowTitle({ title }),
        show_end_title_buttons: true,
    });
    toolbar.add_top_bar(header);

    const scroll = new Gtk.ScrolledWindow({
        vexpand: true,
    });
    const content = new Adw.PreferencesPage({ title });
    scroll.set_child(content);
    toolbar.set_content(scroll);

    return { page, content };
}

/**
 * Presents a subpage using available preferences window navigation APIs.
 *
 * @param {Gtk.Widget} sourceWidget Source trigger widget.
 * @param {Adw.NavigationPage} subpage Navigation page to push.
 * @param {Adw.PreferencesWindow} [window] Root preferences window.
 */
export function presentSubpage(sourceWidget, subpage, window = null) {
    if (window && window.push_subpage) {
        window.push_subpage(subpage);
        return;
    }

    if (window && window.present_subpage) {
        window.present_subpage(subpage);
        return;
    }

    const root = sourceWidget.get_root();
    if (root && root.push_subpage) {
        root.push_subpage(subpage);
        return;
    }

    if (root && root.present_subpage) {
        root.present_subpage(subpage);
    }
}

// ========================================================================
// Preference Rows
// ========================================================================

/**
 * Creates a combo row bound to a string setting by option ID.
 *
 * @param {Object} params Configuration parameters.
 * @param {import('gi://Gio').Settings} params.settings The Gio.Settings instance.
 * @param {ReturnType<typeof createPreferenceSignals>} params.signals The signal handlers for the group.
 * @param {string} params.key The settings key.
 * @param {string} params.title The row title.
 * @param {string} [params.subtitle] The row subtitle.
 * @param {Array<{id: string, label: string}>} params.options Setting values and their translated labels.
 * @returns {Adw.ComboRow} The bound combo row.
 */
export function createStringComboRow({ settings, signals, key, title, subtitle, options }) {
    const row = new Adw.ComboRow({
        title,
        model: new Gtk.StringList({ strings: options.map((option) => option.label) }),
    });

    if (subtitle) {
        row.subtitle = subtitle;
    }

    const syncFromSettings = () => {
        const value = settings.get_string(key);
        const index = options.findIndex((option) => option.id === value);
        if (index !== -1 && row.selected !== index) {
            row.selected = index;
        }
    };

    signals.connect(settings, `changed::${key}`, syncFromSettings);
    syncFromSettings();

    signals.connect(row, 'notify::selected', () => {
        const option = options[row.selected];
        if (option && settings.get_string(key) !== option.id) {
            settings.set_string(key, option.id);
        }
    });

    return row;
}

// ========================================================================
// Schema and Icon Utilities
// ========================================================================

/**
 * Extracts the min and max range from a GSettings schema key.
 *
 * @param {import('gi://Gio').Settings} settings The Gio.Settings instance.
 * @param {string} key The key to extract the range for.
 * @returns {Object|null} An object with min and max properties, or null if not a range.
 */
export function getRangeFromSchema(settings, key) {
    const schemaSource = settings.settings_schema;
    const schemaKey = schemaSource.get_key(key);
    const rangeVariant = schemaKey.get_range();
    const rangeType = rangeVariant.get_child_value(0).get_string()[0];

    if (rangeType === 'range') {
        const limits = rangeVariant.get_child_value(1).get_child_value(0);
        const min = limits.get_child_value(0).get_int32();
        const max = limits.get_child_value(1).get_int32();
        return { min, max };
    }

    return null;
}

/**
 * Normalizes an icon config into a usable icon theme name by stripping the .svg extension.
 *
 * @param {string|Object} config The icon name string or a configuration object with an icon property.
 * @returns {string} The normalized icon name.
 */
export function getIconName(config) {
    const name = typeof config === 'string' ? config : config?.icon;
    return name ? name.replace(/\.svg$/, '') : '';
}
