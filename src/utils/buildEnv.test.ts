import { describe, expect, it } from 'vitest';
import { isClaudeBuild, isPrDeployBuild } from '@utils/buildEnv';

describe('isPrDeployBuild', () => {
  it('is true when IS_PR_DEPLOY is set', () => {
    expect(isPrDeployBuild({ IS_PR_DEPLOY: 'true' })).toBe(true);
    expect(isPrDeployBuild({ IS_PR_DEPLOY: '1' })).toBe(true);
  });

  it('is false when IS_PR_DEPLOY is unset, empty or "false"', () => {
    expect(isPrDeployBuild({})).toBe(false);
    expect(isPrDeployBuild({ IS_PR_DEPLOY: '' })).toBe(false);
    expect(isPrDeployBuild({ IS_PR_DEPLOY: 'false' })).toBe(false);
  });
});

describe('isClaudeBuild', () => {
  it('is true when CLAUDE_ENV is set', () => {
    expect(isClaudeBuild({ CLAUDE_ENV: 'true' })).toBe(true);
  });

  it('is false when CLAUDE_ENV is unset or "false"', () => {
    expect(isClaudeBuild({})).toBe(false);
    expect(isClaudeBuild({ CLAUDE_ENV: 'false' })).toBe(false);
  });
});
