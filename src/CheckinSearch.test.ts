import { describe, expect, it } from 'vitest';
import { registrationMatchesSearch } from './lib/eventUtils';
import type { EventRegistration } from './types';

const reg: EventRegistration = {
  eventId: 'ev_1',
  orgId: 'org_alpha',
  uid: 'usr_1',
  displayName: 'ชายรัก ใจดี',
  status: 'registered',
  qrToken: 'CMK-EV1-ABCDEF123456',
  createdAt: '2026-12-01T00:00:00Z',
  firstName: 'สมชาย',
  lastName: 'ใจดี',
  phone: '081-234-5678',
  lineContactId: 'somchai.line',
  email: 'somchai@example.com',
};

describe('registrationMatchesSearch (check-in desk)', () => {
  it('matches by check-in code, names, display name, phone, LINE ID and email', () => {
    expect(registrationMatchesSearch(reg, undefined, 'CMK-EV1-')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, 'สมชาย')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, 'ใจดี')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, 'ชายรัก')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, '0812345678')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, '081 234')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, 'somchai.line')).toBe(true);
    expect(registrationMatchesSearch(reg, undefined, 'SOMCHAI@EXAMPLE.COM')).toBe(true);
  });

  it('matches live profile fields when the snapshot is missing them', () => {
    const bare: EventRegistration = { ...reg, firstName: undefined, phone: undefined, email: undefined };
    const contact = { firstName: 'สมหญิง', phone: '0899999999', lineUserId: 'U123abc', contactEmail: 'ying@example.com' };
    expect(registrationMatchesSearch(bare, contact, 'สมหญิง')).toBe(true);
    expect(registrationMatchesSearch(bare, contact, '089999')).toBe(true);
    expect(registrationMatchesSearch(bare, contact, 'U123abc')).toBe(true);
    expect(registrationMatchesSearch(bare, contact, 'ying@example.com')).toBe(true);
  });

  it('does not match unrelated terms; empty term shows everyone', () => {
    expect(registrationMatchesSearch(reg, undefined, 'ไม่มีอยู่จริง')).toBe(false);
    expect(registrationMatchesSearch(reg, undefined, '999999')).toBe(false);
    expect(registrationMatchesSearch(reg, undefined, '   ')).toBe(true);
  });
});
