# Optional Agent Effect Executor Design

**Date:** July 24, 2026

## Goal

Allow WorkflowAgent effect tools to run from localhost or the normal A47 deployment without requiring a second Vercel project, while preserving the existing remote executor as an opt-in security boundary.

## Selected approach

`sendAgentEffectCommand()` selects its transport from configuration:

- When `AGENT_EFFECT_EXECUTOR_URL` is absent or blank, it invokes the default effect executor in-process.
- When `AGENT_EFFECT_EXECUTOR_URL` is present, it uses the existing HTTPS and Vercel OIDC transport.
- When remote configuration is partial or invalid, it fails closed instead of silently falling back locally.
- A deployment explicitly configured as `agent-effect-executor` cannot invoke the embedded fallback.

The embedded path is the recommended default for local development and single-project production deployments. The remote path remains available for installations that want provider credentials isolated in a second Vercel project.

## Alternatives considered

### Self-HTTP to the normal application

The control plane could call its own internal API route. This retains an HTTP boundary but still needs a local authentication mechanism, creates recursion and deployment-role ambiguity, and adds network failure modes without isolating credentials. It is rejected.

### Local loopback executor with a shared secret

Development could run a second local process and authenticate it with a development secret. This mirrors production topology, but it preserves the operational burden the optional mode is meant to remove. It is rejected.

### Direct embedded execution

The client calls a single shared default-executor entry point in the same Node.js process. This removes the second deployment while reusing the exact command validation, task lookup, actor reauthorization, workspace policy, approval, spend-limit, cancellation, handler, and durable-ledger implementation. This is selected.

## Architecture

A new default execution function owns composition of `executeAgentEffectCommand()` with `DEFAULT_AGENT_EFFECT_HANDLERS` and `resolveAgentEffectApprovalAction`. Both the authenticated executor API route and the embedded client path call this function, preventing the two modes from drifting.

The client continues to validate the versioned response and registered safe-output schema in both modes. Executor errors from the embedded path are translated to `AgentEffectClientError` with the same code, status, error ID, and retryability semantics returned by the remote route.

The existing remote request protections remain unchanged:

- HTTPS only;
- explicit host validation;
- no redirects;
- bounded response bodies;
- Vercel OIDC audience token;
- versioned response validation;
- registered safe-output validation.

## Configuration

Single-project/local mode:

```env
A47_DEPLOYMENT_ROLE=control-plane
# AGENT_EFFECT_EXECUTOR_URL is omitted
```

`A47_DEPLOYMENT_ROLE` may also be omitted during local development. Provider credentials required by effect handlers must be available to the main application.

Optional isolated mode:

```env
A47_DEPLOYMENT_ROLE=control-plane
AGENT_EFFECT_EXECUTOR_URL=https://a47-agent-effects.vercel.app
AGENT_EFFECT_EXECUTOR_AUDIENCE=a47-agent-effect-executor
```

The executor project retains `A47_DEPLOYMENT_ROLE=agent-effect-executor` and the existing OIDC allowlist configuration.

## Error handling

- Missing URL selects embedded execution.
- A configured URL with a missing or invalid audience is `CLIENT_MISCONFIGURED`.
- A wrong role with a configured URL remains `CLIENT_MISCONFIGURED`.
- The `agent-effect-executor` role with no URL remains `CLIENT_MISCONFIGURED`.
- Embedded executor failures preserve their existing status and retryable classification.
- Unknown embedded failures become a non-retryable `EXECUTOR_REJECTED` response without exposing provider details.

## Testing

Client regression tests will prove:

1. missing executor configuration invokes embedded execution without OIDC or fetch;
2. explicit `control-plane` role also supports embedded execution;
3. the executor role cannot invoke embedded execution;
4. partial remote configuration fails instead of falling back;
5. embedded executor errors are translated consistently;
6. configured remote execution retains its current behavior.

Focused effect-client tests, the internal-route tests, workflow runtime tests, the runtime-boundary verifier, TypeScript, and lint/build checks provide proportional verification.

## Documentation

The environment template, runtime runbook, and agent architecture document will describe embedded execution as the default and the second Vercel project as optional hardening.
