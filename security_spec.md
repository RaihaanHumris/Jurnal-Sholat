# CatatSholat Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Ownership & PII Isolation**: `/users/{userId}` stores private user identity data (`email`, `displayName`) and is readable/writable ONLY by the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`). Blanket `list` queries on `/users` are strictly denied.
2. **Master Gate Relational Integrity**: Subcollection documents under `/users/{userId}/configs/{configId}` and `/users/{userId}/history/{recordId}` cannot be read (single-doc), created, updated, or deleted unless the parent `/users/{userId}` document exists and belongs to `request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` are strictly immutable after creation. All server timestamps (`createdAt`, `updatedAt`) MUST equal `request.time`.
4. **Terminal History Records**: Once a `PrayerHistoryRecord` is created with status `submitted`, `opened_prefill`, or `saved_local`, it is append-only (no `update` allowed; owner may only `delete` their own record).
5. **Strict Keys, Bounded Arrays, & Path ID Hardening**: Every document ID (`userId`, `configId`, `recordId`) must match `^[a-zA-Z0-9_\-]+$` (<= 128 chars). Every string has an explicit `.size()` upper bound, every list has a bounded `.size()` limit and element-type guard, and shadow/ghost fields are blocked via `hasOnly`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/users/uidA/configs/default` with `request.auth == null`.
2. **Unverified Email Write**: Creating `/users/uidA` with `request.auth.token.email_verified == false`.
3. **Cross-User PII Read**: Authenticated `uidB` attempting `get` on `/users/uidA` or `list` on `/users`.
4. **Identity Spoofing on Create**: `uidA` creating `/users/uidA/history/rec1` with `{ ownerId: "uidB", ... }`.
5. **Orphaned Subcollection Write (Master Gate Bypass)**: `uidA` creating `/users/uidA/configs/default` when `/users/uidA` parent document does not exist.
6. **Shadow Field Injection on Create**: Creating `/users/uidA/configs/default` with extra ghost field `{ isAdmin: true }`.
7. **Shadow Field Injection on Update**: Updating `/users/uidA/configs/default` with `{ role: "superadmin" }`.
8. **Immutable Field Tampering**: Updating `/users/uidA/configs/default` to alter `createdAt` or `ownerId`.
9. **Client Timestamp Forgery**: Creating `/users/uidA/history/rec1` with a backdated `createdAt` (`!= request.time`).
10. **Path Variable ID Poisoning**: Creating `/users/uidA/history/../../evil$id` or an ID longer than 128 chars.
11. **Denial-of-Wallet Oversized Array / String**: Updating `/users/uidA/configs/default` with `fields` list of 51 items or `formUrl` > 2048 chars or `fields[0]` as a string instead of a map.
12. **Terminal State Tampering on History**: Attempting `update` on an existing `/users/uidA/history/rec1` record after creation.
