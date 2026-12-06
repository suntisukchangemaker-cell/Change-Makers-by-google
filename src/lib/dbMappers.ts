import type {
  Article,
  Campaign,
  CampaignRegistration,
  DiscussionThread,
  OrgRoleDoc,
  Project,
  ProjectTask,
  ThreadComment,
  UserPublic,
  VaultAuditLog,
  VaultFolder,
  VaultItem,
  VaultPermission,
} from '../types';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function mapUserPublicFromRow(row: any): UserPublic {
  return {
    uid: row.uid,
    displayName: row.display_name,
    photoURL: row.photo_url || undefined,
    department: row.department || undefined,
    authProvider: row.auth_provider || 'email',
    updatedAt: row.updated_at,
  };
}

export function mapOrgRoleFromRow(row: any): OrgRoleDoc {
  return {
    uid: row.uid,
    role: row.role,
    assignedBy: row.assigned_by || undefined,
    displayName: row.display_name || undefined,
    email: row.email || undefined,
    updatedAt: row.updated_at,
  };
}

export function mapProjectFromRow(row: any): Project {
  return {
    id: row.id,
    title: row.title,
    description: row.description || undefined,
    category: row.category,
    status: row.status,
    ownerId: row.owner_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapTaskFromRow(row: any): ProjectTask {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description || undefined,
    status: row.status,
    priority: row.priority,
    assigneeId: row.assignee_id || undefined,
    assigneeName: row.assignee_name || undefined,
    dueDate: row.due_date || undefined,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapThreadFromRow(row: any): DiscussionThread {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    body: row.body,
    category: row.category,
    linkedTaskId: row.linked_task_id || undefined,
    authorId: row.author_id,
    authorName: row.author_name,
    replyCount: Number(row.reply_count || 0),
    pinned: Boolean(row.pinned),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapCommentFromRow(row: any): ThreadComment {
  return {
    id: row.id,
    threadId: row.thread_id,
    body: row.body,
    authorId: row.author_id,
    authorName: row.author_name,
    createdAt: row.created_at,
  };
}

export function mapCampaignFromRow(row: any): Campaign {
  return {
    id: row.id,
    sourceProjectId: row.source_project_id,
    title: row.title,
    summary: row.summary,
    content: row.content || undefined,
    coverImage: row.cover_image || undefined,
    category: row.category || undefined,
    eventDate: row.event_date || undefined,
    location: row.location || undefined,
    pricingType: row.pricing_type,
    feeAmount: Number(row.fee_amount || 0),
    promptPayId: row.prompt_pay_id || undefined,
    capacityMode: row.capacity_mode,
    maxParticipants: Number(row.max_participants || 0),
    confirmedCount: Number(row.confirmed_count || 0),
    checkedInCount: Number(row.checked_in_count || 0),
    activeHoldCount: Number(row.active_hold_count || 0),
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapRegistrationFromRow(row: any): CampaignRegistration {
  return {
    uid: row.uid,
    campaignId: row.campaign_id,
    fullName: row.full_name,
    contactEmail: row.contact_email || undefined,
    contactPhone: row.contact_phone || undefined,
    note: row.note || undefined,
    status: row.status,
    paymentChannel: row.payment_channel,
    paymentStatus: row.payment_status,
    amountDue: Number(row.amount_due || 0),
    matchAmount: row.match_amount != null ? Number(row.match_amount) : undefined,
    holdExpiresAtMs: row.hold_expires_at_ms != null ? Number(row.hold_expires_at_ms) : undefined,
    matchedBankTxId: row.matched_bank_tx_id || undefined,
    webhookReceiptSig: row.webhook_receipt_sig || undefined,
    slipDataUrl: row.slip_data_url || undefined,
    slipFileName: row.slip_file_name || undefined,
    slipUploadedBy: row.slip_uploaded_by || undefined,
    slipUploadedAt: row.slip_uploaded_at || undefined,
    approvedBy: row.approved_by || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapArticleFromRow(row: any): Article {
  return {
    id: row.id,
    sourceProjectId: row.source_project_id || undefined,
    articleType: row.article_type,
    title: row.title,
    excerpt: row.excerpt,
    content: row.content,
    coverImage: row.cover_image || undefined,
    category: row.category,
    authorId: row.author_id,
    authorName: row.author_name,
    published: Boolean(row.published),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapVaultFolderFromRow(row: any): VaultFolder {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    ownerId: row.owner_id,
    description: row.description || undefined,
    createdAt: row.created_at,
  };
}

export function mapVaultPermissionFromRow(row: any): VaultPermission {
  return {
    uid: row.uid,
    access: row.access,
    displayName: row.display_name || undefined,
    grantedBy: row.granted_by,
    createdAt: row.created_at,
  };
}

export function mapVaultItemFromRow(row: any): VaultItem {
  return {
    id: row.id,
    folderId: row.folder_id,
    scope: row.scope,
    title: row.title,
    username: row.username || '',
    url: row.url || undefined,
    notes: row.notes || undefined,
    encryptedPassword: row.encrypted_password,
    totpSecret: row.totp_secret || undefined,
    ownerId: row.owner_id,
    passwordStrength: row.password_strength || 'fair',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapVaultAuditLogFromRow(row: any): VaultAuditLog {
  return {
    id: row.id,
    itemId: row.item_id || undefined,
    itemTitle: row.item_title || undefined,
    folderId: row.folder_id || undefined,
    action: row.action,
    actorUid: row.actor_uid,
    actorName: row.actor_name,
    detail: row.detail || undefined,
    createdAt: row.created_at,
  };
}
