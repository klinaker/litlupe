package io.github.litlupe;

import com.intellij.notification.Notification;
import com.intellij.notification.Notifications;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.project.Project;
import org.jetbrains.annotations.NotNull;

import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;

/** Records LitLupe notifications emitted on a project's message bus for deterministic E2E assertions. */
public final class NotificationProbe implements Notifications {
    private static final ConcurrentHashMap<String, CopyOnWriteArrayList<Notification>> RECORDED =
        new ConcurrentHashMap<>();

    private final String projectKey;

    public NotificationProbe(@NotNull Project project) {
        this.projectKey = project.getLocationHash();
    }

    @Override
    public void notify(@NotNull Notification notification) {
        if ("LitLupe".equals(notification.getGroupId())) {
            RECORDED.computeIfAbsent(projectKey, ignored -> new CopyOnWriteArrayList<>()).add(notification);
        }
    }

    private static String sanitize(String value) {
        return value == null ? "" : value.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ');
    }

    public static String snapshot(Project project) {
        var list = RECORDED.getOrDefault(project.getLocationHash(), new CopyOnWriteArrayList<>());
        return list.stream()
            .map(notification -> {
                var actions = notification.getActions().stream()
                    .map(action -> sanitize(action.getTemplateText()))
                    .collect(Collectors.joining(","));
                return notification.getType().name() + "\t"
                    + sanitize(notification.getTitle()) + "\t"
                    + sanitize(notification.getContent()) + "\t"
                    + actions;
            })
            .collect(Collectors.joining("\n"));
    }

    public static boolean invokeAction(Project project, String contentSubstring, String actionText) {
        List<Notification> list = RECORDED.getOrDefault(project.getLocationHash(), new CopyOnWriteArrayList<>());
        var matches = list.stream()
            .filter(notification -> notification.getContent() != null
                && notification.getContent().contains(contentSubstring))
            .toList();
        if (matches.isEmpty()) return false;
        if (matches.size() > 1) {
            throw new IllegalStateException("Ambiguous notifications for " + contentSubstring + ": " + matches.size());
        }
        var notification = matches.getFirst();
        var action = notification.getActions().stream()
            .filter(candidate -> actionText.equals(candidate.getTemplateText()))
            .findFirst()
            .orElseThrow(() -> new IllegalStateException("Missing notification action " + actionText));
        // Passing null DataContext lets Notification.fire populate Notification.KEY automatically.
        // Defer so modal actions (such as ShowSettingsDialog) do not block the Driver RPC call.
        ApplicationManager.getApplication().invokeLater(() -> Notification.fire(notification, action, null));
        return true;
    }
}
