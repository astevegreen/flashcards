// The GitHub accounts Claude Code's gh posts as: the GitHub App `greenbean-agent` (its REST login is
// `greenbean-agent[bot]`, gh's GraphQL JSON names it `app/greenbean-agent`) and the older bot account greenbeanbot.
// The App is not a repository collaborator, so the collaborator-permission check can't vouch for it; it is trusted
// by name here instead. Every spelling counts as the same agent.
export const AGENT_LOGINS = new Set([
  'app/greenbean-agent',
  'greenbean-agent',
  'greenbean-agent[bot]',
  'greenbeanbot',
]);

export const isAgentLogin = (login) => AGENT_LOGINS.has(String(login ?? '').toLowerCase());

// Whether two logins name the same account: equal ignoring case, or both spellings of the agent.
export const sameAccount = (a, b) => {
  const x = String(a ?? '').toLowerCase();
  const y = String(b ?? '').toLowerCase();
  return Boolean(x) && (x === y || (isAgentLogin(x) && isAgentLogin(y)));
};
