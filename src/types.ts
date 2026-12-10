export type AuthProviderType = 'email' | 'google' | 'line';

// Split role taxonomy per SRS 0.2:
// - guest: unauthenticated visitor
// - web_member: signed-in user with no organization membership
// - member / editor / lead / admin: organization roles
export type OrgRoleType = 'web_member' | 'member' | 'editor' | 'lead' | 'admin';

export type FlowStage = 'draft' | 'members_portal' | 'org_members' | 'public';

export type PostCategory = string;

export interface OrgCategory {
  id: string;
  orgId: string;
  name: string;
  normalized: string;
  createdByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export type AppRouteSection = 'news' | 'events' | 'my-events' | 'hub' | 'vault';

export interface UserPublic {
  uid: string;
  displayName: string;
  photoURL?: string;
  /** True when the user uploaded/cleared the avatar in profile settings;
   * provider photos must not overwrite it on later logins. */
  photoIsCustom?: boolean;
  department?: string;
  primaryOrgId?: string | null;
  authProvider: AuthProviderType;
  /** คำนำหน้าชื่อ: นาย / นาง / นางสาว / อื่นๆ */
  salutation?: string;
  customSalutation?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  /** True once the user sets their own display name; login sync keeps it. */
  displayNameIsCustom?: boolean;
  updatedAt: string;
}

export interface UserPrivate {
  uid: string;
  email?: string;
  phone?: string;
  lineUserId?: string;
  /** LINE ID the user publishes for contact (separate from the login id). */
  lineContactId?: string;
  /** Contact email the user sets in profile (separate from the login email). */
  contactEmail?: string;
  pdpaAccepted?: boolean;
  pdpaVersion?: string;
  pdpaAcceptedAt?: string;
  /** Notification preferences (stored now; sending is wired later). */
  notifyOnRegistration?: boolean;
  notifyOnCancellation?: boolean;
  notifyBeforeEvent?: boolean;
  /** Google Calendar preferences. Access tokens are never stored. */
  googleCalendarId?: string;
  googleCalendarSummary?: string;
  googleCalendarAutoSync?: boolean;
  /** Set when the signup Calendar connect prompt is finished or postponed. */
  googleCalendarPromptDismissedAt?: string;
  /** eventId -> Google Calendar event id, so cancels can delete remotely. */
  googleCalendarEventIds?: Record<string, string>;
  /** Google Drive preferences. Access tokens are never stored. */
  googleDriveEnabled?: boolean;
  googleDriveFolderId?: string;
  googleDriveFolderName?: string;
  createdAt?: string;
  updatedAt: string;
}

export interface Organization {
  id: string;
  name: string;
  description?: string;
  ownerUid: string;
  activeBoardCount: number;
  vaultKeyVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrgMember {
  uid: string;
  orgId: string;
  orgName?: string;
  role: 'member' | 'editor' | 'lead' | 'admin';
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
  expiresAtMs?: number;
  isActive: boolean;
  createdAt: string;
}

export interface OrgRoleDoc {
  uid: string;
  role: OrgRoleType | 'public';
  assignedBy?: string;
  displayName?: string;
  email?: string;
  updatedAt: string;
}

export type PostBlockType =
  | 'paragraph'
  | 'heading2'
  | 'heading3'
  | 'bullet_list'
  | 'numbered_list'
  | 'link'
  | 'image';

export interface PostBlock {
  id: string;
  type: PostBlockType;
  text?: string;
  items?: string[];
  url?: string;
  linkLabel?: string;
  imageUrl?: string;
  altText?: string;
  isDecorative?: boolean;
}

export interface Post {
  id: string;
  orgId: string;
  authorUid: string;
  authorName: string;
  publisherName: string;
  title: string;
  subtitle?: string;
  category: PostCategory;
  audienceLabel?: string;
  coverImage?: string;
  coverCaption?: string;
  body: PostBlock[];
  tags: string[];
  normalizedTags: string[];
  flowStage: FlowStage;
  reviewRequested?: boolean;
  linkedEventId?: string;
  slug: string;
  updatedByUid?: string;
  updatedByName?: string;
  publishedAt?: string;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgTag {
  id: string;
  orgId: string;
  name: string;
  normalized: string;
  createdByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Board {
  id: string;
  orgId: string;
  name: string;
  normalizedName: string;
  description?: string;
  isDefault: boolean;
  status: 'active' | 'archived';
  createdByUid: string;
  createdAt: string;
  archivedAt?: string;
}

/** A file referenced from the owner's Google Drive (attachment). */
export interface DriveAttachmentRef {
  fileId: string;
  name: string;
  mimeType?: string;
  url: string;
}

export interface BoardMessageLink {
  type: 'post' | 'event' | 'task' | 'file';
  refId: string;
  title?: string;
  /** Drive view URL for type 'file'. */
  url?: string;
  mimeType?: string;
}

export interface BoardMessage {
  id: string;
  orgId: string;
  boardId: string;
  parentId: string | null;
  authorUid: string;
  authorName: string;
  authorPhotoURL?: string;
  authorRole: 'member' | 'editor' | 'lead' | 'admin';
  body: string;
  links?: BoardMessageLink[];
  replyCount: number;
  lastReplyAt?: string;
  createdAt: string;
  editedAt?: string;
  deletedAt?: string;
  /** Pin state (root messages only, max 10 pinned per board). */
  pinnedAt?: string | null;
  pinnedByUid?: string | null;
}

export interface BoardRead {
  id: string;
  orgId: string;
  boardId: string;
  uid: string;
  lastReadAt: string;
}

export interface CivicEvent {
  id: string;
  orgId: string;
  title: string;
  description?: string;
  tags?: string[];
  startAt: string;
  endAt: string;
  startAtMs?: number;
  endAtMs?: number;
  venueName: string;
  venueAddress?: string;
  mapUrl?: string;
  capacity: number;
  activeCount: number;
  /** Participation fee in THB. 0 or missing means free; no payment is collected in-app. */
  feeTHB?: number;
  registrationOpenAt: string;
  registrationCloseAt: string;
  registrationOpenAtMs?: number;
  registrationCloseAtMs?: number;
  flowStage: FlowStage;
  status: 'scheduled' | 'cancelled';
  cancelReason?: string;
  changedNoticeAt?: string;
  coverImage?: string;
  staffUids: string[];
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface EventRegistration {
  eventId: string;
  orgId: string;
  uid: string;
  displayName: string;
  status: 'registered' | 'cancelled' | 'checked_in';
  qrToken: string;
  createdAt: string;
  cancelledAt?: string;
  checkedInAt?: string;
  checkedInByUid?: string;
  /**
   * Contact snapshot copied at registration time so the on-site check-in
   * desk can find the attendee by name/phone/LINE/email without anyone
   * else being able to read the user's private profile document.
   * Only visible inside the staff roster panel for this event.
   */
  firstName?: string;
  middleName?: string;
  lastName?: string;
  phone?: string;
  lineContactId?: string;
  contactEmail?: string;
  email?: string;
}

export interface Project {
  id: string;
  orgId: string;
  title: string;
  description?: string;
  category: string;
  status: 'planning' | 'active' | 'completed' | 'archived';
  ownerId: string;
  /** Files referenced from the creator's Google Drive. */
  driveAttachments?: DriveAttachmentRef[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectTask {
  id: string;
  projectId: string;
  orgId: string;
  title: string;
  description?: string;
  status: 'todo' | 'in_progress' | 'review' | 'done';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assigneeIds?: string[];
  assigneeNames?: string[];
  startDate?: string;
  endDate?: string;
  /** Files referenced from the creator's Google Drive. */
  driveAttachments?: DriveAttachmentRef[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type VaultFolderPermissionLevel = 'use' | 'edit';

export interface VaultFolder {
  id: string;
  orgId: string;
  type: 'personal' | 'team';
  name: string;
  ownerUid: string;
  sharedWithUids: string[];
  sharePermissions: Record<string, VaultFolderPermissionLevel>;
  createdAt: string;
  archivedAt?: string;
}

export interface VaultItemMeta {
  id: string;
  folderId: string;
  orgId: string;
  title: string;
  username: string;
  url?: string;
  keyVersion: number;
  createdByUid: string;
  updatedAt: string;
  updatedByUid: string;
  deletedAt?: string;
}

export interface VaultSecretPayload {
  id: string;
  orgId: string;
  folderId: string;
  encryptedPassword: string;
  iv: string;
  keyVersion: number;
  encryptedNote?: string;
  noteIv?: string;
  updatedAt: string;
}

export type VaultAuditAction =
  | 'reveal'
  | 'copy'
  | 'create'
  | 'update'
  | 'delete'
  | 'restore'
  | 'move'
  | 'share'
  | 'unshare'
  | 'access_denied';

export interface VaultAuditLog {
  id: string;
  orgId: string;
  itemId?: string;
  folderId?: string;
  itemTitle?: string;
  actorUid: string;
  actorName: string;
  action: VaultAuditAction;
  targetUid?: string;
  result: 'success' | 'denied';
  detail?: string;
  createdAt: string;
}
