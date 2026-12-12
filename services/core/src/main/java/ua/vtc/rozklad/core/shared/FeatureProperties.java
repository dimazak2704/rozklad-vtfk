package ua.vtc.rozklad.core.shared;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Optional parts of the product this instance runs with ({@code app.features.*}), shown to every client in
 * {@code GET /api/public/meta} ({@code features}).
 *
 * @param telegram the Telegram bot is on ({@code TELEGRAM_ENABLED}, the same variable notification reads; off by
 *                 default: in the coursework e-mail is the only push channel and the bot belongs to the diploma)
 */
@ConfigurationProperties("app.features")
public record FeatureProperties(@DefaultValue("false") boolean telegram) {
}
