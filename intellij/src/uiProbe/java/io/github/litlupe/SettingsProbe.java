package io.github.litlupe;

import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.options.ShowSettingsUtil;
import com.intellij.openapi.project.Project;
import com.intellij.platform.lsp.api.LspClientManager;
import com.intellij.platform.lsp.api.LspServerState;
import com.intellij.ui.dsl.builder.impl.CollapsibleTitledSeparatorImpl;
import com.intellij.util.ui.UIUtil;

import javax.swing.JButton;
import javax.swing.JCheckBox;
import javax.swing.JComboBox;
import javax.swing.JLabel;
import javax.swing.SwingUtilities;
import java.awt.Component;
import java.awt.Window;
import java.awt.event.MouseEvent;
import java.nio.file.Path;
import java.util.stream.Collectors;

/** Operate the installed configurable through the IDE's Settings window, modal or non-modal. */
public final class SettingsProbe {
    public static void open(Project project) {
        ApplicationManager.getApplication().invokeLater(() ->
            ShowSettingsUtil.getInstance().showSettingsDialog(project, LitLupeConfigurable.class));
    }

    private static JCheckBox startup() {
        for (var window : Window.getWindows()) {
            if (!window.isShowing()) continue;
            for (var box : UIUtil.uiTraverser(window).filter(JCheckBox.class)) {
                if (box.isShowing() && box.getText() != null
                        && box.getText().startsWith("Start automatically in trusted projects")) {
                    return box;
                }
            }
        }
        return null;
    }

    private static JButton button(Component root, String text) {
        for (var button : UIUtil.uiTraverser(root).filter(JButton.class)) {
            if (button.isShowing() && text.equals(button.getText())) return button;
        }
        throw new IllegalStateException("Missing Settings button " + text);
    }

    private static void verifyStatus(Window window, Path root) {
        boolean backend = false, config = false;
        for (var label : UIUtil.uiTraverser(window).filter(JLabel.class)) {
            if (!label.isShowing()) continue;
            if (root.resolve("tsconfig.json").toString().equals(label.getToolTipText())) {
                backend = label.getText().endsWith("tsconfig.json  ·  typescript71");
            }
            if (root.resolve(".litluperc.json").toString().equals(label.getToolTipText())) {
                config = label.getText().endsWith(".litluperc.json")
                    && label.getLabelFor() instanceof JButton open && "Open".equals(open.getText())
                    && open.isShowing() && open.isEnabled();
            }
        }
        if (!backend || !config) throw new IllegalStateException("Missing backend or config link for " + root);
    }

    private static JComboBox<?> eventRule(Window window) {
        for (var group : UIUtil.uiTraverser(window).filter(CollapsibleTitledSeparatorImpl.class)) {
            if ("Rule severities".equals(group.getText()) && group.isShowing() && group.isEnabled()) {
                group.setExpanded(true);
            }
        }
        for (var label : UIUtil.uiTraverser(window).filter(JLabel.class)) {
            if ("no-unknown-event".equals(label.getText()) && label.getLabelFor() instanceof JComboBox<?> rule
                    && rule.isShowing() && rule.isEnabled()) return rule;
        }
        throw new IllegalStateException("Missing no-unknown-event selector");
    }

    public static boolean change(String root, String action) {
        var box = startup();
        if (box == null) return false;
        var window = SwingUtilities.getWindowAncestor(box);
        boolean expectedEnabled = !action.equals("Enable");
        if (!box.isEnabled() || box.isSelected() != expectedEnabled) {
            throw new IllegalStateException("Unexpected automatic startup state before " + action);
        }
        if (box.isSelected()) verifyStatus(window, Path.of(root));
        switch (action) {
            case "Restart" -> button(window, action).doClick(0);
            case "Disable", "Enable" -> box.doClick(0);
            case "error", "off", "Reset all overrides" -> {
                var rule = eventRule(window);
                var expected = switch (action) {
                    case "error" -> "Inherit";
                    case "off" -> "error";
                    default -> "off";
                };
                if (!expected.equals(rule.getSelectedItem())) {
                    throw new IllegalStateException("Expected " + expected + ", got " + rule.getSelectedItem());
                }
                if (action.equals("Reset all overrides")) {
                    // Settings schedules its modified-state check from mouse and keyboard events.
                    var reset = button(window, action);
                    for (int id : new int[]{MouseEvent.MOUSE_PRESSED, MouseEvent.MOUSE_RELEASED}) {
                        reset.dispatchEvent(new MouseEvent(reset, id, System.currentTimeMillis(), 0,
                            reset.getWidth() / 2, reset.getHeight() / 2, 1, false, MouseEvent.BUTTON1));
                    }
                    if (!"Inherit".equals(rule.getSelectedItem())) throw new IllegalStateException("Rule not reset");
                    return true;
                }
                rule.setSelectedItem(action);
            }
            default -> throw new IllegalArgumentException(action);
        }
        button(window, "OK").doClick(0);
        return true;
    }

    public static boolean applyReset() {
        var window = SwingUtilities.getWindowAncestor(startup());
        var apply = button(window, "Apply");
        if (!apply.isEnabled()) return false;
        apply.doClick(0);
        // OK would apply a pending change again, masking a broken Apply button.
        button(window, "Cancel").doClick(0);
        return true;
    }

    public static boolean closed() {
        return startup() == null;
    }

    public static String clients(Project project) {
        return LspClientManager.getInstance(project).getClients(LitIntegrationProvider.class).stream()
            .map(client -> client.getState() == LspServerState.Running
                ? ((LitLspClientDescriptor)client.getDescriptor()).getInstallation().getScript().toString()
                : client.getState().toString())
            .sorted().collect(Collectors.joining("\n"));
    }

    // The isolated project starts with defaults. Repair any leak before failing the scenario.
    public static void checkRestored(Project project) {
        var box = startup();
        if (box != null) button(SwingUtilities.getWindowAncestor(box), "Cancel").doClick(0);
        var settings = project.getService(LitLupeSettings.class);
        if (!settings.getModel().equals(new LitLupeSettings.State())) {
            settings.setModel(new LitLupeSettings.State());
            project.getService(Projects.class).restart();
            throw new IllegalStateException("LitLupe Settings did not return to project defaults");
        }
    }
}
