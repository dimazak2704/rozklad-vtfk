package ua.vtc.rozklad.notification.bot;

import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicGroup;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;

/**
 * The code of a bound group as the catalog has it now: a group is renamed (3КІ1 → 4КІ1) while its chats stay bound.
 * The binding keeps the code of the day it was made; it is shown only when core or its catalog has nothing better.
 */
@Component
public class GroupCodes {

    private final CoreQueries queries;

    public GroupCodes(CoreQueries queries) {
        this.queries = queries;
    }

    String current(ChatBinding binding) {
        try {
            return queries.groups().stream()
                    .filter(group -> group.id().equals(binding.getGroupId()))
                    .map(PublicGroup::code)
                    .findFirst()
                    .orElse(binding.getGroupCode());
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            return binding.getGroupCode();
        }
    }
}
