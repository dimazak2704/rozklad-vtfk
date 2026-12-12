-- Natural order for catalog lists (Specs.UKRAINIAN): the uk_ua collation of V1_811 compares digits as
-- characters, so rooms came out as 1, 10, 107, 11, 2. The ICU option kn ("numeric ordering") compares a run
-- of digits by its value: 1, 2, 10, 11, 107, the same as UkrainianOrder.NATURAL in Java. Letters keep the
-- Ukrainian alphabet. Used in ORDER BY only, the columns keep their collation; uk_ua stays for history.
CREATE COLLATION IF NOT EXISTS uk_ua_natural (provider = icu, locale = 'uk-UA-u-kn-true');
