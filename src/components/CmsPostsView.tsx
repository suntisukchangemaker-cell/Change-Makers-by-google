import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Check,
  Edit3,
  Eye,
  Heading2,
  ImagePlus,
  Link2,
  List,
  ListOrdered,
  Plus,
  RotateCcw,
  Save,
  Send,
  Share2,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { deleteDoc, doc, setDoc, writeBatch } from 'firebase/firestore';
import type {
  CivicEvent,
  FlowStage,
  OrgCategory,
  OrgRoleType,
  OrgTag,
  Organization,
  Post,
  PostBlock,
  PostCategory,
} from '../types';
import { db, stripUndefined } from '../lib/firebase';
import { formatDateTimeDDMMYYYY } from '../lib/dateFormat';
import {
  AUDIENCE_LABELS,
  MAX_INLINE_IMAGES,
  MAX_POST_BODY_CHARS,
  MAX_POST_TAGS,
  POST_CATEGORIES,
  addTagToList,
  canEditPost,
  canSoftDeletePost,
  canViewPostInCms,
  countBodyTextLength,
  generatePostSlug,
  getAllowedFlowStagesForRole,
  normalizeTagInput,
  validatePostInput,
} from '../lib/postUtils';
import {
  isSafeHttpUrl,
  sanitizePlainText,
  sanitizePostBlocks,
} from '../lib/sanitize';
import { uploadMediaDataUrl, uploadMediaImage, isDataImageUrl } from '../lib/mediaClient';
import { buildPostShareUrl, shareOrCopyLink } from '../lib/shareUtils';
import {
  type InlineImageAttachment,
  parseArticleTextToBlocks,
  postBlocksToEditorState,
} from '../lib/postContentParser';
import { PostBodyRenderer } from './PostBodyRenderer';
import { SearchableSelect } from './SearchableSelect';
import { DriveAttachButton } from './DriveAttachButton';

interface CmsPostsViewProps {
  activeOrg: Organization;
  orgRole: OrgRoleType;
  currentUid: string;
  currentDisplayName: string;
  posts: Post[];
  orgTags: OrgTag[];
  orgCategories?: OrgCategory[];
  orgEvents: CivicEvent[];
}

const FLOW_STAGE_LABEL: Record<FlowStage, string> = {
  draft: 'ร่าง (Draft)',
  members_portal: 'สมาชิกเว็บ (Members Portal)',
  org_members: 'เฉพาะสมาชิกองค์กร (Org Members)',
  public: 'สาธารณะ (Public)',
};

export const CmsPostsView: React.FC<CmsPostsViewProps> = ({
  activeOrg,
  orgRole,
  currentUid,
  currentDisplayName,
  posts,
  orgTags,
  orgCategories = [],
  orgEvents,
}) => {
  const canPublish = orgRole === 'editor' || orgRole === 'lead' || orgRole === 'admin';
  const canManageTags = orgRole === 'lead' || orgRole === 'admin';

  const [showTrash, setShowTrash] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);

  // Form state
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [publisherName, setPublisherName] = useState(activeOrg.name);
  const [category, setCategory] = useState<PostCategory>('ข่าวสาร');
  const [audienceLabel, setAudienceLabel] = useState(AUDIENCE_LABELS[0]);
  const [coverImage, setCoverImage] = useState('');
  const [coverCaption, setCoverCaption] = useState('');
  const [coverUploading, setCoverUploading] = useState(false);
  const [inlineUploading, setInlineUploading] = useState(false);
  const [bodyText, setBodyText] = useState('');
  const [inlineImages, setInlineImages] = useState<InlineImageAttachment[]>([]);
  const [showLinkInserter, setShowLinkInserter] = useState(false);
  const [linkInsertUrl, setLinkInsertUrl] = useState('');
  const [linkInsertLabel, setLinkInsertLabel] = useState('');
  const [linkInsertError, setLinkInsertError] = useState<string | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  // Monotonic slot allocator: assigned synchronously so overlapping uploads can
  // never produce two images with the same `[[รูปที่ N]]` marker.
  const nextInlineSlotRef = useRef(1);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const [replacingInlineId, setReplacingInlineId] = useState<string | null>(null);
  const body = useMemo(
    () => parseArticleTextToBlocks(bodyText, inlineImages),
    [bodyText, inlineImages]
  );
  const totalBodyChars = useMemo(() => countBodyTextLength(body), [body]);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [flowStage, setFlowStage] = useState<FlowStage>('draft');
  const [reviewRequested, setReviewRequested] = useState(false);
  const [linkedEventId, setLinkedEventId] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saveFlashAt, setSaveFlashAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmLeaveModal, setConfirmLeaveModal] = useState(false);
  const [deleteConfirmPost, setDeleteConfirmPost] = useState<Post | null>(null);
  const [showMobilePreview, setShowMobilePreview] = useState(false);
  const [sharedPostId, setSharedPostId] = useState<string | null>(null);

  // Categories are extensible per org: built-in defaults + org_categories +
  // any category already used by a post of this org + the current value.
  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    const add = (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    };
    POST_CATEGORIES.forEach(add);
    orgCategories.forEach((c) => add(c.name));
    posts.filter((p) => p.orgId === activeOrg.id).forEach((p) => add(p.category));
    add(category);
    return Array.from(map.values()).map((name) => ({ value: name, label: name }));
  }, [orgCategories, posts, activeOrg.id, category]);

  const linkedEventOptions = useMemo(() => {
    const list = orgEvents
      .filter((ev) => ev.orgId === activeOrg.id)
      .map((ev) => ({
        value: ev.id,
        label: ev.title,
        hint: FLOW_STAGE_LABEL[ev.flowStage],
      }));
    if (linkedEventId && !list.some((o) => o.value === linkedEventId)) {
      list.push({ value: linkedEventId, label: `อีเวนต์ ${linkedEventId}`, hint: 'ผูกไว้เดิม' });
    }
    return list;
  }, [orgEvents, activeOrg.id, linkedEventId]);

  const handleCreateCategory = async (rawName: string) => {
    if (!canPublish) return;
    const clean = sanitizePlainText(rawName).trim().slice(0, 50);
    if (clean.length < 2) return;
    const existing = categoryOptions.find(
      (o) => o.value.trim().toLowerCase() === clean.toLowerCase()
    );
    if (existing) {
      setCategory(existing.value);
      setDirty(true);
      return;
    }
    const now = new Date().toISOString();
    const id = `cat_${activeOrg.id.slice(0, 16)}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 5)}`;
    try {
      await setDoc(doc(db, 'org_categories', id), {
        id,
        orgId: activeOrg.id,
        name: clean,
        normalized: clean.toLowerCase(),
        createdByUid: currentUid,
        createdAt: now,
        updatedAt: now,
      });
      setCategory(clean);
      setDirty(true);
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        category: err instanceof Error ? err.message : 'เพิ่มหมวดหมู่ไม่สำเร็จ',
      }));
    }
  };

  const handleSharePost = async (post: Post) => {
    const url = buildPostShareUrl(post.id);
    try {
      await shareOrCopyLink({ url, title: sanitizePlainText(post.title) });
      setSharedPostId(post.id);
      window.setTimeout(() => setSharedPostId((prev) => (prev === post.id ? null : prev)), 2500);
    } catch {
      // User cancelled native share sheet
    }
  };

  // Tag manager modal state
  const [tagRenameTarget, setTagRenameTarget] = useState<OrgTag | null>(null);
  const [tagRenameValue, setTagRenameValue] = useState('');
  const [tagActionMsg, setTagActionMsg] = useState<string | null>(null);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const orgPosts = useMemo(
    () =>
      posts
        .filter(
          (p) =>
            p.orgId === activeOrg.id &&
            canViewPostInCms(p, currentUid, orgRole, showTrash)
        )
        .filter((p) => (showTrash ? Boolean(p.deletedAt) : !p.deletedAt))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [posts, activeOrg.id, currentUid, orgRole, showTrash]
  );

  const activeDraftPost = useMemo(
    () => (editingPostId ? posts.find((p) => p.id === editingPostId) : undefined),
    [posts, editingPostId]
  );

  const openNewForm = () => {
    setEditingPostId(null);
    setIsCreating(true);
    setTitle('');
    setSubtitle('');
    setPublisherName(activeOrg.name);
    setCategory('ข่าวสาร');
    setAudienceLabel(AUDIENCE_LABELS[0]);
    setCoverImage('');
    setCoverCaption('');
    setBodyText('');
    setInlineImages([]);
    nextInlineSlotRef.current = 1;
    setReplacingInlineId(null);
    setShowLinkInserter(false);
    setLinkInsertUrl('');
    setLinkInsertLabel('');
    setLinkInsertError(null);
    setTags([]);
    setTagInput('');
    setFlowStage('draft');
    setReviewRequested(false);
    setLinkedEventId('');
    setFieldErrors({});
    setStatusMessage(null);
    setDirty(false);
  };

  const openEditForm = (post: Post) => {
    setIsCreating(false);
    setEditingPostId(post.id);
    setTitle(post.title);
    setSubtitle(post.subtitle || '');
    setPublisherName(post.publisherName || activeOrg.name);
    setCategory(post.category);
    setAudienceLabel(post.audienceLabel || AUDIENCE_LABELS[0]);
    setCoverImage(post.coverImage || '');
    setCoverCaption(post.coverCaption || '');
    const hydrated = postBlocksToEditorState(post.body || []);
    setBodyText(hydrated.bodyText);
    setInlineImages(hydrated.inlineImages);
    nextInlineSlotRef.current =
      hydrated.inlineImages.reduce((max, img) => Math.max(max, img.slot), 0) + 1;
    setReplacingInlineId(null);
    setShowLinkInserter(false);
    setLinkInsertUrl('');
    setLinkInsertLabel('');
    setLinkInsertError(null);
    setTags(post.tags || []);
    setTagInput('');
    setFlowStage(post.flowStage);
    setReviewRequested(Boolean(post.reviewRequested));
    setLinkedEventId(post.linkedEventId || '');
    setFieldErrors({});
    setStatusMessage(null);
    setDirty(false);
  };

  const closeFormImmediate = () => {
    setIsCreating(false);
    setEditingPostId(null);
    setDirty(false);
    setConfirmLeaveModal(false);
  };

  const requestCloseForm = () => {
    if (dirty) {
      setConfirmLeaveModal(true);
    } else {
      closeFormImmediate();
    }
  };

  // Warn browser tab unload when dirty (FR-POST-04)
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  // Save helper
  const persistPost = async (options: {
    nextFlowStage?: FlowStage;
    nextReviewRequested?: boolean;
    isAutoSave?: boolean;
  }) => {
    const targetStage = options.nextFlowStage ?? flowStage;
    const targetReview =
      options.nextReviewRequested !== undefined
        ? options.nextReviewRequested
        : targetStage !== 'draft'
        ? false
        : reviewRequested;

    const validation = validatePostInput({
      title,
      subtitle,
      publisherName,
      category,
      coverCaption,
      body,
      tags,
      requireBodyForPublish: targetStage !== 'draft',
    });

    if (!validation.valid) {
      if (!options.isAutoSave) {
        setFieldErrors(validation.errors as Record<string, string>);
      }
      return false;
    }

    if (!canPublish && targetStage !== 'draft') {
      setFieldErrors({ general: 'บทบาท member ไม่สามารถตั้งค่าเผยแพร่โดยตรงได้' });
      return false;
    }

    if (linkedEventId) {
      const targetEv = orgEvents.find((e) => e.id === linkedEventId);
      if (!targetEv || targetEv.orgId !== activeOrg.id) {
        setFieldErrors({ general: 'สามารถผูกได้เฉพาะอีเวนต์ในองค์กรเดียวกันเท่านั้น' });
        return false;
      }
    }

    setSaving(true);
    setFieldErrors({});
    try {
      const now = new Date().toISOString();
      const postId =
        editingPostId || `post_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const existing = activeDraftPost;
      const sanitizedBody = sanitizePostBlocks(body);

      // Legacy posts stored images as base64 inside Firestore. Migrate them to
      // Firebase Storage URLs on the next save so <img src> is a real URL.
      const migratedImageUrls = new Map<string, string>();
      const migratedBody: PostBlock[] = [];
      for (const block of sanitizedBody) {
        if (block.type === 'image' && isDataImageUrl(block.imageUrl)) {
          const url = await uploadMediaDataUrl({
            orgId: activeOrg.id,
            dataUrl: block.imageUrl as string,
          });
          migratedImageUrls.set(block.id, url);
          migratedBody.push({ ...block, imageUrl: url });
        } else {
          migratedBody.push(block);
        }
      }
      const migratedCoverImage = isDataImageUrl(coverImage)
        ? await uploadMediaDataUrl({ orgId: activeOrg.id, dataUrl: coverImage })
        : coverImage;
      const normTags = tags.map((t) => normalizeTagInput(t).normalized);
      const slug = existing?.slug || generatePostSlug(title, postId.slice(-6));
      const publishedAt =
        existing?.publishedAt || (targetStage !== 'draft' ? now : undefined);

      const postPayload: Post = {
        id: postId,
        orgId: activeOrg.id,
        authorUid: existing?.authorUid || currentUid,
        authorName: existing?.authorName || currentDisplayName,
        publisherName: sanitizePlainText(publisherName),
        title: sanitizePlainText(title),
        subtitle: sanitizePlainText(subtitle) || undefined,
        category,
        audienceLabel: audienceLabel || undefined,
        coverImage: migratedCoverImage || undefined,
        coverCaption: sanitizePlainText(coverCaption) || undefined,
        body: migratedBody,
        tags,
        normalizedTags: normTags,
        flowStage: targetStage,
        reviewRequested: targetStage === 'draft' ? targetReview : false,
        linkedEventId: linkedEventId || undefined,
        slug,
        updatedByUid: currentUid,
        updatedByName: currentDisplayName,
        publishedAt,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      await setDoc(doc(db, 'posts', postId), stripUndefined(postPayload as unknown as Record<string, unknown>));

      // Upsert any new tags into org_tags collection
      for (let i = 0; i < tags.length; i += 1) {
        const tagDisplay = tags[i];
        const norm = normTags[i];
        const existsTag = orgTags.find(
          (t) => t.orgId === activeOrg.id && t.normalized === norm
        );
        if (!existsTag) {
          const tagId = `tag_${activeOrg.id}_${norm.replace(/[^a-z0-9\u0E00-\u0E7F]/gi, '_').slice(0, 40)}_${Date.now().toString(36)}`;
          const newTag: OrgTag = {
            id: tagId,
            orgId: activeOrg.id,
            name: tagDisplay,
            normalized: norm,
            createdByUid: currentUid,
            createdAt: now,
            updatedAt: now,
          };
          await setDoc(doc(db, 'org_tags', tagId), stripUndefined(newTag as unknown as Record<string, unknown>)).catch((err) => {
            console.warn('[Posts] Failed to upsert org_tag:', err);
          });
        }
      }

      if (!editingPostId) {
        setEditingPostId(postId);
        setIsCreating(false);
      }
      setFlowStage(targetStage);
      setReviewRequested(targetStage === 'draft' ? targetReview : false);
      setDirty(false);
      if (migratedCoverImage !== coverImage) {
        setCoverImage(migratedCoverImage);
      }
      if (migratedImageUrls.size > 0) {
        setInlineImages((prev) =>
          prev.map((img) =>
            migratedImageUrls.has(img.id)
              ? { ...img, imageUrl: migratedImageUrls.get(img.id) as string }
              : img
          )
        );
      }
      setStatusMessage(
        options.isAutoSave
          ? `บันทึกร่างอัตโนมัติแล้ว (${formatDateTimeDDMMYYYY(now)})`
          : 'บันทึกโพสต์เรียบร้อยแล้ว'
      );
      if (!options.isAutoSave) {
        setSaveFlashAt(Date.now());
      }
      return true;
    } catch (err) {
      setFieldErrors({
        general: err instanceof Error ? err.message : 'ไม่สามารถบันทึกโพสต์ได้',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const persistPostRef = useRef(persistPost);
  persistPostRef.current = persistPost;

  // Auto-save draft every 30s if dirty and valid (FR-POST-04)
  useEffect(() => {
    if (!isCreating && !editingPostId) return;
    if (!dirty || flowStage !== 'draft' || reviewRequested) return;
    const timer = window.setInterval(() => {
      if (dirtyRef.current) {
        void persistPostRef.current({ nextFlowStage: 'draft', isAutoSave: true });
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isCreating, editingPostId, dirty, flowStage, reviewRequested]);

  // Auto-dismiss the save banner and the button-side "saved" flash so stale
  // success messages never linger while the user keeps editing.
  useEffect(() => {
    if (!statusMessage) return;
    const timer = window.setTimeout(() => setStatusMessage(null), 6000);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  useEffect(() => {
    if (saveFlashAt === null) return;
    const timer = window.setTimeout(() => setSaveFlashAt(null), 4000);
    return () => window.clearTimeout(timer);
  }, [saveFlashAt]);

  const handleCoverUpload = async (file: File | undefined) => {
    if (!file || coverUploading) return;
    setCoverUploading(true);
    setFieldErrors((prev) => ({ ...prev, coverImage: '' }));
    try {
      const url = await uploadMediaImage({ orgId: activeOrg.id, file, mode: 'cover' });
      if (typeof url !== 'string' || !url.startsWith('https://')) {
        throw new Error('ระบบอัปโหลดส่ง URL รูปภาพไม่ถูกต้อง');
      }
      setCoverImage(url);
      setDirty(true);
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        coverImage: err instanceof Error ? err.message : 'อัปโหลดรูปไม่สำเร็จ',
      }));
    } finally {
      setCoverUploading(false);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  };

  const handleRemoveCover = () => {
    setCoverImage('');
    setCoverCaption('');
    setFieldErrors((prev) => ({ ...prev, coverImage: '', coverCaption: '' }));
    if (coverInputRef.current) coverInputRef.current.value = '';
    setDirty(true);
  };

  /**
   * Inserts text at the current selection using a functional state update, so
   * async callers (e.g. after an image upload finishes) never overwrite text the
   * user typed while the upload was in flight.
   */
  const insertTextAtCursor = (
    snippet: string,
    selectRangeWithinSnippet?: { start: number; end: number }
  ) => {
    const el = bodyTextareaRef.current;
    const start = el ? el.selectionStart ?? 0 : 0;
    const end = el ? el.selectionEnd ?? 0 : 0;

    setBodyText((prev) => {
      const safeStart = Math.min(start, prev.length);
      const safeEnd = Math.min(Math.max(end, safeStart), prev.length);
      pendingSelectionRef.current = selectRangeWithinSnippet
        ? {
            start: safeStart + selectRangeWithinSnippet.start,
            end: safeStart + selectRangeWithinSnippet.end,
          }
        : {
            start: safeStart + snippet.length,
            end: safeStart + snippet.length,
          };
      return `${prev.slice(0, safeStart)}${snippet}${prev.slice(safeEnd)}`;
    });
    setDirty(true);

    window.requestAnimationFrame(() => {
      const sel = pendingSelectionRef.current;
      if (!bodyTextareaRef.current || !sel) return;
      pendingSelectionRef.current = null;
      bodyTextareaRef.current.focus();
      const max = bodyTextareaRef.current.value.length;
      bodyTextareaRef.current.setSelectionRange(
        Math.min(sel.start, max),
        Math.min(sel.end, max)
      );
    });
  };

  const applyHeadingCycle = () => {
    const el = bodyTextareaRef.current;
    const pos = el ? el.selectionStart ?? bodyText.length : bodyText.length;
    const lineStart = bodyText.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
    const nextNewline = bodyText.indexOf('\n', pos);
    const lineEnd = nextNewline === -1 ? bodyText.length : nextNewline;
    const currentLine = bodyText.slice(lineStart, lineEnd);

    let replacement = currentLine;
    if (/^###\s+/.test(currentLine)) {
      replacement = currentLine.replace(/^###\s+/, '');
    } else if (/^##\s+/.test(currentLine)) {
      replacement = currentLine.replace(/^##\s+/, '### ');
    } else {
      const stripped = currentLine.replace(/^(?:[•●▪‣]|[-*]|\d+[.)])\s+/, '');
      replacement = `## ${stripped || 'หัวข้อใหม่'}`;
    }

    const nextText = `${bodyText.slice(0, lineStart)}${replacement}${bodyText.slice(lineEnd)}`;
    setBodyText(nextText);
    setDirty(true);
    window.requestAnimationFrame(() => {
      if (!bodyTextareaRef.current) return;
      bodyTextareaRef.current.focus();
      const caret = lineStart + replacement.length;
      bodyTextareaRef.current.setSelectionRange(caret, caret);
    });
  };

  const applyListToggle = (mode: 'bullet' | 'numbered') => {
    const el = bodyTextareaRef.current;
    const selStart = el ? el.selectionStart ?? bodyText.length : bodyText.length;
    const selEnd = el ? el.selectionEnd ?? bodyText.length : bodyText.length;
    const blockStart = bodyText.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
    const nextNewline = bodyText.indexOf('\n', selEnd);
    const blockEnd = nextNewline === -1 ? bodyText.length : nextNewline;

    const selectedBlock = bodyText.slice(blockStart, blockEnd);
    const lines = selectedBlock ? selectedBlock.split('\n') : [''];

    const isAllBullet = lines.every((l) => /^(?:[•●▪‣]|[-*])\s+/.test(l));
    const isAllNumbered = lines.every((l) => /^\d+[.)]\s+/.test(l));

    const transformed = lines.map((line, idx) => {
      const cleaned = line.replace(/^(?:##\s+|###\s+|[•●▪‣]\s+|[-*]\s+|\d+[.)]\s+)/, '');
      if (mode === 'bullet') {
        return isAllBullet ? cleaned : `• ${cleaned || 'รายการ'}`;
      }
      return isAllNumbered ? cleaned : `${idx + 1}. ${cleaned || 'ขั้นตอน'}`;
    });

    const replacement = transformed.join('\n');
    const nextText = `${bodyText.slice(0, blockStart)}${replacement}${bodyText.slice(blockEnd)}`;
    setBodyText(nextText);
    setDirty(true);
    window.requestAnimationFrame(() => {
      if (!bodyTextareaRef.current) return;
      bodyTextareaRef.current.focus();
      const caret = blockStart + replacement.length;
      bodyTextareaRef.current.setSelectionRange(caret, caret);
    });
  };

  const applyBold = () => {
    const el = bodyTextareaRef.current;
    const start = el ? el.selectionStart ?? bodyText.length : bodyText.length;
    const end = el ? el.selectionEnd ?? bodyText.length : bodyText.length;
    const selected = bodyText.slice(start, end);

    if (selected) {
      if (selected.startsWith('**') && selected.endsWith('**') && selected.length > 4) {
        const unwrapped = selected.slice(2, -2);
        insertTextAtCursor(unwrapped, { start: 0, end: unwrapped.length });
      } else {
        const wrapped = `**${selected}**`;
        insertTextAtCursor(wrapped, { start: 2, end: 2 + selected.length });
      }
    } else {
      const placeholder = '**ข้อความสำคัญ**';
      insertTextAtCursor(placeholder, { start: 2, end: placeholder.length - 2 });
    }
  };

  const openLinkInserter = () => {
    const el = bodyTextareaRef.current;
    const start = el ? el.selectionStart ?? 0 : 0;
    const end = el ? el.selectionEnd ?? 0 : 0;
    const selected = bodyText.slice(start, end).trim();
    if (isSafeHttpUrl(selected)) {
      setLinkInsertUrl(selected);
      setLinkInsertLabel('');
    } else {
      setLinkInsertUrl('');
      setLinkInsertLabel(selected);
    }
    setLinkInsertError(null);
    setShowLinkInserter((v) => !v);
  };

  const confirmInsertLink = () => {
    const url = linkInsertUrl.trim();
    if (!isSafeHttpUrl(url)) {
      setLinkInsertError('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https:// เท่านั้น');
      return;
    }
    const label = sanitizePlainText(linkInsertLabel);
    const baseSnippet = label ? `[${label}](${url})` : url;
    const el = bodyTextareaRef.current;
    const start = el ? el.selectionStart ?? bodyText.length : bodyText.length;
    const end = el ? el.selectionEnd ?? bodyText.length : bodyText.length;
    const charBefore = start > 0 ? bodyText[start - 1] : '';
    const needsLeadingSpace = start === end && charBefore && !/\s/.test(charBefore);
    insertTextAtCursor(needsLeadingSpace ? ` ${baseSnippet}` : baseSnippet);
    setShowLinkInserter(false);
    setLinkInsertUrl('');
    setLinkInsertLabel('');
    setLinkInsertError(null);
  };

  const uploadInlineFile = async (file: File): Promise<string> => {
    const url = await uploadMediaImage({ orgId: activeOrg.id, file, mode: 'inline' });
    if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
      throw new Error('ระบบอัปโหลดส่ง URL รูปภาพไม่ถูกต้อง');
    }
    return url;
  };

  const handleUploadInlineImage = async (file: File | undefined) => {
    if (!file || inlineUploading) return;
    if (inlineImages.length >= MAX_INLINE_IMAGES) {
      setFieldErrors((prev) => ({
        ...prev,
        body: `แทรกรูปในเนื้อหาได้สูงสุด ${MAX_INLINE_IMAGES} รูป`,
      }));
      return;
    }
    // Reserve the slot synchronously, before awaiting the upload.
    const slot = nextInlineSlotRef.current;
    nextInlineSlotRef.current += 1;
    setInlineUploading(true);
    setFieldErrors((prev) => ({ ...prev, body: '' }));
    try {
      const url = await uploadInlineFile(file);
      const newImage: InlineImageAttachment = {
        slot,
        id: `img_${Date.now()}_${slot}`,
        imageUrl: url,
        altText: '',
        isDecorative: false,
      };
      setInlineImages((prev) => [...prev, newImage]);
      insertTextAtCursor(`\n\n[[รูปที่ ${slot}]]\n\n`);
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        body: err instanceof Error ? err.message : 'อัปโหลดรูปแทรกไม่สำเร็จ',
      }));
    } finally {
      setInlineUploading(false);
    }
  };

  // Image picked from the editor's Google Drive: the shared button already
  // copied it into system media, so this inserts it like a local upload.
  const handleDriveInlineImage = (url: string) => {
    if (inlineImages.length >= MAX_INLINE_IMAGES) {
      setFieldErrors((prev) => ({
        ...prev,
        body: `แทรกรูปในเนื้อหาได้สูงสุด ${MAX_INLINE_IMAGES} รูป`,
      }));
      return;
    }
    const slot = nextInlineSlotRef.current;
    nextInlineSlotRef.current += 1;
    setInlineImages((prev) => [
      ...prev,
      { slot, id: `img_${Date.now()}_${slot}`, imageUrl: url, altText: '', isDecorative: false },
    ]);
    insertTextAtCursor(`\n\n[[รูปที่ ${slot}]]\n\n`);
  };

  const handleDriveInlineDocument = (att: { name: string; url: string }) => {
    insertTextAtCursor(`\n\n[ไฟล์แนบ: ${att.name}](${att.url})\n\n`);
  };

  const handleReplaceInlineImage = async (id: string, file: File | undefined) => {
    if (!file || replacingInlineId) return;
    setReplacingInlineId(id);
    setFieldErrors((prev) => ({ ...prev, body: '' }));
    try {
      const url = await uploadInlineFile(file);
      // Same slot/id/marker: only the image behind it changes.
      setInlineImages((prev) =>
        prev.map((img) => (img.id === id ? { ...img, imageUrl: url } : img))
      );
      setDirty(true);
    } catch (err) {
      setFieldErrors((prev) => ({
        ...prev,
        body: err instanceof Error ? err.message : 'เปลี่ยนรูปไม่สำเร็จ',
      }));
    } finally {
      setReplacingInlineId(null);
    }
  };

  const handleRemoveInlineImage = (id: string, slot: number) => {
    setInlineImages((prev) => prev.filter((img) => img.id !== id));
    const tokenPattern = new RegExp(`\\n?\\[\\[รูปที่\\s+${slot}\\]\\]\\n?`, 'g');
    setBodyText((prev) => prev.replace(tokenPattern, '\n').replace(/\n{3,}/g, '\n\n').trim());
    setDirty(true);
  };

  const handleAddTag = (raw: string) => {
    const res = addTagToList(tags, raw);
    if (!res.ok) {
      setFieldErrors((prev) => ({ ...prev, tags: res.error || 'แท็กไม่ถูกต้อง' }));
      return;
    }
    setTags(res.tags);
    setTagInput('');
    setFieldErrors((prev) => ({ ...prev, tags: '' }));
    setDirty(true);
  };

  const handleSoftDelete = async (post: Post) => {
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'posts', post.id),
        stripUndefined({
          ...post,
          deletedAt: now,
          updatedByUid: currentUid,
          updatedByName: currentDisplayName,
          updatedAt: now,
        })
      );
      setDeleteConfirmPost(null);
      if (editingPostId === post.id) closeFormImmediate();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'ไม่สามารถลบโพสต์ได้');
    }
  };

  const handlePermanentDeletePost = async (post: Post) => {
    try {
      await deleteDoc(doc(db, 'posts', post.id));
      setStatusMessage(`ลบโพสต์ "${post.title}" ถาวรแล้ว`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'ไม่สามารถลบโพสต์ถาวรได้');
    }
  };

  const [permDeletePostTarget, setPermDeletePostTarget] = useState<Post | null>(null);
  const [showEmptyTrashConfirm, setShowEmptyTrashConfirm] = useState(false);

  const handleEmptyTrash = async () => {
    const trashed = posts.filter((p) => p.orgId === activeOrg.id && Boolean(p.deletedAt));
    try {
      for (const p of trashed) {
        await deleteDoc(doc(db, 'posts', p.id));
      }
      setShowEmptyTrashConfirm(false);
      setStatusMessage(`ล้างถังขยะแล้ว (ลบถาวร ${trashed.length} โพสต์)`);
    } catch (err) {
      setShowEmptyTrashConfirm(false);
      setStatusMessage(err instanceof Error ? err.message : 'ไม่สามารถล้างถังขยะได้');
    }
  };

  const handleRestorePost = async (post: Post) => {
    try {
      const now = new Date().toISOString();
      const { deletedAt: _omit, ...rest } = post;
      await setDoc(
        doc(db, 'posts', post.id),
        stripUndefined({
          ...rest,
          updatedByUid: currentUid,
          updatedByName: currentDisplayName,
          updatedAt: now,
        })
      );
      setStatusMessage(`กู้คืนโพสต์ "${post.title}" แล้ว`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'ไม่สามารถกู้คืนโพสต์ได้');
    }
  };

  const [newTagName, setNewTagName] = useState('');
  const [addingTag, setAddingTag] = useState(false);

  const handleAddOrgTag = async () => {
    if (!canManageTags) return;
    const norm = normalizeTagInput(newTagName);
    if (!norm.valid) {
      setTagActionMsg(norm.error || 'ชื่อแท็กไม่ถูกต้อง');
      return;
    }
    const exists = orgTags.find(
      (t) => t.orgId === activeOrg.id && t.normalized === norm.normalized
    );
    if (exists) {
      setTagActionMsg(`แท็ก #${norm.value} มีอยู่แล้ว`);
      return;
    }
    setAddingTag(true);
    try {
      const now = new Date().toISOString();
      const tagId = `tag_${activeOrg.id}_${norm.normalized.replace(/[^a-z0-9\u0E00-\u0E7F]/gi, '_').slice(0, 40)}_${Date.now().toString(36)}`;
      const newTag: OrgTag = {
        id: tagId,
        orgId: activeOrg.id,
        name: norm.value,
        normalized: norm.normalized,
        createdByUid: currentUid,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'org_tags', tagId), stripUndefined(newTag as unknown as Record<string, unknown>));
      setNewTagName('');
      setTagActionMsg(`เพิ่มแท็ก #${norm.value} แล้ว`);
    } catch (err) {
      setTagActionMsg(err instanceof Error ? err.message : 'ไม่สามารถเพิ่มแท็กได้');
    } finally {
      setAddingTag(false);
    }
  };

  const handleRenameOrgTag = async () => {
    if (!tagRenameTarget || !canManageTags) return;
    const norm = normalizeTagInput(tagRenameValue);
    if (!norm.valid) {
      setTagActionMsg(norm.error || 'ชื่อแท็กไม่ถูกต้อง');
      return;
    }
    try {
      const batch = writeBatch(db);
      const now = new Date().toISOString();
      const oldNorm = tagRenameTarget.normalized;

      // Check if merging into an existing tag in the same org
      const mergeTarget = orgTags.find(
        (t) =>
          t.orgId === activeOrg.id &&
          t.id !== tagRenameTarget.id &&
          t.normalized === norm.normalized
      );

      if (mergeTarget) {
        batch.delete(doc(db, 'org_tags', tagRenameTarget.id));
      } else {
        batch.set(
          doc(db, 'org_tags', tagRenameTarget.id),
          stripUndefined({
            ...tagRenameTarget,
            name: norm.value,
            normalized: norm.normalized,
            updatedAt: now,
          })
        );
      }

      // Cascade update all posts in activeOrg using this tag (FR-POST-06)
      const affectedPosts = posts.filter(
        (p) => p.orgId === activeOrg.id && p.normalizedTags?.includes(oldNorm)
      );
      for (const p of affectedPosts) {
        const replaced = p.tags.map((t) =>
          normalizeTagInput(t).normalized === oldNorm ? norm.value : t
        );
        const deduped: string[] = [];
        const seen = new Set<string>();
        for (const t of replaced) {
          const tn = normalizeTagInput(t).normalized;
          if (!seen.has(tn)) {
            seen.add(tn);
            deduped.push(t);
          }
        }
        batch.set(
          doc(db, 'posts', p.id),
          stripUndefined({
            ...p,
            tags: deduped,
            normalizedTags: deduped.map((t) => normalizeTagInput(t).normalized),
            updatedAt: now,
          })
        );
      }

      await batch.commit();
      setTagActionMsg(
        mergeTarget
          ? `รวมแท็ก "${tagRenameTarget.name}" เข้ากับ "${mergeTarget.name}" แล้ว`
          : `เปลี่ยนชื่อแท็กเป็น "${norm.value}" และอัปเดต ${affectedPosts.length} โพสต์แล้ว`
      );
      setTagRenameTarget(null);
      setTagRenameValue('');
    } catch (err) {
      setTagActionMsg(err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนชื่อแท็กได้');
    }
  };

  const handleDeleteUnusedTag = async (tag: OrgTag) => {
    const inUse = posts.some(
      (p) => !p.deletedAt && p.orgId === activeOrg.id && p.normalizedTags?.includes(tag.normalized)
    );
    if (inUse) {
      setTagActionMsg(`ไม่สามารถลบแท็ก "${tag.name}" ได้ เนื่องจากยังมีโพสต์ใช้งานอยู่`);
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'org_tags', tag.id));
      await batch.commit();
      setTagActionMsg(`ลบแท็ก "${tag.name}" แล้ว`);
    } catch (err) {
      setTagActionMsg(err instanceof Error ? err.message : 'ไม่สามารถลบแท็กได้');
    }
  };

  // Post Form + Live Preview View
  if (isCreating || editingPostId) {
    const isLockedForMember =
      !canPublish && activeDraftPost && !canEditPost(activeDraftPost, currentUid, orgRole);
    const allowedStages = getAllowedFlowStagesForRole(orgRole);

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestCloseForm}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              ย้อนกลับ
            </button>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {editingPostId ? 'แก้ไขบทความ / โพสต์' : 'สร้างโพสต์ใหม่'}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowMobilePreview((v) => !v)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 md:hidden dark:border-slate-700 dark:text-slate-300"
          >
            <Eye className="h-4 w-4" />
            {showMobilePreview ? 'กลับหน้าแก้ไข' : 'ดูตัวอย่าง'}
          </button>
        </div>

        {statusMessage && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {statusMessage}
          </div>
        )}
        {fieldErrors.general && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
            {fieldErrors.general}
          </div>
        )}
        {isLockedForMember && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
            ร่างนี้ส่งคำขอเผยแพร่แล้ว ไม่สามารถแก้ไขได้จนกว่า editor จะส่งกลับหรือเผยแพร่
          </div>
        )}

        {/* 2-Column Tablet/Desktop: Form left + Live Preview right (FR-POST-01) */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className={`space-y-4 ${showMobilePreview ? 'hidden md:block' : 'block'}`}>
            {/* Locked Author & Editable Publisher */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  ผู้โพส (ล็อกตามผู้ล็อกอิน)
                </label>
                <input
                  type="text"
                  value={activeDraftPost?.authorName || currentDisplayName}
                  readOnly
                  disabled
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  สำนักสื่อ / ผู้เผยแพร่ *
                </label>
                <input
                  type="text"
                  value={publisherName}
                  disabled={Boolean(isLockedForMember)}
                  onChange={(e) => {
                    setPublisherName(e.target.value);
                    setDirty(true);
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                {fieldErrors.publisherName && (
                  <p className="mt-1 text-xs text-rose-600">{fieldErrors.publisherName}</p>
                )}
              </div>
            </div>

            {/* Title & Subtitle */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                หัวข้อหลัก (5–140 ตัวอักษร) *
              </label>
              <input
                type="text"
                value={title}
                disabled={Boolean(isLockedForMember)}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setDirty(true);
                }}
                placeholder="เช่น เปิดรับอาสาสำรวจพื้นที่สีเขียวกลางเมือง..."
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {fieldErrors.title && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors.title}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                หัวข้อรอง (ไม่เกิน 220 ตัวอักษร)
              </label>
              <textarea
                rows={2}
                value={subtitle}
                disabled={Boolean(isLockedForMember)}
                onChange={(e) => {
                  setSubtitle(e.target.value);
                  setDirty(true);
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              {fieldErrors.subtitle && (
                <p className="mt-1 text-xs text-rose-600">{fieldErrors.subtitle}</p>
              )}
            </div>

            {/* Category & Audience Label */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  หมวดหมู่ *
                </label>
                <SearchableSelect
                  ariaLabel="หมวดหมู่"
                  value={category}
                  options={categoryOptions}
                  disabled={Boolean(isLockedForMember)}
                  onChange={(next) => {
                    setCategory(next);
                    setDirty(true);
                  }}
                  placeholder="-- เลือกหมวดหมู่ --"
                  searchPlaceholder="ค้นหาหมวดหมู่..."
                  allowCreate={canPublish}
                  createLabel={(q) => `เพิ่มหมวดหมู่ "${q}"`}
                  onCreate={(q) => void handleCreateCategory(q)}
                />
                {fieldErrors.category && (
                  <p className="mt-1 text-xs text-rose-600">{fieldErrors.category}</p>
                )}
                {!canPublish && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    เพิ่มหมวดหมู่ใหม่ได้ตั้งแต่ระดับ editor ขึ้นไป
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  ป้ายกลุ่มเป้าหมาย (แสดงผลเท่านั้น)
                </label>
                <select
                  value={audienceLabel}
                  disabled={Boolean(isLockedForMember)}
                  onChange={(e) => {
                    setAudienceLabel(e.target.value);
                    setDirty(true);
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  {AUDIENCE_LABELS.map((lbl) => (
                    <option key={lbl} value={lbl}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Cover Image */}
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  รูปหน้าปก 16:9 (jpg/png/webp ไม่เกิน 5 MB)
                </span>
                <div className="flex items-center gap-2">
                  <label className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ${coverUploading || isLockedForMember ? 'cursor-not-allowed bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500' : 'cursor-pointer bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200'}`}>
                    <ImagePlus className="h-4 w-4" />
                    {coverUploading ? 'กำลังอัปโหลด…' : 'เลือกรูปหน้าปก'}
                    <input
                      ref={coverInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={Boolean(isLockedForMember) || coverUploading}
                      onChange={(e) => void handleCoverUpload(e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                  <DriveAttachButton
                    uid={currentUid}
                    isOrgMember={orgRole !== 'web_member'}
                    orgId={activeOrg.id}
                    kind="image"
                    label="รูปหน้าปกจาก Google Drive"
                    disabled={Boolean(isLockedForMember) || coverUploading}
                    onSelectImage={(url) => {
                      setCoverImage(url);
                      setDirty(true);
                      setFieldErrors((prev) => ({ ...prev, coverImage: '' }));
                    }}
                  />
                  {coverImage && (
                    <button
                      type="button"
                      onClick={handleRemoveCover}
                      disabled={Boolean(isLockedForMember)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-900/60 dark:bg-slate-950 dark:text-rose-300 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="h-4 w-4" />
                      เอารูปออก
                    </button>
                  )}
                </div>
              </div>
              {fieldErrors.coverImage && (
                <p className="mt-1.5 text-xs text-rose-600">{fieldErrors.coverImage}</p>
              )}
              {coverImage && (
                <div className="mt-2 space-y-2">
                  <img
                    src={coverImage}
                    alt="Cover preview"
                    className="aspect-video w-full rounded-lg object-cover"
                  />
                  <input
                    type="text"
                    value={coverCaption}
                    disabled={Boolean(isLockedForMember)}
                    onChange={(e) => {
                      setCoverCaption(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="คำบรรยายภาพหน้าปก (ไม่เกิน 150 ตัวอักษร)"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  {fieldErrors.coverCaption && (
                    <p className="text-xs text-rose-600">{fieldErrors.coverCaption}</p>
                  )}
                </div>
              )}
            </div>

            {/* Smart Facebook-Style Mobile-First Content Editor */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  เนื้อหาบทความ
                </span>
                <span className="text-xs text-slate-400">
                  {totalBodyChars.toLocaleString()}/{MAX_POST_BODY_CHARS.toLocaleString()} ตัวอักษร · รูป {inlineImages.length}/{MAX_INLINE_IMAGES}
                </span>
              </div>

              {/* Mobile-First 1-Tap Formatting Toolbar */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-950">
                <button
                  type="button"
                  disabled={Boolean(isLockedForMember)}
                  onClick={applyHeadingCycle}
                  title="สลับหัวข้อใหญ่ / หัวข้อย่อย / ข้อความปกติ"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Heading2 className="h-4 w-4" />
                  หัวข้อ
                </button>
                <button
                  type="button"
                  disabled={Boolean(isLockedForMember)}
                  onClick={applyBold}
                  title="ทำตัวหนา"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Bold className="h-4 w-4" />
                  ตัวหนา
                </button>
                <button
                  type="button"
                  disabled={Boolean(isLockedForMember)}
                  onClick={() => applyListToggle('bullet')}
                  title="ทำรายการจุด"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <List className="h-4 w-4" />
                  รายการ
                </button>
                <button
                  type="button"
                  disabled={Boolean(isLockedForMember)}
                  onClick={() => applyListToggle('numbered')}
                  title="ทำรายการเลขลำดับ"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <ListOrdered className="h-4 w-4" />
                  1. 2.
                </button>
                <button
                  type="button"
                  disabled={Boolean(isLockedForMember)}
                  onClick={openLinkInserter}
                  title="แทรกลิงก์"
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium disabled:opacity-40 ${
                    showLinkInserter
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  <Link2 className="h-4 w-4" />
                  ใส่ลิงก์
                </button>
                <label
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 ${
                    isLockedForMember || inlineUploading ? 'pointer-events-none opacity-40' : 'cursor-pointer'
                  }`}
                >
                  <ImagePlus className="h-4 w-4" />
                  {inlineUploading ? 'กำลังอัปโหลด…' : 'แทรกรูป'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={Boolean(isLockedForMember) || inlineUploading}
                    onChange={(e) => {
                      void handleUploadInlineImage(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                <DriveAttachButton
                  uid={currentUid}
                  isOrgMember={orgRole !== 'web_member'}
                  orgId={activeOrg.id}
                  kind="any"
                  label="รูปหรือไฟล์จาก Drive"
                  disabled={Boolean(isLockedForMember) || inlineUploading}
                  onSelectImage={(url) => handleDriveInlineImage(url)}
                  onSelectAttachment={(att) => handleDriveInlineDocument(att)}
                />
              </div>

              {/* Inline Link Drawer (mobile-friendly, no markdown typing needed) */}
              {showLinkInserter && !isLockedForMember && (
                <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3 dark:border-blue-900/50 dark:bg-blue-950/30">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="url"
                      value={linkInsertUrl}
                      onChange={(e) => {
                        setLinkInsertUrl(e.target.value);
                        setLinkInsertError(null);
                      }}
                      placeholder="วางลิงก์ https://..."
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-900"
                    />
                    <input
                      type="text"
                      value={linkInsertLabel}
                      onChange={(e) => setLinkInsertLabel(e.target.value)}
                      placeholder="ข้อความที่แสดง (ไม่บังคับ)"
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  {linkInsertError && <p className="text-xs text-rose-600">{linkInsertError}</p>}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowLinkInserter(false)}
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      onClick={confirmInsertLink}
                      className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      แทรกลิงก์
                    </button>
                  </div>
                </div>
              )}

              {/* Single Facebook-Style Textarea */}
              <textarea
                ref={bodyTextareaRef}
                rows={11}
                disabled={Boolean(isLockedForMember)}
                value={bodyText}
                onChange={(e) => {
                  setBodyText(e.target.value);
                  setDirty(true);
                }}
                placeholder={
                  'พิมพ์หรือวางข้อความบทความได้เลยเหมือนโพสต์ Facebook...\n\n• กด Enter 2 ครั้ง เพื่อขึ้นย่อหน้าใหม่\n• วางลิงก์ https://... ระบบแปลงเป็นลิงก์กดได้อัตโนมัติ\n• แตะปุ่มด้านบนเพื่อใส่หัวข้อ ตัวหนา รายการ หรือแทรกรูป'
                }
                aria-label="เนื้อหาบทความ"
                className="min-h-[260px] w-full rounded-lg border border-slate-300 bg-white p-3.5 text-base leading-7 text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <p className="text-xs text-slate-500">
                พิมพ์ลื่นแบบโพสต์ Facebook · กด Enter 2 ครั้งเพื่อเว้นย่อหน้า · ก๊อปข้อความจาก LINE/Notes มาวางได้ทันที
              </p>

              {/* Inline Image Attachment Cards */}
              {inlineImages.length > 0 && (
                <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    รูปแทรกในบทความ ({inlineImages.length}/{MAX_INLINE_IMAGES})
                  </p>
                  {inlineImages.map((img) => {
                    const isPlaced = new RegExp(`\\[\\[รูปที่\\s+${img.slot}\\]\\]`).test(bodyText);
                    return (
                      <div
                        key={img.id}
                        className="flex flex-col gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 sm:flex-row dark:border-slate-800 dark:bg-slate-950/60"
                      >
                        <div className="relative h-24 w-full shrink-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 sm:w-28">
                          {img.imageUrl ? (
                            <img
                              src={img.imageUrl}
                              alt={img.altText || `รูปที่ ${img.slot}`}
                              className="h-full w-full object-contain"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                                const fallback = e.currentTarget.nextElementSibling;
                                if (fallback instanceof HTMLElement) fallback.style.display = 'flex';
                              }}
                            />
                          ) : null}
                          <div
                            className={`${img.imageUrl ? 'hidden' : 'flex'} absolute inset-0 items-center justify-center border border-dashed border-slate-300 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400`}
                          >
                            ไม่มีรูป
                          </div>
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="rounded bg-slate-200 px-2 py-0.5 font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                                รูปที่ {img.slot}
                              </span>
                              {isPlaced ? (
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  วางในข้อความแล้ว
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(isLockedForMember)}
                                  onClick={() => insertTextAtCursor(`\n\n[[รูปที่ ${img.slot}]]\n\n`)}
                                  className="font-medium text-blue-600 underline"
                                >
                                  + แทรกกลับเข้าข้อความ
                                </button>
                              )}
                            </div>
                            {!isLockedForMember && (
                              <div className="flex items-center gap-1">
                                <label
                                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 ${replacingInlineId ? 'pointer-events-none opacity-40' : ''}`}
                                >
                                  <ImagePlus className="h-3.5 w-3.5" />
                                  {replacingInlineId === img.id ? 'กำลังเปลี่ยน…' : 'เปลี่ยนรูป'}
                                  <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    disabled={Boolean(replacingInlineId)}
                                    onChange={(e) => {
                                      void handleReplaceInlineImage(img.id, e.target.files?.[0]);
                                      e.target.value = '';
                                    }}
                                    className="hidden"
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveInlineImage(img.id, img.slot)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded px-2 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  ลบรูป
                                </button>
                              </div>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-slate-400" title={img.imageUrl || ''}>
                            {img.imageUrl
                              ? (img.imageUrl.startsWith('data:')
                                  ? `data:image (base64) · ${img.imageUrl.length.toLocaleString()} chars`
                                  : img.imageUrl)
                              : 'ยังไม่มี URL รูปภาพ'}
                          </p>
                          <input
                            type="text"
                            disabled={Boolean(isLockedForMember) || img.isDecorative}
                            value={img.altText}
                            onChange={(e) => {
                              const val = e.target.value;
                              setInlineImages((prev) =>
                                prev.map((item) =>
                                  item.id === img.id ? { ...item, altText: val } : item
                                )
                              );
                              setDirty(true);
                            }}
                            placeholder="คำอธิบายภาพ (alt text ไม่เกิน 125 ตัวอักษร) *"
                            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-900"
                          />
                          <label className="flex min-h-[36px] items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                            <input
                              type="checkbox"
                              checked={img.isDecorative}
                              disabled={Boolean(isLockedForMember)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setInlineImages((prev) =>
                                  prev.map((item) =>
                                    item.id === img.id
                                      ? { ...item, isDecorative: checked }
                                      : item
                                  )
                                );
                                setDirty(true);
                              }}
                            />
                            ภาพนี้เป็นภาพตกแต่ง (ไม่ต้องมีคำอธิบายภาพ)
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {fieldErrors.body && <p className="text-xs text-rose-600">{fieldErrors.body}</p>}
            </div>

            {/* Tags (FR-POST-05) */}
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                แท็ก ({tags.length}/{MAX_POST_TAGS})
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={tagInput}
                  disabled={Boolean(isLockedForMember)}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag(tagInput);
                    }
                  }}
                  placeholder="พิมพ์แท็ก 2–30 ตัวอักษร แล้วกดเพิ่ม"
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  disabled={Boolean(isLockedForMember)}
                  onClick={() => handleAddTag(tagInput)}
                  className="min-h-[44px] rounded-lg bg-slate-800 px-4 text-sm font-medium text-white hover:bg-slate-900 dark:bg-slate-700"
                >
                  เพิ่มแท็ก
                </button>
              </div>
              {fieldErrors.tags && <p className="mt-1 text-xs text-rose-600">{fieldErrors.tags}</p>}
              {tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <span
                      key={t}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                    >
                      #{t}
                      {!isLockedForMember && (
                        <button
                          type="button"
                          onClick={() => {
                            setTags((prev) => prev.filter((x) => x !== t));
                            setDirty(true);
                          }}
                          className="ml-1 text-blue-600 hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              {orgTags.length > 0 && !isLockedForMember && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <span>เลือกด่วน:</span>
                  {orgTags.slice(0, 8).map((ot) => (
                    <button
                      key={ot.id}
                      type="button"
                      onClick={() => handleAddTag(ot.name)}
                      className="min-h-[36px] rounded border border-slate-200 px-2 py-1 hover:border-blue-500 dark:border-slate-700"
                    >
                      +{ot.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Linked Same-Org Event (FR-POST-13) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                ผูกอีเวนต์ในองค์กรเดียวกัน (ไม่บังคับ)
              </label>
              <SearchableSelect
                ariaLabel="ผูกอีเวนต์ในองค์กรเดียวกัน"
                value={linkedEventId}
                options={linkedEventOptions}
                disabled={Boolean(isLockedForMember)}
                onChange={(next) => {
                  setLinkedEventId(next);
                  setDirty(true);
                }}
                placeholder="-- ไม่ผูกอีเวนต์ --"
                emptyOptionLabel="-- ไม่ผูกอีเวนต์ --"
                searchPlaceholder="ค้นหาอีเวนต์ในองค์กร..."
              />
            </div>

            {/* Flow Stage Selector (FR-POST-01: >=44x44 touch buttons) */}
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Flow Stage การมองเห็นและเผยแพร่
              </span>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {allowedStages.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    disabled={Boolean(isLockedForMember)}
                    onClick={() => {
                      setFlowStage(stage);
                      setDirty(true);
                    }}
                    className={`min-h-[44px] rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                      flowStage === stage
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {FLOW_STAGE_LABEL[stage]}
                  </button>
                ))}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              {!isLockedForMember && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persistPost({})}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {saving
                    ? 'กำลังบันทึก...'
                    : flowStage === 'draft'
                    ? 'บันทึกร่าง'
                    : 'บันทึกและอัปเดตสถานะ'}
                </button>
              )}

              {saveFlashAt !== null && (
                <span
                  key={saveFlashAt}
                  role="status"
                  aria-live="polite"
                  className="animate-save-pop inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                >
                  <Check className="h-3.5 w-3.5" />
                  บันทึกแล้ว
                </span>
              )}

              {!canPublish && flowStage === 'draft' && !reviewRequested && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persistPost({ nextFlowStage: 'draft', nextReviewRequested: true })}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  ขอเผยแพร่ (ส่งให้ editor)
                </button>
              )}

              {canPublish && activeDraftPost?.reviewRequested && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persistPost({ nextFlowStage: 'draft', nextReviewRequested: false })}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100"
                >
                  ส่งกลับแก้ไข (ล้างคำขอ)
                </button>
              )}
            </div>

            {/* Mobile sticky save bar: the post form is long on a phone, so
                the save action follows the reader instead of living only at
                the bottom of the form. */}
            <div
              aria-hidden="true"
              className="fixed inset-x-0 bottom-14 z-40 border-t border-slate-200 bg-white/95 p-3 backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-900/95"
            >
              {/* aria-hidden: visual shortcut only; the form's own save button
                  stays the single accessible control. */}
              <div className="flex flex-wrap items-center gap-2">
                {!isLockedForMember && (
                  <button
                    type="button"
                    tabIndex={-1}
                    disabled={saving}
                    onClick={() => void persistPost({})}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {saving
                      ? 'กำลังบันทึก...'
                      : flowStage === 'draft'
                      ? 'บันทึกร่าง'
                      : 'บันทึกและอัปเดตสถานะ'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Real-time Live Preview (FR-POST-08) */}
          <div
            className={`rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${
              showMobilePreview ? 'block' : 'hidden md:block'
            }`}
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              ตัวอย่างการแสดงผลจริง (Live Preview)
            </p>
            <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-blue-600">{category}</span>
              <span>·</span>
              <span>{audienceLabel}</span>
              <span>·</span>
              <span>{FLOW_STAGE_LABEL[flowStage]}</span>
            </div>
            <h3 className="mt-2 text-xl font-bold text-slate-900 dark:text-slate-100">
              {title ? sanitizePlainText(title) : 'หัวข้อหลักบทความจะแสดงที่นี่'}
            </h3>
            {subtitle && (
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                {sanitizePlainText(subtitle)}
              </p>
            )}
            <p className="mt-2 text-xs text-slate-500">
              {activeDraftPost?.authorName || currentDisplayName} · {sanitizePlainText(publisherName)}
            </p>
            {coverImage && (
              <figure className="mt-3 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                <img src={coverImage} alt="" className="aspect-video w-full object-cover" />
                {coverCaption && (
                  <figcaption className="px-3 py-1.5 text-xs text-slate-500">
                    {sanitizePlainText(coverCaption)}
                  </figcaption>
                )}
              </figure>
            )}
            <div className="mt-4">
              {body.length === 0 ? (
                <p className="text-sm italic text-slate-400">เนื้อหาบทความจะแสดงตัวอย่างที่นี่...</p>
              ) : (
                <PostBodyRenderer blocks={sanitizePostBlocks(body)} />
              )}
            </div>
            {tags.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                {tags.map((t) => (
                  <span key={t} className="text-xs text-slate-500">
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Confirm Unsaved Leave Modal */}
        {confirmLeaveModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                มีการแก้ไขที่ยังไม่บันทึก
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                หากออกจากหน้านี้ การแก้ไขล่าสุดอาจสูญหาย ต้องการออกหรือไม่?
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmLeaveModal(false)}
                  className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium"
                >
                  แก้ไขต่อ
                </button>
                <button
                  type="button"
                  onClick={closeFormImmediate}
                  className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white"
                >
                  ออกโดยไม่บันทึก
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Posts List View inside CMS (/hub)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            จัดการบทความและข่าวสารองค์กร (Content Posts)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            องค์กร: {activeOrg.name} · สิทธิ์ของคุณ: {orgRole}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageTags && (
            <button
              type="button"
              onClick={() => {
                setShowTagManager((v) => !v);
                setTagActionMsg(null);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              <Tag className="h-4 w-4" />
              จัดการแท็กองค์กร
            </button>
          )}
          {canPublish && (
            <button
              type="button"
              onClick={() => setShowTrash((v) => !v)}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium ${
                showTrash
                  ? 'border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                  : 'border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <Trash2 className="h-4 w-4" />
              {showTrash ? 'กลับรายการปกติ' : 'ถังขยะ (กู้คืน 30 วัน)'}
            </button>
          )}
          {showTrash && canPublish && (
            <button
              type="button"
              onClick={() => setShowEmptyTrashConfirm(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              ล้างถังขยะ (ลบถาวรทั้งหมด)
            </button>
          )}
          <button
            type="button"
            onClick={openNewForm}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            เขียนโพสต์ใหม่
          </button>
        </div>
      </div>

      {/* Org Tag Management Panel (lead / admin only, FR-POST-06) */}
      {showTagManager && canManageTags && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            จัดการแท็กขององค์กร (เปลี่ยนชื่อ / รวมแท็ก / ลบแท็กที่ไม่ใช้)
          </h3>
          {tagActionMsg && (
            <p className="mt-2 text-xs font-medium text-blue-600 dark:text-blue-400">{tagActionMsg}</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="เพิ่มแท็กใหม่ เช่น สิ่งแวดล้อม"
              aria-label="ชื่อแท็กใหม่"
              className="min-h-[44px] w-full max-w-xs rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="button"
              disabled={addingTag || newTagName.trim().length === 0}
              onClick={() => void handleAddOrgTag()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              เพิ่มแท็ก
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {orgTags.map((ot) => (
              <div
                key={ot.id}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700"
              >
                <span className="font-medium">#{ot.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setTagRenameTarget(ot);
                    setTagRenameValue(ot.name);
                  }}
                  className="text-blue-600 hover:underline"
                >
                  เปลี่ยนชื่อ/รวม
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteUnusedTag(ot)}
                  className="text-rose-600 hover:underline"
                >
                  ลบ
                </button>
              </div>
            ))}
          </div>
          {tagRenameTarget && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <input
                type="text"
                value={tagRenameValue}
                onChange={(e) => setTagRenameValue(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => void handleRenameOrgTag()}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white"
              >
                <Check className="h-4 w-4" />
                บันทึกการเปลี่ยนชื่อ
              </button>
              <button
                type="button"
                onClick={() => setTagRenameTarget(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
              >
                ยกเลิก
              </button>
            </div>
          )}
        </div>
      )}

      {/* Posts Table/Cards */}
      {orgPosts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
          {showTrash ? 'ไม่มีโพสต์ที่ถูกลบในถังขยะ' : 'ยังไม่มีโพสต์ในองค์กรนี้ กด "เขียนโพสต์ใหม่" เพื่อเริ่มต้น'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {orgPosts.map((post) => {
            const editable = canEditPost(post, currentUid, orgRole);
            const deletable = canSoftDeletePost(post, currentUid, orgRole);
            return (
              <div
                key={post.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      {FLOW_STAGE_LABEL[post.flowStage]}
                    </span>
                    {post.reviewRequested && post.flowStage === 'draft' && (
                      <>
                        <span>·</span>
                        <span className="font-semibold text-amber-600">รอ editor ตรวจสอบ</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{post.category}</span>
                    <span>·</span>
                    <span>แก้ไขล่าสุด {formatDateTimeDDMMYYYY(post.updatedAt)}</span>
                  </div>
                  <h3 className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                    {sanitizePlainText(post.title)}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    โดย {sanitizePlainText(post.authorName)} · {sanitizePlainText(post.publisherName)}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {post.deletedAt ? (
                    canPublish && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRestorePost(post)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          กู้คืนโพสต์
                        </button>
                        <button
                          type="button"
                          onClick={() => setPermDeletePostTarget(post)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          ลบถาวร
                        </button>
                      </>
                    )
                  ) : (
                    <>
                      {(post.flowStage === 'public' || post.flowStage === 'members_portal') && (
                        <button
                          type="button"
                          onClick={() => void handleSharePost(post)}
                          aria-label={`แชร์ลิงก์ข่าว: ${sanitizePlainText(post.title)}`}
                          title={sharedPostId === post.id ? 'คัดลอกลิงก์แล้ว' : 'แชร์ลิงก์'}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-200"
                        >
                          {sharedPostId === post.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              <span className="sr-only">คัดลอกแล้ว</span>
                            </>
                          ) : (
                            <>
                              <Share2 className="h-3.5 w-3.5" />
                              <span className="sr-only">แชร์ลิงก์</span>
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditForm(post)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {editable ? 'แก้ไข' : 'เปิดดู'}
                      </button>
                      {deletable && (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmPost(post)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:hover:bg-rose-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          ลบ
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Soft Delete Confirmation Modal */}
      {deleteConfirmPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              ยืนยันการลบโพสต์
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              โพสต์ "{sanitizePlainText(deleteConfirmPost.title)}" จะถูกย้ายไปถังขยะและกู้คืนได้ภายใน 30 วัน
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmPost(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void handleSoftDelete(deleteConfirmPost)}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white"
              >
                ยืนยันลบ
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Permanent Delete Post Confirmation */}
      {permDeletePostTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-rose-700">ลบโพสต์ถาวร?</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              โพสต์ &quot;{sanitizePlainText(permDeletePostTarget.title)}&quot; จะถูกลบถาวร
              และไม่สามารถกู้คืนได้
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPermDeletePostTarget(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = permDeletePostTarget;
                  setPermDeletePostTarget(null);
                  void handlePermanentDeletePost(target);
                }}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white"
              >
                ลบถาวร
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Empty Trash Confirmation */}
      {showEmptyTrashConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-rose-700">ล้างถังขยะ?</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              โพสต์ที่ถูกลบทั้งหมดในองค์กรนี้จะถูกลบถาวรและไม่สามารถกู้คืนได้
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEmptyTrashConfirm(false)}
                className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void handleEmptyTrash()}
                className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white"
              >
                ลบถาวรทั้งหมด
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
