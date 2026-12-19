import { adminDb } from '../admin.core';
import { COLLECTIONS } from '../collections';
import { docToObject, docsToObjects, forFirestore } from '../convert';
import { getOrLoadServerCache, invalidateServerCache, peekServerCache } from '@/lib/cache/server-ttl';

/**
 * Reference data: universities and faculties.
 *
 * ---------------------------------------------------------------------------
 * THE ONE COLLECTION PAIR THAT IS PUBLICLY READABLE
 * ---------------------------------------------------------------------------
 * Everything else in this app is either owner-scoped or server-only, but the
 * registration form renders the university dropdown BEFORE anyone has an
 * account, so `universities` and `faculties` are `allow read: if true` in the
 * rules. That is safe precisely because these documents are a public catalogue
 * - an institution's name, city and mail domains are printed on its website.
 *
 * Nothing user-derived may ever be denormalised into them for that reason.
 */

export type UniversityRecord = {
  id: string;
  code: string;
  nameAz: string;
  nameEn: string;
  nameRu: string;
  city: string;
  emailDomains: string[];
  logoUrl: string | null;
  isActive: boolean;
  createdAt: Date;
};

export type FacultyRecord = {
  id: string;
  universityId: string;
  nameAz: string;
  nameEn: string;
  nameRu: string;
};

const universities = () => adminDb().collection(COLLECTIONS.universities);
const faculties = () => adminDb().collection(COLLECTIONS.faculties);

const REFERENCE_TTL_MS = 30 * 60_000;
const UNI_CACHE_ACTIVE = 'reference:universities:active';
const UNI_CACHE_ALL = 'reference:universities:all';
const FACULTY_CACHE_PREFIX = 'reference:faculty:';

export function invalidateReferenceCache(): void {
  invalidateServerCache('reference:', { prefix: true });
}

/** Built-in fallback so 'EXCHANGE' works immediately even before re-seeding Firestore. */
export const EXCHANGE_UNIVERSITY: UniversityRecord = {
  id: 'EXCHANGE',
  code: 'EXCHANGE',
  nameAz: 'International',
  nameEn: 'International',
  nameRu: 'International',
  city: 'International',
  emailDomains: [],
  logoUrl: null,
  isActive: true,
  createdAt: new Date(0),
};

export async function findUniversityById(id: string): Promise<UniversityRecord | null> {
  const cachedAll = peekServerCache<UniversityRecord[]>(UNI_CACHE_ALL);
  if (cachedAll) {
    const found = cachedAll.find((u) => u.id === id);
    if (found) return found;
  } else {
    const cachedActive = peekServerCache<UniversityRecord[]>(UNI_CACHE_ACTIVE);
    if (cachedActive) {
      const found = cachedActive.find((u) => u.id === id);
      if (found) return found;
    }
  }
  if (id === 'EXCHANGE') {
    const doc = await universities().doc(id).get();
    return doc.exists ? (docToObject<UniversityRecord>(doc) as UniversityRecord) : EXCHANGE_UNIVERSITY;
  }
  return docToObject<UniversityRecord>(await universities().doc(id).get()) as UniversityRecord | null;
}

/**
 * Lookup by `code` - the stable short form ('ADA', 'BDU') the registration
 * form submits, as opposed to the generated document id the user document
 * actually stores in `universityId`.
 */
export async function findUniversityByCode(code: string): Promise<UniversityRecord | null> {
  const active = await listUniversities(false);
  const hit = active.find((u) => u.code === code);
  if (hit) return hit;
  return code === 'EXCHANGE' ? EXCHANGE_UNIVERSITY : null;
}

export async function listUniversities(includeInactive = false): Promise<UniversityRecord[]> {
  const cacheKey = includeInactive ? UNI_CACHE_ALL : UNI_CACHE_ACTIVE;
  return getOrLoadServerCache(
    cacheKey,
    async () => {
      const query = includeInactive ? universities() : universities().where('isActive', '==', true);
      const rows = docsToObjects<UniversityRecord>((await query.get()).docs) as UniversityRecord[];
      if (!rows.some((u) => u.code === 'EXCHANGE')) rows.push(EXCHANGE_UNIVERSITY);
      // Sorted here rather than with orderBy: combining it with the isActive
      // equality would need a composite index for a list of a few dozen rows.
      return rows.sort((a, b) =>
        a.code === 'EXCHANGE' ? -1 : b.code === 'EXCHANGE' ? 1 : a.nameEn.localeCompare(b.nameEn),
      );
    },
    { ttlMs: REFERENCE_TTL_MS },
  );
}

export async function findUniversitiesByIds(
  ids: string[],
): Promise<Map<string, UniversityRecord>> {
  const unique = [...new Set(ids)].filter(Boolean);
  const out = new Map<string, UniversityRecord>();
  if (unique.length === 0) return out;

  const cachedAll = peekServerCache<UniversityRecord[]>(UNI_CACHE_ALL) ?? (await listUniversities(false));
  const byId = new Map(cachedAll.map((u) => [u.id, u]));
  const missing: string[] = [];
  for (const id of unique) {
    const hit = byId.get(id);
    if (hit) out.set(id, hit);
    else missing.push(id);
  }

  // Only query Firestore for IDs not in the active cache (e.g. inactive universities).
  for (let i = 0; i < missing.length; i += 30) {
    const snap = await universities()
      .where('__name__', 'in', missing.slice(i, i + 30))
      .get();
    for (const row of docsToObjects<UniversityRecord>(snap.docs) as UniversityRecord[]) {
      out.set(row.id, row);
    }
  }
  if (unique.includes('EXCHANGE') && !out.has('EXCHANGE')) {
    out.set('EXCHANGE', EXCHANGE_UNIVERSITY);
  }
  return out;
}

export async function createUniversity(
  data: Partial<Omit<UniversityRecord, 'id' | 'createdAt'>> &
    Pick<UniversityRecord, 'code' | 'nameAz' | 'nameEn' | 'nameRu'>,
): Promise<UniversityRecord> {
  const ref = universities().doc();
  /**
   * `logoUrl` is defaulted to null rather than left absent.
   *
   * Firestore cannot match a document on a field it does not have, so a
   * university created without this key would be invisible to any future
   * `where('logoUrl', '==', null)` - the same trap documented on the admin
   * stats route for `deletedAt`. Optional means "null", never "missing".
   */
  const record = {
    city: null,
    logoUrl: null,
    emailDomains: [] as string[],
    isActive: true,
    ...data,
    createdAt: new Date(),
  } as Omit<UniversityRecord, 'id'>;
  await ref.set(forFirestore(record));
  invalidateReferenceCache();
  return { id: ref.id, ...record };
}

export async function updateUniversity(
  id: string,
  patch: Partial<Omit<UniversityRecord, 'id'>>,
): Promise<void> {
  await universities().doc(id).update(forFirestore(patch));
  invalidateReferenceCache();
}

/**
 * True when another university already claims this code.
 *
 * Firestore has no unique index, so the constraint Postgres enforced with
 * `code String @unique` has to be checked on the write path. `excludeId` lets
 * an edit keep its own code without colliding with itself.
 */
export async function universityCodeTaken(code: string, excludeId?: string): Promise<boolean> {
  const snap = await universities().where('code', '==', code).limit(2).get();
  return snap.docs.some((doc) => doc.id !== excludeId);
}

// ---------------------------------------------------------------------------

export async function findFacultyById(id: string): Promise<FacultyRecord | null> {
  return getOrLoadServerCache(
    `${FACULTY_CACHE_PREFIX}${id}`,
    async () => docToObject<FacultyRecord>(await faculties().doc(id).get()) as FacultyRecord | null,
    { ttlMs: REFERENCE_TTL_MS },
  );
}

/**
 * Batched faculty lookup replacing N+1 `Promise.all(ids.map(findFacultyById))`.
 */
export async function findFacultiesByIds(ids: string[]): Promise<Map<string, FacultyRecord>> {
  const unique = [...new Set(ids)].filter(Boolean);
  const out = new Map<string, FacultyRecord>();
  if (unique.length === 0) return out;

  const missing: string[] = [];
  for (const id of unique) {
    const hit = peekServerCache<FacultyRecord | null>(`${FACULTY_CACHE_PREFIX}${id}`);
    if (hit !== undefined) {
      if (hit) out.set(id, hit);
    } else {
      missing.push(id);
    }
  }

  for (let i = 0; i < missing.length; i += 30) {
    const chunk = missing.slice(i, i + 30);
    const snaps = await adminDb().getAll(...chunk.map((id) => faculties().doc(id)));
    for (const snap of snaps) {
      const row = docToObject<FacultyRecord>(snap) as FacultyRecord | null;
      if (row) out.set(row.id, row);
    }
  }
  return out;
}

export async function countFaculties(universityId: string): Promise<number> {
  const snap = await faculties().where('universityId', '==', universityId).count().get();
  return snap.data().count;
}
