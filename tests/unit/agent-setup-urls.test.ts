import { describe, expect, it } from 'vitest';
import { accountAgentSetup, httpsUrl, integratedAgentSetup, sameOriginPath, type Config } from '../../src/config';

describe('agent setup URL checks', () => {
  it('accepts root-relative paths on this origin', () => {
    for (const url of ['/devices', '/agent-skills/core.md', '/api/connect-agent?x=1']) expect(sameOriginPath(url)).toBe(true);
  });

  it('rejects anything a browser could resolve elsewhere', () => {
    for (const url of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', ' /devices',
      '/\u0000x', '/\u007fx', 'https://evil.example/', 'devices', '', null, 7]) {
      expect(sameOriginPath(url)).toBe(false);
    }
  });

  it('accepts only plain https release links', () => {
    expect(httpsUrl('https://github.com/clickety-clacks/harklight-agent/releases/latest')).toBe(true);
    for (const url of ['http://example.com', 'javascript:alert(1)', ' https://example.com', 'https://exa\tmple.com', '/releases']) {
      expect(httpsUrl(url)).toBe(false);
    }
  });

  it('enables integrated setup only for a safe content path', () => {
    const base = { componentsPath: '/connect-agent' } as Config;
    expect(integratedAgentSetup({ ...base, connectAgentContentPath: '/api/connect-agent' })).toBe(true);
    expect(integratedAgentSetup({ ...base, connectAgentContentPath: '/\t/evil.example/api' })).toBe(false);
    expect(integratedAgentSetup({ ...base, componentsPath: '/components', connectAgentContentPath: '/api/connect-agent' })).toBe(false);
  });

  it('treats a setup page under the hosted account as an account page', () => {
    const base = { accountUrl: '/account/' } as Config;
    expect(accountAgentSetup({ ...base, componentsPath: '/account/agents' })).toBe(true);
    expect(accountAgentSetup({ ...base, componentsPath: '/components' })).toBe(false);
    expect(accountAgentSetup({ ...base, accountUrl: '', componentsPath: '/account/agents' })).toBe(false);
  });
});
