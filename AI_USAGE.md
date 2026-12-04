# AI usage

An AI coding assistant helped with:

- Planning: breaking the product spec (SPEC.md) into small tasks.
- Code: first drafts of the source files.
- Tests: writing and extending the test suite.
- Review: a separate AI review pass over each change.

In the product: the AI helper on the test page (functions/api/idea.ts) calls Claude (claude-opus-5-5) to draft a rule from a plain-words idea. Its output is always checked by the app's own rule validator, and the user reviews the rule before it runs.

The author directed the work and reviewed every change before it was merged.
