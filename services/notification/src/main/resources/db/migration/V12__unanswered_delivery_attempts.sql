-- спроби, на які Telegram не відповів: повідомлення могло дійти, тож їх кількість обмежена (інакше в чаті
-- з’являлася б копія кожні 10 хвилин); спроби без з’єднання з Telegram сюди не входять і обмежені лише віком
ALTER TABLE outbound_message
    ADD COLUMN unanswered_attempts integer NOT NULL DEFAULT 0;
