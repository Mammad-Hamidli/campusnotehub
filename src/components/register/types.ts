import type { DocKind, DocState } from './DocumentDropzone';
import { requiredKindsFor } from '@/lib/verification/requirements';
import { normalizePhone } from '@/lib/auth/phone';
import { isValidCountryCode } from '@/lib/countries';
import { isReservedUsername } from '@/lib/auth/username';

/**
 * The registration form: ONE step, six fields (+ terms).
 *
 * Also the shape /onboarding finishes for a quick-login account, which has no
 * password, no phone and usually already has its provider's email - see
 * `options` on validateProfile().
 */
export type ProfileForm = {
  fullName: string;
  nickname: string;
  /** University CODE ('ADA'), as the server's registerSchema expects. */
  universityId: string;
  /** 2-letter ISO code when universityId === 'EXCHANGE'. */
  exchangeCountry: string;
  /** Custom university name entered by international students (universityId === 'EXCHANGE'). */
  exchangeUniversity: string;
  /** A PERSONAL address - a university one is welcome but not required. */
  email: string;
  /**
   * As TYPED. Any of '+994 50 123 45 67', '050 123 45 67' or '994501234567'
   * is accepted here; normalisePhone() below collapses them to one E.164
   * string before the value ever reaches the payload, so the server is never
   * asked to guess which of three spellings a number was entered in.
   */
  phone: string;
  password: string;
  acceptTerms: boolean;
};

/** Values are locale KEYS, not sentences, so errors render in the active language. */
export type ProfileErrors = Partial<Record<keyof ProfileForm, string>>;

export type DocumentMap = Record<DocKind, DocState>;

/** Screen order - the error summary lists and focuses problems in this order. */
export const FIELD_ORDER: (keyof ProfileForm)[] = [
  'fullName',
  'nickname',
  'universityId',
  'exchangeCountry',
  'exchangeUniversity',
  'email',
  'phone',
  'password',
  'acceptTerms',
];

/** Label keys for the error summary, so it reads "Nickname: required". */
export const FIELD_LABEL_KEYS: Record<keyof ProfileForm, string> = {
  fullName: 'auth.register.fullName',
  nickname: 'auth.register.nickname',
  universityId: 'auth.register.university',
  exchangeCountry: 'auth.register.country',
  exchangeUniversity: 'auth.register.internationalUniversity',
  email: 'auth.register.personalEmail',
  phone: 'auth.register.phone',
  password: 'auth.register.password',
  acceptTerms: 'auth.register.termsShort',
};

export const EMPTY_PROFILE: ProfileForm = {
  fullName: '',
  nickname: '',
  universityId: '',
  exchangeCountry: '',
  exchangeUniversity: '',
  email: '',
  phone: '',
  password: '',
  acceptTerms: false,
};

const SLOT_LABELS: Record<DocKind, string> = {
  ID_FRONT: 'verification.slots.idFront',
  ID_BACK: 'verification.slots.idBack',
  STUDENT_CARD_FRONT: 'verification.slots.studentFront',
  STUDENT_CARD_BACK: 'verification.slots.studentBack',
};

/**
 * The slots one ROLE must actually fill, in display order.
 *
 * A thin view over requiredKindsFor() in src/lib/verification/requirements.ts,
 * which the submit route enforces - so the screen can never ask for a
 * different set than the server accepts. Takes the STORED role, which may be
 * one signup cannot produce (TEACHER from an admin).
 */
export function slotsFor(role: string): { kind: DocKind; labelKey: string }[] {
  return requiredKindsFor(role).map((kind) => ({ kind, labelKey: SLOT_LABELS[kind] }));
}

export const EMPTY_DOCUMENTS: DocumentMap = {
  STUDENT_CARD_FRONT: { phase: 'empty' },
  STUDENT_CARD_BACK: { phase: 'empty' },
  ID_FRONT: { phase: 'empty' },
  ID_BACK: { phase: 'empty' },
};

/**
 * Client-side mirror of registerSchema / completeProfileSchema in
 * src/server/validators/auth.ts. This one gives instant inline feedback; the
 * server is the enforcement. Both return the same locale keys.
 */
export function validateProfile(
  form: ProfileForm,
  options: { requirePassword: boolean; requireEmail: boolean; requirePhone?: boolean; requireUniversity?: boolean; organizationName?: boolean },
): ProfileErrors {
  const errors: ProfileErrors = {};

  const fullName = form.fullName.trim().replace(/\s+/g, ' ');
  if (!fullName) errors.fullName = 'errors.fieldRequired';
  else if (fullName.length < 2) errors.fullName = 'auth.errors.nameTooShort';
  else if (options.organizationName ? /[<>\u0000-\u001f]/u.test(fullName) : !/^[\p{L}\s'-]+$/u.test(fullName)) errors.fullName = 'auth.errors.nameInvalid';

  const nickname = form.nickname.trim();
  if (!nickname) errors.nickname = 'errors.fieldRequired';
  else if (!/^[a-zA-Z0-9_]{3,24}$/.test(nickname)) errors.nickname = 'auth.errors.nicknameInvalid';
  else if (isReservedUsername(nickname)) errors.nickname = 'auth.errors.nicknameReserved';

  // Optional only for a mentor signup (mentorRegisterSchema).
  if (!form.universityId && options.requireUniversity !== false) errors.universityId = 'errors.fieldRequired';
  if (form.universityId === 'EXCHANGE' && !isValidCountryCode(form.exchangeCountry)) {
    errors.exchangeCountry = 'errors.fieldRequired';
  }
  if (form.universityId === 'EXCHANGE' && form.exchangeUniversity.trim().length < 2) {
    errors.exchangeUniversity = 'errors.fieldRequired';
  }

  if (options.requireEmail) {
    const email = form.email.trim();
    if (!email) errors.email = 'errors.fieldRequired';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'auth.errors.emailInvalid';
  }

  /**
   * The phone is only asked for at registration, never at /onboarding - a
   * quick-login account is finishing a profile, and the recovery number can be
   * added from Settings. Validating it here means a mistyped number is caught
   * before the request, rather than coming back as the deliberately vague
   * 'credentialsUnavailable' that a server-side clash produces.
   */
  if (options.requirePhone) {
    const phone = form.phone.trim();
    if (!phone) errors.phone = 'errors.fieldRequired';
    else if (!normalizePhone(phone, true)) errors.phone = 'auth.errors.phoneInvalid';
  }

  if (options.requirePassword) {
    if (!form.password) errors.password = 'errors.fieldRequired';
    else if (form.password.length < 12 || new Set(form.password).size < 5)
      errors.password = 'auth.errors.weakPassword';
  }

  if (!form.acceptTerms) errors.acceptTerms = 'auth.errors.termsRequired';
  return errors;
}

/**
 * Reads the server's per-field errors into the form's error state.
 *
 * Both the 400 (validation) and 409 (uniqueness) responses use
 * `{ fields: { <formKey>: [<localeKey>, ...] } }`. Keys the form does not
 * render are dropped rather than silently swallowing the whole response -
 * the caller falls back to a form-level message when nothing survives.
 */
export function fieldErrorsFrom(body: unknown): ProfileErrors {
  const fields = (body as { fields?: unknown } | null)?.fields;
  if (!fields || typeof fields !== 'object') return {};

  const errors: ProfileErrors = {};
  for (const [key, messages] of Object.entries(fields as Record<string, unknown>)) {
    const first = Array.isArray(messages) ? messages[0] : messages;
    if (key in EMPTY_PROFILE && typeof first === 'string' && first) {
      errors[key as keyof ProfileForm] = first;
    }
  }
  return errors;
}

/**
 * Collects a browser fingerprint for the anti-fraud layer.
 *
 * This replaces IP tracking. It is a WEAK signal on its own — it drifts on
 * browser updates and resets with a fresh profile — and the server treats it
 * that way: combined with server-observed TLS signals, and never used to ban
 * automatically. Deliberately cheap: no font enumeration, no audio
 * fingerprint, nothing that takes more than a few milliseconds.
 */
export async function collectFingerprint(): Promise<string | undefined> {
  if (typeof window === 'undefined') return undefined;

  try {
    const parts: string[] = [];

    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 40;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.textBaseline = 'top';
      ctx.font = "14px 'Arial'";
      ctx.fillStyle = '#f60';
      ctx.fillRect(0, 0, 110, 20);
      ctx.fillStyle = '#069';
      ctx.fillText('campusnotehub əşı', 2, 15); // AZ diacritics probe the font stack
      parts.push(canvas.toDataURL().slice(-96));
    }

    const gl = document.createElement('canvas').getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) parts.push(String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)));
    }

    parts.push(
      `${screen.width}x${screen.height}x${screen.colorDepth}`,
      String(window.devicePixelRatio),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      navigator.language,
      String(navigator.hardwareConcurrency ?? ''),
      String(navigator.maxTouchPoints ?? ''),
    );

    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|')));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    // A hardened browser produces no fingerprint. That is a legitimate
    // configuration, not an attack — signup proceeds without it.
    return undefined;
  }
}
