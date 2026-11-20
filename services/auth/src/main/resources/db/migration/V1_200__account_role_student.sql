-- Роль STUDENT (диплом, F-03). Студент входить лише через Google; пароль йому ставить тільки демо-сід стенда.
-- Один обліковий запис не може бути водночас студентом і працівником (ADMIN, TEACHER; DEC-15): це перевіряє
-- AccountAdministration (409 role-combination-forbidden), а тригер нижче — запасна лінія для будь-якого запису
-- в account_role (bootstrap, сіди, ручний SQL). Зміни ролей одного акаунта AccountAdministration серіалізує
-- блокуванням рядка account, тож дві паралельні зміни не обійдуть перевірку.
ALTER TABLE account_role DROP CONSTRAINT account_role_role_check;
ALTER TABLE account_role ADD CONSTRAINT account_role_role_check
    CHECK (role IN ('ADMIN', 'TEACHER', 'STUDENT'));

CREATE FUNCTION account_role_combination_check() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    IF EXISTS (SELECT 1
                 FROM account_role r
                WHERE r.account_id = NEW.account_id
                  AND r.role <> NEW.role
                  AND (r.role = 'STUDENT' OR NEW.role = 'STUDENT')
                  -- UPDATE: старе значення цього ж рядка не рахується
                  AND NOT (TG_OP = 'UPDATE' AND r.account_id = OLD.account_id AND r.role = OLD.role)) THEN
        -- назва обмеження в тексті: застосунок розпізнає відмову за повідомленням, як і для унікальних індексів
        RAISE EXCEPTION 'ck_account_role_combination: account % cannot combine STUDENT with a staff role',
            NEW.account_id
            USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_account_role_combination';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_account_role_combination
    BEFORE INSERT OR UPDATE ON account_role
    FOR EACH ROW EXECUTE FUNCTION account_role_combination_check();
