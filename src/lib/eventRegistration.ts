import { doc, runTransaction } from 'firebase/firestore';
import type { CivicEvent, EventRegistration } from '../types';
import { db } from './firebase';
import { generateOpaqueQrToken, getEventPhase, getSafeActiveCount } from './eventUtils';

/**
 * Atomic public registration (FR-MICE-04/05): re-checks the live event phase,
 * duplicates and capacity inside one transaction before writing the
 * registration and incrementing activeCount. Throws a user-readable Error.
 */
export async function registerForEvent(params: {
  event: CivicEvent;
  uid: string;
  displayName: string;
}): Promise<void> {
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
    if (getSafeActiveCount(liveEv) >= liveEv.capacity) {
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
}
