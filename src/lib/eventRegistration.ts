import { doc, runTransaction } from 'firebase/firestore';
import type { CivicEvent, EventRegistration } from '../types';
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
