package ua.vtc.rozklad.auth.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Set;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.auth.support.PropertiesFixture;

class PasswordPolicyTest {

    private final PasswordPolicy policy = new PasswordPolicy(8, Set.of("password1!", "qwerty12!"));

    @Test
    void aLongUncommonPasswordIsAccepted() {
        assertThat(policy.check("Kvitucha-Sliva-42", "ivanenko", "ivanenko@vtc.vn.ua")).isEmpty();
    }

    @Test
    void eightCharactersAreEnoughAndSevenAreNot() {
        assertThat(policy.check("Kvit-42z", null, null)).isEmpty();
        assertThat(policy.check("Kvit-42", null, null)).hasValue(PasswordPolicy.Reason.TOO_SHORT);
        assertThat(policy.check("", null, null)).hasValue(PasswordPolicy.Reason.TOO_SHORT);
        assertThat(policy.check(null, null, null)).hasValue(PasswordPolicy.Reason.TOO_SHORT);
    }

    @Test
    void lengthIsCountedInCharactersNotBytes() {
        // 8 кириличних символів — це 15 байтів, але 8 символів
        assertThat(policy.check("Їжак-7ук", null, null)).isEmpty();
        assertThat(policy.check("Їжак-7у", null, null)).hasValue(PasswordPolicy.Reason.TOO_SHORT);
        // емодзі — одна кодова точка (два char у Java)
        assertThat(policy.check("Kvit42🙂", null, null)).hasValue(PasswordPolicy.Reason.TOO_SHORT);
        assertThat(policy.check("Kvit42🙂z", null, null)).isEmpty();
    }

    @Test
    void longerThan64CharactersOr72BytesIsRejected() {
        assertThat(policy.check("a1-".repeat(21) + "b", null, null)).isEmpty();
        assertThat(policy.check("a1-".repeat(21) + "bc", null, null)).hasValue(PasswordPolicy.Reason.TOO_LONG);
        // 36 кириличних літер + «-1» = 74 байти UTF-8: BCrypt проігнорував би хвіст
        assertThat(policy.check("їжак".repeat(9) + "-1", null, null)).hasValue(PasswordPolicy.Reason.TOO_LONG);
        assertThat(policy.check("їжак".repeat(8) + "ї-1", null, null)).isEmpty();
    }

    @Test
    void aLetterOfAnyScriptIsRequired() {
        assertThat(policy.check("1234-5678", null, null)).hasValue(PasswordPolicy.Reason.MISSING_LETTER);
        assertThat(policy.check("2026!!!@@", null, null)).hasValue(PasswordPolicy.Reason.MISSING_LETTER);
        // кирилиця — теж літери
        assertThat(policy.check("Ґанок-2026", null, null)).isEmpty();
        assertThat(policy.check("ёжик!2026", null, null)).isEmpty();
    }

    @Test
    void aDigitIsRequired() {
        assertThat(policy.check("Kvitucha-Sliva", null, null)).hasValue(PasswordPolicy.Reason.MISSING_DIGIT);
        assertThat(policy.check("Квітуча-слива", null, null)).hasValue(PasswordPolicy.Reason.MISSING_DIGIT);
        assertThat(policy.check("Kvitucha-Sliva-4", null, null)).isEmpty();
    }

    @Test
    void aSymbolIsRequired() {
        assertThat(policy.check("Kvitucha42", null, null)).hasValue(PasswordPolicy.Reason.MISSING_SYMBOL);
        assertThat(policy.check("Квітуча42", null, null)).hasValue(PasswordPolicy.Reason.MISSING_SYMBOL);
        // пробіл не символ
        assertThat(policy.check("Kvitucha 42", null, null)).hasValue(PasswordPolicy.Reason.MISSING_SYMBOL);
        assertThat(policy.check("Kvitucha\u00a042", null, null)).hasValue(PasswordPolicy.Reason.MISSING_SYMBOL);
        assertThat(policy.check("Kvitucha\t42", null, null)).hasValue(PasswordPolicy.Reason.MISSING_SYMBOL);
        for (String password : new String[] {"Kvitucha_42", "Kvitucha№42", "Kvitucha.42", "Kvitucha🙂42",
                "Kvitucha 42!", "Квітуча€42"}) {
            assertThat(policy.check(password, null, null)).as(password).isEmpty();
        }
    }

    @Test
    void theUsernameOrEmailIsNotAPassword() {
        assertThat(policy.check("Petrenko.Ivan1", "petrenko.ivan1", null))
                .hasValue(PasswordPolicy.Reason.SAME_AS_USERNAME);
        assertThat(policy.check("Petrenko1@vtc.vn.ua", null, "petrenko1@vtc.vn.ua"))
                .hasValue(PasswordPolicy.Reason.SAME_AS_EMAIL);
        assertThat(policy.check("petrenko.ivan1", null, "Petrenko.Ivan1@vtc.vn.ua"))
                .hasValue(PasswordPolicy.Reason.SAME_AS_EMAIL);
    }

    @Test
    void aPasswordBuiltAroundTheUsernameOrEmailIsRejected() {
        assertThat(policy.check("Krentsin2025!", "krentsin", null)).hasValue(PasswordPolicy.Reason.SAME_AS_USERNAME);
        assertThat(policy.check("my-krentsin-12", "Krentsin", null)).hasValue(PasswordPolicy.Reason.SAME_AS_USERNAME);
        assertThat(policy.check("Ivanenko.2026!", null, "ivanenko@vtc.vn.ua"))
                .hasValue(PasswordPolicy.Reason.SAME_AS_EMAIL);
        // короткі імена трапляються у випадкових паролях: лише точний збіг
        assertThat(policy.check("Kvitucha-Sliva-42", "kvi", null)).isEmpty();
        assertThat(policy.check("kvi", "kvi", null)).hasValue(PasswordPolicy.Reason.TOO_SHORT);
    }

    @Test
    void aCollegeOrServiceWordWithDigitsAndPunctuationIsRejected() {
        for (String password : new String[] {"Rozklad2026!!", "Vtc.vn.ua2025", "ВТФК_2025_2026", "Kolledzh-12345",
                "Розклад!2026", "Password-2026", "Admin1!!"}) {
            assertThat(policy.check(password, null, null)).as(password).hasValue(PasswordPolicy.Reason.TOO_COMMON);
        }
        // слово серед інших слів — звичайний пароль-фраза
        assertThat(policy.check("Rozklad-Na-Zavtra-7", null, null)).isEmpty();
    }

    @Test
    void commonAndRepeatedPasswordsAreRejected() {
        assertThat(policy.check("Password1!", null, null)).hasValue(PasswordPolicy.Reason.TOO_COMMON);
        assertThat(policy.check("QWERTY12!", null, null)).hasValue(PasswordPolicy.Reason.TOO_COMMON);
    }

    @Test
    void aCommonWordWithOtherDigitsAndSymbolsIsRejected() {
        for (String password : new String[] {"Qwerty2026!", "qwerty#123", "Pass-word-77", "_QWERTY_2"}) {
            assertThat(policy.check(password, null, null)).as(password).hasValue(PasswordPolicy.Reason.TOO_COMMON);
        }
        // слово з іншими словами або коротке слово зі списку — звичайний пароль
        assertThat(policy.check("Qwerty-Sliva-7", null, null)).isEmpty();
        assertThat(new PasswordPolicy(8, Set.of("abc123")).check("Abc-2026!", null, null)).isEmpty();
    }

    @Test
    void theBundledListIsLoadedWithShortEntriesToo() {
        var bundled = new PasswordPolicy(PropertiesFixture.dev());

        assertThat(bundled.minLength()).isEqualTo(8);
        // 8–11 символів: раніше їх відсікала довжина, тепер їх відсікає список
        for (String password : new String[] {"P@ssw0rd", "Qwerty1!", "admin@123", "Password1!", "qwerty@123",
                "1q2w3e4r!", "zaq12wsx!", "пароль1!", "україна@123", "Passw0rd!", "P@ssw0rd1", "1qaz@WSX",
                "Qwerty123!"}) {
            assertThat(bundled.check(password, null, null)).as(password).hasValue(PasswordPolicy.Reason.TOO_COMMON);
        }
        // базове слово зі списку з будь-якими цифрами й символами
        for (String password : new String[] {"Qwerty2026!", "Sunshine2026!", "Qwerty123#", "Iloveyou1!", "Йцукен-2026"}) {
            assertThat(bundled.check(password, null, null)).as(password).hasValue(PasswordPolicy.Reason.TOO_COMMON);
        }
        assertThat(bundled.check("Vinnytsia-Dzvinok-7", null, null)).isEmpty();
        assertThat(bundled.check("Kvit-42z", null, null)).isEmpty();
    }

    @Test
    void reasonCodesAreStable() {
        assertThat(PasswordPolicy.Reason.TOO_SHORT.code()).isEqualTo("too-short");
        assertThat(PasswordPolicy.Reason.TOO_LONG.code()).isEqualTo("too-long");
        assertThat(PasswordPolicy.Reason.MISSING_LETTER.code()).isEqualTo("missing-letter");
        assertThat(PasswordPolicy.Reason.MISSING_DIGIT.code()).isEqualTo("missing-digit");
        assertThat(PasswordPolicy.Reason.MISSING_SYMBOL.code()).isEqualTo("missing-symbol");
        assertThat(PasswordPolicy.Reason.SAME_AS_USERNAME.code()).isEqualTo("same-as-username");
        assertThat(PasswordPolicy.Reason.SAME_AS_EMAIL.code()).isEqualTo("same-as-email");
        assertThat(PasswordPolicy.Reason.TOO_COMMON.code()).isEqualTo("too-common");
    }
}
