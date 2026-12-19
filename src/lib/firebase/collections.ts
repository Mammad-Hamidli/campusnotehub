/**
 * The Firestore data model.
 *
 * ---------------------------------------------------------------------------
 * THIS IS NOT A TABLE-PER-COLLECTION COPY OF THE SQL SCHEMA
 * ---------------------------------------------------------------------------
 * A direct translation would produce 35 top-level collections and require a
 * join for every screen, which Firestore cannot do. The shape below is chosen
 * from how the application actually QUERIES, and the four decisions worth
 * defending are:
 *
 * 1. JOIN TABLES BECOME SUBCOLLECTIONS OR ARRAYS.
 *    `post_tags` was a join table because SQL needs one. Firestore does not:
 *    a post carries `tagSlugs: string[]`, and `array-contains` serves the
 *    "posts with tag X" query that the join table existed for. Same for
 *    `post_media`, which becomes an ordered array on the post - it is always
 *    read with the post and never on its own.
 *
 * 2. LIKES AND FOLLOWS BECOME SUBCOLLECTIONS, NOT ARRAYS.
 *    The opposite call, for a concrete reason: a document is capped at 1 MiB
 *    and a popular post can exceed any array of liker ids, while a
 *    subcollection is unbounded. `posts/{id}/likes/{userId}` also gives the
 *    composite-key idempotency the SQL primary key gave - liking twice writes
 *    the same document id.
 *
 * 3. FILE BYTES LEAVE THE DATABASE.
 *    note_attachments.bytes and media_assets.bytes are BYTEA columns today.
 *    Firestore's 1 MiB document limit makes that impossible and it would be
 *    wrong anyway - they go to Cloud Storage, and the document keeps only the
 *    path plus metadata.
 *
 * ---------------------------------------------------------------------------
 * IDS ARE PRESERVED
 * ---------------------------------------------------------------------------
 * Every migrated document keeps its Postgres cuid as its Firestore document
 * id. That is what makes the migration idempotent (a re-run overwrites rather
 * than duplicating) and what lets every foreign key keep pointing at the right
 * record without a translation table.
 */

/** Top-level collections. */
export const COLLECTIONS = {
  users: 'users',
  biometricCredentials: 'biometricCredentials',
  /**
   * `usernames/{lowercase handle}` -> { userId }. The uniqueness claim for the
   * public handle, which is also a login identifier. Server-only; see
   * createUser() in repositories/users.ts.
   */
  usernames: 'usernames',
  universities: 'universities',
  faculties: 'faculties',

  posts: 'posts',
  comments: 'comments',
  tags: 'tags',

  notes: 'notes',
  noteReviews: 'noteReviews',
  /**
   * `followRequests/{requesterId}__{targetId}`: a pending follow. Deleted on
   * accept or reject, so a rejected requester may simply ask again.
   */
  followRequests: 'followRequests',
  /**
   * `conversations/{a}__{b}` (the two user ids, sorted): one direct-message
   * thread per pair, so starting a chat twice reaches the same document. Its
   * messages are a subcollection; each side's inbox row lives under the user.
   * Server-only; see src/lib/messages/service.ts.
   */
  conversations: 'conversations',

  mentorProfiles: 'mentorProfiles',
  bookings: 'bookings',
  mentorReviews: 'mentorReviews',

  verificationCases: 'verificationCases',
  moderationActions: 'moderationActions',
  auditLogs: 'auditLogs',
  blocklist: 'blocklist',
  contentReports: 'contentReports',

  notifications: 'notifications',
  pushSubscriptions: 'pushSubscriptions',

  sessions: 'sessions',
  /** `mfa/{userId}`: sealed TOTP secret, recovery code hashes, lockout. Server-only. */
  mfa: 'mfa',
  /**
   * `loginTickets/{hash}`: "password accepted, second factor pending". Five
   * minutes, single use, not a session. Server-only; TTL policy on expiresAt.
   */
  loginTickets: 'loginTickets',
  /**
   * `deviceLinks/{hash(token)}`: a QR sign-in shown by a signed-in browser.
   * Two minutes, single use, bound to the issuing session. Server-only; TTL
   * policy on expiresAt. See repositories/deviceLinks.ts.
   */
  deviceLinks: 'deviceLinks',
  /**
   * `authIdentities/{provider}:{hmac(subject)}` -> { userId, ... }. A Google /
   * Google account linked to a user. Keyed by the provider's
   * SUBJECT, never by email. Server-only; see repositories/identities.ts.
   */
  authIdentities: 'authIdentities',
  /**
   * `googleCalendarLinks/{userId}`: a mentor's Google Calendar connection -
   * the SEALED refresh token Meet links are created with. Server-only; see
   * repositories/calendarLinks.ts.
   */
  googleCalendarLinks: 'googleCalendarLinks',
  /**
   * `googleContactsLinks/{userId}`: a user's Google Contacts (People API)
   * connection - the SEALED refresh token used for automatic contact sync.
   * Server-only; see repositories/contactsLinks.ts.
   */
  googleContactsLinks: 'googleContactsLinks',
  /** `oauthStates/{hash(state)}`: one in-flight authorization. 10 minutes, single use. */
  oauthStates: 'oauthStates',
  /** `oauthSignups/{hash(token)}`: a verified provider identity awaiting registration. 30 minutes. */
  oauthSignups: 'oauthSignups',
  /**
   * `emailVerifications/{hash(token)}`: an address confirmation in flight.
   * 24 hours, single use, redeemable only by the owner's session.
   */
  emailVerifications: 'emailVerifications',
  /**
   * `passwordResets/{hash(token)}`: a forgotten-password link in flight.
   * 30 minutes, single use, bound to the password hash it was issued against.
   * Server-only; TTL policy on expiresAt. See repositories/passwordResets.ts.
   */
  passwordResets: 'passwordResets',
  /**
   * `emailChanges/{hash(token)}`: a confirmed-by-password request to move the
   * account to a new address, awaiting a click from that address. 1 hour,
   * single use, redeemable only by the owner's session.
   */
  emailChanges: 'emailChanges',
  userDevices: 'userDevices',
  scheduledTasks: 'scheduledTasks',
  mediaAssets: 'mediaAssets',
  /** SHA-256 dedupe keys for transactional email - see src/lib/email/send.ts. */
  emailDispatches: 'emailDispatches',
  /** Emails whose delivery failed, waiting for a retry. */
  emailOutbox: 'emailOutbox',
  /** Inbound mail read from the support@ mailbox - see src/lib/email/inbox.ts. */
  supportInbox: 'supportInbox',
  /** PocketMentor applications, keyed by applicant user id. */
  mentorApplications: 'mentorApplications',
  mentorPaymentReceipts: 'mentorPaymentReceipts',
  /** User-filed account deletion requests, keyed by user id; reviewed by an admin. */
  accountDeletionRequests: 'accountDeletionRequests',
  /** Staff-set switches, one document each - `feedAd` lists the promoted mentors. Server-only. */
  siteConfig: 'siteConfig',
  announcements: 'announcements',
  /**
   * `profileViews/{viewerId}_{targetId}`: deduped profile view records for
   * "Who viewed your profile". Server-only.
   */
  profileViews: 'profileViews',
} as const;

/**
 * Subcollections, keyed by their parent.
 *
 * `posts/{postId}/likes/{userId}` - the document id IS the liker, which
 * reproduces the (postId, userId) primary key and makes a double-tap a
 * no-op write rather than a duplicate row.
 */
export const SUBCOLLECTIONS = {
  postLikes: (postId: string) => `${COLLECTIONS.posts}/${postId}/likes`,
  commentLikes: (commentId: string) => `${COLLECTIONS.comments}/${commentId}/likes`,
  userFollowers: (userId: string) => `${COLLECTIONS.users}/${userId}/followers`,
  userFollowing: (userId: string) => `${COLLECTIONS.users}/${userId}/following`,
  /** Likes on the user's current profile picture; doc id = viewerId. */
  avatarLikes: (userId: string) => `${COLLECTIONS.users}/${userId}/avatarLikes`,
  /** Per-user notification preferences, one document per type+channel. */
  notifPrefs: (userId: string) => `${COLLECTIONS.users}/${userId}/notificationPreferences`,
  /** A direct-message thread's messages, oldest to newest by `createdAt`. */
  conversationMessages: (conversationId: string) => `${COLLECTIONS.conversations}/${conversationId}/messages`,
  /**
   * One row per conversation the user can see, keyed by the OTHER person's id:
   * state (active / request in / request out), unread count and the latest
   * message's preview. What the inbox lists and the badge counts.
   */
  userInbox: (userId: string) => `${COLLECTIONS.users}/${userId}/inbox`,
  /** People this user blocked from messaging them; doc id = the blocked user's id. */
  userBlocks: (userId: string) => `${COLLECTIONS.users}/${userId}/blocks`,
  /** "Save for later" bookmarks; doc id = noteId, so saving twice is a no-op. */
  savedNotes: (userId: string) => `${COLLECTIONS.users}/${userId}/savedNotes`,
  /** Private post bookmarks, keyed by post id. */
  savedPosts: (userId: string) => `${COLLECTIONS.users}/${userId}/savedPosts`,
  /** Mirror of posts this user liked, keyed by post id, for fast profile Likes listing. */
  likedPosts: (userId: string) => `${COLLECTIONS.users}/${userId}/likedPosts`,
  /** Availability rules belong to exactly one mentor and are read with them. */
  availability: (mentorId: string) => `${COLLECTIONS.mentorProfiles}/${mentorId}/availability`,
  /**
   * One-off calendar overrides - a blocked day, or extra hours on a Saturday.
   * A subcollection rather than an array on the profile: a mentor with a dense
   * calendar accumulates these indefinitely, and an unbounded array is how a
   * document walks into the 1 MiB limit.
   */
  availabilityExceptions: (mentorId: string) =>
    `${COLLECTIONS.mentorProfiles}/${mentorId}/availabilityExceptions`,
} as const;

/**
 * Storage paths.
 *
 * Identity documents are deliberately ABSENT. Under the zero-retention policy
 * they never reach durable storage at all - they live in the ephemeral review
 * buffer (src/lib/verification/reviewBuffer.ts) for the review window and are
 * wiped. Adding a bucket path for them here would be the first step toward
 * breaking that promise.
 */
export const STORAGE_PATHS = {
  /** Study-note files. Private; served through an authorization check. */
  noteFile: (noteId: string, fileName: string) => `notes/${noteId}/${fileName}`,
  /** Post images. Re-encoded WebP, readable by anyone who can see the post. */
  postMedia: (assetId: string) => `media/${assetId}.webp`,
  /** Avatars. Public by nature. */
  avatar: (userId: string) => `avatars/${userId}`,
} as const;
