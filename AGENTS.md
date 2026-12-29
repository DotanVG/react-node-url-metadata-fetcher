# Repository instructions

## Release flow

- Open a scoped PR to `staging`. Follow [Deployment](README.md#deployment) for platform details. Run the affected frontend/backend checks and verify the exact candidate on non-production Netlify staging or preview, with a separate Render test API for backend changes. A branch name alone, or a preview pointed at the live API, does not demonstrate backend staging. If the appropriate environment cannot be verified, stop before production.
- With explicit release approval, promote only the staging-tested change and required dependencies from the current production base, not unrelated staging work. Re-run normal gates on the exact candidate when the base or build differs; verify the actual serving frontend and backend after deployment.
- If shipped behavior is missing on staging, back-sync only that scope through a staging PR. Preserve unrelated staging experiments and never promote them as part of reconciliation.
