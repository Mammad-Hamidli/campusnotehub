import { z } from 'zod';
import { USERNAME_PATTERN, isReservedUsername, parseLoginIdentifier } from '@/lib/auth/username';
import { normalizePhone } from '@/lib/auth/phone';
import { isValidCountryCode } from '@/lib/countries';
import { UNIVERSITIES } from '@/lib/universities';

/**
 * Accepted university values, taken from the same list that builds the
 * registration dropdown and seeds the table.
 *
 * The form submits the stable CODE ('ADA', 'BDU'), not the database cuid -
 * the cuid is generated at seed time and is never exposed to the client. This
 * used to be `z.string().cuid()`, which rejected every real submission before
 * the route could reach its duplicate handling. Matching against the known set
 * is strictly narrower than a cuid format check, not looser: an unknown code is
 * refused here, and the route still confirms the row exists and is active.
 */
const UNIVERSITY_CODES = new Set(UNIVERSITIES.map((uni) => uni.id));

/**
 * Password rule is length-first, deliberately. A 12-character minimum with no
 * composition requirements produces stronger passwords in practice than
 * "8 chars, one uppercase, one symbol", which reliably produces "Parol123!".
 * The only additional check is a breach-list lookup, done server-side.
 */
export const passwordSchema = z
  .string()
  .min(12, 'auth.errors.weakPassword')
  .max(200)
  .refine((v) => new Set(v).size >= 5, 'auth.errors.weakPassword');
const password = passwordSchema;

/**
 * Forgotten password: the address only. Never a username - staff sign in by
 * email alone (see the login route), and a handle is public, so accepting one
 * would let anyone aim reset mail at an account knowing only its @name.
 */
export const forgotPasswordSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('auth.errors.emailInvalid').max(254),
    recaptchaToken: z.string().max(4096).optional(),
  })
  .strict();

/** The link's token plus the new password. Same strength rule as registration. */
export const resetPasswordSchema = z
  .object({ token: z.string().max(64), password: passwordSchema })
  .strict();

/** Signed-in change. The current password is required: a live session alone is not enough. */
export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema })
  .strict()
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'auth.password.errors.sameAsCurrent',
    path: ['newPassword'],
  });

/**
 * Public handle. Everything social renders this, never the real name.
 * Shared with the login lookup and the usernames claim - see username.ts.
 */
export const nicknameSchema = z
  .string()
  .trim()
  .regex(USERNAME_PATTERN, 'auth.errors.nicknameInvalid')
  // Staff/brand names, their "admin_2" / "adm1n" variants, route names and
  // the temporary "user34232" handles - see isReservedUsername().
  .refine((v) => !isReservedUsername(v), 'auth.errors.nicknameReserved');

/**
 * The person's name, as ONE field.
 *
 * Letters, spaces, apostrophes and hyphens (Latin-ext covers Azerbaijani
 * diacritics, Cyrillic covers Russian names). The route splits it into
 * first/last for the verification cross-check; nothing here demands two words,
 * because plenty of people are known by one.
 */
export const fullNameSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(2, 'auth.errors.nameTooShort')
      .max(120)
      .regex(/^[\p{L}\s'-]+$/u, 'auth.errors.nameInvalid'),
  );

/**
 * University CODE, e.g. 'ADA'. See UNIVERSITY_CODES above. The route still
 * confirms the row exists and is active.
 */
export const universityCodeSchema = z
  .string()
  .trim()
  .refine((v) => UNIVERSITY_CODES.has(v), 'errors.fieldRequired');

/**
 * Mobile number, normalised to E.164 by the schema itself.
 *
 * The transform runs BEFORE the refine, so `input.phone` downstream is always
 * '+994501234567' no matter which of the three accepted spellings arrived.
 * That matters beyond tidiness: hashPhone() is what makes the number unique
 * across accounts, and an un-normalised value would let the same number be
 * registered twice by typing it differently the second time.
 */
export const phoneSchema = z
  .string()
  .trim()
  .max(20)
  .transform((v) => normalizePhone(v, true))
  .refine((v): v is string => v !== null, 'auth.errors.phoneInvalid');

export const exchangeCountrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidCountryCode, 'errors.fieldRequired');

const rawPhoneInputSchema = z.string().trim().min(1, 'errors.fieldRequired').max(20);

export const exchangeUniversitySchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'errors.fieldRequired').max(120));

function validateExchangeAndPhone(
  value: { universityId?: string; exchangeCountry?: string; exchangeUniversity?: string; phone: string },
  ctx: z.RefinementCtx,
): string | null {
  const isExchange = value.universityId === 'EXCHANGE';
  if (isExchange && !value.exchangeCountry) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['exchangeCountry'],
      message: 'errors.fieldRequired',
    });
  }
  if (isExchange && !value.exchangeUniversity) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['exchangeUniversity'],
      message: 'errors.fieldRequired',
    });
  }
  const normalized = normalizePhone(value.phone, true);
  if (!normalized) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['phone'],
      message: 'auth.errors.phoneInvalid',
    });
    return null;
  }
  return normalized;
}

const registerBaseSchema = z.object({
  fullName: fullNameSchema,
  nickname: nicknameSchema,
  universityId: universityCodeSchema,
  exchangeCountry: exchangeCountrySchema.optional(),
  exchangeUniversity: exchangeUniversitySchema.optional(),
  email: z.string().trim().toLowerCase().email('auth.errors.emailInvalid').max(254),
  phone: rawPhoneInputSchema,
  password,
  locale: z.enum(['az', 'en', 'ru']).default('az'),
  acceptTerms: z.literal(true, { error: 'auth.errors.termsRequired' }),
  /** Client-side signal only; never trusted on its own. */
  deviceFingerprint: z.string().max(128).optional(),
});

export const registerSchema = registerBaseSchema.transform((value, ctx) => {
  const normalizedPhone = validateExchangeAndPhone(value, ctx);
  if (!normalizedPhone) return z.NEVER;
  return {
    ...value,
    exchangeCountry: value.universityId === 'EXCHANGE' ? value.exchangeCountry : undefined,
    exchangeUniversity: value.universityId === 'EXCHANGE' ? value.exchangeUniversity : undefined,
    phone: normalizedPhone,
  };
});

export const mentorRegisterSchema = registerBaseSchema.extend({
  fullName: z.string().trim().transform((v) => v.replace(/\s+/g, ' ')).pipe(
    z.string().min(2, 'auth.errors.nameTooShort').max(120).regex(/^[^<>\u0000-\u001f]+$/u, 'auth.errors.nameInvalid'),
  ),
  universityId: universityCodeSchema.optional(),
  mentorType: z.enum(['INDIVIDUAL', 'COURSE']),
  courseEmail: z.string().trim().toLowerCase().email().max(254).optional(),
  teacherCount: z.number().int().min(2).max(30).optional(),
}).transform((value, ctx) => {
  const normalizedPhone = validateExchangeAndPhone(value, ctx);
  if (value.mentorType === 'COURSE') {
    if (!value.courseEmail) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['courseEmail'], message: 'errors.fieldRequired' });
    else if (value.courseEmail !== value.email) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['courseEmail'], message: 'errors.validationFailed' });
    if (value.teacherCount === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['teacherCount'], message: 'errors.fieldRequired' });
    if (value.universityId !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['universityId'], message: 'errors.validationFailed' });
  } else {
    if (!/^[\p{L}\s'-]+$/u.test(value.fullName)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fullName'], message: 'auth.errors.nameInvalid' });
    if (value.courseEmail) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mentorType'], message: 'errors.validationFailed' });
    if (value.teacherCount !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mentorType'], message: 'errors.validationFailed' });
  }
  if (!normalizedPhone) return z.NEVER;
  return {
    ...value,
    exchangeCountry: value.universityId === 'EXCHANGE' ? value.exchangeCountry : undefined,
    exchangeUniversity: value.universityId === 'EXCHANGE' ? value.exchangeUniversity : undefined,
    phone: normalizedPhone,
  };
});

export const completeProfileSchema = z
  .object({
    fullName: fullNameSchema,
    nickname: nicknameSchema,
    universityId: universityCodeSchema,
    exchangeCountry: exchangeCountrySchema.optional(),
    exchangeUniversity: exchangeUniversitySchema.optional(),
    phone: rawPhoneInputSchema,
    password,
    email: z.string().trim().toLowerCase().email('auth.errors.emailInvalid').max(254).optional(),
    acceptTerms: z.literal(true, { error: 'auth.errors.termsRequired' }),
  })
  .transform((value, ctx) => {
    const normalizedPhone = validateExchangeAndPhone(value, ctx);
    if (!normalizedPhone) return z.NEVER;
    return {
      ...value,
      exchangeCountry: value.universityId === 'EXCHANGE' ? value.exchangeCountry : undefined,
      exchangeUniversity: value.universityId === 'EXCHANGE' ? value.exchangeUniversity : undefined,
      phone: normalizedPhone,
    };
  });

/** Setting the FIRST password on an account that signed up through Google. */
export const setInitialPasswordSchema = z.object({ password: passwordSchema }).strict();

/** Splits a one-field name into the halves the verification check compares. */
export function splitFullName(fullName: string): { firstName: string; lastName: string | null } {
  const [first, ...rest] = fullName.trim().split(' ');
  return { firstName: first, lastName: rest.join(' ') || null };
}

/**
 * Login body. `identifier` is whatever was typed into the "email or username"
 * box; see parseLoginIdentifier() for how the two are told apart.
 *
 * `email` is still accepted as a legacy alias - tabs opened before this
 * release, scripts/e2e.mjs and any API client post that field - but only when
 * `identifier` is absent. Sending BOTH is refused rather than having one
 * silently win: a body that names two accounts is not something to guess about.
 */
export const loginSchema = z
  .object({
    identifier: z.string().max(254).optional(),
    email: z.string().max(254).optional(),
    password: z.string().min(1).max(200),
    deviceFingerprint: z.string().max(128).optional(),
  })
  .transform((body, ctx) => {
    if (body.identifier !== undefined && body.email !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'errors.validationFailed' });
      return z.NEVER;
    }
    const parsed = parseLoginIdentifier(body.identifier ?? body.email ?? '');
    // The legacy field can only ever name an email.
    const valid =
      parsed &&
      (body.email === undefined || parsed.kind === 'email') &&
      (parsed.kind === 'username' || z.string().email().safeParse(parsed.value).success);
    if (!valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'errors.validationFailed' });
      return z.NEVER;
    }
    return { identifier: parsed, password: body.password, deviceFingerprint: body.deviceFingerprint };
  });

/**
 * NOTE: there is no submitVerificationSchema any more.
 *
 * Documents arrive as a multipart body and are validated against their actual
 * BYTES in src/lib/verification/fileValidation.ts - magic-byte sniffing, header
 * dimension checks, PDF active-content rejection. A zod schema over a JSON
 * body of storage keys was the right shape when documents lived in S3; under
 * zero retention there are no keys to validate, and validating a client's
 * self-declared MIME string was never security in the first place.
 */

/**
 * A second factor: EITHER an authenticator code OR a recovery code, never
 * both. Sending both is refused rather than trying one then the other - that
 * would spend a failed attempt on one factor while the other one succeeds,
 * and make the lockout arithmetic depend on field order.
 *
 * Lengths are generous for formatting ("123 456", "ABCD-EFGH-...") and tight
 * enough that nothing large reaches a hash or a transaction.
 */
const secondFactorFields = {
  code: z.string().trim().max(16).optional(),
  recoveryCode: z.string().trim().max(32).optional(),
};
const exactlyOneFactor = (d: { code?: string; recoveryCode?: string }) =>
  (d.code !== undefined && d.code !== '') !== (d.recoveryCode !== undefined && d.recoveryCode !== '');

export const secondFactorSchema = z
  .object(secondFactorFields)
  .strict()
  .refine(exactlyOneFactor, { message: 'errors.validationFailed' });

/** Setup takes an OPTIONAL second factor: required only when replacing one. */
export const mfaSetupSchema = z
  .object(secondFactorFields)
  .strict()
  .refine((d) => (!d.code && !d.recoveryCode) || exactlyOneFactor(d), { message: 'errors.validationFailed' });

export const mfaConfirmSchema = z.object({ code: z.string().trim().min(6).max(16) }).strict();

export const mfaVerifySchema = z
  // ticket is optional: a social sign-in delivers it in the CH_MT cookie instead.
  .object({ ticket: z.string().min(1).max(64).optional(), ...secondFactorFields })
  .strict()
  .refine(exactlyOneFactor, { message: 'errors.validationFailed' });
