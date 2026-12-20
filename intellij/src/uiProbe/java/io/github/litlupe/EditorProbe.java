package io.github.litlupe;

import com.intellij.codeInsight.daemon.impl.DaemonCodeAnalyzerImpl;
import com.intellij.codeInsight.lookup.LookupManager;
import com.intellij.codeInsight.lookup.impl.LookupImpl;
import com.intellij.lang.injection.InjectedLanguageManager;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.WriteAction;
import com.intellij.openapi.application.WriteIntentReadAction;
import com.intellij.openapi.command.undo.UndoManager;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.editor.impl.EditorImpl;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.ui.DialogWrapper;
import com.intellij.openapi.ui.popup.ListPopup;
import com.intellij.openapi.ui.popup.util.PopupUtil;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.platform.lsp.impl.features.completion.LspCompletionObject;
import com.intellij.platform.lsp.impl.features.highlighting.LspHighlightingApplier;
import com.intellij.psi.PsiDocumentManager;
import com.intellij.refactoring.rename.Renamer;
import com.intellij.ui.components.JBHtmlPane;
import com.intellij.util.ui.UIUtil;

import javax.swing.JList;
import javax.swing.SwingUtilities;
import javax.swing.text.BadLocationException;
import javax.swing.text.JTextComponent;
import java.awt.Component;
import java.awt.Desktop;
import java.awt.KeyboardFocusManager;
import java.awt.Window;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Objects;
import java.util.stream.Collectors;

/** Driver calls these methods on the IDE event thread. Actions always go through IDEA. */
public final class EditorProbe {
    public static String backend(Editor editor, String config) {
        var status = editor.getProject().getService(Projects.class).getStatuses().get(config);
        if (status == null) return "";
        var root = Path.of(config).getParent();
        if (status.getOwner() == null || !root.equals(status.getOwner().getRoot())) return "Unexpected server for " + config;
        if (!root.resolve(".litluperc.json").toString().equals(status.getFile())) return "Unexpected config " + status.getFile();
        return status.getBackend();
    }

    // Avoid a global Swing hierarchy search for every action in a multi-tab session.
    public static Component content(Editor editor) {
        var selected = FileEditorManager.getInstance(editor.getProject()).getSelectedTextEditor();
        return selected == editor && editor.getContentComponent().isShowing() ? editor.getContentComponent() : null;
    }

    // Returning HighlightInfo objects over Driver calls toString outside the read action,
    // which asks TypeScript to compute intentions without read access.
    public static String diagnostics(Editor editor) {
        int lsp = LspHighlightingApplier.Companion.getGROUP_ID();
        return DaemonCodeAnalyzerImpl.getHighlights(editor.getDocument(), null, editor.getProject()).stream()
            .filter(info -> info.getDescription() != null)
            .map(info -> info.getStartOffset() + ".." + info.getEndOffset() + " "
                + info.getDescription().replace('\n', ' ') + "\t" + info.getSeverity().getName() + "\t"
                + (info.getGroup() == lsp ? "LSP" : info.getInspectionToolId()))
            .collect(Collectors.joining("\n"));
    }

    public static String injection(Editor editor, int offset) {
        var project = editor.getProject();
        var file = PsiDocumentManager.getInstance(project).getPsiFile(editor.getDocument());
        var element = InjectedLanguageManager.getInstance(project).findInjectedElementAt(file, offset);
        return element == null ? "" : element.getContainingFile().getLanguage().getID();
    }

    public static void type(Editor editor, String text, String replace) {
        WriteIntentReadAction.run(() -> {
            if (!replace.isEmpty()) {
                int start = editor.getCaretModel().getOffset();
                editor.getSelectionModel().setSelection(start, start + replace.length());
                if (!replace.equals(editor.getSelectionModel().getSelectedText())) {
                    throw new IllegalStateException("Expected to replace " + replace);
                }
            }
            if (!((EditorImpl)editor).type(text).isDone()) throw new IllegalStateException("Typing rejected: " + text);
        });
    }

    public static boolean showsTooltip(String message) throws BadLocationException {
        for (var window : Window.getWindows()) {
            if (!window.isShowing()) continue;
            for (var pane : UIUtil.uiTraverser(window).filter(JBHtmlPane.class)) {
                if (!pane.isShowing()) continue;
                // IDEA inserts zero-width spaces after slashes to allow line breaks.
                var text = pane.getText(0, pane.getDocument().getLength()).replace("\u200B", "");
                if (text.contains(message)) return true;
            }
        }
        return false;
    }

    public static String documentText(String path) {
        var file = LocalFileSystem.getInstance().findFileByNioFile(Path.of(path));
        var document = file == null ? null : FileDocumentManager.getInstance().getDocument(file);
        return document == null ? null : document.getText();
    }

    public static void saveDocuments() {
        WriteIntentReadAction.run(() -> FileDocumentManager.getInstance().saveAllDocuments());
    }

    // The CloseProject action also opens IDEA Home, racing application exit and settings saves.
    public static void closeProject(Project project) {
        WriteIntentReadAction.run(() -> {
            if (!ProjectManager.getInstance().closeAndDispose(project)) {
                throw new IllegalStateException("IDEA refused to close the fixture project");
            }
        });
    }

    private static JList<?> focusedList() {
        var focus = KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner();
        return focus instanceof JList<?> list && list.isShowing() ? list : null;
    }

    // Rendered intentions truncate to fit, while raw rename items omit their titles.
    private static String optionText(Object item) {
        return item instanceof Renamer renamer ? renamer.getPresentableText() : item.toString();
    }

    public static String popup(String label, boolean accept, String unsaved) {
        // Resolve the focused popup, its current model and the exact row in one EDT turn.
        var list = focusedList();
        if (list == null) return null;
        var popup = PopupUtil.getPopupContainerFor(list);
        if (popup == null || !popup.isVisible()) return null;
        var items = new ArrayList<String>();
        var model = list.getModel();
        int index = -1;
        for (int i = 0; i < model.getSize(); i++) {
            String text = optionText(model.getElementAt(i));
            items.add(text);
            if (label.equalsIgnoreCase(text)) {
                if (index >= 0) throw new IllegalStateException("Ambiguous popup option " + label);
                index = i;
            }
        }
        if (index < 0) return null;
        if (!accept) {
            popup.cancel();
            return String.join("\n", items);
        }
        var manager = FileDocumentManager.getInstance();
        var file = unsaved.isEmpty() ? null : LocalFileSystem.getInstance().findFileByNioFile(Path.of(unsaved));
        var target = file == null ? null : manager.getCachedDocument(file);
        if (!unsaved.isEmpty() && (target == null || !manager.isDocumentUnsaved(target))) {
            throw new IllegalStateException("Already saved before choosing " + label);
        }
        var item = model.getElementAt(index);
        list.setSelectedIndex(index);
        // A rename opens a modal dialog. Let Driver return, then revalidate before accepting.
        ApplicationManager.getApplication().invokeLater(() -> {
            if (focusedList() != list || PopupUtil.getPopupContainerFor(list) != popup || !popup.isVisible()
                || list.getSelectedValue() != item || !label.equalsIgnoreCase(optionText(item))
                || (target != null && !manager.isDocumentUnsaved(target))) return;
            if (popup instanceof ListPopup actions) actions.handleSelect(true);
            else popup.closeOk(null);
        });
        return String.join("\n", items);
    }

    public static String history(Editor editor) {
        var project = editor.getProject();
        var manager = UndoManager.getInstance(project);
        var selected = FileEditorManager.getInstance(project).getSelectedEditor();
        return manager.getNextUndoNanoTime(selected) + "/" + manager.getNextRedoNanoTime(selected);
    }

    public static void writable(String path, boolean writable) throws IOException {
        var file = Objects.requireNonNull(LocalFileSystem.getInstance().findFileByNioFile(Path.of(path)));
        WriteAction.run(() -> file.setWritable(writable));
        if (file.isWritable() != writable) throw new IllegalStateException("Could not change permissions on " + path);
    }

    public static boolean cancelReadOnly() {
        var dialog = DialogWrapper.findInstanceFromFocus();
        if (dialog == null || !dialog.getClass().getSimpleName().equals("ReadOnlyStatusDialog")) return false;
        dialog.doCancelAction();
        return true;
    }

    public static boolean dismissError(String title, String message) throws BadLocationException {
        var dialog = DialogWrapper.findInstanceFromFocus();
        if (dialog == null || !title.equals(dialog.getTitle())) return false;
        // Input and progress dialogs can have the same title as the error.
        var texts = new ArrayList<String>();
        for (var field : UIUtil.uiTraverser(dialog.getContentPane()).filter(JTextComponent.class)) {
            if (field.isShowing() && !field.isEditable()) {
                texts.add(field.getText(0, field.getDocument().getLength()).strip());
            }
        }
        if (texts.isEmpty()) return false;
        dialog.performOKAction();
        if (!texts.contains(message)) throw new IllegalStateException("Expected " + message + ", got " + texts);
        return true;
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

    public static boolean selectCompletion(Editor editor, String name, String label, boolean waitResolved)
            throws ReflectiveOperationException {
        if (!(LookupManager.getActiveLookup(editor) instanceof LookupImpl lookup)) return false;
        if (waitResolved) {
            if (lookup.isCalculating()) return false;
            // IU 263 resolves visible rows concurrently. Accepting while a resolve is in flight
            // invalidates that request. Only the private result distinguishes a pending request
            // from a completed response that legitimately omitted detail.
            var resolved = LspCompletionObject.class.getDeclaredField("resolvedCompletionItem");
            resolved.setAccessible(true);
            for (var item : lookup.getVisibleItems()) {
                if (item.getObject() instanceof LspCompletionObject lsp && resolved.get(lsp) == null) return false;
            }
        }
        for (var item : lookup.getItems()) {
            if (name.equals(item.getLookupString()) && item.getObject() instanceof LspCompletionObject lsp
                    && (label.isEmpty() || label.equals(lsp.getCompletionItem().getLabel()))
                    && (!waitResolved || lsp.getCompletionItem().getDetail() != null)) {
                lookup.setCurrentItem(item);
                return true;
            }
        }
        return false;
    }
}
