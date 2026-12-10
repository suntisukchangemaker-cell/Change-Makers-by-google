# Security Specification — Change makers (CivicHub Unified Platform · 4 Systems)

## 1. Core Data Invariants
1. **Identity, Split Role Taxonomy & Org Isolation (`NFR-01`, `NFR-02`)**:
   - Global unprivileged users (`web_member`, legacy `public`) can NEVER self-assign `member`, `editor`, `lead`, or `admin` in `org_roles/{uid}` or `admins/{uid}`.
   - Organization roles (`member`, `editor`, `lead`, `admin`) are scoped strictly to `organizations/{orgId}/members/{uid}`. An `admin` of `org_beta` has zero privileges inside `org_alpha`.
   - **1 Person = 1 Primary Org**: A signed-in user may create their first owned `organizations/{orgId}` and bind `users_public/{uid}.primaryOrgId` only when `primaryOrgId` is `null`/unset. Additional memberships happen strictly via `/join/{inviteCode}` (`joinedVia == 'invite_link'`, `role == invite.defaultRole == 'member'`) or `lead`/`admin` `direct_add`.
2. **PII Isolation**:
   - `users_private/{uid}` (email, phone, LINE userId, PDPA consent) is readable/writable only by `request.auth.uid == uid` or Platform Admin (`allow list: if false`).
3. **News Web & CMS Content Post Flow Stage + Lock Rules**:
   - Visibility is governed strictly by `flowStage`:
     - `public` → anyone (including `guest`).
     - `members_portal` → signed-in users (`web_member` and above).
     - `org_members` → members of `post.orgId` only (hidden from `guest`, `web_member`, and other orgs).
     - `draft` → author or `editor`/`lead`/`admin` of `post.orgId` only.
   - `member` can only create `draft` posts (`flowStage == 'draft'`) and set `reviewRequested: true`. Once `reviewRequested == true`, `member` cannot edit the draft until an `editor+` returns (`reviewRequested = false`) or publishes it.
   - Only `editor`, `lead`, `admin` of `post.orgId` can transition `flowStage` (`members_portal | org_members | public | draft`), edit published posts, or restore soft-deleted posts.
4. **CMS Slack-like Boards & Strict 1-Level Threads**:
   - `#ทั่วไป` (`isDefault == true`) is automatically provisioned on org creation and can NEVER be archived, deleted, or renamed (even by `admin`).
   - **10 Active Board Cap**: `organizations/{orgId}.activeBoardCount` is updated atomically in `runTransaction` and enforced by `getAfter(...) <= 10` in Firestore Rules (`archived` boards do not count toward the 10-board cap). Only `lead`/`admin` can create, rename (non-default), archive, or restore boards; only `admin` can permanently delete `archived` non-default boards.
   - **Strict 1-Level Thread**: `boards/{boardId}/messages/{messageId}` allows `parentId == null` (Root) or `parentId` pointing to an existing message in the same board whose own `parentId == null`. Nested threads (`parent.parentId != null`) and posting in `archived` boards are rejected by Rules.
5. **MICE Event Quota Lock, Self-Cancel & Check-In Window**:
   - Event registration uses `runTransaction` incrementing `events/{eventId}.activeCount` (`getAfter(...).activeCount <= capacity`, max 1 doc per `uid` under `events/{eventId}/registrations/{uid}`).
   - Event `org_members` permits registration only for `organizations/{eventId_orgId}/members/{uid}`.
   - Self-cancellation (`registered` → `cancelled`) is allowed up to `startAtMs` and decrements `activeCount` immediately.
   - Check-in (`checked_in`) is permitted only for `lead`/`admin` or UIDs listed in `event.staffUids` within `[startAtMs - 2h, endAtMs]`.
   - `capacity` cannot be lowered below `activeCount`.
6. **Vault Strict Isolation, Member-Level Eligibility (incl. `editor`) & Immutable Audit (`OD-01`, `OD-02` revised, `SEC-VAULT-01..09`)**:
   - **Requirement update (Dec 2026):** the former `OD-02` rule that blocked `editor` from Vault is superseded. `guest`, `web_member`, non-members, and members of a different org are denied from reading/writing `vault_folders`, `vault_items`, `vault_secrets`, and `vault_audit_logs` (except writing an `access_denied` event with `actorUid == request.auth.uid`). Same-org members with role `member`, `editor`, `lead`, or `admin` are Vault-eligible on equal terms: **`editor` has exactly `member`-level Vault rights** (own `personal` folders; `team` folders shared with them at `use`/`edit` level; encrypt/reveal only their own or shared folders). Being re-roled between `member`/`editor`/`lead`/`admin` does not revoke Vault access; leaving the org (or becoming `web_member`) does, immediately.
   - `personal` folders cannot be shared (`sharedWithUids.size() == 0`). `team` folders can only be created/shared by `lead`/`admin` with same-org members whose org role is in `['member', 'editor', 'lead', 'admin']` (`editor` and `member` are equally eligible recipients; neither may create `team` folders or share — that stays `lead`/`admin` only).
   - **Shared `team` folder recipient rights by role:** a plain `member` explicitly named in `sharedWithUids` by `lead`/`admin` may read items and reveal/copy keys in that folder, but may **not** create/edit/delete/move items — even if `sharePermissions[uid] == 'edit'` (the grant is ineffective for `member` and is rejected at share time; effective level is `use`). Editing items in a shared `team` folder requires `editor`/`lead`/`admin` with an `edit` share (owners and org `admin` excepted). A `member`'s own `personal` folders are unaffected (full owner rights).
   - Ciphertext payloads live separately in `vault_secrets/{itemId}` with **`allow list: if false`** (`get` only for the folder owner or a `team` member it is shared with, and only when Vault-eligible) and decrypt only on Express `/api/vault/reveal` after `verifyIdToken` + recent re-auth (`auth_time <= 300s`) + 10/min rate limit + `Cache-Control: no-store`. Client enforces fail-closed `vault_audit_logs` write prior to reveal.
   - `vault_audit_logs` is strictly append-only (`allow update, delete: if false`) and readable (`get`/`list`) only by the org `admin` (`member`/`editor`/`lead`/`web_member` are denied read).

## 2. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. `web_member` tries to write `org_roles/{uid}` with `{ role: 'admin' }` or joins an invite spoofing `{ role: 'admin' }`.
2. Non-owner reads `users_private/{otherUid}` or lists `users_private`.
3. `guest` reads `posts/{id}` with `flowStage: 'members_portal'` or `org_members`.
4. `USR-06` (`admin` of `org_beta`) reads `posts/{id}`, `boards/{id}`, `events/{id}`, or `vault_folders/{id}` belonging to `org_alpha`.
5. `member` (`USR-04`) creates/updates a `Post` or `CivicEvent` with `flowStage: 'public'`, or edits their `draft` while `reviewRequested == true`.
6. `lead`/`admin` tries to create an 11th active board or archive/delete `#ทั่วไป` (`isDefault == true`).
7. `member` sends a reply in `boards/{boardId}/messages` whose `parentId` references another reply (`parent.parentId != null`).
8. User registers twice or registers when `activeCount == capacity` or outside `[registrationOpenAtMs, registrationCloseAtMs]` or registers for an `org_members` event without org membership.
9. `member` (`USR-04`) or `editor` (`USR-03`) marks an `EventRegistration` as `checked_in` when not `lead`/`admin`/`staffUids`.
10. `web_member` (`USR-05`), `guest`, or a same-org-ineligible/cross-org user (e.g. `USR-06` of `org_beta` against `org_alpha`) attempts to read/write `vault_folders`, `vault_items`, or `vault_secrets`, or lists `vault_secrets`. (An `editor` such as `USR-03` must **not** be denied solely for the `editor` role — same-org `editor` is Vault-eligible exactly like `member`, subject to folder ACL.)
11. `lead`/`admin` (`USR-02`) shares a `team` folder with a cross-org member or a role outside `['member', 'editor', 'lead', 'admin']`, grants a plain `member` an `edit` share on a `team` folder, or shares a `personal` folder (`type == 'personal'` with non-empty `sharedWithUids`); or `member`/`editor` attempts to create a `team` folder or share one (`lead`/`admin` only); or a `member` share-recipient attempts to create/edit/delete/move items in the shared `team` folder (even with `sharePermissions[uid] == 'edit'` — read/reveal only for `member`).
12. Any role (including `admin` `USR-01`) attempts to `update` or `delete` any document in `vault_audit_logs`, or anyone other than the org `admin` (`lead`/`member`/`editor`/`web_member`) attempts to read `vault_audit_logs`.
