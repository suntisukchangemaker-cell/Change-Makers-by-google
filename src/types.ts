export type AppKey = 'portal' | 'hub' | 'vault';

export type OrgRoleType = 'public' | 'member' | 'editor' | 'lead' | 'admin';

export type AuthProviderType = 'email' | 'google' | 'line';

export interface UserPublic {
  uid: string;
  displayName: string;
  photoURL?: string;
  department?: string;
  primaryOrgId?: string | null;
  authProvider: AuthProviderType;
  updatedAt: string;
}

export interface UserPrivate {
  uid: string;
  email?: string;
  phone?: string;
  lineUserId?: string;
  pdpaAccepted?: boolean;
  pdpaVersion?: string;
  pdpaAcceptedAt?: string;
  createdAt?: string;
  updatedAt: string;
}

export interface Organization {
  id: string;
  name: string;
  description?: string;
  ownerUid: string;
  googleCalendarId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgMember {
  uid: string;
  orgId: string;
  orgName?: string;
  role: Exclude<OrgRoleType, 'public'>;
  displayName?: string;
  email?: string;
  joinedVia: 'owner' | 'invite_link' | 'direct_add';
  inviteCode?: string;
  joinedAt: string;
}

export interface OrgInvite {
  inviteCode: string;
  orgId: string;
  orgName: string;
  defaultRole: 'member';
  createdBy: string;
  expiresAt?: string;
  isActive: boolean;
  createdAt: string;
}

export interface OrgRoleDoc {
  uid: string;
  role: OrgRoleType;
  assignedBy?: string;
  displayName?: string;
  email?: string;
  inviteCode?: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  orgId?: string;
  title: string;
  description?: string;
  category: string;
  status: 'planning' | 'active' | 'completed' | 'archived';
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectTask {
  id: string;
  projectId: string;
  title: string;
  description?: string;
  status: 'todo' | 'in_progress' | 'review' | 'done';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assigneeId?: string;
  assigneeName?: string;
  assigneeIds?: string[];
  assigneeNames?: string[];
  capacityMode?: 'unlimited' | 'limited';
  maxParticipants?: number;
  startDate?: string;
  endDate?: string;
  dueDate?: string;
  location?: string;
  meetingLink?: string;
  pricingType?: 'free' | 'paid';
  feeAmount?: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DiscussionThread {
  id: string;
  orgId?: string;
  projectId: string;
  title: string;
  body: string;
  category: string;
  linkedTaskId?: string;
  authorId: string;
  authorName: string;
  replyCount: number;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadComment {
  id: string;
  threadId: string;
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
}

export interface Campaign {
  id: string;
  orgId?: string;
  sourceProjectId: string;
  type?: 'event' | 'news';
  title: string;
  summary: string;
  content?: string;
  coverImage?: string;
  category?: string;
  eventDate?: string;
  startAt?: string;
  endAt?: string;
  eventStartAt?: string;
  eventStartAtMs?: number;
  location?: string;
  pricingType: 'free' | 'paid';
  feeAmount: number;
  promptPayId?: string;
  capacityMode: 'unlimited' | 'limited';
  maxParticipants: number;
  confirmedCount: number;
  checkedInCount?: number;
  activeHoldCount: number;
  status: 'draft' | 'pending_review' | 'published' | 'closed' | 'completed';
  googleCalendarEventId?: string | null;
  calendarSyncStatus?: 'pending' | 'synced' | 'failed';
  calendarSyncError?: string | null;
  approvedBy?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignRegistration {
  uid: string;
  campaignId: string;
  fullName: string;
  lineUserId?: string;
  contactEmail?: string;
  contactPhone?: string;
  note?: string;
  registrationSource?: 'self' | 'walk_in';
  participantCode?: string;
  checkInToken?: string;
  status:
    | 'confirmed'
    | 'checked_in'
    | 'pending_payment'
    | 'pending_approval'
    | 'expired'
    | 'cancelled';
  paymentChannel: 'free' | 'qr_webhook' | 'cash' | 'proxy_transfer';
  paymentStatus:
    | 'not_required'
    | 'awaiting_qr'
    | 'verified_auto'
    | 'pending_staff_approval'
    | 'verified_manual'
    | 'expired'
    | 'rejected';
  amountDue: number;
  matchAmount?: number;
  holdExpiresAtMs?: number;
  matchedBankTxId?: string;
  webhookReceiptSig?: string;
  slipDataUrl?: string;
  slipFileName?: string;
  slipUploadedBy?: string;
  slipUploadedAt?: string;
  approvedBy?: string;
  checkedInAt?: string;
  checkedInBy?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Article {
  id: string;
  orgId?: string;
  sourceProjectId?: string;
  articleType: 'news' | 'campaign_promo' | 'project_recap';
  title: string;
  excerpt: string;
  content: string;
  coverImage?: string;
  category: string;
  authorId: string;
  authorName: string;
  published: boolean;
  status?: 'draft' | 'pending_review' | 'published';
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultFolder {
  id: string;
  orgId?: string;
  name: string;
  scope: 'personal' | 'team';
  ownerId: string;
  sharedWithUids?: string[];
  description?: string;
  createdAt: string;
}

export interface VaultPermission {
  uid: string;
  access: 'read' | 'update' | 'owner';
  displayName?: string;
  grantedBy: string;
  createdAt: string;
}

export interface VaultItem {
  id: string;
  orgId?: string;
  folderId: string;
  scope: 'personal' | 'team';
  sharedWithUids?: string[];
  title: string;
  username: string;
  url?: string;
  notes?: string;
  encryptedPassword: string;
  totpSecret?: string;
  ownerId: string;
  passwordStrength?: 'weak' | 'fair' | 'strong';
  createdAt: string;
  updatedAt: string;
}

export interface VaultAuditLog {
  id: string;
  orgId?: string;
  itemId?: string;
  itemTitle?: string;
  folderId?: string;
  action: 'read' | 'copy' | 'create' | 'update' | 'delete' | 'share' | 'import_kdbx' | 'export_kdbx';
  actorUid: string;
  actorName: string;
  detail?: string;
  createdAt: string;
}
