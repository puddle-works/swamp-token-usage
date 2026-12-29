# Audit swamp collective credentials

For one or more swamp collectives, read each collective API token's metadata
through swamp's own token listing and the sign-in already on the computer,
compare it with the expected-token list in the calling repo's settings, flag
unexpected, missing, scope-mismatched, unused and expiring tokens, and store a
dated result that later questions are answered from; it never creates, revokes
or deletes a token, and never stores or shows a token's value or key prefix.

Revoking a token stays a manual step: this extension only reads. When an audit
flags a token you no longer want, revoke it yourself with
`swamp auth token revoke`.

## What it runs

The `audit` method runs one command per collective,
`swamp auth token list --collective NAME --json`, with the sign-in already on
the computer, and nothing else. It asks for no credential and stores none. The
listing's key prefix and token ids are dropped as soon as it is read: an audit
keeps each token's name, status (active, expired or revoked), enabled, scopes,
created, expires, last used, fingerprint and the name of the token that minted
it. Listing a collective's tokens takes an owner or admin of that collective.

`latest` runs nothing: it answers from the last stored audit.

## Set it up

Create the model instance in the swamp repo you audit from, and keep your
expected-token list there, never in this extension's repo:

```bash
swamp extension pull @puddleworks/swamp-token-usage
swamp model create @puddleworks/swamp-token-usage swamp-token-usage-model
swamp model edit swamp-token-usage-model
```

Then give its settings, for example (made-up names):

```yaml
globalArguments:
  expectedTokens:
    - name: example-ci
      scopes: [extensions:read]
      note: CI test runs in example-org/example-repo
    - name: example-publish
      scopes: [extensions:push]
      note: the release workflow's repository secret
    - collective: "@example-two"
      name: example-reader
      scopes: [extensions:read]
      note: the docs site build
  unusedDays: 30
  expiringDays: 14
```

Each expected token has its name, its scopes, an optional note on where it is
used (not checked) and its collective, `@puddleworks` when left out. Give each
collective and name once. Every setting has a default: with no expected list,
every active token is flagged unexpected.

## Run it

```bash
swamp workflow run @puddleworks/swamp-token-usage
swamp workflow run @puddleworks/swamp-token-usage --input collectives=puddleworks,example-two
swamp behavior run swamp-token-usage-model latest --input view=expiring
```

`collectives` is comma-separated, with or without the @, and defaults to
`@puddleworks`. `latest` takes `view`: `all` (the default),
`unused-unexpected` or `expiring`.

## The flags

An audit flags only active tokens and expected names:

- **unexpected** (`expectedTokens`): an active token whose name isn't in the
  expected list for its collective.
- **missing** (`expectedTokens`): an expected token with no active token of
  that name: not found, or only expired or revoked.
- **scope mismatch** (`expectedTokens`): an active expected token whose
  scopes differ from the expected ones, naming the extra and the absent
  scopes. Scopes are compared as written, so `extensions:*` against
  `extensions:read` is a mismatch.
- **unused** (`unusedDays`, default 30): an active token never used, or last
  used more than that many days ago.
- **expiring** (`expiringDays`, default 14): an active token that expires
  within that many days, with its date.

Expired and revoked tokens are listed as closed and get no flag of their own;
they show up only as **missing** when their name is still expected. The
verdict is `all as expected` or `flags found`, with a count per flag.

A collective that can't be listed (no sign-in on the computer, or a sign-in
that isn't one of its owners or admins) is named in the answer with the
reason; nothing is stored for it, its expected tokens aren't called missing,
and the other collectives are still audited. When no collective could be
listed there is no verdict, and no answer says that nothing was found.

## Ask it through puddlerouter

Three phrases are answered without a model, once the
`swamp-token-usage-model` instance exists in the repo puddlerouter runs in:

- "audit the swamp collective tokens" runs `audit` for `@puddleworks`.
- "are any swamp tokens unused or unexpected" answers from the last audit.
- "which swamp tokens expire soon" answers from the last audit.

With no audit stored, the last two say: No swamp token audit has been run yet.
Ask "audit the swamp collective tokens" to run one.

## For the builder

First drafted by puddleworks-factory from the app spec `swamp-token-usage`.
See `CLAUDE.md` in the app's repository for the bounded purpose and what is
out of scope.

Spec: version 1, hash `f76806234a4d5330f817967b46c4c0b1b0004c8cbf069e51c8a4cb6448918b13`.

- Extension: `@puddleworks/swamp-token-usage` in `extensions/models/swamp_token_usage.ts`
- Entry point: workflow `@puddleworks/swamp-token-usage` in
  `workflows/workflow-swamp-token-usage.yaml`
- Delivery method: `packaged_script`

Test it:

```bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/swamp_token_usage.ts
$DENO test --allow-read extensions/models/
```

The tests use made-up tokens only, through a fake swamp; they run no command.

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The
dry run needs two repository secrets, `SWAMP_API_KEY` and
`SWAMP_SIGNIN_TOKEN`: `swamp auth token create` prints both.

## Licence

MIT. See `LICENSE`.
