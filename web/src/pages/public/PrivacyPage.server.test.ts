// @vitest-environment node
import { expect, it } from 'vitest';

// файли читаємо як текст (типів node у src немає, тож fs беремо динамічно, як у nginxConf.test.ts)
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readFileSync: (path: URL, encoding: 'utf8') => string;
};
const page = readFileSync(new URL('./PrivacyPage.tsx', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const compose = readFileSync(new URL('../../../../infra/deploy/compose.prod.yml', import.meta.url), 'utf8');

it('строки сесії в політиці — ті самі, що на сервері', () => {
  const hours = (name: string) => new RegExp(`${name}:-(\\d+)h}`).exec(compose)?.[1];
  expect(page).toContain(`Діє до ${hours('AUTH_SESSION_IDLE')} години без активності й не довше ${hours('AUTH_SESSION_MAX')} годин`);
});
