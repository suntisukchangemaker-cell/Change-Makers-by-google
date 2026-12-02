# Security Specification — Change markers / CivicHub Platform

## 1. Core Data Invariants
1. **Identity, Multi-Org & Role Integrity**:
   - Standard users (`public`) can NEVER self-assign `member`, `editor`, `lead`, or `admin` in `org_roles/{uid}` or `admins/{uid}`.
   - **1 Person = 1 Primary Org**: A user can set `users_public/{uid}.primaryOrgId` and create their first owned `organizations/{orgId}` ONLY when `primaryOrgId` is `null` or unset. Attempting to create a second Primary Org is blocked by both UI and `firestore.rules`.
   - **Auto-Invite Join (`/join/{inviteCode}`)**: Users joining via an active `org_invites/{inviteCode}` can only create `organizations/{orgId}/members/{uid}` with `joinedVia == 'invite_link'` and `role == invite.defaultRole` (`member`), preserving their existing `primaryOrgId`.
   - **`editor` Scope Restriction**: `editor` is restricted solely to Web 2 CMS editing and approving/publishing `campaigns` & `articles` to Web 1 Public. `editor` cannot manage Org Invites, RBAC roles, Check-in PII, or access Web 3 Vault.
2. **PII Isolation**: `users_private/{uid}` (email, phone, LINE userId, PDPA consent) is strictly readable/writable only by `uid == request.auth.uid` or verified Admin.
3. **Campaign Publishing & 24h Self-Cancel Integrity**:
   - `member` can only create/update `campaigns` and `articles` in `draft` or `pending_review` (cannot publish directly).
   - Events sent to `pending_review` or `published` require `startAt` and `endAt`.
   - Free event registrants can self-cancel (`confirmed` -> `cancelled`) ONLY when `request.time.toMillis() <= startAtMs - 86400000` (at least 24 hours before event start).
   - No confirmation emails are sent in any auth provider flow (Email, Google, or LINE).
4. **Vault Org Isolation & Immutable Audit**:
   - `vault_folders`, `vault_items`, and `vault_audit_logs` block `public`, `editor`, and unauthenticated users, and enforce `orgId` membership (`organizations/{orgId}/members/{uid}`) + `sharedWithUids` / folder `permissions/{uid}` checks.
   - `vault_audit_logs` are strictly append-only (`allow update, delete: if false`).
5. **Path & Size Hardening**: Every ID matches `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and every string/list enforces strict `.size()` bounds.

## 2. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Public user tries to write `org_roles/{uid}` with `{ role: 'admin' }`.
2. User with existing `primaryOrgId` attempts to create a second `organizations/{org2}` as Primary Org.
3. User joins via `/join/{inviteCode}` but spoofs `{ role: 'admin' }` instead of `invite.defaultRole`.
4. Non-owner authenticated user reads `users_private/{otherUid}`.
5. Unauthenticated or `editor` user reads `vault_items/{itemId}` or `vault_folders/{folderId}`.
6. Member of Org A reads/creates `vault_items/{itemId}` scoped to Org B without Org B membership/share.
7. Member with `role: 'member'` updates `campaigns/{id}` to `{ status: 'published' }`.
8. Registrant attempts self-cancellation within 24 hours of `eventStartAtMs` (`request.time > startAt - 24h`).
9. User injects a ghost field `{ isAdmin: true }` into `users_public/{uid}`.
10. User injects a 200-char junk document ID into `projects/{junkId}`.
11. User tries to update or delete an existing `vault_audit_logs/{logId}` entry.
12. User creates `campaigns/{id}/registrations/{otherUid}` spoofing another user's `uid`.
