# Security & privacy model — Kol HaToshav

**Operational status:** demonstration only. Not certified for use with real residents' personal information.

## Privacy commitments
- No resident name, phone, national ID, or email field in the reporting database.
- Staff cannot view residents' names because none are collected in the report workflow; this does **not** guarantee anonymity from location, narrative, photo, or upstream platform logs.
- Secret reporting token is shown once to the resident; server stores only SHA-256 digest of the 256-bit random token.
- Staff reports are scoped to `municipality_id` in backend SQL, not only hidden in the frontend.
- Private photos use R2, not public asset URLs; role checks precede retrieval.

## Role model
- `staff` and `municipal_manager` may list/update reports belonging to their own municipality only.
- `superadmin` can manage organizations and employee invitations, and see cross-organizational reports for platform support. Establish purpose limitation, auditing, and access reviews before live use.
- All staff/admin API calls require a validated Cloudflare Access RS256 JWT and an active staff record in D1.

## Blocks before production
1. Independent penetration test and application security code review.
2. Active Cloudflare Access policy, enforced MFA where appropriate, incident response procedures, audit log monitoring.
3. Complete retention/deletion schedule, backup/restore drills, vendor agreements, incident notification policy and a privacy notice approved by counsel.
4. Resident photo redaction guidelines and means for masking identifiable faces/plates when necessary.
5. Accessibility audit, resilient rate limits, analytics without tracking personal identifiers, support and failover process.
6. Municipal procurement, hosting location and written operator authorization.

## Fail-closed guarantee
Worker does not handle any real report when `SERVICE_ENABLED` is unset or when required Turnstile, Access or D1 settings are missing.