# Mentor registration and payment receipts

## Stored data

Firestore is the application database; there is no active SQL/ORM schema to migrate. The user record (`users/{userId}`) now includes:

```ts
mentorType: 'INDIVIDUAL' | 'COURSE'
mentorRegistrationStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | null
courseEmail: string | null
courseTeachers: Array<{
  id: string; fullName: string; specialization: string; bio: string;
  avatarUrl: string | null; timezone: string; availability: WeeklyRule[]
}>
```

Individual accounts have no course email or teacher list. A course account requires one primary email and a teacher count from 2 to 30; registration creates that many blank instructor profile slots. The course account owner completes them from Settings, including each picture, bio, specialization, time zone and weekly timetable. At least two profiles are retained.

## Activation (payment first)

`mentorRegistrationStatus` is the account's **activation** state, for both mentor types:

| Status | Meaning |
| --- | --- |
| `PENDING` | Set at `/mentors/join`. The account has role `MENTOR` and can open the mentor panel (which shows a "pay the first fee" step), but `mentorSince` is `null`, `can(viewer, 'mentors:offer')` is false, `POST /api/mentors/apply` returns `403 mentors.payment.required`, an admin cannot approve its application (`409 mentors.payment.pendingForApproval`), and `POST /api/mentors/:id/bookings` refuses requests to it. |
| `APPROVED` | A moderator approved a payment receipt. The same transaction sets `mentorSince` (the fee clock starts on that day) and promotes a `STUDENT` role to `MENTOR`. |
| `REJECTED` | Treated like `PENDING`. Nothing writes it today. |
| `null` | Accounts that never went through `/mentors/join` (students, legacy mentors). Not gated. |

The role stays `MENTOR` from signup on purpose: a `STUDENT` role would put these accounts in the graduation cron and student counts. "Active" is decided by `mentorActivationPending()` in `src/lib/mentors/membership.ts`, not by the role. The mentor application decision no longer touches `mentorRegistrationStatus`.

Session request mail resolves to the primary `courseEmail`, falling back to the account email for individual mentors. The selected monthly amount is 10 AZN for individuals and 30 AZN for courses.

`mentorPaymentReceipts/{id}` stores `userId`, `status` (`PENDING | APPROVED | INVALID`), `source` (`UPLOAD`, or `EMAIL` for rows created before uploads existed), arrival time, file name, `expectedAmount`, `fileHash`, `referenceHash`, the AI check (`aiCheckState` `QUEUED | APPROVED | FLAGGED | SKIPPED`, `aiCheckedAt`, `aiCodes`) and decision metadata (`decidedById` null = decided by the AI). The image itself sits in the 7-day authenticated Cloudinary review buffer shared with KYC (`reviewBufferKey`, `reviewExpiresAt`, `reviewDocuments`, identifiers only) and is destroyed when the receipt is decided.

## Receipt upload and AI verification

1. The mentor uploads a JPEG, PNG or PDF (max 4 MB; the panel re-encodes large photos) on `/mentors/dashboard#payment-receipt`. One receipt waits at a time; the same file (sha256) is never accepted twice.
2. The receipt is `PENDING` + `aiCheckState: QUEUED`. The nightly batch (`runAiVerificationBatch`, `src/lib/verification/aiQueue.ts`) merges receipts and KYC cases into one FIFO queue under the same lease, time budget and Workers AI quota stops.
3. The vision model only transcribes (`src/lib/verification/receiptCheck.ts`); `compareReceipt()` approves only when every check passes: a successful transfer receipt, AZN, amount >= the fee, transfer date between account creation (and at most 45 days before upload) and upload + 1 day, receiving card last four = `MENTOR_PAYMENT_CARD_NUMBER`, a printed recipient name not contradicting `MENTOR_PAYMENT_CARDHOLDER`, a readable transaction reference, legible, no signs of editing.
4. Approve: in one transaction the receipt becomes `APPROVED` (refused if another non-rejected receipt has the same reference hash) and a pending account is activated. Otherwise the receipt stays `PENDING`, `FLAGGED` with reason codes, for a moderator; flagged receipts are listed in the nightly staff digest.

The AI does not detect forged receipts; the duplicate-reference rule and moderator review are the backstop.

Receipts sent by email are no longer queued: the inbox answers them once with `mentorReceiptUploadOnline`, pointing to the upload.

## HTTP contracts

- `POST /api/auth/register/mentor`: retains the existing account fields and adds required `mentorType`. Individual accounts provide their account email; Course accounts provide `courseEmail`, which is used as the account email and login address, plus `teacherCount` (integer 2-30). Course requests must omit `universityId`. Course teacher profile slots are created at registration and completed in Settings. The response keeps the existing `201` user and `next` shape. A manual transfer instruction email is queued after account creation.
- `GET /api/mentors/me/course-teachers`: course-account-only; returns the owner's instructor profiles.
- `PUT /api/mentors/me/course-teachers` with `{ "teachers": [{ "id?", "fullName", "specialization", "bio", "timezone", "availability" }] }`: validates and saves 2-30 instructor profiles. Avatar URLs are retained from server state and cannot be written by clients.
- `POST|DELETE /api/mentors/me/course-teachers/:teacherId/avatar`: upload or remove one instructor's processed profile picture, scoped to the signed-in course account.
- `POST /api/mentors/me/payment-receipt` (multipart `receipt`): mentor accounts only (`mentorRegistrationStatus` or `mentorSince`). `201 { receiptId, status: 'PENDING' }`; `409 mentors.payment.upload.alreadyPending | duplicate`; `400/413` validation keys under `mentors.payment.upload.*`; rate bucket `mentors:receipt` (5/day).
- `GET /api/admin/mentor-payment-receipts/:receiptId/image`: moderator-only; `{ dataUrl }` of the uploaded receipt (audited as `MENTOR_PAYMENT_RECEIPT_VIEWED`), `410` once the buffer lapsed.
- `GET /api/admin/mentor-payment-receipts?status=PENDING|APPROVED|INVALID`: moderator-only; returns up to 100 receipts ordered oldest first (with `source`, `aiCheckState`, `aiCodes`, `decidedBy: 'AI' | 'MODERATOR'`, `hasImage`), each with its account (`nickname`, `fullName`, `email`, `mentorType`, `mentorRegistrationStatus`) or `user: null` for a deleted one.
- `PATCH /api/admin/mentor-payment-receipts/:receiptId` with `{ "decision": "APPROVED" | "INVALID" }`: moderator-only, idempotency protected by the pending-state check. `APPROVED` on an unactivated account activates it in the same transaction (see above); the response carries `activated: boolean`. Writes an audit log entry and sends the matching status email after the decision is saved; returns `409` if already reviewed. `INVALID` changes only the receipt. Either decision takes a queued receipt off the AI queue and destroys its image.

The queue UI is at `/admin/mentor-payments` (Admin Panel → Mentor payments).

## Deployment configuration

Set `MENTOR_PAYMENT_BANK_NAME`, `MENTOR_PAYMENT_CARDHOLDER`, and `MENTOR_PAYMENT_CARD_NUMBER` to the official transfer details in the deployment environment. Mentor signup returns `503` until all three are configured. The AI check needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_API_TOKEN` (the same as KYC); without them receipts stay queued for moderators. `MENTOR_PAYMENT_CARD_NUMBER` must be the full receiving card number, since its last four digits are matched.
