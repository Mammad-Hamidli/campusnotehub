/**
 * Representative parameters for every template, in one typed map.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS NOT IN THE TEST FILE
 * ---------------------------------------------------------------------------
 * Two things need sample data - the dev preview route and the render test - and
 * when each kept its own copy they drifted: the preview showed a template with
 * fields the real caller does not pass, so it "looked fine" while production
 * mail was missing a row. One map, imported by both, cannot do that.
 *
 * The `satisfies` clause is the load-bearing part. It type-checks every entry
 * against the real parameter type of its template, so adding a template
 * without sample data, or changing a template's parameters without updating
 * the sample, is a COMPILE error rather than a runtime surprise in a preview.
 */

import { TEMPLATES, type TemplateName } from './templates';

type SampleMap = { [K in TemplateName]: Parameters<(typeof TEMPLATES)[K]>[0] };

export const SAMPLE_PARAMS = {
  welcome: { nickname: 'aysel', university: 'ADA University', faculty: 'Computer Science' },
  verificationSubmitted: { nickname: 'aysel' },
  verificationApproved: { nickname: 'aysel' },
  verificationRejected: {
    nickname: 'aysel',
    reason: 'The photo was too blurry to read the student number.',
    canResubmit: true,
  },
  accountFrozen: {
    nickname: 'aysel',
    until: '2026-10-01',
    reason: 'Reported for spam in the feed; under review.',
  },
  accountUnfrozen: { nickname: 'aysel' },
  roleAssigned: { nickname: 'aysel', role: 'MENTOR' },
  noteUploaded: { nickname: 'aysel', title: 'Alqoritmlər - tam semestr konspekti' },
  newDeviceLogin: { nickname: 'aysel', device: 'Chrome on Windows', when: '12 Sep 2026, 17:04' },
  profileUpdated: { nickname: 'aysel', fields: ['headline', 'bio'] },
  passwordChanged: { nickname: 'aysel' },
  passwordReset: { nickname: 'aysel' },
  passwordResetLink: { nickname: 'aysel', url: 'https://campusnotehub.com/reset-password#token=example', minutes: 30 },
  mfaEnabled: { nickname: 'aysel', replaced: false },
  mfaDisabled: { nickname: 'aysel', byAdmin: false },
  mfaRecoveryCodeUsed: { nickname: 'aysel', remaining: 9 },
  mfaRecoveryCodesRegenerated: { nickname: 'aysel' },
  oauthLinked: { nickname: 'aysel', provider: 'Google', automatic: false },
  oauthUnlinked: { nickname: 'aysel', provider: 'Google' },
  emailVerification: { nickname: 'aysel', url: 'https://campusnotehub.com/confirm-email#token=example' },
  accountSuspended: {
    nickname: 'aysel',
    level: 'suspended',
    reason: 'Repeated reports from other students.',
  },
  accountReactivated: { nickname: 'aysel' },
  accountDeleted: { nickname: 'aysel' },
  accountDeletionRequested: { nickname: 'aysel' },
  accountDeletionRejected: {
    nickname: 'aysel',
    reason: 'You have an open report under review. Please try again once it is resolved.',
  },
  newNotification: {
    nickname: 'aysel',
    title: 'Someone replied to your post',
    body: 'Nigar commented: "Bu konspekt çox faydalıdır, təşəkkürlər!"',
    linkUrl: '/notifications',
  },
  mentorApplicationSubmitted: { nickname: 'aysel' },
  mentorApplicationApproved: { nickname: 'aysel', profileUrl: '/mentors/abc123' },
  mentorApplicationRejected: {
    nickname: 'aysel',
    reason: 'Please add more detail about your work experience.',
  },
  mentorPaymentInstructions: { nickname: 'aysel', monthlyFee: 10, bankName: 'Example Bank', cardholder: 'CampusNoteHub', cardNumber: '0000 0000 0000 0000' },
  mentorReceiptReceived: undefined,
  mentorPaymentApproved: { nickname: 'aysel' },
  mentorPaymentInvalid: { nickname: 'aysel' },
  mentorReceiptUploadOnline: { nickname: 'aysel' },
  noteApproved: { nickname: 'aysel', title: 'Alqoritmlər - tam semestr konspekti' },
  noteRejected: {
    nickname: 'aysel',
    title: 'Alqoritmlər - tam semestr konspekti',
    reason: 'Pages 4 to 9 are unreadable.',
  },
  followRequest: { nickname: 'aysel', requester: 'nigar_h', url: 'https://campusnotehub.com/notifications' },
  bookingRequested: {
    nickname: 'rashad_m',
    mentee: 'aysel',
    when: 'Wed, 14 Oct 2026, 18:30 GMT+4',
    minutes: 45,
    topic: 'Preparing for a junior backend interview',
    note: 'I have a Go take-home due Friday.\nCould we walk through how I structured the API?',
    answerBy: 'Mon, 12 Oct 2026, 10:00 GMT+4',
    path: '/sessions/3f9c0d1e2a4b5c6d7e8f901a2b3c4d5e',
  },
  bookingConfirmed: {
    nickname: 'aysel',
    mentor: 'rashad_m',
    when: 'Wed, 14 Oct 2026, 18:30 GMT+4',
    minutes: 45,
    topic: 'Preparing for a junior backend interview',
    path: '/sessions/3f9c0d1e2a4b5c6d7e8f901a2b3c4d5e',
  },
  bookingRejected: {
    nickname: 'aysel',
    mentor: 'rashad_m',
    when: 'Wed, 14 Oct 2026, 18:30 GMT+4',
    reason: 'I am travelling that week. Any evening the week after works for me.',
    path: '/mentors/m1',
  },
  bookingExpired: { nickname: 'aysel', mentor: 'rashad_m', when: 'Wed, 14 Oct 2026, 18:30 GMT+4', path: '/mentors/m1' },
  calendarConnected: { nickname: 'rashad_m', account: 'ra***@gmail.com' },
  calendarReconnect: { nickname: 'rashad_m', when: 'Wed, 14 Oct 2026, 18:30 GMT+4' },
  emailChangeConfirm: { nickname: 'aysel', url: 'https://campusnotehub.com/confirm-email-change#token=example', minutes: 60 },
  emailChangeRequested: { nickname: 'aysel', newEmail: 'aysel.new@example.com' },
  emailChanged: { nickname: 'aysel', newEmail: 'aysel.new@example.com' },
  contactMessage: {
    name: 'Aysel Məmmədova',
    email: 'aysel@example.com',
    subject: 'Qeydlər bölməsi haqqında',
    message: 'Salam!\n\nUniNotes-da fayl yükləyə bilmirəm - "Şəkil yüklənmədi" yazır.\nTəşəkkürlər.',
    locale: 'az',
  },
  adminReviewQueue: { item: 'Verification request', url: 'https://campusnotehub.com/admin/verifications' },
  verificationAiDigest: {
    flagged: [
      { caseId: 'Xk2pQe7RtY9aLm3n', codes: ['NAME_MISMATCH'] },
      { caseId: 'Bv8sWd1KjH4cZq6u', codes: ['SCREEN_RECAPTURE', 'BLURRY'] },
    ],
    receipts: [{ receiptId: 'Rc4tYh8QwE2mNb7k', codes: ['AMOUNT_TOO_LOW'] }],
    approved: 11,
    remaining: 4,
    stopped: 'The Cloudflare Workers AI daily allocation ran out. The remaining cases are checked at the next nightly run.',
  },
} satisfies SampleMap;

/** Every template name, for iterating in the preview route and the tests. */
export const SAMPLE_NAMES = Object.keys(SAMPLE_PARAMS) as TemplateName[];
