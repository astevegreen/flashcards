import assert from 'node:assert/strict';
import test from 'node:test';
import { isAgentLogin, sameAccount } from './agent-logins.mjs';
import { reusableVerdict, verdictMarker } from './rails.mjs';

test('every spelling of the greenbean-agent App, and greenbeanbot, is the agent', () => {
  for (const l of [
    'app/greenbean-agent',
    'greenbean-agent',
    'greenbean-agent[bot]',
    'Greenbean-Agent[bot]',
    'greenbeanbot',
  ])
    assert.equal(isAgentLogin(l), true, l);
  for (const l of [
    '',
    undefined,
    'greenbean-agent2',
    'app/greenbean',
    'someone[bot]',
    'astevegreen',
  ])
    assert.equal(isAgentLogin(l), false, String(l));
});

test('sameAccount matches equal logins and any two agent spellings, never an empty login', () => {
  assert.equal(sameAccount('AsteveGreen', 'astevegreen'), true);
  assert.equal(sameAccount('greenbean-agent[bot]', 'app/greenbean-agent'), true);
  assert.equal(sameAccount('greenbeanbot', 'greenbean-agent[bot]'), true);
  assert.equal(sameAccount('someone', 'greenbean-agent[bot]'), false);
  assert.equal(sameAccount('', ''), false);
});

test('reusableVerdict reuses a hold the App posted when gh names it by another spelling', () => {
  const hold = { verdict: 'hold', why: 'x', blockers: [] };
  const c = {
    author: { login: 'greenbean-agent[bot]' },
    body: verdictMarker({ sha: 'abc', ...hold }),
  };
  assert.equal(reusableVerdict([c], 'abc', 'app/greenbean-agent')?.verdict, 'hold');
});
