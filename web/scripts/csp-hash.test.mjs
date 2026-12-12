// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');

function scriptSrc(nginx) {
  const csp = /add_header Content-Security-Policy "([^"]+)" always;/.exec(nginx)?.[1] ?? '';
  return csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('script-src ')) ?? '';
}

describe('CSP у nginx.conf', () => {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  const nginx = readFileSync(resolve(ROOT, 'nginx.conf'), 'utf8');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '');
  const hashes = inline.map((code) => `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`);

  it('index.html має два вбудовані скрипти: тему (у <head>) і старт застосунку', () => {
    expect(inline).toHaveLength(2);
  });

  it('script-src дозволяє саме ці вбудовані скрипти, і жодних інших', () => {
    const allowed = scriptSrc(nginx).split(/\s+/).filter((token) => token.startsWith("'sha256-"));
    expect(allowed.sort()).toEqual([...hashes].sort());
  });
});
