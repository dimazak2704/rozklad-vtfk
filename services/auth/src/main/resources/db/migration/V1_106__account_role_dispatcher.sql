-- Третя людська роль DISPATCHER (диспетчерська): уся щоденна робота й планування, а системна частина
-- (налаштування, Telegram, сповіщення, доступи) лише на перегляд; це обмеження застосовує core. Правило
-- «останнього адміністратора» й далі рахує тільки ADMIN.
ALTER TABLE account_role DROP CONSTRAINT account_role_role_check;
ALTER TABLE account_role ADD CONSTRAINT account_role_role_check
    CHECK (role IN ('ADMIN', 'DISPATCHER', 'TEACHER'));
