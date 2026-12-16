import { AccountStatus, UserRole, VerificationStatus } from '@/lib/enums';

export type Capability =
  | 'feed:read'
  | 'feed:post'
  | 'feed:comment'
  | 'feed:react'
  | 'users:follow'
  /**
   * Sending a direct message, or accepting a message request (which opens a
   * channel). Not verification-gated - it is social, like following - but a
   * view-only or frozen account cannot reach another person this way.
   */
  | 'messages:send'
  | 'notes:browse'
  | 'notes:review'
  | 'notes:share'
  | 'mentors:browse'
  | 'mentors:book'
  | 'mentors:offer'
  /** The mentor panel (/mentors/dashboard) and the /api/mentors/me data behind it. */
  | 'mentors:console'
  | 'moderation:review';

export type Viewer = {
  id: string;
  role: UserRole;
  accountStatus: AccountStatus;
  verificationStatus: VerificationStatus;
  /**
   * Set while a temporary freeze is in force. Carried on the viewer so the UI
   * can say WHEN access returns instead of only that it is gone - "frozen
   * until Friday" is a support ticket avoided.
   *
   * Optional because several callers build a Viewer from a narrower select.
   * It is never the authorisation input; accountStatus is. See can().
   */
  frozenUntil?: Date | null;
  /**
   * A staff account on a session that has not proven a second factor. Its
   * `role` above is already withheld (see requireSession); this flag only lets
   * the UI send the person to /settings/security instead of a bare 403.
   */
  mfaRequired?: boolean;
  /**
   * An account created through a quick login (Google)
   * that has not yet filled in name, nickname and university. It still holds
   * its temporary handle ("user34232"), so it is VIEW-ONLY until the profile
   * is completed at /onboarding - see can() below.
   */
  profileIncomplete?: boolean;
  /**
   * A Google-only account that owes its first local password. View-only, like
   * an incomplete profile, until it is set at /set-password.
   */
  passwordSetupRequired?: boolean;
  /**
   * When the account became a mentor (users.mentorSince). Opens the mentor
   * panel to an ALUMNI or TEACHER mentor, whose role an approval does not
   * overwrite - see src/lib/mentors/membership.ts.
   */
  mentorSince?: Date | null;
  /**
   * A /mentors/join account whose payment has not been approved yet
   * (mentorActivationPending in src/lib/mentors/membership.ts). It keeps the
   * mentor panel - which tells it how to pay - but cannot offer sessions.
   */
  mentorActivationPending?: boolean;
};

/**
 * The gate behind the "Verify your identity" banner, in one table.
 *
 * The product decision: an unverified account gets the full SOCIAL product
 * (read, post, comment, follow, share and rate notes), and verification
 * unlocks only what puts two strangers in a room - booking or offering
 * mentorship. Notes are free, so sharing one is a social act like posting;
 * uploads are still moderated before they are listed.
 */
const REQUIRES_VERIFICATION: ReadonlySet<Capability> = new Set(['mentors:book', 'mentors:offer', 'messages:send']);

/**
 * Capabilities that survive even a suspended (frozen) account.
 *
 * A freeze is a pause, not a ban, so it deliberately leaves a read-only
 * escape hatch: the account can still sign in and read, which is what lets
 * someone actually read the notice explaining why they were frozen and appeal
 * it. Everything that writes, earns, spends, or reaches another person is off.
 */
const ALWAYS_ALLOWED: ReadonlySet<Capability> = new Set(['feed:read', 'notes:browse', 'mentors:browse']);

export function can(viewer: Viewer | null, capability: Capability): boolean {
  if (!viewer) return ALWAYS_ALLOWED.has(capability) && capability !== 'feed:read';

  if (viewer.accountStatus === AccountStatus.BANNED || viewer.accountStatus === AccountStatus.DELETED) {
    return false;
  }
  if (viewer.accountStatus === AccountStatus.SUSPENDED) {
    return ALWAYS_ALLOWED.has(capability);
  }

  /**
   * View-only until the profile is complete. A temporary "user34232" posting,
   * commenting, liking or following would put an anonymous, unattributable
   * handle in front of everyone else - so the same read-only set a freeze
   * leaves open is all an incomplete profile gets.
   */
  if (viewer.profileIncomplete || viewer.passwordSetupRequired) {
    return ALWAYS_ALLOWED.has(capability);
  }

  if (capability === 'moderation:review') {
    return viewer.role === UserRole.MODERATOR || viewer.role === UserRole.ADMIN;
  }
  /**
   * NOT verification-gated, unlike mentors:offer: the panel is where an
   * unverified mentor is told to verify, apply and wait for approval. What it
   * shows is the mentor's own data; offering sessions stays behind
   * mentors:offer and an approved profile.
   */
  if (capability === 'mentors:console') {
    return viewer.role === UserRole.MENTOR || viewer.mentorSince != null;
  }
  if (capability === 'mentors:offer') {
    return (
      !viewer.mentorActivationPending &&
      viewer.verificationStatus === VerificationStatus.VERIFIED &&
      (viewer.role === UserRole.MENTOR || viewer.role === UserRole.ALUMNI || viewer.role === UserRole.TEACHER)
    );
  }
  if (REQUIRES_VERIFICATION.has(capability)) {
    return viewer.verificationStatus === VerificationStatus.VERIFIED;
  }
  return true;
}

/**
 * The message key for a refusal, so the client can say WHY and point at the
 * fix. When the only thing between the viewer and the capability is
 * verification, that is what the user is told (and the UI links to the
 * settings section); every other refusal stays the generic forbidden, which
 * leaks nothing about bans or freezes to a caller who should not learn it.
 */
export function denialKey(viewer: Viewer | null, capability: Capability): string {
  if (viewer?.profileIncomplete && !ALWAYS_ALLOWED.has(capability)) {
    return 'onboarding.restricted';
  }
  if (viewer?.passwordSetupRequired && !ALWAYS_ALLOWED.has(capability)) {
    return 'auth.setPassword.restricted';
  }
  if (
    viewer &&
    REQUIRES_VERIFICATION.has(capability) &&
    viewer.verificationStatus !== VerificationStatus.VERIFIED &&
    can({ ...viewer, verificationStatus: VerificationStatus.VERIFIED }, capability)
  ) {
    return 'verification.restricted.action';
  }
  return 'errors.forbidden';
}

export class ForbiddenError extends Error {
  constructor(
    public readonly capability: Capability,
    public readonly messageKey = 'verification.restricted.title',
  ) {
    super(`Missing capability: ${capability}`);
  }
}

