/**
 * The environment the code is running in, for client scripts, server rendering and Vitest. In
 * `astro.config.mjs`, use `./buildEnv` instead: the `astro:env` modules don't exist yet there.
 */
import { CLAUDE_ENV, IS_PR_DEPLOY } from 'astro:env/client';
import getAppMode from './getAppMode';

export type { AppMode } from './getAppMode';

export const appMode = getAppMode({
  isDev: import.meta.env.DEV,
  claudeEnv: CLAUDE_ENV,
  prDeploy: IS_PR_DEPLOY,
});

/** True on the dev server (`astro dev`). */
export const isLocalDev = appMode === 'local';

/** True in builds made with `CLAUDE_ENV=true`, which coding agents use to check their work. */
export const isClaudeEnv = appMode === 'claude';

/** True in a pull request's preview deploy. */
export const isPrDeploy = appMode === 'pr';

/** True in the production deploy. */
export const isProduction = appMode === 'production';
