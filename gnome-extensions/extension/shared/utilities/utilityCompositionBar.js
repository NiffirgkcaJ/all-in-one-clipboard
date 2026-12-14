import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { AutoPaster } from './utilityAutoPaste.js';
import { createStaticIconButton } from './utilityIcon.js';
import { FocusUtils } from './utilityFocus.js';
import { HorizontalScrollView } from './utilityHorizontalScrollView.js';
import { Logger } from './utilityLogger.js';

const TOOLTIP_DELAY_MS = 450;
const TOOLTIP_OFFSET_PX = 6;

const CompositionIcons = {
    REMOVE: {
        icon: 'utility-action-clear-symbolic.svg',
        iconSize: 16,
    },
    CLEAR: {
        icon: 'utility-action-delete-symbolic.svg',
        iconSize: 16,
    },
    SUBMIT: {
        icon: 'utility-navigation-forward-symbolic.svg',
        iconSize: 16,
    },
};

/**
 * Displays the items selected in a categorized viewer in selection order.
 * Each item is stored separately so it can be removed as a whole.
 */
export const CompositionBar = GObject.registerClass(
    class CompositionBar extends St.BoxLayout {
        // ========================================================================
        // Initialization
        // ========================================================================

        /**
         * Initializes the composition bar and its activation button.
         *
         * @param {Gio.Settings} settings The GSettings instance for the extension.
         * @param {CategorizedItemViewer} viewer The viewer that owns the selection.
         * @param {Object} config The multi-selection configuration.
         * @param {string} config.enabledKey The GSettings key for enabling multi-selection.
         * @param {string} config.modeKey The GSettings key for the activation mode.
         * @param {string} config.autoPasteKey The GSettings key for the feature's auto-paste setting.
         * @param {Object} config.toggleIcon The icon configuration for the activation button.
         * @param {Function} config.onSubmit The callback that copies or pastes the selected text.
         */
        constructor(settings, viewer, { enabledKey, modeKey, autoPasteKey, toggleIcon, onSubmit }) {
            super({
                style_class: 'aio-search-bar-container aio-composition-bar',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });

            this._settings = settings;
            this._viewer = viewer;
            this._enabledKey = enabledKey;
            this._modeKey = modeKey;
            this._autoPasteKey = autoPasteKey;
            this._onSubmit = onSubmit;
            this._selection = [];
            this._tooltip = null;
            this._tooltipTimeoutId = 0;

            this._buildUI(toggleIcon);
            this._connectSignals();
            this.reset();
        }

        /**
         * Adds the activation button to the search bar and the selection controls to the preview.
         *
         * @param {Object} toggleIcon The icon configuration for the activation button.
         * @private
         */
        _buildUI(toggleIcon) {
            this._toggleButton = createStaticIconButton(toggleIcon, {
                ...this._getButtonParams(_('Select Multiple')),
                toggle_mode: true,
            });
            this._viewer.addSearchAction(this._toggleButton);

            this._removeButton = createStaticIconButton(CompositionIcons.REMOVE, this._getButtonParams(_('Remove last item')));
            this._clearButton = createStaticIconButton(CompositionIcons.CLEAR, this._getButtonParams(_('Clear selection')));
            this._submitButton = createStaticIconButton(CompositionIcons.SUBMIT, this._getButtonParams(this._getSubmitLabel()));
            this._actionButtons = [this._removeButton, this._clearButton, this._submitButton];

            this.add_child(this._buildPreview());
            for (const button of this._actionButtons) {
                this.add_child(button);
            }
        }

        /**
         * Creates the scrollable preview and keeps the last selected item in view.
         *
         * @returns {St.BoxLayout} The container for the selection preview.
         * @private
         */
        _buildPreview() {
            const field = new St.BoxLayout({
                style_class: 'aio-search-entry aio-composition-field',
                x_expand: true,
            });

            const scrollView = new HorizontalScrollView({
                x_expand: true,
                clip_to_allocation: true,
                hscrollbar_policy: St.PolicyType.EXTERNAL,
            });

            const content = new St.BoxLayout();
            this._previewLabel = new St.Label({
                style_class: 'aio-composition-preview',
                y_align: Clutter.ActorAlign.CENTER,
            });

            // The scroll view needs the full width of the text to calculate its adjustment.
            this._previewLabel.get_clutter_text().set_ellipsize(Pango.EllipsizeMode.NONE);
            content.add_child(this._previewLabel);
            scrollView.set_child(content);
            scrollView.hadjustment.connect('notify::upper', (adjustment) => {
                adjustment.value = Math.max(adjustment.lower, adjustment.upper - adjustment.page_size);
            });

            field.add_child(scrollView);
            return field;
        }

        /**
         * Gets the common properties for the activation and selection buttons.
         *
         * @param {string} label The tooltip and accessible name of the button.
         * @returns {Object} The button properties.
         * @private
         */
        _getButtonParams(label) {
            return {
                style_class: 'aio-search-clear-button button',
                accessible_name: label,
                tooltip_text: label,
                y_align: Clutter.ActorAlign.CENTER,
            };
        }

        /**
         * Gets the submit button label based on the global and feature auto-paste settings.
         *
         * @returns {string} The localized action label.
         * @private
         */
        _getSubmitLabel() {
            return AutoPaster.shouldAutoPaste(this._settings, this._autoPasteKey) ? _('Paste selection') : _('Copy selection');
        }

        // ========================================================================
        // Signal Handlers and Callbacks
        // ========================================================================

        /**
         * Connects the selection controls and monitors changes to the activation and auto-paste settings.
         *
         * @private
         */
        _connectSignals() {
            for (const button of this._actionButtons) {
                button.connect('key-press-event', (_actor, event) => this._onKeyPress(event));
            }

            this._toggleButton.connect('notify::checked', () => this.clear());
            this._removeButton.connect('clicked', () => {
                this._selection.pop();
                this._refresh();
            });
            this._clearButton.connect('clicked', () => this.clear());
            this._submitButton.connect('clicked', () => {
                if (this._selection.length > 0) {
                    this._submitText(this._selection.join(''));
                }
            });

            for (const button of [this._toggleButton, ...this._actionButtons]) {
                this._bindTooltip(button);
            }
            this.connect('destroy', () => this._hideTooltip());

            const updateSubmitLabel = () => {
                const label = this._getSubmitLabel();
                this._submitButton.tooltip_text = label;
                this._submitButton.accessible_name = label;
            };
            this._settings.connectObject(`changed::${this._autoPasteKey}`, updateSubmitLabel, this);
            this._settings.connectObject('changed::enable-auto-paste', updateSubmitLabel, this);
            this._settings.connectObject(`changed::${this._enabledKey}`, () => this.reset(), this);
            this._settings.connectObject(`changed::${this._modeKey}`, () => this.reset(), this);
        }

        /**
         * Handles keyboard navigation between the selection controls, the grid and the main tab bar.
         *
         * @param {Clutter.Event} event The key event.
         * @returns {number} Clutter.EVENT_STOP or Clutter.EVENT_PROPAGATE.
         * @private
         */
        _onKeyPress(event) {
            const currentIndex = this._actionButtons.indexOf(global.stage.get_key_focus());
            if (currentIndex === -1) {
                return Clutter.EVENT_PROPAGATE;
            }

            if (FocusUtils.isKey(event, 'Up')) {
                this._viewer.focusBeforeComposition();
                return Clutter.EVENT_STOP;
            }

            if (!FocusUtils.getTabNavigation(event).isTab) {
                return FocusUtils.handleLinearNavigation(event, this._actionButtons, currentIndex);
            }

            return FocusUtils.handleTabNavigation(event, this._actionButtons, currentIndex, {
                wrap: false,
                onBoundary: (side) => {
                    if (side === 'backward') {
                        this._viewer.focusBeforeComposition();
                    } else {
                        this._viewer.focusAfterComposition();
                    }
                    return Clutter.EVENT_STOP;
                },
            });
        }

        /**
         * Submits a single item or the combined selection to the feature.
         *
         * @param {string} text The text to copy or paste.
         * @returns {Promise<void>} Resolves when the submission has been handled.
         * @private
         */
        async _submitText(text) {
            try {
                await this._onSubmit(text);
            } catch (error) {
                Logger.error('Failed to submit selection', error);
            }
        }

        /**
         * Updates the preview and returns focus to the viewer before disabling the selection controls.
         *
         * @private
         */
        _refresh() {
            this._previewLabel.text = this._selection.join('');
            const hasItems = this._selection.length > 0;

            if (!hasItems && this.mapped && this._actionButtons.includes(global.stage.get_key_focus())) {
                this._viewer.focusBeforeComposition();
            }

            this._removeButton.visible = hasItems;
            for (const button of this._actionButtons) {
                button.reactive = hasItems;
                button.can_focus = hasItems;
            }

            // Manual activation shows the empty preview as soon as the toggle is checked.
            this.visible = this.active && (!this._automatic || hasItems);
        }

        // ========================================================================
        // Tooltips
        // ========================================================================

        /**
         * Shows a delayed tooltip while the pointer is over a visible button.
         *
         * @param {St.Button} button The button to display the tooltip for.
         * @private
         */
        _bindTooltip(button) {
            button.connect('notify::hover', () => {
                this._hideTooltip();
                if (!button.hover || !button.mapped) {
                    return;
                }

                this._tooltipTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TOOLTIP_DELAY_MS, () => {
                    this._tooltipTimeoutId = 0;
                    this._tooltip = new St.Label({
                        style_class: 'dash-label',
                        text: button.tooltip_text,
                    });
                    Main.uiGroup.add_child(this._tooltip);

                    const [x, y] = button.get_transformed_position();
                    const left = Math.clamp(x + (button.width - this._tooltip.width) / 2, 0, global.stage.width - this._tooltip.width);
                    this._tooltip.set_position(Math.round(left), Math.round(y - this._tooltip.height - TOOLTIP_OFFSET_PX));
                    return GLib.SOURCE_REMOVE;
                });
            });

            button.connect('notify::mapped', () => {
                if (!button.mapped) {
                    this._hideTooltip();
                }
            });
        }

        /**
         * Cancels the pending tooltip and destroys the current tooltip label.
         *
         * @private
         */
        _hideTooltip() {
            if (this._tooltipTimeoutId) {
                GLib.source_remove(this._tooltipTimeoutId);
                this._tooltipTimeoutId = 0;
            }
            this._tooltip?.destroy();
            this._tooltip = null;
        }

        // ========================================================================
        // Public Methods
        // ========================================================================

        /**
         * Indicates whether selections are added to the preview.
         *
         * @returns {boolean} True when multi-selection is active.
         */
        get active() {
            return this._enabled && (this._automatic || this._toggleButton.checked);
        }

        /**
         * Adds an item to the selection or submits it immediately when multi-selection is inactive.
         *
         * @param {string} item The displayed text of the selected item.
         */
        select(item) {
            if (!this.active) {
                this._submitText(item);
                return;
            }

            this._selection.push(item);
            this._refresh();
        }

        /**
         * Clears all selected items without changing the activation mode.
         */
        clear() {
            this._selection.length = 0;
            this._refresh();
        }

        /**
         * Reloads the activation settings and clears the selection and manual toggle.
         */
        reset() {
            this._enabled = this._settings.get_boolean(this._enabledKey);
            this._automatic = this._settings.get_string(this._modeKey) === 'automatic';
            this._toggleButton.visible = this._enabled && !this._automatic;
            this._toggleButton.checked = false;
            this.clear();
        }

        /**
         * Focuses the first or last selection control when the preview contains items.
         *
         * @param {boolean} [last=false] Whether to focus the last control.
         * @returns {boolean} True if a control was focused.
         */
        focusControl(last = false) {
            if (!this.visible || !this._selection.length) {
                return false;
            }

            const button = last ? this._submitButton : this._removeButton;
            button.grab_key_focus();
            return true;
        }
    },
);
