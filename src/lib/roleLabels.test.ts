import { describe, expect, it } from 'vitest';
import { formatJoinedViaThai, formatOrgRoleThai } from './roleLabels';

describe('Thai role labels', () => {
  it('maps every account role to plain Thai', () => {
    expect(formatOrgRoleThai('guest')).toBe('ผู้เยี่ยมชม');
    expect(formatOrgRoleThai('web_member')).toBe('สมาชิกเว็บ');
    expect(formatOrgRoleThai('member')).toBe('สมาชิกองค์กร');
    expect(formatOrgRoleThai('editor')).toBe('บรรณาธิการ');
    expect(formatOrgRoleThai('lead')).toBe('หัวหน้าทีม');
    expect(formatOrgRoleThai('admin')).toBe('ผู้ดูแลระบบ');
    expect(formatOrgRoleThai(null)).toBe('');
    expect(formatOrgRoleThai(undefined)).toBe('');
  });

  it('maps join origins to plain Thai', () => {
    expect(formatJoinedViaThai('owner')).toBe('เจ้าขององค์กรเพิ่ม');
    expect(formatJoinedViaThai('invite_link')).toBe('ลิงก์เชิญ');
    expect(formatJoinedViaThai('direct_add')).toBe('ผู้ดูแลระบบเพิ่ม');
  });
});
