import { IS_PR_DEPLOY } from 'astro:env/client';

/** True in builds of pull requests, which are deployed as Worker Previews. */
export const isPrDeploy = IS_PR_DEPLOY;
