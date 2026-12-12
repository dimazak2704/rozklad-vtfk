package ua.vtc.rozklad.notification.binding;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.FakeCoreClient;
import ua.vtc.rozklad.notification.web.BusinessRuleException;
import ua.vtc.rozklad.notification.web.ForbiddenOperationException;

/**
 * {@code /api/notify/bindings/me}: the person comes from the caller's own token — a teacher through core's
 * {@code /api/me}, a student through the token's account — so the cabinet reads, codes and unlinks only that
 * person's own chat, never another binding.
 */
class MyTelegramBindingTest {

    private static final UUID STUDENT_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000000a1");
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-0000000000a1");
    private static final UUID OTHER_STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-0000000000a2");

    private final FakeCoreClient core = new FakeCoreClient();
    private final ChatBindings bindings = mock(ChatBindings.class);
    private final BindingCodes codes = mock(BindingCodes.class);
    private final MyTelegramBinding myBinding = new MyTelegramBinding(core, bindings, codes);

    private static MyTelegramBinding.Self teacher(String token) {
        return new MyTelegramBinding.Self(null, "nepyivoda", false, token);
    }

    private static MyTelegramBinding.Self student() {
        return new MyTelegramBinding.Self(STUDENT_ACCOUNT, "student-a", true, "student-token");
    }

    private void linkStudent(boolean enrolled, boolean accountActive) {
        core.linkStudent(new LinkedStudent(STUDENT, STUDENT_ACCOUNT, "Ліна", enrolled ? CoreFixtures.GROUP_4KI1 : null,
                enrolled ? "4КІ1" : null, enrolled, accountActive));
    }

    @Test
    void unlinksOnlyTheTeacherOfTheCallersToken() {
        // "teacher-token" belongs to Непийвода in the fake core
        when(bindings.unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA)).thenReturn(Optional.of(
                ChatBinding.teacher(2001, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.", Instant.EPOCH)));

        myBinding.unlink(teacher("teacher-token"));

        verify(bindings).unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA);
        verify(bindings, never()).unlinkTeacher(CoreFixtures.TEACHER_KRENTSIN);
        verify(bindings, never()).delete(any());
    }

    @Test
    void nothingBoundIsStillASuccess() {
        when(bindings.unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA)).thenReturn(Optional.empty());

        myBinding.unlink(teacher("teacher-token"));

        verify(bindings).unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA);
    }

    @Test
    void anAccountWithoutATeacherUnlinksNothing() {
        assertThatThrownBy(() -> myBinding.unlink(teacher("unlinked-token")))
                .isInstanceOf(BusinessRuleException.class)
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("teacher-not-linked");
        verifyNoInteractions(bindings);
    }

    @Test
    void coreDownUnlinksNothing() {
        core.setUnavailable(true);

        assertThatThrownBy(() -> myBinding.unlink(teacher("teacher-token")))
                .isInstanceOf(UpstreamUnavailableException.class);
        assertThatThrownBy(() -> myBinding.unlink(student())).isInstanceOf(UpstreamUnavailableException.class);
        verifyNoInteractions(bindings);
    }

    @Test
    void theStatusReadsTheSameTeacher() {
        when(bindings.teacherChat(CoreFixtures.TEACHER_NEPYIVODA)).thenReturn(Optional.empty());

        MyTelegramBinding.Status status = myBinding.of(teacher("teacher-token"));

        assertThat(status.audience()).isEqualTo(BindingType.TEACHER);
        assertThat(status.teacherId()).isEqualTo(CoreFixtures.TEACHER_NEPYIVODA);
        assertThat(status.studentId()).isNull();
        assertThat(status.binding()).isEmpty();
    }

    @Test
    void aTeacherCodeIsForHimselfOnly() {
        myBinding.issueCode(teacher("teacher-token"), null, null);
        ArgumentCaptor<BindingTarget> target = ArgumentCaptor.forClass(BindingTarget.class);
        verify(codes).issue(target.capture(), anyString());
        assertThat(target.getValue().type()).isEqualTo(BindingType.TEACHER);
        assertThat(target.getValue().teacherId()).isEqualTo(CoreFixtures.TEACHER_NEPYIVODA);

        assertThatThrownBy(() -> myBinding.issueCode(teacher("teacher-token"), CoreFixtures.TEACHER_KRENTSIN, null))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> myBinding.issueCode(teacher("teacher-token"), null, STUDENT))
                .isInstanceOf(ForbiddenOperationException.class);
    }

    @Test
    void theStudentStatusComesFromTheTokensAccount() {
        linkStudent(true, true);
        ChatBinding chat = ChatBinding.student(3001, STUDENT, STUDENT_ACCOUNT, CoreFixtures.GROUP_4KI1, "4КІ1", true,
                Instant.EPOCH);
        when(bindings.studentChat(STUDENT)).thenReturn(Optional.of(chat));

        MyTelegramBinding.Status status = myBinding.of(student());

        assertThat(status.audience()).isEqualTo(BindingType.STUDENT);
        assertThat(status.studentId()).isEqualTo(STUDENT);
        assertThat(status.studentName()).isEqualTo("Ліна");
        assertThat(status.groupCode()).isEqualTo("4КІ1");
        assertThat(status.teacherId()).isNull();
        assertThat(status.binding()).contains(chat);
    }

    @Test
    void aStudentMintsACodeOnlyForHimself() {
        linkStudent(true, true);

        myBinding.issueCode(student(), null, STUDENT);

        ArgumentCaptor<BindingTarget> target = ArgumentCaptor.forClass(BindingTarget.class);
        verify(codes).issue(target.capture(), anyString());
        assertThat(target.getValue()).isEqualTo(BindingTarget.student(STUDENT, STUDENT_ACCOUNT, "Ліна",
                CoreFixtures.GROUP_4KI1, "4КІ1"));

        assertThatThrownBy(() -> myBinding.issueCode(student(), null, OTHER_STUDENT))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> myBinding.issueCode(student(), CoreFixtures.TEACHER_NEPYIVODA, null))
                .isInstanceOf(ForbiddenOperationException.class);
    }

    @Test
    void anUnlinkedStudentAccountGets422() {
        assertThatThrownBy(() -> myBinding.issueCode(student(), null, null))
                .isInstanceOf(BusinessRuleException.class)
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("student-not-linked");
        assertThatThrownBy(() -> myBinding.of(student()))
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("student-not-linked");
        assertThatThrownBy(() -> myBinding.unlink(student()))
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("student-not-linked");
        verifyNoInteractions(codes, bindings);
    }

    @Test
    void aTokenWithoutAnAccountIdIsNotTakenForAStudent() {
        MyTelegramBinding.Self noAccount = new MyTelegramBinding.Self(null, "student-a", true, "student-token");

        assertThatThrownBy(() -> myBinding.of(noAccount))
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("account-unknown");
        assertThat(core.studentCalls()).isZero();
    }

    @Test
    void aStudentOutsideAGroupOrSwitchedOffGetsNoCode() {
        linkStudent(false, true);
        assertThatThrownBy(() -> myBinding.issueCode(student(), null, null))
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("student-not-enrolled");

        linkStudent(true, false);
        assertThatThrownBy(() -> myBinding.issueCode(student(), null, null))
                .extracting(error -> ((BusinessRuleException) error).getCode())
                .isEqualTo("student-not-enrolled");
        verifyNoInteractions(codes);
    }

    @Test
    void aStudentUnlinksOnlyHisOwnChat() {
        linkStudent(true, true);

        myBinding.unlink(student());

        verify(bindings).unlinkStudent(STUDENT);
        verify(bindings, never()).unlinkStudent(OTHER_STUDENT);
        verify(bindings, never()).unlinkTeacher(any());
    }
}
