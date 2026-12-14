import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

/**
 * Adds the "Multi-Selection" preferences group to the page.
 *
 * @param {Object} params
 * @param {Adw.PreferencesPage} params.page The preferences page to add the group to.
 * @param {Gio.Settings} params.settings The Gio.Settings instance.
 */
export function addPreferenceMultiSelection({ page, settings }) {
    const schema = settings.settings_schema;
    const tabOrder = settings.get_default_value('tab-order').get_strv();
    const features = [];

    for (const tabName of tabOrder) {
        const suffix = tabName.toLowerCase().replaceAll(' ', '-');
        const enabledKey = `enable-multi-selection-${suffix}`;
        const modeKey = `multi-selection-mode-${suffix}`;

        if (schema.has_key(enabledKey) && schema.has_key(modeKey)) {
            features.push({ title: _(tabName), enabledKey, modeKey });
        }
    }

    if (features.length === 0) {
        return;
    }

    const group = new Adw.PreferencesGroup({
        title: _('Multi-Selection Settings'),
        description: _('Configure how multiple items are selected before copying or pasting.'),
    });
    page.add(group);

    const activationModes = [
        { id: 'manual', label: _('Manual') },
        { id: 'automatic', label: _('Automatic') },
    ];
    const activationModeModel = new Gtk.StringList({
        strings: activationModes.map((mode) => mode.label),
    });

    features.forEach((feature) => {
        // Enable Multi-Selection
        const expander = new Adw.ExpanderRow({
            title: feature.title,
            show_enable_switch: true,
        });
        group.add(expander);
        settings.bind(feature.enabledKey, expander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);

        // Activation Mode
        const activationModeRow = new Adw.ComboRow({
            title: _('Activation Mode'),
            model: activationModeModel,
        });
        expander.add_row(activationModeRow);
        settings.bind_writable(feature.modeKey, activationModeRow, 'sensitive', false);

        const updateActivationMode = () => {
            const currentMode = settings.get_string(feature.modeKey);
            const selectedIndex = activationModes.findIndex((mode) => mode.id === currentMode);
            if (selectedIndex !== -1 && activationModeRow.selected !== selectedIndex) {
                activationModeRow.selected = selectedIndex;
            }

            if (!expander.enable_expansion) {
                expander.subtitle = _('Each selected item is copied or pasted immediately.');
            } else if (currentMode === 'automatic') {
                expander.subtitle = _('Multi-selection is activated automatically.');
            } else if (currentMode === 'manual') {
                expander.subtitle = _('Multi-selection is activated manually.');
            } else {
                expander.subtitle = _('Unknown activation mode.');
            }
        };

        activationModeRow.connect('notify::selected', () => {
            const selectedMode = activationModes[activationModeRow.selected];
            if (selectedMode && settings.get_string(feature.modeKey) !== selectedMode.id) {
                settings.set_string(feature.modeKey, selectedMode.id);
            }
        });

        updateActivationMode();
        expander.connect('notify::enable-expansion', updateActivationMode);
        const settingsSignalId = settings.connect(`changed::${feature.modeKey}`, updateActivationMode);
        page.connect('destroy', () => settings.disconnect(settingsSignalId));
    });
}
