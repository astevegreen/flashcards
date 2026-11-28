// Claude Code's gh posts as the GitHub App `greenbean-agent`. GitHub's REST API names it `greenbean-agent[bot]` and
// gh's GraphQL JSON `app/greenbean-agent`; GitHub reserves both forms for the App, so nobody else can hold them and
// they are trusted by name (gemini-audit.mjs, trustedAuthor). The App is no repository collaborator, so the
// collaborator-permission check could not vouch for it. The bare `greenbean-agent` is a user login anyone may
// register, and the older bot account greenbeanbot only ever had read access: both still go through that check.
const TRUSTED_APP_LOGINS = new Set(['greenbean-agent[bot]', 'app/greenbean-agent']);

export const isTrustedApp = (login) => TRUSTED_APP_LOGINS.has(String(login ?? '').toLowerCase());
