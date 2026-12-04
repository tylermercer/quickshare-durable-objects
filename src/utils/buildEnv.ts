/**
 * `process.env`-based environment checks for `astro.config.mjs`, where the `astro:env` modules
 * (and so `./env`) don't exist yet. Everywhere else, use `./env`.
 */

type Env = Record<string, string | undefined>;

/** True when the variable is set to anything except an empty string or "false". */
function isSet(value: string | undefined): boolean {
  return Boolean(value && value !== 'false');
}

/** True when building a pull request's preview deploy (`IS_PR_DEPLOY`). */
export function isPrDeployBuild(env: Env = process.env): boolean {
  return isSet(env.IS_PR_DEPLOY);
}

/** True when a coding agent is building to check its work (`CLAUDE_ENV`). */
export function isClaudeBuild(env: Env = process.env): boolean {
  return isSet(env.CLAUDE_ENV);
}
