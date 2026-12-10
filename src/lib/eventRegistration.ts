import { doc, getDoc, runTransaction } from 'firebase/firestore';
import type { CivicEvent, EventRegistration, UserPrivate, UserPublic } from '../types';
import { db } from './firebase';
import { generateOpaqueQrToken, getEventPhase, getSafeActiveCount, hasUnlimitedCapacity } from './eventUtils';
import { tryAutoAddToGoogleCalendar, type CalendarSyncOutcome } from './googleClient';

export interface RegisterForEventResult {
  calendarOutcome: CalendarSyncOutcome;
}

/** Thai suffix for registration feedback, or '' when calendar sync is off. */
export function calendarOutcomeNote(outcome: CalendarSyncOutcome): string {
  if (outcome.status === 'created') return ' เพิ่มลง Google Calendar ให้ท่านแล้ว';
  if (outcome.status === 'failed') {
    return ` เพิ่มลง Google Calendar อัตโนมัติไม่สำเร็จ (${outcome.reason}) ท่านเพิ่มเองได้จากหน้าบัตรกิจกรรม`;
  }
  return '';
}

/**
 * Firestore errors are raw English ("Missing or insufficient permissions");
 * translate the common codes into Thai a visitor can act on. Errors thrown by
 * this module's own checks are already Thai and pass through unchanged.
 */
export function friendlyRegistrationError(err: unknown): string {
  // The Firestore SDK can be bundled in a separate vendor chunk, so
  // `instanceof FirestoreError` fails across copies of the class. Match on the
  // stable `code` property instead.
  const code = typeof (err as { code?: unknown })?.code === 'string'
    ? (err as { code: string }).code
    : null;
  if (code) {
    switch (code) {
      case 'permission-denied':
        return 'ไม่สามารถลงทะเบียนได้: กิจกรรมนี้อาจปิดรับแล้วหรือจำกัดเฉพาะบางกลุ่ม ลองรีเฟรชหน้าแล้วลองอีกครั้ง';
      case 'failed-precondition':
        return 'ไม่สามารถลงทะเบียนได้: ข้อมูลกิจกรรมเปลี่ยนไป ลองรีเฟรชหน้าแล้วลองอีกครั้ง';
      case 'unavailable':
        return 'เครือข่ายขัดข้อง ลองอีกครั้ง';
      case 'aborted':
        return 'มีผู้ลงทะเบียนพร้อมกันจำนวนมาก ลองอีกครั้ง';
      default:
        return 'ลงทะเบียนไม่สำเร็จ ลองอีกครั้ง';
    }
  }
  return err instanceof Error ? err.message : 'ลงทะเบียนไม่สำเร็จ';
}

/**
 * Atomic public registration (FR-MICE-04/05): re-checks the live event phase,
 * duplicates and capacity inside one transaction before writing the
 * registration and incrementing activeCount. Throws a user-readable Error.
 */
export async function registerForEvent(params: {
  event: CivicEvent;
  uid: string;
  displayName: string;
}): Promise<RegisterForEventResult> {
  const { event, uid, displayName } = params;
  const qrToken = generateOpaqueQrToken(event.id);
  const now = new Date().toISOString();

  // Snapshot the attendee's name/contact details onto the registration so
  // the on-site check-in desk can find them by first/last name, display
  // name, phone, LINE ID or email. The private profile document itself
  // stays readable by its owner (and platform admin) only; the snapshot is
  // visible solely in this event's staff roster. Best-effort: a failed
  // lookup must never block registration.
  const clean = (v: unknown, max: number): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const t = v.trim().slice(0, max);
    return t.length > 0 ? t : undefined;
  };
  let contactSnapshot: Partial<EventRegistration> = {};
  try {
    const [pubSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'users_public', uid)),
      getDoc(doc(db, 'users_private', uid)),
    ]);
    const pub = pubSnap.exists() ? (pubSnap.data() as UserPublic) : null;
    const priv = privSnap.exists() ? (privSnap.data() as UserPrivate) : null;
    contactSnapshot = {
      firstName: clean(pub?.firstName, 60),
      middleName: clean(pub?.middleName, 60),
      lastName: clean(pub?.lastName, 60),
      phone: clean(priv?.phone, 32),
      lineContactId: clean(priv?.lineContactId, 128),
      contactEmail: clean(priv?.contactEmail, 160),
      email: clean(priv?.email, 160),
    };
    for (const k of Object.keys(contactSnapshot) as Array<keyof typeof contactSnapshot>) {
      if (contactSnapshot[k] === undefined) delete contactSnapshot[k];
    }
  } catch {
    contactSnapshot = {};
  }

  await runTransaction(db, async (tx) => {
    const evRef = doc(db, 'events', event.id);
    const regRef = doc(db, 'events', event.id, 'registrations', uid);
    const evSnap = await tx.get(evRef);
    const regSnap = await tx.get(regRef);

    if (!evSnap.exists()) throw new Error('ไม่พบกิจกรรมนี้');
    const liveEv = { ...(evSnap.data() as CivicEvent), id: evSnap.id };
    const phase = getEventPhase(liveEv);
    if (!phase.canRegister) {
      throw new Error(phase.reason || 'ไม่สามารถลงทะเบียนได้ในขณะนี้');
    }
    if (regSnap.exists()) {
      const prev = regSnap.data() as EventRegistration;
      if (prev.status !== 'cancelled') {
        throw new Error('คุณได้ลงทะเบียนกิจกรรมนี้แล้ว (1 คนต่อ 1 อีเวนต์)');
      }
    }
    if (getSafeActiveCount(liveEv) >= liveEv.capacity && !hasUnlimitedCapacity(liveEv)) {
      throw new Error('ที่นั่งเต็มแล้ว');
    }

    const nextReg: EventRegistration = {
      eventId: liveEv.id,
      orgId: liveEv.orgId,
      uid,
      displayName: displayName || uid,
      status: 'registered',
      qrToken,
      createdAt: now,
      ...contactSnapshot,
    };
    tx.set(regRef, nextReg);
    tx.update(evRef, {
      activeCount: getSafeActiveCount(liveEv) + 1,
      updatedAt: now,
    });
  });

  // Members Portal and above may opt in to automatic Google Calendar sync.
  // Silent token only: never pop a consent window the user did not ask for
  // right now; failures are reported, registration itself already succeeded.
  const calendarOutcome = await tryAutoAddToGoogleCalendar({
    uid,
    event: { ...event, activeCount: getSafeActiveCount(event) + 1 },
  }).catch(
    (err): CalendarSyncOutcome => ({
      status: 'failed',
      reason: err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ',
    })
  );
  return { calendarOutcome };
}
