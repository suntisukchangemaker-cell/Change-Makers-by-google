/**
 * In-memory Firebase fake for end-to-end style UI tests.
 *
 * The fake behaves like a tiny Firestore: documents live in a Map keyed by
 * path ("posts/post_1"), writes notify active onSnapshot listeners, and
 * queries support where/orderBy/limit (single collection or collectionGroup).
 * A matching fake auth lets tests sign a user in and out.
 */
import { vi } from 'vitest';

export type FakeData = Record<string, unknown>;

type WhereOp =
  | '=='
  | '!='
  | '>'
  | '>='
  | '<'
  | '<='
  | 'array-contains'
  | 'in'
  | 'array-contains-any'
  | 'not-in';

type Clause =
  | { kind: 'where'; field: string; op: WhereOp; value: unknown }
  | { kind: 'orderBy'; field: string; dir: 'asc' | 'desc' }
  | { kind: 'limit'; n: number };

interface Listener {
  kind: 'doc' | 'query';
  path: string;
  group: boolean;
  clauses: Clause[];
  onNext: (snap: unknown) => void;
  onError?: (err: unknown) => void;
  active: boolean;
}

function segmentsOf(path: string): string[] {
  return path.split('/').filter(Boolean);
}

interface RefLike {
  id: string;
  path: string;
  parent?: RefLike;
}

function buildRef(path: string, kind: 'doc' | 'collection'): RefLike {
  const segs = segmentsOf(path);
  const id = segs[segs.length - 1] || '';
  const parentPath = segs.slice(0, -1).join('/');
  const parent = parentPath
    ? buildRef(parentPath, kind === 'doc' ? 'collection' : 'doc')
    : undefined;
  return { id, path, ...(parent ? { parent } : {}) };
}

function parentOf(path: string): string {
  return segmentsOf(path).slice(0, -1).join('/');
}

function idOf(path: string): string {
  return segmentsOf(path).slice(-1)[0] || '';
}

function getField(data: FakeData, field: string): unknown {
  return field.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') return (acc as FakeData)[part];
    return undefined;
  }, data);
}

function applyClauses(entries: Array<{ path: string; data: FakeData }>, clauses: Clause[]) {
  let rows = entries;
  for (const clause of clauses) {
    if (clause.kind === 'where') {
      rows = rows.filter(({ data }) => {
        const v = getField(data, clause.field);
        switch (clause.op) {
          case '==':
            return v === clause.value;
          case '!=':
            return v !== clause.value;
          case '>':
            return (v as number | string) > (clause.value as number | string);
          case '>=':
            return (v as number | string) >= (clause.value as number | string);
          case '<':
            return (v as number | string) < (clause.value as number | string);
          case '<=':
            return (v as number | string) <= (clause.value as number | string);
          case 'array-contains':
            return Array.isArray(v) && v.includes(clause.value);
          case 'array-contains-any':
            return Array.isArray(v) && v.some((x) => (clause.value as unknown[]).includes(x));
          case 'in':
            return (clause.value as unknown[]).includes(v);
          case 'not-in':
            return !(clause.value as unknown[]).includes(v);
          default:
            return true;
        }
      });
    } else if (clause.kind === 'orderBy') {
      rows = [...rows].sort((a, b) => {
        const av = getField(a.data, clause.field);
        const bv = getField(b.data, clause.field);
        if (av === bv) return 0;
        const cmp = (av as never) < (bv as never) ? -1 : 1;
        return clause.dir === 'desc' ? -cmp : cmp;
      });
    } else if (clause.kind === 'limit') {
      rows = rows.slice(0, clause.n);
    }
  }
  return rows;
}

class FakeFirestore {
  docs = new Map<string, FakeData>();
  listeners = new Set<Listener>();
  autoId = 0;

  reset(): void {
    this.docs.clear();
    this.listeners.forEach((l) => {
      l.active = false;
    });
    this.listeners.clear();
    this.autoId = 0;
  }

  seed(path: string, data: FakeData): void {
    this.docs.set(path, { ...data });
  }

  docSnapshot(path: string): unknown {
    const exists = this.docs.has(path);
    const data = this.docs.get(path);
    return {
      id: idOf(path),
      ref: { ...buildRef(path, 'doc'), __doc: path },
      exists: () => exists,
      data: () => (data ? { ...data } : undefined),
      get: (field: string) => (data ? getField(data, field) : undefined),
    };
  }

  queryEntries(path: string, group: boolean): Array<{ path: string; data: FakeData }> {
    const out: Array<{ path: string; data: FakeData }> = [];
    for (const [docPath, data] of this.docs) {
      const segs = segmentsOf(docPath);
      if (group) {
        if (segs.length >= 2 && segs[segs.length - 2] === path) out.push({ path: docPath, data });
      } else if (
        docPath.startsWith(`${path}/`) &&
        segmentsOf(docPath.slice(path.length + 1)).length === 1
      ) {
        out.push({ path: docPath, data });
      }
    }
    return out;
  }

  querySnapshot(path: string, group: boolean, clauses: Clause[]): unknown {
    const rows = applyClauses(this.queryEntries(path, group), clauses);
    const docs = rows.map(({ path: p }) => this.docSnapshot(p));
    return {
      docs,
      empty: docs.length === 0,
      size: docs.length,
      forEach: (cb: (d: unknown) => void) => docs.forEach(cb),
      docChanges: () => [],
    };
  }

  matches(listener: Listener, changedPath: string): boolean {
    if (listener.kind === 'doc') return listener.path === changedPath;
    const segs = segmentsOf(changedPath);
    if (listener.group) {
      return segs.length >= 2 && segs[segs.length - 2] === listener.path;
    }
    return (
      changedPath.startsWith(`${listener.path}/`) &&
      segs.length === segmentsOf(listener.path).length + 1
    );
  }

  notify(changedPath: string): void {
    for (const listener of this.listeners) {
      if (!listener.active || !this.matches(listener, changedPath)) continue;
      try {
        listener.onNext(
          listener.kind === 'doc'
            ? this.docSnapshot(listener.path)
            : this.querySnapshot(listener.path, listener.group, listener.clauses)
        );
      } catch (err) {
        listener.onError?.(err);
      }
    }
  }

  write(path: string, data: FakeData, opts?: { merge?: boolean }): void {
    const resolved: FakeData = {};
    const deletedKeys: string[] = [];
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && (v as FakeData).__deleteField) {
        deletedKeys.push(k);
        continue;
      }
      resolved[k] =
        v && typeof v === 'object' && (v as FakeData).__serverTimestamp
          ? new Date().toISOString()
          : v;
    }
    const existing = this.docs.get(path);
    const next = opts?.merge && existing ? { ...existing, ...resolved } : resolved;
    for (const key of deletedKeys) delete next[key];
    this.docs.set(path, next);
    this.notify(path);
  }

  update(path: string, data: FakeData): void {
    if (!this.docs.has(path)) {
      throw Object.assign(new Error(`No document to update: ${path}`), {
        code: 'not-found',
      });
    }
    this.write(path, data, { merge: true });
  }

  remove(path: string): void {
    this.docs.delete(path);
    this.notify(path);
  }

  subscribe(
    kind: 'doc' | 'query',
    path: string,
    group: boolean,
    clauses: Clause[],
    onNext: (snap: unknown) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const listener: Listener = { kind, path, group, clauses, onNext, onError, active: true };
    this.listeners.add(listener);
    queueMicrotask(() => {
      if (!listener.active) return;
      onNext(
        kind === 'doc' ? this.docSnapshot(path) : this.querySnapshot(path, group, clauses)
      );
    });
    return () => {
      listener.active = false;
      this.listeners.delete(listener);
    };
  }
}

export const fakeDb = new FakeFirestore();

export interface FakeUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  photoURL?: string | null;
  isAnonymous?: boolean;
  providerData: Array<{ providerId: string; email?: string | null }>;
  getIdToken?: () => Promise<string>;
}

export function makeFakeUser(overrides: Partial<FakeUser> = {}): FakeUser {
  return {
    uid: 'uid_admin',
    email: 'suntisuk.changemaker@gmail.com',
    emailVerified: true,
    displayName: 'Admin Suntisuk',
    photoURL: null,
    isAnonymous: false,
    providerData: [{ providerId: 'google.com', email: 'suntisuk.changemaker@gmail.com' }],
    getIdToken: async () => 'fake-id-token',
    ...overrides,
  };
}

class FakeAuth {
  currentUser: FakeUser | null = null;
  signInUser: FakeUser = makeFakeUser();
  nextSignInError: unknown = null;
  listeners = new Set<(user: FakeUser | null) => void>();

  setUser(user: FakeUser | null): void {
    this.currentUser = user;
    this.listeners.forEach((cb) => cb(user));
  }

  reset(): void {
    this.currentUser = null;
    this.signInUser = makeFakeUser();
    this.nextSignInError = null;
    this.listeners.clear();
  }
}

export const fakeAuth = new FakeAuth();

/** Mock object for 'firebase/firestore'. */
export function firestoreMock() {
  const docRef = (...segments: string[]) => {
    const path = segments.filter(Boolean).join('/');
    return { ...buildRef(path, 'doc'), __doc: path };
  };
  const colRef = (...segments: string[]) => {
    const path = segments.filter(Boolean).join('/');
    return { ...buildRef(path, 'collection'), __collection: path };
  };
  return {
    doc: (_db: unknown, ...segments: string[]) => docRef(...segments),
    collection: (_db: unknown, ...segments: string[]) => colRef(...segments),
    collectionGroup: (_db: unknown, name: string) => ({
      __collectionGroup: name,
      path: name,
      group: true,
    }),
    query: (target: Record<string, unknown>, ...clauses: Clause[]) => ({
      ...target,
      clauses,
    }),
    where: (field: string, op: WhereOp, value: unknown): Clause => ({
      kind: 'where',
      field,
      op,
      value,
    }),
    orderBy: (field: string, dir: 'asc' | 'desc' = 'asc'): Clause => ({
      kind: 'orderBy',
      field,
      dir,
    }),
    limit: (n: number): Clause => ({ kind: 'limit', n }),
    onSnapshot: (
      target: Record<string, unknown>,
      onNext: (snap: unknown) => void,
      onError?: (err: unknown) => void
    ) => {
      const path = String(target.__doc || target.__collection || target.__collectionGroup || '');
      const isDoc = Boolean(target.__doc) && !target.clauses;
      const group = Boolean(target.__collectionGroup);
      return fakeDb.subscribe(
        isDoc ? 'doc' : 'query',
        path,
        group,
        (target.clauses as Clause[]) || [],
        onNext,
        onError
      );
    },
    getDoc: async (ref: { __doc: string }) => fakeDb.docSnapshot(ref.__doc),
    getDocFromServer: async (ref: { __doc: string }) => fakeDb.docSnapshot(ref.__doc),
    getDocs: async (q: { path: string; group?: boolean; clauses?: Clause[] }) =>
      fakeDb.querySnapshot(q.path, Boolean(q.group), q.clauses || []),
    setDoc: async (ref: { __doc: string }, data: FakeData, opts?: { merge?: boolean }) => {
      fakeDb.write(ref.__doc, data, opts);
    },
    updateDoc: async (ref: { __doc: string }, data: FakeData) => {
      fakeDb.update(ref.__doc, data);
    },
    deleteDoc: async (ref: { __doc: string }) => {
      fakeDb.remove(ref.__doc);
    },
    addDoc: async (ref: { __collection: string }, data: FakeData) => {
      fakeDb.autoId += 1;
      const path = `${ref.__collection}/auto_${fakeDb.autoId}`;
      fakeDb.write(path, data);
      return { __doc: path, id: `auto_${fakeDb.autoId}` };
    },
    writeBatch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { __doc: string }, data: FakeData, opts?: { merge?: boolean }) =>
          ops.push(() => fakeDb.write(ref.__doc, data, opts)),
        update: (ref: { __doc: string }, data: FakeData) =>
          ops.push(() => fakeDb.update(ref.__doc, data)),
        delete: (ref: { __doc: string }) => ops.push(() => fakeDb.remove(ref.__doc)),
        commit: async () => {
          ops.forEach((op) => op());
        },
      };
    },
    runTransaction: async (
      _db: unknown,
      fn: (tx: {
        get: (ref: { __doc: string }) => Promise<unknown>;
        set: (ref: { __doc: string }, data: FakeData, opts?: { merge?: boolean }) => void;
        update: (ref: { __doc: string }, data: FakeData) => void;
        delete: (ref: { __doc: string }) => void;
      }) => Promise<unknown>
    ) => {
      const ops: Array<() => void> = [];
      const tx = {
        get: async (ref: { __doc: string }) => fakeDb.docSnapshot(ref.__doc),
        set: (ref: { __doc: string }, data: FakeData, opts?: { merge?: boolean }) =>
          ops.push(() => fakeDb.write(ref.__doc, data, opts)),
        update: (ref: { __doc: string }, data: FakeData) =>
          ops.push(() => fakeDb.update(ref.__doc, data)),
        delete: (ref: { __doc: string }) => ops.push(() => fakeDb.remove(ref.__doc)),
      };
      const result = await fn(tx);
      ops.forEach((op) => op());
      return result;
    },
    serverTimestamp: () => ({ __serverTimestamp: true }),
    deleteField: () => ({ __deleteField: true }),
    Timestamp: { now: () => ({ toMillis: () => Date.now(), toDate: () => new Date() }) },
  };
}

/** Mock object for 'firebase/auth'. */
export function authMock() {
  const signIn = async () => {
    if (fakeAuth.nextSignInError) {
      const err = fakeAuth.nextSignInError;
      fakeAuth.nextSignInError = null;
      throw err;
    }
    fakeAuth.setUser(fakeAuth.signInUser);
    return { user: fakeAuth.signInUser };
  };
  return {
    getAuth: () => ({ currentUser: fakeAuth.currentUser }),
    GoogleAuthProvider: class {
      static credentialFromResult() {
        return null;
      }
    },
    OAuthProvider: class {
      constructor(_id?: string) {}
    },
    onAuthStateChanged: (_auth: unknown, cb: (user: FakeUser | null) => void) => {
      fakeAuth.listeners.add(cb);
      queueMicrotask(() => cb(fakeAuth.currentUser));
      return () => fakeAuth.listeners.delete(cb);
    },
    signOut: async () => {
      fakeAuth.setUser(null);
    },
    signInWithPopup: signIn,
    signInWithEmailAndPassword: signIn,
    createUserWithEmailAndPassword: signIn,
    updateProfile: async () => {},
    EmailAuthProvider: { credential: (_email: string, _pw: string) => ({}) },
    reauthenticateWithCredential: signIn,
    reauthenticateWithPopup: signIn,
  };
}

export const firestoreSpies = {
  setDoc: vi.fn(),
};
