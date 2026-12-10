import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronRight,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Share2,
  Tag,
  Ticket,
  X,
} from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import type { CivicEvent, OrgRoleType, Post } from '../types';
import { formatThaiShortDate, formatThaiShortDateRange, formatThaiShortDateTime } from '../lib/dateFormat';
import { canViewEvent, buildEventSearchText, formatSeatSummary, getEventFee, getEventPhase, getRegisterCtaLabel, PDPA_CONSENT_VERSION } from '../lib/eventUtils';
import {
  POST_CATEGORIES,
  buildPostSearchText,
  canViewPostByUrl,
  canViewPostOnNewsWeb,
  normalizeTagInput,
} from '../lib/postUtils';
import { isSafeImageUrl, sanitizePlainText } from '../lib/sanitize';
import { responsiveImageProps } from '../lib/responsiveImage';
import { buildPostShareUrl, buildEventShareUrl, shareOrCopyLink } from '../lib/shareUtils';
import { db, stripUndefined } from '../lib/firebase';
import { calendarOutcomeNote, friendlyRegistrationError, registerForEvent } from '../lib/eventRegistration';
import { PostBodyRenderer } from './PostBodyRenderer';

const PAGE_SIZE = 12;

// Events surface in the feed under the built-in "กิจกรรม" category (FR-POST categories).
const EVENT_FEED_CATEGORY = 'กิจกรรม';

// One entry of the merged news feed: a regular post or an event card.
type NewsFeedItem =
  | { kind: 'post'; key: string; dateKey: string; post: Post }
  | { kind: 'event'; key: string; dateKey: string; event: CivicEvent };

interface NewsWebProps {
  posts: Post[];
  events: CivicEvent[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  currentUid: string | null;
  currentDisplayName?: string;
  orgRoleMap: Record<string, OrgRoleType>;
  activeSlug: string | null;
  initialCategory?: string;
  initialTag?: string;
  initialQuery?: string;
  onNavigateNewsFeed: (filters?: { cat?: string; tag?: string; q?: string }) => void;
  onNavigateArticle: (slug: string) => void;
  onNavigateEvents: (eventId?: string) => void;
  onRequireLogin: (returnPath: string) => void;
}

export const NewsWeb: React.FC<NewsWebProps> = ({
  posts,
  events,
  loading,
  error,
  onRetry,
  currentUid,
  currentDisplayName = '',
  orgRoleMap,
  activeSlug,
  initialCategory = '',
  initialTag = '',
  initialQuery = '',
  onNavigateNewsFeed,
  onNavigateArticle,
  onNavigateEvents,
  onRequireLogin,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory);
  const [selectedTag, setSelectedTag] = useState<string>(initialTag);
  const [searchInput, setSearchInput] = useState<string>(initialQuery);
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [sharedPostId, setSharedPostId] = useState<string | null>(null);
  const [sharedEventId, setSharedEventId] = useState<string | null>(null);
  const [registerBusy, setRegisterBusy] = useState(false);
  const [registerMsg, setRegisterMsg] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [pdpaEvent, setPdpaEvent] = useState<CivicEvent | null>(null);
  const [pdpaBusy, setPdpaBusy] = useState(false);
  // Feed-card registration: per-card busy/feedback so the reader sees the
  // result on the card they tapped, without leaving the feed.
  const [cardBusyId, setCardBusyId] = useState<string | null>(null);
  const [cardFeedback, setCardFeedback] = useState<
    Record<string, { kind: 'success' | 'error'; text: string }>
  >({});
  const [cardRegisteredIds, setCardRegisteredIds] = useState<string[]>([]);
  const [pdpaFromCardId, setPdpaFromCardId] = useState<string | null>(null);

  // Remember which feed events this reader already joined, so the card can
  // say "ลงทะเบียนแล้ว" instead of inviting a duplicate registration.
  useEffect(() => {
    if (!currentUid) {
      setCardRegisteredIds([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const hits: string[] = [];
      for (const ev of events) {
        try {
          const snap = await getDoc(doc(db, 'events', ev.id, 'registrations', currentUid));
          if (!cancelled && snap.exists() && snap.data().status !== 'cancelled') {
            hits.push(ev.id);
          }
        } catch {
          // No access to this registration (e.g. org-only event): skip it.
        }
      }
      if (!cancelled && hits.length > 0) {
        setCardRegisteredIds((prev) => Array.from(new Set([...prev, ...hits])));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUid, events]);

  // Clear per-article registration feedback when the reader opens another post.
  useEffect(() => {
    setRegisterMsg(null);
    setRegisterError(null);
    setPdpaEvent(null);
  }, [activeSlug]);

  const registerOnEvent = async (targetEvent: CivicEvent) => {
    if (!currentUid) return;
    const { calendarOutcome } = await registerForEvent({
      event: targetEvent,
      uid: currentUid,
      displayName: currentDisplayName || currentUid,
    });
    setRegisterMsg(
      `ลงทะเบียนสำเร็จ!${calendarOutcomeNote(calendarOutcome)} เปิดหน้ากิจกรรมเพื่อดูบัตร QR ของคุณ`
    );
  };

  const handleRegisterLinkedEvent = async (targetEvent: CivicEvent) => {
    setRegisterError(null);
    setRegisterMsg(null);
    if (!currentUid) {
      onRequireLogin(activeSlug ? `/news/${encodeURIComponent(activeSlug)}` : '/news');
      return;
    }
    if (
      targetEvent.flowStage === 'org_members' &&
      (!orgRoleMap[targetEvent.orgId] || orgRoleMap[targetEvent.orgId] === 'web_member')
    ) {
      setRegisterError('กิจกรรมนี้จำกัดเฉพาะสมาชิกของกลุ่มเท่านั้น');
      return;
    }
    setRegisterBusy(true);
    try {
      const priv = await getDoc(doc(db, 'users_private', currentUid));
      const consent = priv.exists() ? priv.data() : null;
      if (
        !consent ||
        consent.pdpaAccepted !== true ||
        consent.pdpaVersion !== PDPA_CONSENT_VERSION
      ) {
        setPdpaEvent(targetEvent);
        return;
      }
      await registerOnEvent(targetEvent);
    } catch (err) {
      setRegisterError(friendlyRegistrationError(err));
    } finally {
      setRegisterBusy(false);
    }
  };

  const registerOnCard = async (targetEvent: CivicEvent) => {
    if (!currentUid) return;
    setCardBusyId(targetEvent.id);
    try {
      const { calendarOutcome } = await registerForEvent({
        event: targetEvent,
        uid: currentUid,
        displayName: currentDisplayName || currentUid,
      });
      setCardRegisteredIds((prev) =>
        prev.includes(targetEvent.id) ? prev : [...prev, targetEvent.id]
      );
      setCardFeedback((prev) => ({
        ...prev,
        [targetEvent.id]: {
          kind: 'success',
          text: `ลงทะเบียนสำเร็จแล้ว ขอบคุณที่เข้าร่วม${calendarOutcomeNote(calendarOutcome)} กดปุ่มด้านบนเพื่อดูรายละเอียดและบัตร QR ของคุณ`,
        },
      }));
    } catch (err) {
      setCardFeedback((prev) => ({
        ...prev,
        [targetEvent.id]: { kind: 'error', text: friendlyRegistrationError(err) },
      }));
    } finally {
      setCardBusyId(null);
    }
  };

  const handleCardRegister = async (targetEvent: CivicEvent) => {
    setCardFeedback((prev) => {
      const next = { ...prev };
      delete next[targetEvent.id];
      return next;
    });
    if (!currentUid) {
      onRequireLogin('/news');
      return;
    }
    if (
      targetEvent.flowStage === 'org_members' &&
      (!orgRoleMap[targetEvent.orgId] || orgRoleMap[targetEvent.orgId] === 'web_member')
    ) {
      setCardFeedback((prev) => ({
        ...prev,
        [targetEvent.id]: {
          kind: 'error',
          text: 'กิจกรรมนี้จำกัดเฉพาะสมาชิกของกลุ่มเท่านั้น',
        },
      }));
      return;
    }
    try {
      const priv = await getDoc(doc(db, 'users_private', currentUid));
      const consent = priv.exists() ? priv.data() : null;
      if (
        !consent ||
        consent.pdpaAccepted !== true ||
        consent.pdpaVersion !== PDPA_CONSENT_VERSION
      ) {
        setPdpaEvent(targetEvent);
        setPdpaFromCardId(targetEvent.id);
        return;
      }
    } catch {
      setPdpaEvent(targetEvent);
      setPdpaFromCardId(targetEvent.id);
      return;
    }
    await registerOnCard(targetEvent);
  };

  const handleAcceptPdpaAndRegister = async () => {
    if (!currentUid || !pdpaEvent) return;
    setPdpaBusy(true);
    setRegisterError(null);
    try {
      const now = new Date().toISOString();
      await setDoc(
        doc(db, 'users_private', currentUid),
        stripUndefined({
          uid: currentUid,
          pdpaAccepted: true,
          pdpaVersion: PDPA_CONSENT_VERSION,
          pdpaAcceptedAt: now,
          updatedAt: now,
        }),
        { merge: true }
      );
      const target = pdpaEvent;
      const fromCardId = pdpaFromCardId;
      setPdpaEvent(null);
      setPdpaFromCardId(null);
      if (fromCardId) {
        await registerOnCard(target);
      } else {
        await registerOnEvent(target);
      }
    } catch (err) {
      setRegisterError(friendlyRegistrationError(err));
    } finally {
      setPdpaBusy(false);
    }
  };

  const handleSharePost = async (post: Post) => {
    const url = buildPostShareUrl(post.id);
    try {
      await shareOrCopyLink({
        url,
        title: sanitizePlainText(post.title),
        text: post.subtitle ? sanitizePlainText(post.subtitle) : undefined,
      });
      setSharedPostId(post.id);
      window.setTimeout(() => setSharedPostId((prev) => (prev === post.id ? null : prev)), 2500);
    } catch {
      // User cancelled native share sheet
    }
  };

  const handleShareEvent = async (event: CivicEvent) => {
    const url = buildEventShareUrl(event.id);
    try {
      await shareOrCopyLink({
        url,
        title: sanitizePlainText(event.title),
        text: event.description ? sanitizePlainText(event.description).slice(0, 120) : undefined,
      });
      setSharedEventId(event.id);
      window.setTimeout(() => setSharedEventId((prev) => (prev === event.id ? null : prev)), 2500);
    } catch {
      // User cancelled native share sheet
    }
  };

  useEffect(() => {
    setSelectedCategory(initialCategory);
    setSelectedTag(initialTag);
    setSearchInput(initialQuery);
  }, [initialCategory, initialTag, initialQuery]);

  const activeArticle = useMemo(() => {
    if (!activeSlug) return undefined;
    return posts.find((p) => p.slug === activeSlug || p.id === activeSlug);
  }, [posts, activeSlug]);

  const articleAccess = useMemo(() => {
    if (!activeSlug) return null;
    const role = activeArticle ? orgRoleMap[activeArticle.orgId] || null : null;
    return canViewPostByUrl(activeArticle, currentUid, role);
  }, [activeSlug, activeArticle, currentUid, orgRoleMap]);

  // Trigger login redirect when visiting members_portal URL directly as guest (FR-NEWS-06)
  useEffect(() => {
    if (activeSlug && articleAccess === 'requires_login') {
      onRequireLogin(`/news/${encodeURIComponent(activeSlug)}`);
    }
  }, [activeSlug, articleAccess, onRequireLogin]);

  // Update SEO & noindex meta tags for active article (FR-NEWS-07, TC-NEWS-07)
  useEffect(() => {
    if (!activeSlug || !activeArticle || articleAccess !== 'allowed') return;
    const prevTitle = document.title;
    document.title = `${activeArticle.title} · Change makers`;

    const restores: Array<() => void> = [];
    const upsertMeta = (attr: 'name' | 'property', key: string, content: string) => {
      let el = document.head.querySelector(`meta[${attr}="${key}"]`);
      const created = !el;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      const prev = el.getAttribute('content');
      el.setAttribute('content', content);
      restores.push(() => {
        if (created) el?.remove();
        else if (prev === null) el?.removeAttribute('content');
        else el?.setAttribute('content', prev);
      });
    };

    const description = activeArticle.subtitle || activeArticle.title;
    const articlePath = `/news/${encodeURIComponent(activeArticle.slug || activeArticle.id)}`;
    const articleUrl = `${window.location.origin}${articlePath}`;
    upsertMeta('name', 'description', description);
    upsertMeta('property', 'og:title', `${activeArticle.title} · Change makers`);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', articleUrl);
    upsertMeta('property', 'og:type', 'article');
    upsertMeta('name', 'twitter:title', `${activeArticle.title} · Change makers`);
    upsertMeta('name', 'twitter:description', description);
    if (activeArticle.coverImage) {
      const img = activeArticle.coverImage.startsWith('http')
        ? activeArticle.coverImage
        : `${window.location.origin}${activeArticle.coverImage.startsWith('/') ? '' : '/'}${activeArticle.coverImage}`;
      upsertMeta('property', 'og:image', img);
      upsertMeta('name', 'twitter:image', img);
    }

    const canonical = document.head.querySelector('link[rel="canonical"]');
    const prevCanonical = canonical?.getAttribute('href') ?? null;
    if (canonical) canonical.setAttribute('href', articleUrl);
    restores.push(() => {
      if (canonical && prevCanonical) canonical.setAttribute('href', prevCanonical);
    });

    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (activeArticle.flowStage === 'members_portal') {
      if (!robotsMeta) {
        robotsMeta = document.createElement('meta');
        robotsMeta.setAttribute('name', 'robots');
        document.head.appendChild(robotsMeta);
      }
      robotsMeta.setAttribute('content', 'noindex, nofollow');
    } else if (robotsMeta) {
      robotsMeta.remove();
    }

    return () => {
      document.title = prevTitle;
      for (const restore of [...restores].reverse()) restore();
    };
  }, [activeSlug, activeArticle, articleAccess]);

  const feedPosts = useMemo(() => {
    const signedIn = Boolean(currentUid);
    return posts
      .filter((p) => canViewPostOnNewsWeb(p, signedIn))
      .sort((a, b) => {
        const aKey = a.updatedAt || a.publishedAt || a.createdAt;
        const bKey = b.updatedAt || b.publishedAt || b.createdAt;
        return bKey.localeCompare(aKey);
      });
  }, [posts, currentUid]);

  // Events shown as cards in the feed: same visibility rules as the upcoming
  // widget (public or members-portal events the viewer can see), cancelled hidden.
  const feedEvents = useMemo(() => {
    return events
      .filter((ev) => {
        if (ev.status === 'cancelled') return false;
        if (ev.flowStage !== 'public' && ev.flowStage !== 'members_portal') return false;
        return canViewEvent(ev, currentUid, orgRoleMap[ev.orgId] || null);
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [events, currentUid, orgRoleMap]);

  // Merged feed: posts and event cards interleaved by latest content date.
  const feedItems = useMemo<NewsFeedItem[]>(() => {
    const postItems: NewsFeedItem[] = feedPosts.map((post) => ({
      kind: 'post',
      key: `post_${post.id}`,
      dateKey: post.updatedAt || post.publishedAt || post.createdAt,
      post,
    }));
    const eventItems: NewsFeedItem[] = feedEvents.map((event) => ({
      kind: 'event',
      key: `event_${event.id}`,
      dateKey: event.updatedAt,
      event,
    }));
    return [...postItems, ...eventItems].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  }, [feedPosts, feedEvents]);

  const allTags = useMemo(() => {
    const map = new Map<string, string>();
    const addTag = (tag?: string) => {
      if (!tag) return;
      const norm = normalizeTagInput(tag).normalized;
      if (norm && !map.has(norm)) {
        map.set(norm, tag);
      }
    };
    for (const post of feedPosts) {
      for (const tag of post.tags) addTag(tag);
    }
    for (const ev of feedEvents) {
      for (const tag of ev.tags || []) addTag(tag);
    }
    return Array.from(map.entries()).map(([normalized, display]) => ({ normalized, display }));
  }, [feedPosts, feedEvents]);

  // Built-in categories plus every custom category used by a visible post.
  const allCategories = useMemo(() => {
    const map = new Map<string, string>();
    const add = (raw?: string) => {
      const clean = (raw || '').trim();
      if (clean && !map.has(clean.toLowerCase())) map.set(clean.toLowerCase(), clean);
    };
    POST_CATEGORIES.forEach(add);
    for (const post of feedPosts) add(post.category);
    return Array.from(map.values());
  }, [feedPosts]);

  const trimmedQuery = searchInput.trim();
  const isQueryTooShort = trimmedQuery.length === 1;
  const isHashtagQuery = trimmedQuery.startsWith('#');
  const hashtagQuery = isHashtagQuery
    ? normalizeTagInput(trimmedQuery.slice(1)).normalized
    : '';
  const activeQuery = !isHashtagQuery && trimmedQuery.length >= 2 ? trimmedQuery.toLowerCase() : '';

  const filteredItems = useMemo(() => {
    return feedItems.filter((item) => {
      if (item.kind === 'post') {
        const post = item.post;
        if (selectedCategory && post.category !== selectedCategory) return false;
        if (selectedTag) {
          const targetNorm = normalizeTagInput(selectedTag).normalized;
          const postNorms = post.normalizedTags?.length
            ? post.normalizedTags
            : post.tags.map((t) => normalizeTagInput(t).normalized);
          if (!postNorms.includes(targetNorm)) return false;
        }
        if (hashtagQuery) {
          const postNorms = post.normalizedTags?.length
            ? post.normalizedTags
            : post.tags.map((t) => normalizeTagInput(t).normalized);
          if (!postNorms.includes(hashtagQuery)) return false;
        }
        if (activeQuery) {
          if (!buildPostSearchText(post).includes(activeQuery)) return false;
        }
        return true;
      }

      const event = item.event;
      // Events belong to the built-in "กิจกรรม" category, so any other
      // category filter hides them.
      if (selectedCategory && selectedCategory !== EVENT_FEED_CATEGORY) return false;
      if (selectedTag) {
        const targetNorm = normalizeTagInput(selectedTag).normalized;
        const eventNorms = (event.tags || []).map((t) => normalizeTagInput(t).normalized);
        if (!eventNorms.includes(targetNorm)) return false;
      }
      if (hashtagQuery) {
        const eventNorms = (event.tags || []).map((t) => normalizeTagInput(t).normalized);
        if (!eventNorms.includes(hashtagQuery)) return false;
      }
      if (activeQuery) {
        if (!buildEventSearchText(event).includes(activeQuery)) return false;
      }
      return true;
    });
  }, [feedItems, selectedCategory, selectedTag, hashtagQuery, activeQuery]);

  const paginatedItems = filteredItems.slice(0, visibleCount);
  const hasMore = visibleCount < filteredItems.length;

  // Upcoming events section (max 3 earliest non-ended events visible to viewer, FR-NEWS-08)
  const upcomingEvents = useMemo(() => {
    const now = Date.now();
    return events
      .filter((ev) => {
        if (ev.flowStage !== 'public' && ev.flowStage !== 'members_portal') return false;
        if (!canViewEvent(ev, currentUid, orgRoleMap[ev.orgId] || null)) return false;
        const phase = getEventPhase(ev, now);
        return phase.phase !== 'ended' && phase.phase !== 'cancelled';
      })
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .slice(0, 3);
  }, [events, currentUid, orgRoleMap]);

  const updateUrlFilters = (next: { cat?: string; tag?: string; q?: string }) => {
    setVisibleCount(PAGE_SIZE);
    onNavigateNewsFeed(next);
  };

  const handleCategoryChange = (cat: string) => {
    const nextCat = selectedCategory === cat ? '' : cat;
    setSelectedCategory(nextCat);
    updateUrlFilters({ cat: nextCat, tag: selectedTag, q: searchInput });
  };

  const handleTagClick = (tag: string) => {
    const norm = normalizeTagInput(tag).normalized;
    const nextTag = selectedTag && normalizeTagInput(selectedTag).normalized === norm ? '' : norm;
    setSelectedTag(nextTag);
    updateUrlFilters({ cat: selectedCategory, tag: nextTag, q: searchInput });
  };

  const handleSearchChange = (val: string) => {
    setSearchInput(val);
    setVisibleCount(PAGE_SIZE);
    onNavigateNewsFeed({ cat: selectedCategory, tag: selectedTag, q: val });
  };

  const clearAllFilters = () => {
    setSelectedCategory('');
    setSelectedTag('');
    setSearchInput('');
    setVisibleCount(PAGE_SIZE);
    onNavigateNewsFeed({});
  };

  // Article Detail View (/news/{slug})
  if (activeSlug) {
    if (loading) {
      return (
        <div className="mx-auto max-w-3xl px-4 py-8">
          <div className="h-8 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
          <div className="mt-4 h-64 w-full animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
        </div>
      );
    }

    if (articleAccess === 'requires_login') {
      return (
        <div className="mx-auto max-w-xl px-4 py-16 text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-blue-600" />
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
            เนื้อหานี้สำหรับสมาชิกที่เข้าสู่ระบบ กำลังพาไปหน้าเข้าสู่ระบบ...
          </p>
        </div>
      );
    }

    if (!activeArticle || articleAccess !== 'allowed') {
      return (
        <div className="mx-auto max-w-xl px-4 py-16 text-center">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">ไม่พบเนื้อหา (404)</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            ไม่พบบทความที่คุณต้องการ หรือบทความอาจถูกถอดถอนออกจากหน้าสาธารณะแล้ว
          </p>
          <button
            type="button"
            onClick={() => onNavigateNewsFeed()}
            className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <ArrowLeft className="h-4 w-4" />
            กลับหน้าเว็บข่าว
          </button>
        </div>
      );
    }

    const linkedEvent = activeArticle.linkedEventId
      ? events.find(
          (e) =>
            e.id === activeArticle.linkedEventId &&
            canViewEvent(e, currentUid, orgRoleMap[e.orgId] || null)
        )
      : undefined;

    return (
      <article className="mx-auto max-w-3xl px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigateNewsFeed({ cat: selectedCategory, tag: selectedTag, q: searchInput })}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
          >
            <ArrowLeft className="h-4 w-4" />
            กลับหน้าข่าวสาร
          </button>

          <button
            type="button"
            onClick={() => void handleSharePost(activeArticle)}
            aria-label={`แชร์ลิงก์ข่าว: ${sanitizePlainText(activeArticle.title)}`}
            title={sharedPostId === activeArticle.id ? 'คัดลอกลิงก์แล้ว' : 'แชร์ลิงก์ข่าว'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {sharedPostId === activeArticle.id ? (
              <>
                <Check className="h-4 w-4 text-emerald-600" />
                <span className="sr-only">คัดลอกลิงก์แล้ว</span>
              </>
            ) : (
              <>
                <Share2 className="h-4 w-4" />
                <span className="sr-only">แชร์ลิงก์ข่าว</span>
              </>
            )}
          </button>
        </div>

        <header className="mt-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-blue-600 dark:text-blue-400">{activeArticle.category}</span>
            {activeArticle.audienceLabel && (
              <>
                <span>·</span>
                <span>{activeArticle.audienceLabel}</span>
              </>
            )}
            {activeArticle.flowStage === 'members_portal' && (
              <>
                <span>·</span>
                <span>เฉพาะสมาชิกเว็บ</span>
              </>
            )}
          </div>

          <h1 className="mt-2 text-2xl font-bold leading-snug text-slate-900 sm:text-3xl dark:text-slate-100">
            {sanitizePlainText(activeArticle.title)}
          </h1>

          {activeArticle.subtitle && (
            <p className="mt-2 text-base leading-relaxed text-slate-600 dark:text-slate-300">
              {sanitizePlainText(activeArticle.subtitle)}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-slate-200 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {sanitizePlainText(activeArticle.authorName)} · {sanitizePlainText(activeArticle.publisherName)}
            </span>
            <span>·</span>
            <span>เผยแพร่ {formatThaiShortDateTime(activeArticle.publishedAt || activeArticle.createdAt)}</span>
            {activeArticle.updatedAt && activeArticle.updatedAt !== activeArticle.publishedAt && (
              <>
                <span>·</span>
                <span>แก้ไขล่าสุด {formatThaiShortDateTime(activeArticle.updatedAt)}</span>
              </>
            )}
          </div>
        </header>

        {isSafeImageUrl(activeArticle.coverImage) && (
          <figure className="mt-5 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
            <div className="aspect-video w-full overflow-hidden bg-slate-100 dark:bg-slate-900">
              <img
                {...responsiveImageProps(activeArticle.coverImage, '(max-width: 1024px) 100vw, 1024px')}
                alt={sanitizePlainText(activeArticle.coverCaption || activeArticle.title)}
                className="h-full w-full object-cover"
                decoding="async"
                fetchPriority="high"
              />
            </div>
            {activeArticle.coverCaption && (
              <figcaption className="bg-slate-50 px-4 py-2 text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                {sanitizePlainText(activeArticle.coverCaption)}
              </figcaption>
            )}
          </figure>
        )}

        <div className="mt-6">
          <PostBodyRenderer blocks={activeArticle.body} />
        </div>

        {activeArticle.tags.length > 0 && (
          <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <Tag className="h-4 w-4 text-slate-400" />
            {activeArticle.tags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  const norm = normalizeTagInput(t).normalized;
                  onNavigateNewsFeed({ tag: norm });
                }}
                className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
              >
                #{t}
              </button>
            ))}
          </div>
        )}

        {linkedEvent && (
          <section className="mt-8 rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-900/50 dark:bg-blue-950/30">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
                  กิจกรรมที่เกี่ยวข้อง
                </p>
                <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                  {linkedEvent.title}
                </h2>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    {formatThaiShortDateRange(linkedEvent.startAt, linkedEvent.endAt)}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    {linkedEvent.venueName}
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                <button
                  type="button"
                  disabled={registerBusy}
                  onClick={() => void handleRegisterLinkedEvent(linkedEvent)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <Ticket className="h-4 w-4" />
                  {registerBusy ? 'กำลังลงทะเบียน...' : getRegisterCtaLabel(linkedEvent)}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateEvents(linkedEvent.id)}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1 text-xs font-semibold text-blue-700 hover:underline dark:text-blue-300"
                >
                  ดูรายละเอียดกิจกรรม
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {registerMsg && (
              <p className="mt-3 rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                {registerMsg}{' '}
                <button
                  type="button"
                  onClick={() => onNavigateEvents(linkedEvent.id)}
                  className="font-semibold underline"
                >
                  เปิดหน้ากิจกรรม
                </button>
              </p>
            )}
            {registerError && (
              <p className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {registerError}
              </p>
            )}
            {pdpaEvent?.id === linkedEvent.id && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="font-semibold">ต้องยินยอม PDPA ก่อนลงทะเบียน</p>
                <p className="mt-1">
                  ระบบจะบันทึกความยินยอมของคุณ (เวอร์ชัน {PDPA_CONSENT_VERSION}) แล้วดำเนินการลงทะเบียนต่อ
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pdpaBusy}
                    onClick={() => void handleAcceptPdpaAndRegister()}
                    className="min-h-[40px] rounded-lg bg-amber-600 px-3 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                  >
                    {pdpaBusy ? 'กำลังดำเนินการ...' : 'ยินยอมและลงทะเบียนต่อ'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdpaEvent(null)}
                    className="min-h-[40px] rounded-lg border border-amber-300 px-3 font-semibold dark:border-amber-800"
                  >
                    ไม่ยินยอม / ปิด
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </article>
    );
  }

  // Register button shared by the feed event cards and the upcoming
  // widget: shows busy, already-registered and closed/full states in place.
  const renderCardRegisterButton = (
    ev: CivicEvent,
    phase: ReturnType<typeof getEventPhase>
  ) => {
    if (cardRegisteredIds.includes(ev.id)) {
      return (
        <button
          type="button"
          onClick={() => onNavigateEvents(ev.id)}
          aria-label={`ลงทะเบียนแล้ว ดูรายละเอียด: ${sanitizePlainText(ev.title)}`}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-700 dark:hover:bg-emerald-600"
        >
          <Check className="h-4 w-4 shrink-0" />
          ลงทะเบียนแล้ว ดูรายละเอียด
        </button>
      );
    }
    return (
      <button
        type="button"
        disabled={!phase.canRegister || cardBusyId === ev.id}
        onClick={() => void handleCardRegister(ev)}
        aria-label={`${currentUid ? getRegisterCtaLabel(ev) : 'เข้าสู่ระบบเพื่อลงทะเบียน'}: ${sanitizePlainText(ev.title)}`}
        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 dark:disabled:bg-slate-700 dark:disabled:text-slate-300"
      >
        <Ticket className="h-4 w-4 shrink-0" />
        {cardBusyId === ev.id
          ? 'กำลังลงทะเบียน...'
          : phase.canRegister
          ? currentUid
            ? getRegisterCtaLabel(ev)
            : 'เข้าสู่ระบบเพื่อลงทะเบียน'
          : phase.badgeText}
      </button>
    );
  };

  const renderCardFeedback = (ev: CivicEvent) => {
    const feedback = cardFeedback[ev.id];
    if (!feedback) return null;
    return (
      <p
        role={feedback.kind === 'success' ? 'status' : 'alert'}
        className={`mt-2 rounded-lg p-2.5 text-sm font-medium ${
          feedback.kind === 'success'
            ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
            : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
        }`}
      >
        {feedback.text}
      </p>
    );
  };

  // Feed View (/, /news)
  // Shared upcoming widget: sidebar on desktop, below the feed on mobile
  // so the news feed is visible without scrolling past it first.
  const upcomingWidget = (
    // Upcoming Events Widget (FR-NEWS-08, max 3)
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  กิจกรรมที่กำลังจะมาถึง
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateEvents()}
                  className="min-h-[36px] text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                >
                  ดูทั้งหมด
                </button>
              </div>
              {upcomingEvents.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  ยังไม่มีกิจกรรมเปิดรับเร็วๆ นี้
                </p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {upcomingEvents.map((ev) => {
                    return (
                      <li key={ev.id}>
                        <div className="rounded-lg border border-slate-200 p-3 transition hover:border-blue-500 dark:border-slate-800 dark:hover:border-blue-500">
                          <button
                            type="button"
                            onClick={() => onNavigateEvents(ev.id)}
                            className="w-full text-left"
                          >
                            <p className="line-clamp-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {ev.title}
                            </p>
                            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                              {formatThaiShortDateTime(ev.startAt)} ·{' '}
                              {getEventFee(ev) > 0 ? 'มีค่าเข้าร่วม' : 'ฟรี'} · {formatSeatSummary(ev)}
                            </p>
                          </button>
                          <div className="mt-2">
                            {renderCardRegisterButton(ev, getEventPhase(ev))}
                          </div>
                          {renderCardFeedback(ev)}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-5">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          ข่าวและกิจกรรมล่าสุด
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          ข่าวสารและกิจกรรมที่กำลังจะมาถึงจาก Change makers
        </p>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
        {/* Desktop Sidebar Filters / Mobile Top Controls (FR-NEWS-11) */}
        <aside className="space-y-5 lg:col-span-1">
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <label htmlFor="news-search" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              ค้นหาข่าวและกิจกรรม
            </label>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="news-search"
                type="search"
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="พิมพ์อย่างน้อย 2 ตัวอักษร..."
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            {isQueryTooShort && (
              <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">
                กรุณาพิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา
              </p>
            )}

            <div className="mt-5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Filter className="h-3.5 w-3.5" />
                  หมวดหมู่
                </span>
                {(selectedCategory || selectedTag || searchInput) && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    <X className="h-3.5 w-3.5" />
                    ล้างตัวกรอง
                  </button>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5 lg:flex-col">
                {allCategories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleCategoryChange(cat)}
                      className={`min-h-[44px] rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {allTags.length > 0 && (
              <div className="mt-5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Tag className="h-3.5 w-3.5" />
                  แท็กยอดนิยม
                </span>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {allTags.map((t) => {
                    const active =
                      selectedTag &&
                      normalizeTagInput(selectedTag).normalized === t.normalized;
                    return (
                      <button
                        key={t.normalized}
                        type="button"
                        onClick={() => handleTagClick(t.normalized)}
                        className={`min-h-[44px] rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'border-slate-200 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        #{t.display}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="hidden lg:block">{upcomingWidget}</div>
        </aside>

        {/* Main News Grid (FR-NEWS-11: 1 col mobile / 2 col tablet / 3 col desktop) */}
        <section className="lg:col-span-3">
          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center dark:border-rose-900/50 dark:bg-rose-950/20">
              <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700"
              >
                <RefreshCw className="h-4 w-4" />
                ลองใหม่
              </button>
            </div>
          ) : loading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="aspect-video w-full animate-pulse bg-slate-200 dark:bg-slate-800" />
                  <div className="space-y-2 p-4">
                    <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-5 w-4/5 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-4 w-full animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  </div>
                </div>
              ))}
            </div>
          ) : paginatedItems.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
              <p className="text-base font-medium text-slate-700 dark:text-slate-300">
                ยังไม่มีเนื้อหาในหมวดนี้
              </p>
              {(selectedCategory || selectedTag || searchInput) && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                >
                  ล้างตัวกรองทั้งหมด
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {paginatedItems.map((item) => {
                  if (item.kind === 'event') {
                    const ev = item.event;
                    const phase = getEventPhase(ev);
                    const fee = getEventFee(ev);
                    return (
                      <article
                        key={item.key}
                        className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-indigo-400 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <button
                          type="button"
                          onClick={() => onNavigateEvents(ev.id)}
                          className="group block text-left"
                          aria-label={`เปิดกิจกรรม: ${sanitizePlainText(ev.title)}`}
                        >
                          <div className="aspect-video w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                            {isSafeImageUrl(ev.coverImage) ? (
                              <img
                                {...responsiveImageProps(ev.coverImage)}
                                alt={sanitizePlainText(ev.title)}
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-slate-400">
                                <Ticket className="h-6 w-6" />
                                Change makers Event
                              </div>
                            )}
                          </div>
                          <div className="p-4 pb-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                                {EVENT_FEED_CATEGORY}
                              </span>
                              <span>·</span>
                              <span>{phase.badgeText}</span>
                              {ev.flowStage === 'members_portal' && (
                                <>
                                  <span>·</span>
                                  <span>สมาชิกเว็บ</span>
                                </>
                              )}
                            </div>
                            <h3 className="mt-1.5 line-clamp-2 text-base font-bold leading-snug text-slate-900 group-hover:text-indigo-600 dark:text-slate-100 dark:group-hover:text-indigo-400">
                              {sanitizePlainText(ev.title)}
                            </h3>
                            {ev.description && (
                              <p className="mt-1.5 line-clamp-2 text-sm text-slate-600 dark:text-slate-400">
                                {sanitizePlainText(ev.description).slice(0, 220)}
                              </p>
                            )}
                            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3.5 w-3.5" />
                                {formatThaiShortDateRange(ev.startAt, ev.endAt)}
                              </span>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5" />
                                {sanitizePlainText(ev.venueName)}
                              </span>
                            </p>
                          </div>
                        </button>

                        <div className="mt-auto px-4 pb-4 pt-2">
                          <div className="border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                            <p className="truncate tabular-nums">
                              {phase.phase === 'ended' ? (
                                'กิจกรรมสิ้นสุดแล้ว'
                              ) : (
                                <>
                                  {fee > 0 ? `ค่าเข้าร่วม ${fee.toLocaleString('th-TH')} บาท` : 'ฟรี'} ·{' '}
                                  {formatSeatSummary(ev)}
                                </>
                              )}
                            </p>
                            <div className="mt-2 flex gap-2">
                              {renderCardRegisterButton(ev, phase)}
                              <button
                                type="button"
                                onClick={() => void handleShareEvent(ev)}
                                aria-label={`แชร์ลิงก์กิจกรรม: ${sanitizePlainText(ev.title)}`}
                                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
                              >
                                {sharedEventId === ev.id ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    คัดลอกแล้ว
                                  </>
                                ) : (
                                  <>
                                    <Share2 className="h-3.5 w-3.5" />
                                    แชร์ลิงก์
                                  </>
                                )}
                              </button>
                            </div>
                            {renderCardFeedback(ev)}
                          </div>
                        </div>
                      </article>
                    );
                  }
                  const post = item.post;
                  const shownTags = post.tags.slice(0, 3);
                  const extraTags = Math.max(0, post.tags.length - 3);
                  return (
                    <article
                      key={post.id}
                      className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-blue-400 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <button
                        type="button"
                        onClick={() => onNavigateArticle(post.id)}
                        className="group block text-left"
                      >
                        <div className="aspect-video w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                          {isSafeImageUrl(post.coverImage) ? (
                            <img
                              {...responsiveImageProps(post.coverImage)}
                              alt={sanitizePlainText(post.title)}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                              Change makers News
                            </div>
                          )}
                        </div>
                        <div className="p-4 pb-2">
                          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-blue-600 dark:text-blue-400">
                              {post.category}
                            </span>
                            {post.flowStage === 'members_portal' && (
                              <>
                                <span>·</span>
                                <span>สมาชิกเว็บ</span>
                              </>
                            )}
                          </div>
                          <h3 className="mt-1.5 line-clamp-2 text-base font-bold leading-snug text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                            {sanitizePlainText(post.title)}
                          </h3>
                          {post.subtitle && (
                            <p className="mt-1.5 line-clamp-2 text-sm text-slate-600 dark:text-slate-400">
                              {sanitizePlainText(post.subtitle)}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="mt-auto px-4 pb-4 pt-2">
                        {shownTags.length > 0 && (
                          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                            {shownTags.map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => handleTagClick(t)}
                                className="min-h-[32px] rounded border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-400"
                              >
                                #{t}
                              </button>
                            ))}
                            {extraTags > 0 && (
                              <span className="text-xs font-medium text-slate-400">
                                +{extraTags}
                              </span>
                            )}
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          <div className="min-w-0 flex-1">
                            <span className="block truncate">{sanitizePlainText(post.publisherName)}</span>
                            <span className="block text-xs tabular-nums">
                              {formatThaiShortDate(post.publishedAt || post.createdAt)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleSharePost(post)}
                            aria-label={`แชร์ลิงก์ข่าว: ${sanitizePlainText(post.title)}`}
                            title={sharedPostId === post.id ? 'คัดลอกลิงก์แล้ว' : 'แชร์ลิงก์'}
                            className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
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
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {hasMore && (
                <div className="mt-6 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    โหลดเพิ่ม ({filteredItems.length - paginatedItems.length} รายการ)
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        <div className="lg:hidden">{upcomingWidget}</div>
      </div>

      {/* PDPA consent popup for registration from a feed card */}
      {pdpaEvent && pdpaFromCardId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ต้องยินยอม PDPA ก่อนลงทะเบียน"
            className="w-full space-y-4 rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:max-w-md sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              ต้องยินยอม PDPA ก่อนลงทะเบียน
            </h2>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              ระบบจะบันทึกความยินยอมของคุณ (เวอร์ชัน {PDPA_CONSENT_VERSION}{' '}
              และดำเนินการลงทะเบียนเข้าร่วมกิจกรรม “{sanitizePlainText(pdpaEvent.title)}” ต่อ
            </p>
            {registerError && (
              <p
                role="alert"
                className="rounded-lg bg-rose-50 p-2.5 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
              >
                {registerError}
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={pdpaBusy}
                onClick={() => {
                  setPdpaEvent(null);
                  setPdpaFromCardId(null);
                  setRegisterError(null);
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                ไม่ยินยอม / ปิด
              </button>
              <button
                type="button"
                disabled={pdpaBusy}
                onClick={() => void handleAcceptPdpaAndRegister()}
                className="min-h-[44px] rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {pdpaBusy ? 'กำลังดำเนินการ...' : 'ยินยอมและลงทะเบียนต่อ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
