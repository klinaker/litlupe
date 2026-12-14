package io.github.litlupe;

import com.intellij.codeInsight.daemon.impl.DaemonCodeAnalyzerImpl;
import com.intellij.codeInsight.lookup.LookupManager;
import com.intellij.codeInsight.lookup.impl.LookupImpl;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.ui.DialogWrapper;
import com.intellij.openapi.ui.popup.ListPopup;
import com.intellij.openapi.ui.popup.util.PopupUtil;
import com.intellij.platform.lsp.impl.features.completion.LspCompletionObject;

import javax.swing.JList;
import javax.swing.SwingUtilities;
import java.awt.Component;
import java.awt.Desktop;
import java.util.Objects;
import java.util.stream.Collectors;

/** Driver calls these methods on the IDE event thread. Actions always go through IDEA. */
public final class EditorProbe {
    public static String backend(Editor editor, String config) {
        var status = editor.getProject().getService(Projects.class).getStatuses().get(config);
        return status == null ? "" : status.getBackend();
    }

    // Returning HighlightInfo objects over Driver calls toString outside the read action,
    // which asks TypeScript to compute intentions without read access.
    public static String diagnostics(Editor editor) {
        return DaemonCodeAnalyzerImpl.getHighlights(editor.getDocument(), null, editor.getProject()).stream()
            .filter(info -> info.getDescription() != null)
            .map(info -> info.getStartOffset() + ".." + info.getEndOffset() + " " + info.getDescription())
            .collect(Collectors.joining("\n"));
    }

    public static void choose(Component component, int index) {
        var list = (JList<?>) component;
        var popup = Objects.requireNonNull(PopupUtil.getPopupContainerFor(list));
        list.setSelectedIndex(index);
        // Selecting a rename handler opens a modal dialog. Let Driver return first.
        ApplicationManager.getApplication().invokeLater(() -> {
            if (popup instanceof ListPopup actions) actions.handleSelect(true);
            else popup.closeOk(null);
        });
    }

    public static void confirm(Component field) {
        Objects.requireNonNull(DialogWrapper.findInstance(field)).performOKAction();
    }

    public static boolean focus(Component component) {
        if (component.isFocusOwner()) return true;
        var window = SwingUtilities.getWindowAncestor(component);
        if (!window.isActive()) {
            window.toFront();
            // On macOS, requesting only the window leaves a background IDE inactive.
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND)) {
                Desktop.getDesktop().requestForeground(true);
            }
        }
        component.requestFocus();
        return false;
    }

    public static String completions(Editor editor) {
        var lookup = LookupManager.getActiveLookup(editor);
        if (lookup == null) return "No active completion lookup";
        return lookup.getItems().stream()
            .map(item -> item.getLookupString() + " " + (item.getObject() instanceof LspCompletionObject lsp
                ? lsp.getCompletionItem().getDetail() : item.getClass().getName()))
            .collect(Collectors.joining("\n"));
    }

    public static boolean selectCompletion(Editor editor, String name) throws ReflectiveOperationException {
        if (!(LookupManager.getActiveLookup(editor) instanceof LookupImpl lookup) || lookup.isCalculating()) return false;
        // IU 263 resolves visible rows concurrently. Accepting while a resolve is in flight
        // invalidates that request. Only the private result distinguishes a pending request
        // from a completed response that legitimately omitted detail.
        var resolved = LspCompletionObject.class.getDeclaredField("resolvedCompletionItem");
        resolved.setAccessible(true);
        for (var item : lookup.getVisibleItems()) {
            if (item.getObject() instanceof LspCompletionObject lsp && resolved.get(lsp) == null) return false;
        }
        for (var item : lookup.getItems()) {
            if (name.equals(item.getLookupString()) && item.getObject() instanceof LspCompletionObject lsp
                    && lsp.getCompletionItem().getDetail() != null) {
                lookup.setCurrentItem(item);
                return true;
            }
        }
        return false;
    }
}
