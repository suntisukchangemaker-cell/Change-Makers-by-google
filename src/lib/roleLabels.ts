/** Plain Thai labels for account roles and membership origins (UI only). */
export function formatOrgRoleThai(role?: string | null): string {
  switch (role) {
    case 'guest':
      return 'ผู้เยี่ยมชม';
    case 'web_member':
      return 'สมาชิกเว็บ';
    case 'member':
      return 'สมาชิกองค์กร';
    case 'editor':
      return 'บรรณาธิการ';
    case 'lead':
      return 'หัวหน้าทีม';
    case 'admin':
      return 'ผู้ดูแลระบบ';
    default:
      return role || '';
  }
}

/** How a member joined the organisation, in plain Thai. */
export function formatJoinedViaThai(joinedVia?: string | null): string {
  switch (joinedVia) {
    case 'owner':
      return 'เจ้าขององค์กรเพิ่ม';
    case 'invite_link':
      return 'ลิงก์เชิญ';
    case 'direct_add':
      return 'ผู้ดูแลระบบเพิ่ม';
    default:
      return joinedVia || '';
  }
}
