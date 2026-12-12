/**
 * Межі полів плану тем, як у core (`TopicPlanItem`, `TopicPasteParser`). Окремим модулем без клієнта API: їх бере й
 * мок (src/mocks/handlers/topics.ts), який не має тягнути OIDC і window.
 */
export const TOPIC_LIMITS = {
  titleMax: 500,
  sectionMax: 200,
  hoursMin: 1,
  hoursMax: 200,
  topicsMax: 300,
  pasteMax: 100_000,
} as const;
