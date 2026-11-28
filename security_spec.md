# Security Specification: 감사사례 아카이브 (Audit Case Archive)

## 1. Data Invariants

1. **Parent-Child Referential Integrity**: Every `auditCases/{caseId}` document MUST reference an existing (or atomically batch-created) parent `auditFiles/{fileId}` document via `fileId`.
2. **Admin-Only Ingestion & Mutation**: Only verified administrators (`isAdmin()`, bootstrapped to `siranic0509@gmail.com` with `email_verified == true` or registered in `/admins/{uid}`) may create, update, or delete `auditFiles` and `auditCases`.
3. **Bootstrap-Only Admin Delegation**: Only the verified bootstrap administrator (`isBootstrapAdmin()`) may list, create, update, or delete `/admins/{adminUid}` entries. Regular users cannot self-assign admin privileges.
4. **Published-Only Public Read Visibility**: Non-admin users and visitors may only read (`get`, `list`) `auditCases` where `status == 'published'`. Draft and archived cases, as well as `auditFiles` metadata, are restricted to administrators.
5. **No PII in Public Collections**: `auditCases` and `auditFiles` store only institutional audit metadata and Firebase UID references (`createdBy`, `uploadedBy`), never user email addresses, phone numbers, or personal contact info.
6. **Strict Schema & Size Bounds**: Every string, number, enum (`채용`, `복무`, `계약`, `회계·지출`, `민간위탁`, `주민등록`, `사회복지`, `기타`), ID, and bounded array (`subItems <= 20`, `footnotes <= 30`, `keywords <= 15`) matches `firebase-blueprint.json`.
7. **Temporal & Ownership Immutability**: `createdAt`, `createdBy`, `uploadedBy`, and `fileId` cannot be forged at creation (`createdAt == request.time`, `createdBy == request.auth.uid`) and cannot be altered on update.
8. **User-Scoped Favorites Isolation**: Verified Google users (`isVerifiedUser()`) may read (`get`, `list`), create, and delete only their own `/userFavorites/{favoriteId}` documents (`userId == request.auth.uid`), with composite ID enforcement (`favoriteId == userId + '_' + caseId`) and immutable entries (`update: false`).
9. **Favorite Referential Integrity**: Every `/userFavorites/{favoriteId}` creation MUST reference an existing `auditCases/{caseId}` that is `published` (or created by an admin), preventing orphaned links or draft-ID probing.
