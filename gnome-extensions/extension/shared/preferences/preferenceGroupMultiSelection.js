import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createPreferenceSignals, createStringComboRow } from './preferenceUtilities.js';

/**
 * Adds the "Multi-Selection" preferences group to the page.
 *
 * @param {Object} params Configuration parameters.
 * @param {Adw.PreferencesPage} params.page The preferences page to add the group to.
 * @param {Gio.Settings} params.settings The Gio.Settings instance.
 * @param {Adw.PreferencesWindow} params.window The preferences window instance.
 */
export function addPreferenceMultiSelection({ page, settings, window }) {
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

    const signals = createPreferenceSignals(window);
    const group = new Adw.PreferencesGroup({
        title: _('Multi-Selection Settings'),
        description: _('Configure how multiple items are selected before copying or pasting.'),
    });
    page.add(group);

    const activationModes = [
        { id: 'manual', label: _('Manual'), subtitle: _('Multi-selection is activated manually.') },
        { id: 'automatic', label: _('Automatic'), subtitle: _('Multi-selection is activated automatically.') },
    ];

    features.forEach((feature) => {
        // Enable Multi-Selection
        const expander = new Adw.ExpanderRow({
            title: feature.title,
            show_enable_switch: true,
        });
        group.add(expander);
        settings.bind(feature.enabledKey, expander, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);

        // Activation Mode
        const activationModeRow = createStringComboRow({
            settings,
            signals,
            key: feature.modeKey,
            title: _('Activation Mode'),
            options: activationModes,
        });
        expander.add_row(activationModeRow);
        settings.bind_writable(feature.modeKey, activationModeRow, 'sensitive', false);

        const updateSubtitle = () => {
            if (!expander.enable_expansion) {
                expander.subtitle = _('Each selected item is copied or pasted immediately.');
                return;
            }

            const mode = activationModes[activationModeRow.selected];
            expander.subtitle = mode ? mode.subtitle : _('Unknown activation mode.');
        };

        signals.connect(activationModeRow, 'notify::selected', updateSubtitle);
        signals.connect(expander, 'notify::enable-expansion', updateSubtitle);
        updateSubtitle();
    });
}
