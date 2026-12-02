# Project Review Fixes Implementation Plan

**Goal:** Resolve the six findings accepted in the project review.

**Architecture:** Keep the existing tool/service/transport boundaries. Add bounded initialization parsing and idle session cleanup in the HTTP entry. Preserve Node 18 runtime support while using supported Node versions for development.

**Tech Stack:** Node.js, TypeScript, MCP SDK, Zod, Vitest.

**Spec:** The accepted project review in this chat.

## Tasks

- [x] Replace shell chmod with Node fs chmod; enforce LF via .gitattributes, normalize existing CRLF checkouts without content changes, and run Ubuntu/Windows CI on Node 20/22/24. Keep a separate Node 18 dist smoke.
- [x] Upgrade dependencies within existing major versions and verify production and full dependency audits.
- [x] Add HTTP regression tests before fixing malformed JSON (400/-32700), initialization bodies above 1 MiB (413), and IPv6 Host validation. Read bounded streams without destroying the response socket on rejection.
- [x] Test and implement idle session expiry after 30 minutes, checked every minute. Track active requests so ongoing work is not closed. Close uninitialized transports and failed initialization sessions.
- [x] Add schema regression tests; restrict create-doc format to markdown/lake/html, visibility to 0/1, note status to 0/9, pagination to positive integers, and numeric IDs to positive integers. Keep string repo namespaces and document slugs supported. Update registry contract tests and capability docs.
- [x] Update technical/core architecture docs. Run npm run check, both dist/packed smoke tests, and audit. Review the complete diff.

## Review Focus

- Exact size boundary and chunked bodies without Content-Length.
- UTF-8 byte size rather than JavaScript string length.
- Active requests and recently used sessions must not expire.
- Closed and failed sessions must not remain routable.
- Invalid tool arguments must be rejected before an upstream write.

## Execution

The user explicitly authorized implementation; proceed in this existing worktree without another approval checkpoint. Do not merge or publish.

## Verification

- npm run check: passed (214 tests passed; 6 real API tests skipped).
- npm audit: 0 vulnerabilities.
- npm run smoke:dist: passed.
- Node 18 dist smoke: passed using a temporary Node 18 runtime.
- Independent read-only review: no findings.
- npm run smoke:pack-install: passed; fresh-install startup timeout increased from 5 to 30 seconds after a Windows cold-start timeout.
- CI matrix configured; remote Ubuntu/Windows × Node 20/22/24 runs pending push.
