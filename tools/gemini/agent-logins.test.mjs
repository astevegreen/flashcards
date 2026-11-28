import assert from 'node:assert/strict';
import test from 'node:test';
import { isTrustedApp } from './agent-logins.mjs';

test("only the greenbean-agent App's reserved logins are trusted by name", () => {
  for (const l of ['greenbean-agent[bot]', 'Greenbean-Agent[bot]', 'app/greenbean-agent'])
    assert.equal(isTrustedApp(l), true, l);
  // The bare login is free for anyone to register; greenbeanbot never had write access.
  for (const l of [
    '',
    undefined,
    'greenbean-agent',
    'greenbeanbot',
    'greenbean-agent2[bot]',
    'someone[bot]',
  ])
    assert.equal(isTrustedApp(l), false, String(l));
});
