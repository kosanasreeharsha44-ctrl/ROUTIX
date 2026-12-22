# ROUTIX Security Specification (Payload-First TDD)

## 1. Data Invariants
1. A user profile at `/users/{userId}` can only be read, created, or updated by `request.auth.uid == userId` with a verified email. No privilege or role fields are allowed.
2. A workspace at `/workspaces/{workspaceId}` strictly requires `ownerId == request.auth.uid`. `ownerId` and `createdAt` are immutable after creation.
3. Every sub-document in `depots`, `vehicles`, `customers`, and `runs` MUST match its parent workspace's `ownerId == request.auth.uid` (verified via `get()` on create/update/delete/get) and carry the matching `workspaceId` and `ownerId`.
4. List queries on `/workspaces` MUST enforce `resource.data.ownerId == request.auth.uid`. List queries on subcollections MUST enforce `resource.data.ownerId == request.auth.uid`.
5. All document IDs are validated against `^[a-zA-Z0-9_\-]+$` with max length 128.
6. All strings have explicit `.size()` limits, all arrays have explicit `.size()` limits and first-element type checks when non-empty.
7. All `createdAt` fields must equal `request.time` on create; all `updatedAt` fields must equal `request.time` on create and update.
8. Optimization run documents in `/runs/{runId}` are immutable logs (no updates permitted once created; only owner can create or delete).

## 2. The Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/workspaces/ws-1` -> DENIED
2. Unverified email write on `/workspaces/ws-1` -> DENIED
3. Spoofed `ownerId` (user A creating workspace with `ownerId: "user-b"`) -> DENIED
4. Shadow field injection (`isAdmin: true` on `/users/uid` or `/workspaces/ws-1`) -> DENIED
5. Poisoned 2KB document ID on `/workspaces/<2000_chars>` -> DENIED
6. Cross-user list query without matching `ownerId` -> DENIED
7. Client-forged `createdAt` timestamp not equal to `request.time` -> DENIED
8. Negative vehicle capacity or negative customer demand -> DENIED
9. Oversized `eligibleDepots` array (> 20 items) -> DENIED
10. Modifying `ownerId` or `workspaceId` on update -> DENIED
11. Modifying an immutable optimization run record in `/runs/{runId}` -> DENIED
12. Creating a depot referencing a non-existent or foreign `workspaceId` -> DENIED
