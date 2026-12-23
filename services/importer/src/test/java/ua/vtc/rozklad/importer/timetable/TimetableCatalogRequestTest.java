package ua.vtc.rozklad.importer.timetable;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.apply.CatalogKeys;
import ua.vtc.rozklad.importer.apply.CoreImportPayloads.CatalogRequest;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot.GroupItem;
import ua.vtc.rozklad.importer.job.JobOptions;
import ua.vtc.rozklad.importer.normalize.EntityType;
import ua.vtc.rozklad.importer.normalize.MappingDecision;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine.NormalizationResult;
import ua.vtc.rozklad.importer.timetable.TimetableDraft.Group;

/** The groups a timetable import sends to core's catalog: new ones, and missing subgroups of the existing ones. */
class TimetableCatalogRequestTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID GROUP_ID = UUID.fromString("00000000-0000-4000-8000-000000000302");

    @Test
    void aNewGroupIsSentWithTheSubgroupsOfTheFile() {
        CatalogRequest request = request(catalog(), List.of(), group("4КІ2", 1, 2), group("4ВЕ"));

        assertThat(JSON.writeValueAsString(request.groups())).isEqualTo("""
                [{"code":"4КІ2","course":4,"specialtyLetters":"КІ","number":2,"shift":1,"curatorShortName":"Кренцін",\
                "homeRoomName":"6","subgroups":[1,2]},\
                {"code":"4ВЕ","course":4,"specialtyLetters":"ВЕ","shift":1,"curatorShortName":"Кренцін",\
                "homeRoomName":"6"}]""");
    }

    @Test
    void anExistingGroupIsSentOnlyWithItsMissingSubgroups() {
        CatalogRequest request = request(catalog(new GroupItem(GROUP_ID, "4КІ2", 4, List.of(1))), List.of(),
                group("4КІ2", 1, 2));

        assertThat(JSON.writeValueAsString(request.groups())).as("no shift, curator or room: core keeps its own")
                .isEqualTo("[{\"code\":\"4КІ2\",\"subgroups\":[2]}]");
        assertThat(request.specialties()).isEmpty();
    }

    @Test
    void aGroupThatHasItsSubgroupsIsNotSentAgain() {
        CatalogRequest request = request(catalog(new GroupItem(GROUP_ID, "4КІ2", 4, List.of(1, 2, 3)),
                new GroupItem(UUID.randomUUID(), "4ВЕ", 4, List.of())), List.of(), group("4КІ2", 1, 2), group("4ВЕ"));

        assertThat(request.isEmpty()).isTrue();
    }

    /** Core refuses a group named twice in one request, so two spellings mapped to one group are one item. */
    @Test
    void twoFileGroupsMappedToOneCatalogGroupAreOneItem() {
        CatalogRequest request = request(catalog(new GroupItem(GROUP_ID, "4КІ2", 4, null)),
                List.of(new MappingDecision(EntityType.GROUP, "4КІ5", GROUP_ID, null, false)),
                group("4КІ2", 1), group("4КІ5", 1, 2));

        assertThat(JSON.writeValueAsString(request.groups())).isEqualTo("[{\"code\":\"4КІ2\",\"subgroups\":[1,2]}]");
    }

    /**
     * The web saves «create» for every new name. When the catalog step went through and the job came back to
     * review, the group is there: creating it again would write the file's shift and curator over the stored ones.
     */
    @Test
    void aDecisionToCreateAGroupThatExistsByNowMeansTheExistingGroup() {
        List<MappingDecision> create = List.of(
                new MappingDecision(EntityType.GROUP, "4КІ2", null, JSON.createObjectNode(), false));
        CatalogSnapshot catalog = catalog(new GroupItem(GROUP_ID, "4КІ2", 4, List.of(1, 2)));

        assertThat(request(catalog, create, group("4КІ2", 1, 2)).isEmpty()).isTrue();
        assertThat(normalize(catalog, create, group("4КІ2", 1, 2)).rows()).singleElement().satisfies(row -> {
            assertThat(row.matched().id()).isEqualTo(GROUP_ID);
            assertThat(row.message()).isEqualTo("Знайдено в каталозі.");
        });
    }

    @Test
    void aDecisionToCreateAGroupUnderAnotherCodeStaysNew() {
        CatalogRequest request = request(catalog(new GroupItem(GROUP_ID, "4КІ2", 4, List.of())),
                List.of(new MappingDecision(EntityType.GROUP, "4КІ2", null,
                        JSON.createObjectNode().put("code", "4КІ3"), false)), group("4КІ2"));

        assertThat(request.groups()).singleElement().satisfies(group -> {
            assertThat(group.code()).isEqualTo("4КІ3");
            assertThat(group.shift()).isEqualTo(1);
        });
    }

    @Test
    void aDecisionToCreateAGroupUnderACodeOfTheCatalogMeansThatGroup() {
        CatalogRequest request = request(catalog(new GroupItem(GROUP_ID, "4КІ3", 4, List.of(1))),
                List.of(new MappingDecision(EntityType.GROUP, "4КІ2", null,
                        JSON.createObjectNode().put("code", "4КІ3"), false)), group("4КІ2", 1, 2));

        assertThat(JSON.writeValueAsString(request.groups())).isEqualTo("[{\"code\":\"4КІ3\",\"subgroups\":[2]}]");
    }

    private static CatalogRequest request(CatalogSnapshot catalog, List<MappingDecision> decisions, Group... groups) {
        NormalizationResult normalization = normalize(catalog, decisions, groups);
        return TimetableImportHandler.catalogRequest(draft(groups), new CatalogKeys(normalization, catalog),
                normalization);
    }

    private static NormalizationResult normalize(CatalogSnapshot catalog, List<MappingDecision> decisions,
                                                 Group... groups) {
        TimetableImportHandler handler = new TimetableImportHandler(null, null, JSON);
        return new NormalizationEngine().normalize(handler.entities(JSON.valueToTree(draft(groups)), JobOptions.none()),
                catalog, decisions);
    }

    private static CatalogSnapshot catalog(GroupItem... groups) {
        return new CatalogSnapshot(List.of(groups), List.of(), List.of(), List.of(), List.of());
    }

    private static TimetableDraft draft(Group... groups) {
        return new TimetableDraft("Розклад друк", null, null, List.of(groups), List.of(), List.of(), List.of(),
                List.of(), List.of());
    }

    private static Group group(String code, Integer... subgroups) {
        boolean numbered = Character.isDigit(code.charAt(code.length() - 1));
        List<Integer> numbers = new ArrayList<>(List.of(subgroups));
        return new Group(code, code, 4, code.substring(1, 3), numbered ? code.charAt(3) - '0' : null, 1, numbers, "6",
                "Кренцін", null, "Розклад друк!C1");
    }
}
