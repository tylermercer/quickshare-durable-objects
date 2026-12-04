// Stands in for Astro's `astro:env/client` virtual module in Vitest (see vitest.config.ts). Tests
// that need other values can mock it with `vi.mock('astro:env/client', () => ({ ... }))`.
export const PUBLIC_COMMIT_HASH: string | undefined = undefined;
export const IS_PR_DEPLOY = false;
export const CLAUDE_ENV = false;
