import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  increment,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FilePlus2,
  HardDrive,
  Kanban,
  Link2,
  List,
  MapPin,
  Megaphone,
  MessageSquare,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  formatDateDDMMYYYY,
  formatDateTimeDDMMYYYY,
  formatTimeHHMM,
} from '../lib/dateFormat';
import {
  db,
  getFirebaseIdToken,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from '../lib/firebase';
import {
  syncCampaignWithCalendar,
  toBangkokRfc3339,
  toLocalDateTimeInput,
} from '../lib/googleCalendar';
import {
  connectGoogleWorkspace,
  formatGoogleWorkspaceAuthError,
  getWorkspaceAccessToken,
} from '../lib/googleWorkspace';
import {
  buildProjectEventPayload,
  formatTaskAssigneesLabel,
  formatTaskCapacityLabel,
  formatTaskDateRangeLabel,
  formatTaskPricingLabel,
  getSafeMeetingUrl,
  getTaskAssigneeIds,
  resolveOrgAssignees,
  toggleAssigneeUid,
  validateParticipantCapacity,
  validateProjectEventDates,
  validateProjectEventMeetingLink,
  validateProjectEventPricing,
} from '../lib/projectEvents';
import {
  computeCampaignCountsFromRegistrations,
  needsCampaignCountReconciliation,
} from '../lib/campaignStats';
import {
  decodeCheckInQrPayload,
  generateCheckInToken,
  generateParticipantCode,
} from '../lib/registrationUtils';
import {
  CLIMATE_RECAP_IMG,
  DEFAULT_ORG_ID,
  DIGITAL_RIGHTS_IMG,
  HERO_CIVIC_IMG,
  STARTER_CAMPAIGNS,
  STARTER_TASKS,
  URBAN_FOREST_IMG,
} from '../lib/seedData';
import type {
  Article,
  Campaign,
  CampaignRegistration,
  DiscussionThread,
  Organization,
  OrgInvite,
  OrgMember,
  OrgRoleDoc,
  OrgRoleType,
  Project,
  ProjectTask,
  ThreadComment,
  UserPublic,
} from '../types';
import { CalendarWorkspace } from './CalendarWorkspace';
import { DriveWorkspace } from './DriveWorkspace';

interface HubAppProps {
  currentUser: UserPublic | null;
  userRole: OrgRoleType;
  userEmail: string;
  activeOrgId: string;
  activeOrg: Organization | null;
  primaryOrgId: string | null;
  requestedTab?: 'registrations' | null;
  onClearRequestedTab?: () => void;
  onOpenCreatePrimaryOrg?: () => void;
  onRequireAuth: () => void;
}

type HubTab = 'tasks' | 'threads' | 'cms' | 'registrations' | 'drive' | 'calendar' | 'roles';

export const HubApp: React.FC<HubAppProps> = ({
  currentUser,
  userRole,
  userEmail,
  activeOrgId,
  activeOrg,
  primaryOrgId,
  requestedTab,
  onClearRequestedTab,
  onOpenCreatePrimaryOrg,
  onRequireAuth,
}) => {
  const canAccessTeamOps =
    userRole === 'member' ||
    userRole === 'editor' ||
    userRole === 'lead' ||
    userRole === 'admin';
  const isEditorOrAbove =
    userRole === 'editor' || userRole === 'lead' || userRole === 'admin';
  const canManageTeamInvites = userRole === 'lead' || userRole === 'admin';
  const isAdmin = userRole === 'admin';
  const isStaff = canAccessTeamOps;

  const [activeTab, setActiveTab] = useState<HubTab>('tasks');
  const [guestWorkspaceTab, setGuestWorkspaceTab] = useState<'drive' | 'calendar'>('drive');
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [tasks, setTasks] = useState<ProjectTask[]>([]);
  const [threads, setThreads] = useState<DiscussionThread[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [orgRoles, setOrgRoles] = useState<OrgRoleDoc[]>([]);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [orgInvites, setOrgInvites] = useState<OrgInvite[]>([]);
  const [hubError, setHubError] = useState('');

  // Tasks UI
  const [taskViewMode, setTaskViewMode] = useState<'board' | 'list'>('board');
  const [projectDropdownOpen, setProjectDropdownOpen] = useState(false);
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const projectDropdownRef = useRef<HTMLDivElement | null>(null);
  const projectSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjTitle, setNewProjTitle] = useState('');
  const [newProjCategory, setNewProjCategory] = useState('สิ่งแวดล้อมเมือง');
  const [newProjDesc, setNewProjDesc] = useState('');

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<ProjectTask['priority']>('medium');
  const [newTaskAssigneeIds, setNewTaskAssigneeIds] = useState<string[]>([]);
  const [taskAssigneeDropdownOpen, setTaskAssigneeDropdownOpen] = useState(false);
  const [taskAssigneeSearch, setTaskAssigneeSearch] = useState('');
  const taskAssigneeDropdownRef = useRef<HTMLDivElement | null>(null);
  const [newTaskUnlimited, setNewTaskUnlimited] = useState(true);
  const [newTaskMaxPax, setNewTaskMaxPax] = useState('30');
  const [newTaskStartDate, setNewTaskStartDate] = useState('');
  const [newTaskEndDate, setNewTaskEndDate] = useState('');
  const [newTaskLocation, setNewTaskLocation] = useState('');
  const [newTaskMeetingLink, setNewTaskMeetingLink] = useState('');
  const [newTaskPricingType, setNewTaskPricingType] = useState<'free' | 'paid'>('free');
  const [newTaskFeeAmount, setNewTaskFeeAmount] = useState('');

  // Edit Project Event (ProjectTask) modal state
  const [editingTask, setEditingTask] = useState<ProjectTask | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskDesc, setEditTaskDesc] = useState('');
  const [editTaskPriority, setEditTaskPriority] = useState<ProjectTask['priority']>('medium');
  const [editTaskStatus, setEditTaskStatus] = useState<ProjectTask['status']>('todo');
  const [editTaskAssigneeIds, setEditTaskAssigneeIds] = useState<string[]>([]);
  const [editTaskUnlimited, setEditTaskUnlimited] = useState(true);
  const [editTaskMaxPax, setEditTaskMaxPax] = useState('30');
  const [editTaskStartDate, setEditTaskStartDate] = useState('');
  const [editTaskEndDate, setEditTaskEndDate] = useState('');
  const [editTaskLocation, setEditTaskLocation] = useState('');
  const [editTaskMeetingLink, setEditTaskMeetingLink] = useState('');
  const [editTaskPricingType, setEditTaskPricingType] = useState<'free' | 'paid'>('free');
  const [editTaskFeeAmount, setEditTaskFeeAmount] = useState('');
  const [editTaskBusy, setEditTaskBusy] = useState(false);

  // Threads UI
  const [selectedThread, setSelectedThread] = useState<DiscussionThread | null>(null);
  const [threadComments, setThreadComments] = useState<ThreadComment[]>([]);
  const [newThreadTitle, setNewThreadTitle] = useState('');
  const [newThreadCategory, setNewThreadCategory] = useState('วางแผนแคมเปญ');
  const [newThreadBody, setNewThreadBody] = useState('');
  const [newThreadLinkedTask, setNewThreadLinkedTask] = useState('');
  const [newCommentBody, setNewCommentBody] = useState('');

  // Web 1 CMS UI (Free-only campaigns + articles + Editor/Lead/Admin approval)
  const [cmsMode, setCmsMode] = useState<'campaign' | 'recap'>('campaign');
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [campTitle, setCampTitle] = useState('');
  const [campSummary, setCampSummary] = useState('');
  const [campContent, setCampContent] = useState('');
  const [campDate, setCampDate] = useState('');
  const [campStartLocal, setCampStartLocal] = useState('');
  const [campEndLocal, setCampEndLocal] = useState('');
  const [campLocation, setCampLocation] = useState('');
  const [campCapMode, setCampCapMode] = useState<'unlimited' | 'limited'>('unlimited');
  const [campMaxPax, setCampMaxPax] = useState('50');
  const [campCover, setCampCover] = useState(URBAN_FOREST_IMG);
  const [campStatus, setCampStatus] = useState<Campaign['status']>(
    isEditorOrAbove ? 'published' : 'pending_review'
  );
  const [cmsNotice, setCmsNotice] = useState('');
  const [cmsError, setCmsError] = useState('');
  const [syncingCampaignId, setSyncingCampaignId] = useState<string | null>(null);

  const [editingArticleId, setEditingArticleId] = useState<string | null>(null);
  const [recapType, setRecapType] = useState<Article['articleType']>('project_recap');
  const [recapTitle, setRecapTitle] = useState('');
  const [recapExcerpt, setRecapExcerpt] = useState('');
  const [recapContent, setRecapContent] = useState('');
  const [recapCategory, setRecapCategory] = useState('สรุปผลโครงการ');
  const [recapCover, setRecapCover] = useState(CLIMATE_RECAP_IMG);
  const [recapStatus, setRecapStatus] = useState<'draft' | 'pending_review' | 'published'>(
    isEditorOrAbove ? 'published' : 'pending_review'
  );

  // Team Invites & Org Calendar Settings
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteExpiresDays, setInviteExpiresDays] = useState(7);
  const [copiedInviteCode, setCopiedInviteCode] = useState<string | null>(null);
  const [orgCalendarIdInput, setOrgCalendarIdInput] = useState('primary');
  const [savingOrgCal, setSavingOrgCal] = useState(false);
  const [teamNotice, setTeamNotice] = useState('');

  // Registrations & Onsite Check-in Desk
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [loadedRegsCampaignId, setLoadedRegsCampaignId] = useState<string>('');
  const [registrations, setRegistrations] = useState<CampaignRegistration[]>([]);
  const [regFilter, setRegFilter] = useState<
    'all' | 'confirmed' | 'checked_in' | 'walk_in' | 'cancelled'
  >('all');
  const [regSearchQuery, setRegSearchQuery] = useState('');
  const [ticketCodeInput, setTicketCodeInput] = useState('');
  const [deskNotice, setDeskNotice] = useState('');
  const [deskWarning, setDeskWarning] = useState('');
  const [deskError, setDeskError] = useState('');

  // Camera QR Scanner state
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [scannerStatus, setScannerStatus] = useState('');
  const [scannerError, setScannerError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanHandlingRef = useRef(false);

  // Walk-in Registration Modal state
  const [showWalkInModal, setShowWalkInModal] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInLineId, setWalkInLineId] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInEmail, setWalkInEmail] = useState('');
  const [walkInNote, setWalkInNote] = useState('');
  const [walkInBusy, setWalkInBusy] = useState(false);

  const belongsToOrg = useCallback(
    (docOrgId?: string) =>
      activeOrgId === DEFAULT_ORG_ID
        ? !docOrgId || docOrgId === DEFAULT_ORG_ID
        : docOrgId === activeOrgId,
    [activeOrgId]
  );

  // RequestedTab routing from top navigation
  useEffect(() => {
    if (requestedTab === 'registrations' && canAccessTeamOps) {
      setActiveTab('registrations');
      onClearRequestedTab?.();
    }
  }, [requestedTab, canAccessTeamOps, onClearRequestedTab]);

  // Reset per-org selection when switching active organization
  useEffect(() => {
    setSelectedProjectId('');
    setSelectedCampaignId('');
    setSelectedThread(null);
    setEditingCampaignId(null);
    setEditingArticleId(null);
    setNewTaskAssigneeIds([]);
    setTaskAssigneeDropdownOpen(false);
    setTaskAssigneeSearch('');
    setEditingTask(null);
    setCampStartLocal('');
    setCampEndLocal('');
    setCmsNotice('');
    setCmsError('');
    setDeskNotice('');
    setDeskWarning('');
    setDeskError('');
    setOrgCalendarIdInput(activeOrg?.googleCalendarId || 'primary');
  }, [activeOrgId, activeOrg?.googleCalendarId]);

  // Core listeners (projects, campaigns, articles filtered by activeOrgId)
  useEffect(() => {
    if (!currentUser || !isStaff) return;

    const unsubProjects = onSnapshot(
      collection(db, 'projects'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Project), id: d.id }))
          .filter((p) => belongsToOrg(p.orgId))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setProjects(list);
        setSelectedProjectId((prev) =>
          list.some((p) => p.id === prev) ? prev : list[0]?.id || ''
        );
      },
      (err) => {
        setHubError(err.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'projects');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubCampaigns = onSnapshot(
      collection(db, 'campaigns'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Campaign), id: d.id }))
          .filter((c) => belongsToOrg(c.orgId))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setCampaigns(list);
        setSelectedCampaignId((prev) =>
          list.some((c) => c.id === prev) ? prev : list[0]?.id || ''
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'campaigns');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubArticles = onSnapshot(
      collection(db, 'articles'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Article), id: d.id }))
          .filter((a) => belongsToOrg(a.orgId))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setArticles(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'articles');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => {
      unsubProjects();
      unsubCampaigns();
      unsubArticles();
    };
  }, [currentUser, isStaff, belongsToOrg]);

  // Org Members listener (all team staff in activeOrgId for 0..N event assignee selection)
  useEffect(() => {
    if (!currentUser || !isStaff || !activeOrgId) {
      setOrgMembers([]);
      return;
    }

    const unsubMembers = onSnapshot(
      collection(db, 'organizations', activeOrgId, 'members'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as OrgMember), uid: d.id }))
          .sort((a, b) => (a.displayName || a.email || a.uid).localeCompare(b.displayName || b.email || b.uid, 'th'));
        setOrgMembers(list);
      },
      (err) => {
        setOrgMembers([]);
        try {
          handleFirestoreError(err, OperationType.LIST, `organizations/${activeOrgId}/members`);
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => {
      unsubMembers();
    };
  }, [currentUser, isStaff, activeOrgId]);

  // Auto-Invites listener (lead & admin)
  useEffect(() => {
    if (!currentUser || !canManageTeamInvites || !activeOrgId) {
      setOrgInvites([]);
      return;
    }

    const unsubInvites = onSnapshot(
      query(collection(db, 'org_invites'), where('orgId', '==', activeOrgId)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as OrgInvite), inviteCode: d.id }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setOrgInvites(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'org_invites');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => {
      unsubInvites();
    };
  }, [currentUser, canManageTeamInvites, activeOrgId]);

  // Global org_roles listener (admin only)
  useEffect(() => {
    if (!currentUser || !isAdmin) {
      setOrgRoles([]);
      return;
    }
    const unsubRoles = onSnapshot(
      collection(db, 'org_roles'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as OrgRoleDoc), uid: d.id }))
          .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        setOrgRoles(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'org_roles');
        } catch (logged) {
          console.error(logged);
        }
      }
    );
    return () => unsubRoles();
  }, [currentUser, isAdmin]);

  // Project workspace listeners (tasks subcollection + threads — team staff only)
  useEffect(() => {
    if (!currentUser || !canAccessTeamOps || !selectedProjectId) {
      setTasks([]);
      setThreads([]);
      return;
    }

    const unsubTasks = onSnapshot(
      collection(db, 'projects', selectedProjectId, 'tasks'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as ProjectTask), id: d.id }))
          .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
        setTasks(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `projects/${selectedProjectId}/tasks`);
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    const unsubThreads = onSnapshot(
      query(collection(db, 'threads'), where('projectId', '==', selectedProjectId)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as DiscussionThread), id: d.id }))
          .sort((a, b) => {
            if (Boolean(b.pinned) !== Boolean(a.pinned)) {
              return b.pinned ? 1 : -1;
            }
            return (b.updatedAt || '').localeCompare(a.updatedAt || '');
          });
        setThreads(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'threads');
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => {
      unsubTasks();
      unsubThreads();
    };
  }, [currentUser, canAccessTeamOps, selectedProjectId]);

  // Selected thread comments listener
  useEffect(() => {
    if (!selectedThread || !canAccessTeamOps) {
      setThreadComments([]);
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'threads', selectedThread.id, 'comments'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as ThreadComment), id: d.id }))
          .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
        setThreadComments(list);
      },
      (err) => {
        try {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `threads/${selectedThread.id}/comments`
          );
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => unsub();
  }, [selectedThread, canAccessTeamOps]);

  // Selected campaign registrations listener (team staff)
  useEffect(() => {
    if (!selectedCampaignId || !canAccessTeamOps) {
      setRegistrations([]);
      setLoadedRegsCampaignId('');
      return;
    }

    const activeCampId = selectedCampaignId;
    const unsub = onSnapshot(
      collection(db, 'campaigns', activeCampId, 'registrations'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as CampaignRegistration), uid: d.id }))
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setRegistrations(list);
        setLoadedRegsCampaignId(activeCampId);
      },
      (err) => {
        setLoadedRegsCampaignId('');
        try {
          handleFirestoreError(
            err,
            OperationType.LIST,
            `campaigns/${activeCampId}/registrations`
          );
        } catch (logged) {
          console.error(logged);
        }
      }
    );

    return () => unsub();
  }, [selectedCampaignId, canAccessTeamOps]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  const filteredProjects = useMemo(() => {
    const q = projectSearchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [projects, projectSearchQuery]);

  const filteredOrgMembers = useMemo(() => {
    const q = taskAssigneeSearch.trim().toLowerCase();
    if (!q) return orgMembers;
    return orgMembers.filter(
      (m) =>
        (m.displayName || '').toLowerCase().includes(q) ||
        (m.email || '').toLowerCase().includes(q) ||
        m.uid.toLowerCase().includes(q)
    );
  }, [orgMembers, taskAssigneeSearch]);

  useEffect(() => {
    if (!taskAssigneeDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        taskAssigneeDropdownRef.current &&
        !taskAssigneeDropdownRef.current.contains(event.target as Node)
      ) {
        setTaskAssigneeDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTaskAssigneeDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [taskAssigneeDropdownOpen]);

  useEffect(() => {
    if (!projectDropdownOpen) return;
    const focusTimer = setTimeout(() => {
      projectSearchInputRef.current?.focus();
    }, 0);

    const handleClickOutside = (event: MouseEvent) => {
      if (
        projectDropdownRef.current &&
        !projectDropdownRef.current.contains(event.target as Node)
      ) {
        setProjectDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProjectDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [projectDropdownOpen]);

  // Keep default CMS status aligned with role capability
  useEffect(() => {
    if (!isEditorOrAbove) {
      setCampStatus((prev) =>
        prev === 'published' || prev === 'closed' || prev === 'completed'
          ? 'pending_review'
          : prev
      );
      setRecapStatus((prev) => (prev === 'published' ? 'pending_review' : prev));
    }
  }, [isEditorOrAbove]);

  const handleCheckInByReg = useCallback(
    async (reg: CampaignRegistration) => {
      if (!currentUser) return;
      setDeskNotice('');
      setDeskWarning('');
      setDeskError('');
      if (reg.status === 'cancelled') {
        setDeskError(`ผู้สมัคร ${reg.fullName} ยกเลิกสิทธิ์ไปแล้ว ไม่สามารถเช็กอินได้`);
        return;
      }
      if (reg.status === 'checked_in') {
        const checkedTime = reg.checkedInAt ? formatTimeHHMM(reg.checkedInAt) : '-';
        setDeskWarning(
          `เช็กอินไปแล้วเมื่อเวลา ${checkedTime} — ${reg.fullName} (${reg.participantCode || '-'})`
        );
        return;
      }

      const now = new Date().toISOString();
      try {
        const campRef = doc(db, 'campaigns', reg.campaignId);
        const regRef = doc(db, 'campaigns', reg.campaignId, 'registrations', reg.uid);
        await runTransaction(db, async (tx) => {
          const [campSnap, regSnap] = await Promise.all([tx.get(campRef), tx.get(regRef)]);
          if (!regSnap.exists()) {
            throw new Error('ไม่พบข้อมูลการลงทะเบียน');
          }
          const latestReg = regSnap.data() as CampaignRegistration;
          if (latestReg.status === 'checked_in') {
            return;
          }
          if (latestReg.status === 'cancelled') {
            throw new Error(`ผู้สมัคร ${reg.fullName} ยกเลิกสิทธิ์ไปแล้ว ไม่สามารถเช็กอินได้`);
          }
          tx.update(regRef, {
            status: 'checked_in',
            checkedInAt: now,
            checkedInBy: currentUser.uid,
            updatedAt: now,
          });
          if (campSnap.exists()) {
            const campData = campSnap.data() as Campaign;
            tx.update(campRef, {
              confirmedCount: campData.confirmedCount || 0,
              checkedInCount: (campData.checkedInCount || 0) + 1,
              updatedAt: now,
            });
          }
        });
        setDeskNotice(
          `เช็กอินสำเร็จ: ${reg.fullName}${reg.participantCode ? ` (${reg.participantCode})` : ''}`
        );
      } catch (err) {
        setDeskError(err instanceof Error ? err.message : 'เช็กอินไม่สำเร็จ');
      }
    },
    [currentUser]
  );

  // Camera QR Scanner loop
  useEffect(() => {
    if (!showQrScanner) return;

    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;
    scanHandlingRef.current = false;
    setScannerError('');
    setScannerStatus('กำลังเปิดกล้อง...');

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerError('เบราว์เซอร์นี้ไม่รองรับการเปิดกล้อง กรุณาใช้โหมดกรอกรหัสตั๋วหรือค้นหาชื่อแทน');
        setScannerStatus('');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const videoEl = videoRef.current;
        if (!videoEl) return;
        videoEl.srcObject = stream;
        await videoEl.play();
        setScannerStatus('ส่อง QR Code บัตรเข้าร่วมของผู้สมัครให้อยู่ในกรอบ');

        const scanFrame = () => {
          if (cancelled) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState === v.HAVE_ENOUGH_DATA && !scanHandlingRef.current) {
            c.width = v.videoWidth || 640;
            c.height = v.videoHeight || 480;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const decoded = jsQR(imgData.data, c.width, c.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                scanHandlingRef.current = true;
                const parsed = decodeCheckInQrPayload(decoded.data);
                if (parsed.campaignId && parsed.campaignId !== selectedCampaignId) {
                  setScannerError('QR Code นี้เป็นของกิจกรรมอื่น กรุณาเลือกกิจกรรมให้ตรงกัน');
                  setTimeout(() => {
                    scanHandlingRef.current = false;
                  }, 1500);
                } else {
                  const matched = registrations.find(
                    (r) =>
                      (parsed.regId && r.uid === parsed.regId) ||
                      (parsed.checkInToken && r.checkInToken === parsed.checkInToken) ||
                      (parsed.participantCode &&
                        r.participantCode?.toUpperCase() === parsed.participantCode.toUpperCase())
                  );
                  if (!matched) {
                    setScannerError('ไม่พบข้อมูลตั๋วเช็กอินนี้ในกิจกรรมที่เลือก');
                    setTimeout(() => {
                      scanHandlingRef.current = false;
                    }, 1500);
                  } else {
                    void handleCheckInByReg(matched).then(() => {
                      setShowQrScanner(false);
                    });
                    return;
                  }
                }
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };

        rafId = requestAnimationFrame(scanFrame);
      } catch (err) {
        setScannerError(
          err instanceof Error
            ? `ไม่สามารถเข้าถึงกล้องได้ (${err.message}) กรุณาอนุญาตการใช้กล้องหรือใช้การค้นหา/กรอกรหัสตั๋วแทน`
            : 'ไม่สามารถเข้าถึงกล้องได้'
        );
        setScannerStatus('');
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [showQrScanner, selectedCampaignId, registrations, handleCheckInByReg]);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) || null,
    [campaigns, selectedCampaignId]
  );

  // Reconcile campaign confirmedCount / checkedInCount with actual registration docs
  useEffect(() => {
    if (
      !selectedCampaign ||
      !canAccessTeamOps ||
      loadedRegsCampaignId !== selectedCampaign.id
    ) {
      return;
    }
    const diff = needsCampaignCountReconciliation(selectedCampaign, registrations);
    if (!diff.needsSync && selectedCampaign.checkedInCount !== undefined) return;
    void updateDoc(doc(db, 'campaigns', selectedCampaign.id), {
      confirmedCount: diff.nextConfirmedCount,
      checkedInCount: diff.nextCheckedInCount,
      updatedAt: new Date().toISOString(),
    }).catch(() => {
      // Ignore silent reconciliation errors if campaign doc is starter-only
    });
  }, [selectedCampaign, registrations, loadedRegsCampaignId, canAccessTeamOps]);

  if (!currentUser) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-8">
        <div className="max-w-3xl mx-auto text-center space-y-4">
          <Shield className="w-10 h-10 text-blue-600 mx-auto" />
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            เว็บบริหารกลุ่ม (Org) — พื้นที่ทำงานทีมงานและผู้ดูแล
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            กรุณาเข้าสู่ระบบด้วยบัญชีกลางของคุณเพื่อจัดการโครงการ กระทู้พูดคุย และตรวจรับผู้สมัครจากเว็บข่าว (Portal)
          </p>
          <button
            type="button"
            onClick={onRequireAuth}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            เข้าสู่ระบบ
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit mx-auto">
          <button
            type="button"
            onClick={() => setGuestWorkspaceTab('drive')}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              guestWorkspaceTab === 'drive'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            Google Drive
          </button>
          <button
            type="button"
            onClick={() => setGuestWorkspaceTab('calendar')}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              guestWorkspaceTab === 'calendar'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            Google Calendar
          </button>
        </div>

        {guestWorkspaceTab === 'drive' ? (
          <DriveWorkspace />
        ) : (
          <CalendarWorkspace
            mode="hub"
            campaigns={STARTER_CAMPAIGNS}
            tasks={STARTER_TASKS}
          />
        )}
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            บัญชีของคุณอยู่ในบทบาทสมาชิกทั่วไป (Public)
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            ระบบเว็บบริหารกลุ่ม (Org) และกิจกรรม/อีเว้นท์ในโครงการสงวนสิทธิ์เฉพาะทีมงานองค์กร (Member / Editor / Lead / Admin)
            กรุณาติดต่อผู้ดูแลองค์กร (<span className="font-mono">{userEmail}</span> หรือ Admin)
            เพื่อปรับสิทธิ์ในหน้าจัดการบทบาทกลางของเว็บบริหารกลุ่ม (Org)
          </p>
        </div>
      </div>
    );
  }

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjTitle.trim() || !canAccessTeamOps) return;

    setHubError('');
    const id = `proj_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(
        doc(db, 'projects', id),
        stripUndefined({
          id,
          orgId: activeOrgId,
          title: newProjTitle.trim().slice(0, 140),
          category: (newProjCategory || 'ทั่วไป').slice(0, 60),
          description: newProjDesc.trim().slice(0, 2000) || undefined,
          status: 'active',
          ownerId: currentUser.uid,
          createdAt: now,
          updatedAt: now,
        })
      );

      await setDoc(
        doc(db, 'projects', id, 'members', currentUser.uid),
        stripUndefined({
          uid: currentUser.uid,
          role: 'owner',
          displayName: currentUser.displayName,
          addedAt: now,
        })
      );

      setSelectedProjectId(id);
      setNewProjTitle('');
      setNewProjDesc('');
      setShowNewProject(false);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'สร้างโครงการไม่สำเร็จ');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;

    setHubError('');
    const id = `task_${Date.now()}`;
    const now = new Date().toISOString();
    const built = buildProjectEventPayload({
      id,
      projectId: selectedProjectId,
      title: newTaskTitle,
      priority: newTaskPriority,
      selectedAssigneeUids: newTaskAssigneeIds,
      orgMembers,
      isUnlimitedParticipants: newTaskUnlimited,
      rawMaxParticipants: newTaskMaxPax,
      startDate: newTaskStartDate,
      endDate: newTaskEndDate,
      location: newTaskLocation,
      meetingLink: newTaskMeetingLink,
      pricingType: newTaskPricingType,
      rawFeeAmount: newTaskFeeAmount,
      createdBy: currentUser.uid,
      nowIso: now,
    });

    if (!built.ok) {
      setHubError(built.error);
      return;
    }

    try {
      await setDoc(
        doc(db, 'projects', selectedProjectId, 'tasks', id),
        stripUndefined(built.payload as unknown as Record<string, unknown>)
      );
      setNewTaskTitle('');
      setNewTaskAssigneeIds([]);
      setTaskAssigneeDropdownOpen(false);
      setTaskAssigneeSearch('');
      setNewTaskUnlimited(true);
      setNewTaskMaxPax('30');
      setNewTaskStartDate('');
      setNewTaskEndDate('');
      setNewTaskLocation('');
      setNewTaskMeetingLink('');
      setNewTaskPricingType('free');
      setNewTaskFeeAmount('');
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'เพิ่มกิจกรรม/อีเว้นท์ไม่สำเร็จ');
    }
  };

  const openEditTaskModal = (task: ProjectTask) => {
    const memberUidSet = new Set(orgMembers.map((m) => m.uid));
    const currentUids = getTaskAssigneeIds(task).filter((uid) => memberUidSet.has(uid));
    setEditingTask(task);
    setEditTaskTitle(task.title);
    setEditTaskDesc(task.description || '');
    setEditTaskPriority(task.priority);
    setEditTaskStatus(task.status);
    setEditTaskAssigneeIds(currentUids);
    const isLimited = task.capacityMode === 'limited';
    setEditTaskUnlimited(!isLimited);
    setEditTaskMaxPax(
      isLimited && typeof task.maxParticipants === 'number' && task.maxParticipants >= 1
        ? String(task.maxParticipants)
        : '30'
    );
    setEditTaskStartDate(task.startDate || '');
    setEditTaskEndDate(task.endDate || task.dueDate || '');
    setEditTaskLocation(task.location || '');
    setEditTaskMeetingLink(task.meetingLink || '');
    setEditTaskPricingType(task.pricingType === 'paid' ? 'paid' : 'free');
    setEditTaskFeeAmount(
      task.pricingType === 'paid' && typeof task.feeAmount === 'number' && task.feeAmount > 0
        ? String(task.feeAmount)
        : ''
    );
    setHubError('');
  };

  const handleUpdateTaskDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;

    const cleanTitle = editTaskTitle.trim().slice(0, 180);
    if (!cleanTitle) {
      setHubError('กรุณาระบุชื่อกิจกรรม/อีเว้นท์');
      return;
    }

    const cap = validateParticipantCapacity({
      isUnlimited: editTaskUnlimited,
      rawMaxParticipants: editTaskMaxPax,
    });
    if (!cap.ok) {
      setHubError(cap.error || 'จำนวนผู้เข้าร่วมไม่ถูกต้อง');
      return;
    }

    const dateCheck = validateProjectEventDates({
      startDate: editTaskStartDate,
      endDate: editTaskEndDate,
    });
    if (!dateCheck.ok) {
      setHubError(dateCheck.error || 'ช่วงวันที่กิจกรรม/อีเว้นท์ไม่ถูกต้อง');
      return;
    }

    const linkCheck = validateProjectEventMeetingLink(editTaskMeetingLink);
    if (!linkCheck.ok) {
      setHubError(linkCheck.error || 'ลิงก์ประชุมไม่ถูกต้อง');
      return;
    }

    const pricingCheck = validateProjectEventPricing({
      pricingType: editTaskPricingType,
      rawFeeAmount: editTaskFeeAmount,
    });
    if (!pricingCheck.ok) {
      setHubError(pricingCheck.error || 'รูปแบบค่าใช้จ่ายไม่ถูกต้อง');
      return;
    }

    const assignees = resolveOrgAssignees(editTaskAssigneeIds, orgMembers);
    const cleanDesc = editTaskDesc.trim().slice(0, 2000);
    const cleanLocation = editTaskLocation.trim().slice(0, 200);

    setEditTaskBusy(true);
    setHubError('');
    try {
      await updateDoc(doc(db, 'projects', editingTask.projectId, 'tasks', editingTask.id), {
        title: cleanTitle,
        description: cleanDesc || deleteField(),
        status: editTaskStatus,
        priority: editTaskPriority,
        assigneeIds: assignees.assigneeIds,
        assigneeNames: assignees.assigneeNames,
        assigneeId: assignees.assigneeId ? assignees.assigneeId : deleteField(),
        assigneeName: assignees.assigneeName ? assignees.assigneeName : deleteField(),
        capacityMode: cap.capacityMode,
        maxParticipants: cap.maxParticipants,
        startDate: dateCheck.startDate || deleteField(),
        endDate: dateCheck.endDate || deleteField(),
        dueDate: deleteField(),
        location: cleanLocation || deleteField(),
        meetingLink: linkCheck.meetingLink || deleteField(),
        pricingType: pricingCheck.pricingType,
        feeAmount: pricingCheck.feeAmount !== undefined ? pricingCheck.feeAmount : deleteField(),
        updatedAt: new Date().toISOString(),
      });
      setEditingTask(null);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'บันทึกการแก้ไขกิจกรรม/อีเว้นท์ไม่สำเร็จ');
    } finally {
      setEditTaskBusy(false);
    }
  };

  const handleUpdateTaskStatus = async (task: ProjectTask, status: ProjectTask['status']) => {
    try {
      await updateDoc(doc(db, 'projects', task.projectId, 'tasks', task.id), {
        status,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'อัปเดตสถานะกิจกรรม/อีเว้นท์ไม่สำเร็จ');
    }
  };

  const handleDeleteTask = async (task: ProjectTask) => {
    try {
      await deleteDoc(doc(db, 'projects', task.projectId, 'tasks', task.id));
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'ลบกิจกรรม/อีเว้นท์ไม่สำเร็จ');
    }
  };

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !newThreadTitle.trim() || !newThreadBody.trim()) return;

    setHubError('');
    const id = `thread_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(
        doc(db, 'threads', id),
        stripUndefined({
          id,
          orgId: activeOrgId,
          projectId: selectedProjectId,
          title: newThreadTitle.trim().slice(0, 180),
          category: (newThreadCategory.trim() || 'ทั่วไป').slice(0, 60),
          body: newThreadBody.trim().slice(0, 5000),
          linkedTaskId: newThreadLinkedTask || undefined,
          authorId: currentUser.uid,
          authorName: currentUser.displayName,
          replyCount: 0,
          pinned: false,
          createdAt: now,
          updatedAt: now,
        })
      );
      setNewThreadTitle('');
      setNewThreadBody('');
      setNewThreadLinkedTask('');
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'ตั้งกระทู้ไม่สำเร็จ');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThread || !newCommentBody.trim()) return;

    setHubError('');
    const commentId = `cmt_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'threads', selectedThread.id, 'comments', commentId),
        stripUndefined({
          id: commentId,
          threadId: selectedThread.id,
          body: newCommentBody.trim().slice(0, 3000),
          authorId: currentUser.uid,
          authorName: currentUser.displayName,
          createdAt: now,
        })
      );
      batch.update(doc(db, 'threads', selectedThread.id), {
        replyCount: increment(1),
        updatedAt: now,
      });
      await batch.commit();

      setNewCommentBody('');
      setSelectedThread((prev) =>
        prev ? { ...prev, replyCount: (prev.replyCount || 0) + 1 } : prev
      );
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'ส่งความคิดเห็นไม่สำเร็จ');
    }
  };

  const runCalendarSyncForCampaign = async (
    campaignId: string,
    action: 'upsert' | 'delete',
    campPayload: {
      title: string;
      summary?: string;
      content?: string;
      location?: string;
      startAt?: string;
      endAt?: string;
      existingEventId?: string | null;
    }
  ) => {
    setSyncingCampaignId(campaignId);
    try {
      const fbToken = await getFirebaseIdToken();
      if (!fbToken) {
        await updateDoc(doc(db, 'campaigns', campaignId), {
          calendarSyncStatus: 'failed',
          calendarSyncError: 'ไม่พบ Firebase ID Token กรุณาลองใหม่อีกครั้ง',
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      const result = await syncCampaignWithCalendar({
        action,
        firebaseIdToken: fbToken,
        calendarId: activeOrg?.googleCalendarId || 'primary',
        eventId: campPayload.existingEventId,
        campaign: {
          id: campaignId,
          title: campPayload.title,
          summary: campPayload.summary,
          content: campPayload.content,
          location: campPayload.location,
          startAt: campPayload.startAt,
          endAt: campPayload.endAt,
        },
      });

      await updateDoc(
        doc(db, 'campaigns', campaignId),
        stripUndefined({
          googleCalendarEventId:
            action === 'delete'
              ? null
              : result.googleCalendarEventId !== undefined
              ? result.googleCalendarEventId
              : campPayload.existingEventId || null,
          calendarSyncStatus: result.ok ? 'synced' : 'failed',
          calendarSyncError: result.ok ? null : result.error || 'ซิงก์ Google Calendar ไม่สำเร็จ',
          updatedAt: new Date().toISOString(),
        })
      );
    } catch (err) {
      await updateDoc(doc(db, 'campaigns', campaignId), {
        calendarSyncStatus: 'failed',
        calendarSyncError:
          err instanceof Error ? err.message : 'ซิงก์ Google Calendar ไม่สำเร็จ',
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    } finally {
      setSyncingCampaignId(null);
    }
  };

  const handleRetryCalendarSync = async (camp: Campaign) => {
    setCmsError('');
    setCmsNotice('');
    const startAt = camp.startAt || camp.eventStartAt;
    const endAt =
      camp.endAt ||
      (startAt
        ? new Date(Date.parse(startAt) + 3 * 60 * 60 * 1000).toISOString()
        : undefined);
    if (!startAt || !endAt) {
      handleEditCampaign(camp);
      setCmsError('กิจกรรมนี้ยังไม่มีวันเวลาเริ่มและสิ้นสุด (startAt / endAt) กรุณาระบุก่อนซิงก์ปฏิทิน');
      return;
    }

    try {
      if (!getWorkspaceAccessToken()) {
        await connectGoogleWorkspace();
      }
      await runCalendarSyncForCampaign(camp.id, 'upsert', {
        title: camp.title,
        summary: camp.summary,
        content: camp.content,
        location: camp.location,
        startAt,
        endAt,
        existingEventId: camp.googleCalendarEventId,
      });
      setCmsNotice(`ดำเนินการซิงก์กิจกรรม "${camp.title}" กับ Google Calendar เรียบร้อยแล้ว`);
    } catch (err) {
      setCmsError(formatGoogleWorkspaceAuthError(err, 'Google Calendar'));
    }
  };

  const resetCampaignForm = () => {
    setEditingCampaignId(null);
    setCampTitle('');
    setCampSummary('');
    setCampContent('');
    setCampDate('');
    setCampStartLocal('');
    setCampEndLocal('');
    setCampLocation('');
    setCampCapMode('unlimited');
    setCampMaxPax('50');
    setCampCover(URBAN_FOREST_IMG);
    setCampStatus(isEditorOrAbove ? 'published' : 'pending_review');
    setCmsError('');
  };

  const handleEditCampaign = (c: Campaign) => {
    setCmsMode('campaign');
    setEditingCampaignId(c.id);
    setCampTitle(c.title);
    setCampSummary(c.summary);
    setCampContent(c.content || '');
    setCampDate(c.eventDate || '');
    const startIso = c.startAt || c.eventStartAt;
    const startLocal = startIso ? toLocalDateTimeInput(startIso) : '';
    let endLocal = c.endAt ? toLocalDateTimeInput(c.endAt) : '';
    if (!endLocal && startIso) {
      const startMs = Date.parse(startIso);
      if (Number.isFinite(startMs)) {
        endLocal = toLocalDateTimeInput(new Date(startMs + 3 * 60 * 60 * 1000).toISOString());
      }
    }
    setCampStartLocal(startLocal);
    setCampEndLocal(endLocal);
    setCampLocation(c.location || '');
    setCampCapMode(c.capacityMode || 'unlimited');
    setCampMaxPax(
      c.capacityMode === 'limited' && c.maxParticipants ? String(c.maxParticipants) : '50'
    );
    setCampCover(c.coverImage || URBAN_FOREST_IMG);
    setCampStatus(isEditorOrAbove ? c.status : 'pending_review');
    setCmsNotice('');
    setCmsError('');
  };

  const handlePublishCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    const fallbackProjId = selectedProjectId || projects[0]?.id || 'proj_urban_forest';
    if (!campTitle.trim() || !campSummary.trim()) return;

    setHubError('');
    setCmsNotice('');
    setCmsError('');

    const capCheck = validateParticipantCapacity({
      isUnlimited: campCapMode === 'unlimited',
      rawMaxParticipants: campMaxPax,
    });
    if (!capCheck.ok) {
      setCmsError(capCheck.error || 'จำนวนผู้เข้าร่วมไม่ถูกต้อง');
      return;
    }

    const effectiveStatus: Campaign['status'] = isEditorOrAbove
      ? campStatus
      : campStatus === 'draft'
      ? 'draft'
      : 'pending_review';

    const requiresDates =
      effectiveStatus === 'published' ||
      effectiveStatus === 'pending_review' ||
      Boolean(campStartLocal || campEndLocal);

    if (requiresDates && (!campStartLocal || !campEndLocal)) {
      setCmsError(
        'กรุณาระบุวันเวลาเริ่ม (startAt) และวันเวลาสิ้นสุด (endAt) ของกิจกรรมให้ครบถ้วน'
      );
      return;
    }

    const startAtRfc = campStartLocal ? toBangkokRfc3339(campStartLocal) : undefined;
    const endAtRfc = campEndLocal ? toBangkokRfc3339(campEndLocal) : undefined;
    const eventStartMs = startAtRfc ? Date.parse(startAtRfc) : undefined;
    const eventEndMs = endAtRfc ? Date.parse(endAtRfc) : undefined;

    if (
      startAtRfc &&
      endAtRfc &&
      (!Number.isFinite(eventStartMs) ||
        !Number.isFinite(eventEndMs) ||
        (eventEndMs as number) <= (eventStartMs as number))
    ) {
      setCmsError('เวลาสิ้นสุดกิจกรรม (endAt) ต้องอยู่หลังเวลาเริ่ม (startAt)');
      return;
    }

    const now = new Date().toISOString();
    const cleanTitle = campTitle.trim().slice(0, 160);
    const cleanSummary = campSummary.trim().slice(0, 500);
    const cleanContent = campContent.trim().slice(0, 10000) || undefined;
    const cleanLocation = campLocation.trim().slice(0, 160) || undefined;

    try {
      if (editingCampaignId) {
        const existingCamp = campaigns.find((c) => c.id === editingCampaignId);
        if (!existingCamp) return;

        await updateDoc(
          doc(db, 'campaigns', editingCampaignId),
          stripUndefined({
            orgId: existingCamp.orgId || activeOrgId,
            title: cleanTitle,
            summary: cleanSummary,
            content: cleanContent,
            coverImage: campCover,
            eventDate: campDate.trim().slice(0, 60) || undefined,
            startAt: startAtRfc,
            endAt: endAtRfc,
            eventStartAt: startAtRfc,
            eventStartAtMs: Number.isFinite(eventStartMs) ? eventStartMs : undefined,
            location: cleanLocation,
            pricingType: 'free',
            feeAmount: 0,
            capacityMode: capCheck.capacityMode,
            maxParticipants: capCheck.maxParticipants,
            status: effectiveStatus,
            approvedBy:
              effectiveStatus === 'published' ? currentUser.uid : existingCamp.approvedBy,
            calendarSyncStatus:
              effectiveStatus === 'published' ? 'pending' : existingCamp.calendarSyncStatus,
            updatedAt: now,
          })
        );

        const targetId = editingCampaignId;
        const prevEventId = existingCamp.googleCalendarEventId;
        const wasPublished = existingCamp.status === 'published';
        resetCampaignForm();

        if (effectiveStatus === 'published' && startAtRfc && endAtRfc) {
          await runCalendarSyncForCampaign(targetId, 'upsert', {
            title: cleanTitle,
            summary: cleanSummary,
            content: cleanContent,
            location: cleanLocation,
            startAt: startAtRfc,
            endAt: endAtRfc,
            existingEventId: prevEventId,
          });
        } else if (wasPublished && effectiveStatus !== 'published' && prevEventId) {
          await runCalendarSyncForCampaign(targetId, 'delete', {
            title: cleanTitle,
            existingEventId: prevEventId,
          });
        }

        setCmsNotice(
          effectiveStatus === 'published'
            ? 'อัปเดตและเผยแพร่กิจกรรมบนเว็บข่าว (Portal) เรียบร้อยแล้ว'
            : 'อัปเดตฉบับร่าง / คำขออนุมัติเรียบร้อยแล้ว'
        );
      } else {
        const id = `camp_${Date.now()}`;
        await setDoc(
          doc(db, 'campaigns', id),
          stripUndefined({
            id,
            orgId: activeOrgId,
            sourceProjectId: fallbackProjId,
            type: 'event',
            title: cleanTitle,
            summary: cleanSummary,
            content: cleanContent,
            coverImage: campCover,
            category: (selectedProject?.category || 'โครงการองค์กร').slice(0, 60),
            eventDate: campDate.trim().slice(0, 60) || undefined,
            startAt: startAtRfc,
            endAt: endAtRfc,
            eventStartAt: startAtRfc,
            eventStartAtMs: Number.isFinite(eventStartMs) ? eventStartMs : undefined,
            location: cleanLocation,
            pricingType: 'free',
            feeAmount: 0,
            capacityMode: capCheck.capacityMode,
            maxParticipants: capCheck.maxParticipants,
            confirmedCount: 0,
            checkedInCount: 0,
            activeHoldCount: 0,
            status: effectiveStatus,
            calendarSyncStatus: effectiveStatus === 'published' ? 'pending' : undefined,
            approvedBy: effectiveStatus === 'published' ? currentUser.uid : undefined,
            createdBy: currentUser.uid,
            createdAt: now,
            updatedAt: now,
          })
        );
        setSelectedCampaignId(id);
        resetCampaignForm();

        if (effectiveStatus === 'published' && startAtRfc && endAtRfc) {
          await runCalendarSyncForCampaign(id, 'upsert', {
            title: cleanTitle,
            summary: cleanSummary,
            content: cleanContent,
            location: cleanLocation,
            startAt: startAtRfc,
            endAt: endAtRfc,
          });
        }

        setCmsNotice(
          effectiveStatus === 'published'
            ? 'เผยแพร่กิจกรรมฟรีขึ้นเว็บข่าว (Portal) เรียบร้อยแล้ว'
            : effectiveStatus === 'pending_review'
            ? 'ส่งคำขออนุมัติเผยแพร่ให้ Editor / Lead / Admin ตรวจสอบแล้ว'
            : 'บันทึกฉบับร่างกิจกรรมเรียบร้อยแล้ว'
        );
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'บันทึกกิจกรรมไม่สำเร็จ');
    }
  };

  const handleCampaignStatusChange = async (
    camp: Campaign,
    nextStatus: Campaign['status']
  ) => {
    setHubError('');
    setCmsNotice('');
    setCmsError('');

    const startAt = camp.startAt || camp.eventStartAt;
    const endAt =
      camp.endAt ||
      (startAt
        ? new Date(Date.parse(startAt) + 3 * 60 * 60 * 1000).toISOString()
        : undefined);

    if (nextStatus === 'published' && (!startAt || !endAt)) {
      handleEditCampaign(camp);
      setCmsError(
        `กรุณาระบุวันเวลาเริ่ม (startAt) และสิ้นสุด (endAt) ของ "${camp.title}" ก่อนอนุมัติเผยแพร่`
      );
      return;
    }

    try {
      await updateDoc(
        doc(db, 'campaigns', camp.id),
        stripUndefined({
          status: nextStatus,
          approvedBy: nextStatus === 'published' ? currentUser.uid : camp.approvedBy,
          startAt: startAt || camp.startAt,
          endAt: endAt || camp.endAt,
          calendarSyncStatus:
            nextStatus === 'published' ? 'pending' : camp.calendarSyncStatus,
          updatedAt: new Date().toISOString(),
        })
      );

      if (nextStatus === 'published' && startAt && endAt) {
        await runCalendarSyncForCampaign(camp.id, 'upsert', {
          title: camp.title,
          summary: camp.summary,
          content: camp.content,
          location: camp.location,
          startAt,
          endAt,
          existingEventId: camp.googleCalendarEventId,
        });
      } else if (
        camp.status === 'published' &&
        nextStatus !== 'published' &&
        camp.googleCalendarEventId
      ) {
        await runCalendarSyncForCampaign(camp.id, 'delete', {
          title: camp.title,
          existingEventId: camp.googleCalendarEventId,
        });
      }

      setCmsNotice(
        nextStatus === 'published'
          ? `อนุมัติและเผยแพร่ "${camp.title}" ขึ้นเว็บข่าว (Portal) เรียบร้อยแล้ว`
          : `ปรับสถานะ "${camp.title}" เป็น ${nextStatus} แล้ว`
      );
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'เปลี่ยนสถานะกิจกรรมไม่สำเร็จ');
    }
  };

  const resetRecapForm = () => {
    setEditingArticleId(null);
    setRecapType('project_recap');
    setRecapTitle('');
    setRecapExcerpt('');
    setRecapContent('');
    setRecapCategory('สรุปผลโครงการ');
    setRecapCover(CLIMATE_RECAP_IMG);
    setRecapStatus(isEditorOrAbove ? 'published' : 'pending_review');
  };

  const handleEditArticle = (a: Article) => {
    setCmsMode('recap');
    setEditingArticleId(a.id);
    setRecapType(a.articleType);
    setRecapTitle(a.title);
    setRecapExcerpt(a.excerpt);
    setRecapContent(a.content);
    setRecapCategory(a.category);
    setRecapCover(a.coverImage || CLIMATE_RECAP_IMG);
    const derivedStatus = a.status || (a.published ? 'published' : 'draft');
    setRecapStatus(isEditorOrAbove ? derivedStatus : 'pending_review');
    setCmsNotice('');
  };

  const handlePublishRecap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recapTitle.trim() || !recapExcerpt.trim() || !recapContent.trim()) return;

    setHubError('');
    setCmsNotice('');
    const now = new Date().toISOString();
    const effectiveStatus: 'draft' | 'pending_review' | 'published' = isEditorOrAbove
      ? recapStatus
      : recapStatus === 'draft'
      ? 'draft'
      : 'pending_review';
    const isPub = effectiveStatus === 'published';

    try {
      if (editingArticleId) {
        await updateDoc(
          doc(db, 'articles', editingArticleId),
          stripUndefined({
            articleType: recapType,
            title: recapTitle.trim().slice(0, 180),
            excerpt: recapExcerpt.trim().slice(0, 500),
            content: recapContent.trim().slice(0, 15000),
            coverImage: recapCover,
            category: (recapCategory || 'สรุปผลโครงการ').slice(0, 60),
            published: isPub,
            status: effectiveStatus,
            approvedBy: isPub ? currentUser.uid : undefined,
            updatedAt: now,
          })
        );
        resetRecapForm();
        setCmsNotice(
          isPub ? 'แก้ไขและเผยแพร่บทความบนเว็บข่าว (Portal) แล้ว' : 'อัปเดตฉบับร่างบทความเรียบร้อยแล้ว'
        );
      } else {
        const id = `art_${Date.now()}`;
        await setDoc(
          doc(db, 'articles', id),
          stripUndefined({
            id,
            orgId: activeOrgId,
            sourceProjectId: selectedProjectId || undefined,
            articleType: recapType,
            title: recapTitle.trim().slice(0, 180),
            excerpt: recapExcerpt.trim().slice(0, 500),
            content: recapContent.trim().slice(0, 15000),
            coverImage: recapCover,
            category: (recapCategory || 'สรุปผลโครงการ').slice(0, 60),
            authorId: currentUser.uid,
            authorName: currentUser.displayName,
            published: isPub,
            status: effectiveStatus,
            approvedBy: isPub ? currentUser.uid : undefined,
            createdAt: now,
            updatedAt: now,
          })
        );
        resetRecapForm();
        setCmsNotice(
          isPub
            ? 'เผยแพร่ข่าว/บทความขึ้นเว็บข่าว (Portal) เรียบร้อยแล้ว'
            : effectiveStatus === 'pending_review'
            ? 'ส่งข่าวเข้าคิวรอ Editor / Lead / Admin อนุมัติแล้ว'
            : 'บันทึกฉบับร่างข่าวเรียบร้อยแล้ว'
        );
      }
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'บันทึกบทความไม่สำเร็จ');
    }
  };

  const handleArticleStatusChange = async (
    art: Article,
    nextStatus: 'draft' | 'pending_review' | 'published'
  ) => {
    setHubError('');
    setCmsNotice('');
    try {
      await updateDoc(
        doc(db, 'articles', art.id),
        stripUndefined({
          published: nextStatus === 'published',
          status: nextStatus,
          approvedBy: nextStatus === 'published' ? currentUser.uid : art.approvedBy,
          updatedAt: new Date().toISOString(),
        })
      );
      setCmsNotice(
        nextStatus === 'published'
          ? `อนุมัติเผยแพร่ "${art.title}" ขึ้นเว็บข่าว (Portal) แล้ว`
          : `ปรับสถานะ "${art.title}" เป็น ${nextStatus} แล้ว`
      );
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'เปลี่ยนสถานะบทความไม่สำเร็จ');
    }
  };

  const handleUndoCheckIn = async (reg: CampaignRegistration) => {
    setDeskNotice('');
    setDeskError('');
    const now = new Date().toISOString();
    try {
      const campRef = doc(db, 'campaigns', reg.campaignId);
      const regRef = doc(db, 'campaigns', reg.campaignId, 'registrations', reg.uid);
      await runTransaction(db, async (tx) => {
        const [campSnap, regSnap] = await Promise.all([tx.get(campRef), tx.get(regRef)]);
        if (!regSnap.exists()) return;
        const latestReg = regSnap.data() as CampaignRegistration;
        if (latestReg.status !== 'checked_in') return;
        tx.update(regRef, {
          status: 'confirmed',
          checkedInAt: deleteField(),
          checkedInBy: deleteField(),
          updatedAt: now,
        });
        if (campSnap.exists()) {
          const campData = campSnap.data() as Campaign;
          tx.update(campRef, {
            confirmedCount: campData.confirmedCount || 0,
            checkedInCount: Math.max(0, (campData.checkedInCount || 0) - 1),
            updatedAt: now,
          });
        }
      });
      setDeskNotice(`ยกเลิกเช็กอิน (Undo) ของ ${reg.fullName} กลับเป็น "รอเช็กอิน" แล้ว`);
    } catch (err) {
      setDeskError(err instanceof Error ? err.message : 'Undo เช็กอินไม่สำเร็จ');
    }
  };

  const handleQuickTicketCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = ticketCodeInput.trim();
    if (!raw) return;

    setDeskNotice('');
    setDeskError('');
    const parsed = decodeCheckInQrPayload(raw);
    if (parsed.campaignId && parsed.campaignId !== selectedCampaignId) {
      setDeskError('รหัส QR นี้เป็นของกิจกรรมอื่น กรุณาเลือกกิจกรรมให้ตรงกัน');
      return;
    }

    const upper = (parsed.participantCode || raw).toUpperCase();
    const matched = registrations.find(
      (r) =>
        (parsed.regId && r.uid === parsed.regId) ||
        (parsed.checkInToken && r.checkInToken === parsed.checkInToken) ||
        r.participantCode?.toUpperCase() === upper ||
        r.uid.toUpperCase() === upper
    );

    if (!matched) {
      setDeskError(`ไม่พบรหัสตั๋ว "${raw}" ในกิจกรรมนี้`);
      return;
    }

    await handleCheckInByReg(matched);
    setTicketCodeInput('');
  };

  const handleCreateWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampaignId || !walkInName.trim() || !walkInLineId.trim()) return;

    setWalkInBusy(true);
    setDeskNotice('');
    setDeskError('');
    const walkInId = `walkin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const participantCode = generateParticipantCode();
    const checkInToken = generateCheckInToken();

    try {
      const campRef = doc(db, 'campaigns', selectedCampaignId);
      const regRef = doc(db, 'campaigns', selectedCampaignId, 'registrations', walkInId);

      await runTransaction(db, async (tx) => {
        const campSnap = await tx.get(campRef);
        if (!campSnap.exists()) {
          throw new Error('ไม่พบกิจกรรมนี้ในฐานข้อมูล');
        }
        const campData = campSnap.data() as Campaign;
        const taken = campData.confirmedCount || 0;
        if (campData.capacityMode === 'limited' && taken >= campData.maxParticipants) {
          throw new Error('ที่นั่งสำหรับกิจกรรมนี้เต็มแล้ว');
        }

        const now = new Date().toISOString();
        const payload: CampaignRegistration = stripUndefined({
          uid: walkInId,
          campaignId: selectedCampaignId,
          fullName: walkInName.trim().slice(0, 120),
          lineUserId: walkInLineId.trim().slice(0, 128),
          contactPhone: walkInPhone.trim().slice(0, 40) || undefined,
          contactEmail: walkInEmail.trim().slice(0, 160) || undefined,
          note: walkInNote.trim().slice(0, 500) || undefined,
          registrationSource: 'walk_in' as const,
          participantCode,
          checkInToken,
          status: 'checked_in' as const,
          paymentChannel: 'free' as const,
          paymentStatus: 'not_required' as const,
          amountDue: 0,
          checkedInAt: now,
          checkedInBy: currentUser.uid,
          createdAt: now,
          updatedAt: now,
        });

        tx.set(regRef, payload);
        tx.update(campRef, {
          confirmedCount: taken + 1,
          checkedInCount: (campData.checkedInCount || 0) + 1,
          updatedAt: now,
        });
      });

      setDeskNotice(
        `เพิ่มผู้เข้าร่วม Walk-in "${walkInName.trim()}" (${participantCode}) และเช็กอินเรียบร้อยแล้ว`
      );
      setWalkInName('');
      setWalkInLineId('');
      setWalkInPhone('');
      setWalkInEmail('');
      setWalkInNote('');
      setShowWalkInModal(false);
    } catch (err) {
      setDeskError(err instanceof Error ? err.message : 'เพิ่มผู้สมัคร Walk-in ไม่สำเร็จ');
    } finally {
      setWalkInBusy(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'รหัสตั๋ว',
      'ชื่อผู้สมัคร',
      'LINE ID',
      'อีเมล',
      'เบอร์โทร',
      'ที่มา',
      'สถานะ',
      'เวลาเช็กอิน',
      'หมายเหตุ',
    ];
    const rows = registrations.map((r) => [
      r.participantCode || r.uid,
      r.fullName,
      r.lineUserId || '',
      r.contactEmail || '',
      r.contactPhone || '',
      r.registrationSource === 'walk_in' ? 'Walk-in' : 'ลงทะเบียนล่วงหน้า',
      r.status === 'checked_in'
        ? 'เช็กอินแล้ว'
        : r.status === 'confirmed'
        ? 'รอเช็กอิน'
        : r.status === 'cancelled'
        ? 'ยกเลิกแล้ว'
        : r.status,
      r.checkedInAt ? formatDateTimeDDMMYYYY(r.checkedInAt) : '',
      r.note || '',
    ]);
    const csv = [headers, ...rows]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `registrations-${selectedCampaignId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRoleUpdate = async (target: OrgRoleDoc, nextRole: OrgRoleType) => {
    try {
      await updateDoc(doc(db, 'org_roles', target.uid), {
        role: nextRole,
        assignedBy: currentUser.uid,
        updatedAt: new Date().toISOString(),
      });
      setTeamNotice(`อัปเดตสิทธิ์กลางของ ${target.displayName || target.uid} เป็น ${nextRole} แล้ว`);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'ปรับสิทธิ์ผู้ใช้ไม่สำเร็จ');
    }
  };

  const handleCreateInviteLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTeamInvites || !activeOrgId) return;
    setInviteBusy(true);
    setHubError('');
    setTeamNotice('');
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let randomPart = '';
    for (let i = 0; i < 6; i++) {
      randomPart += chars[Math.floor(Math.random() * chars.length)];
    }
    const inviteCode = `CH${randomPart}`;
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + Math.max(1, inviteExpiresDays) * 24 * 60 * 60 * 1000
    ).toISOString();

    try {
      await setDoc(
        doc(db, 'org_invites', inviteCode),
        stripUndefined({
          inviteCode,
          orgId: activeOrgId,
          orgName: activeOrg?.name || 'Change makers',
          defaultRole: 'member',
          createdBy: currentUser.uid,
          expiresAt,
          isActive: true,
          createdAt: now.toISOString(),
        })
      );
      setTeamNotice(`สร้างลิงก์เชิญ ${inviteCode} สำเร็จ สามารถคัดลอกส่งต่อให้ทีมงานได้ทันที`);
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'สร้างลิงก์เชิญไม่สำเร็จ');
    } finally {
      setInviteBusy(false);
    }
  };

  const handleToggleInviteActive = async (inv: OrgInvite) => {
    try {
      await updateDoc(doc(db, 'org_invites', inv.inviteCode), {
        isActive: !inv.isActive,
      });
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'อัปเดตสถานะลิงก์เชิญไม่สำเร็จ');
    }
  };

  const handleCopyInviteLink = async (inviteCode: string) => {
    const link = `${window.location.origin}/join/${inviteCode}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedInviteCode(inviteCode);
      setTimeout(() => setCopiedInviteCode((c) => (c === inviteCode ? null : c)), 2500);
    } catch {
      setTeamNotice(`ลิงก์เชิญ: ${link}`);
    }
  };

  const handleOrgMemberRoleUpdate = async (
    member: OrgMember,
    nextRole: Exclude<OrgRoleType, 'public'>
  ) => {
    try {
      await updateDoc(doc(db, 'organizations', activeOrgId, 'members', member.uid), {
        role: nextRole,
      });
      if (activeOrgId === DEFAULT_ORG_ID) {
        await updateDoc(doc(db, 'org_roles', member.uid), {
          role: nextRole,
          assignedBy: currentUser.uid,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
      setTeamNotice(
        `อัปเดตบทบาทในองค์กรของ ${member.displayName || member.uid} เป็น ${nextRole} แล้ว`
      );
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'ปรับบทบาทสมาชิกไม่สำเร็จ');
    }
  };

  const handleSaveOrgCalendarId = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !activeOrgId) return;
    setSavingOrgCal(true);
    setHubError('');
    setTeamNotice('');
    try {
      await updateDoc(doc(db, 'organizations', activeOrgId), {
        googleCalendarId: orgCalendarIdInput.trim() || 'primary',
        updatedAt: new Date().toISOString(),
      });
      setTeamNotice('บันทึก Google Calendar ID สำหรับซิงก์กิจกรรมขององค์กรแล้ว');
    } catch (err) {
      setHubError(err instanceof Error ? err.message : 'บันทึก Google Calendar ID ไม่สำเร็จ');
    } finally {
      setSavingOrgCal(false);
    }
  };

  const filteredRegistrations = registrations.filter((r) => {
    if (regFilter === 'confirmed' && r.status !== 'confirmed') return false;
    if (regFilter === 'checked_in' && r.status !== 'checked_in') return false;
    if (regFilter === 'walk_in' && r.registrationSource !== 'walk_in') return false;
    if (regFilter === 'cancelled' && r.status !== 'cancelled') return false;

    const q = regSearchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      r.fullName.toLowerCase().includes(q) ||
      (r.lineUserId || '').toLowerCase().includes(q) ||
      (r.contactEmail || '').toLowerCase().includes(q) ||
      (r.contactPhone || '').toLowerCase().includes(q) ||
      (r.participantCode || '').toLowerCase().includes(q)
    );
  });

  const taskColumns: Array<{ key: ProjectTask['status']; label: string }> = [
    { key: 'todo', label: 'รอดำเนินการ' },
    { key: 'in_progress', label: 'กำลังทำ' },
    { key: 'review', label: 'รอตรวจทาน' },
    { key: 'done', label: 'เสร็จสิ้น' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-24 md:pb-12">
      {/* Project Header & Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200">
                <Building2 className="w-3.5 h-3.5 text-blue-600" />
                {activeOrg?.name || 'Change makers'}
              </span>
              {!primaryOrgId && onOpenCreatePrimaryOrg && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenCreatePrimaryOrg}
                    className="text-blue-600 hover:underline font-medium"
                  >
                    + สร้างองค์กรหลักของฉัน
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 mt-1 min-w-0">
              <div ref={projectDropdownRef} className="relative flex-1 min-w-0 sm:max-w-md">
                <button
                  type="button"
                  aria-label="เลือกโครงการ"
                  aria-expanded={projectDropdownOpen}
                  aria-haspopup="listbox"
                  onClick={() => setProjectDropdownOpen((open) => !open)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors"
                >
                  <span className="truncate">
                    {selectedProject ? selectedProject.title : 'เลือกโครงการ...'}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      projectDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {projectDropdownOpen && (
                  <div className="absolute left-0 top-full mt-1.5 z-40 w-[min(calc(100vw-2.5rem),380px)] sm:w-[380px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden">
                    <div className="p-2 border-b border-slate-100 dark:border-slate-800">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          ref={projectSearchInputRef}
                          type="text"
                          value={projectSearchQuery}
                          onChange={(e) => setProjectSearchQuery(e.target.value)}
                          placeholder="ค้นหาชื่อโครงการหรือหมวดหมู่..."
                          className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                        {projectSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setProjectSearchQuery('')}
                            aria-label="ล้างคำค้นหา"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      role="listbox"
                      aria-label="รายการโครงการ"
                      className="max-h-64 overflow-y-auto p-1.5 space-y-0.5"
                    >
                      {filteredProjects.map((p) => {
                        const isSelected = p.id === selectedProjectId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              setSelectedProjectId(p.id);
                              setProjectDropdownOpen(false);
                              setProjectSearchQuery('');
                            }}
                            className={`w-full min-h-[44px] px-2.5 py-2 rounded-lg text-left flex items-start justify-between gap-2 transition-colors ${
                              isSelected
                                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold truncate">{p.title}</p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {p.category}
                              </p>
                            </div>
                            {isSelected && <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                          </button>
                        );
                      })}
                      {filteredProjects.length === 0 && (
                        <p className="px-3 py-4 text-center text-xs text-slate-400">
                          ไม่พบโครงการในองค์กรนี้
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowNewProject((v) => !v)}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                โครงการใหม่
              </button>
            </div>
          </div>
        </div>

        {/* Workspace Tabs */}
        <div
          role="tablist"
          aria-label="เครื่องมือเว็บบริหารกลุ่ม"
          className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl overflow-x-auto max-w-full scroll-px-1 no-scrollbar"
        >
          {[
            { id: 'tasks' as const, label: 'กิจกรรม/อีเว้นท์', icon: Kanban },
            { id: 'threads' as const, label: 'กระดานพูดคุย', icon: MessageSquare },
            { id: 'cms' as const, label: 'เผยแพร่ขึ้นเว็บข่าว (Portal)', icon: Megaphone },
            { id: 'registrations' as const, label: 'เช็กอินและผู้สมัคร', icon: ClipboardList },
            { id: 'drive' as const, label: 'Google Drive', icon: HardDrive },
            { id: 'calendar' as const, label: 'Google Calendar', icon: Calendar },
            ...(canManageTeamInvites
              ? [{ id: 'roles' as const, label: 'ทีมและลิงก์เชิญ', icon: Users }]
              : []),
          ].map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 ${
                  isSelected
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {hubError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {hubError}
        </div>
      )}

      {/* New Project Form */}
      {showNewProject && (
        <form
          onSubmit={handleCreateProject}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              สร้างโครงการใหม่ในเว็บบริหารกลุ่ม (Org)
            </h3>
            <button
              type="button"
              onClick={() => setShowNewProject(false)}
              aria-label="ปิดแบบฟอร์มโครงการใหม่"
              className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={newProjTitle}
              onChange={(e) => setNewProjTitle(e.target.value)}
              placeholder="ชื่อโครงการ"
              className="sm:col-span-2 min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              type="text"
              value={newProjCategory}
              onChange={(e) => setNewProjCategory(e.target.value)}
              placeholder="หมวดหมู่"
              className="min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <textarea
            rows={3}
            value={newProjDesc}
            onChange={(e) => setNewProjDesc(e.target.value)}
            placeholder="รายละเอียดเป้าหมายโครงการ"
            className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 leading-relaxed"
          />
          <button
            type="submit"
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150"
          >
            บันทึกโครงการ
          </button>
        </form>
      )}

      {/* TAB 1: PROJECT EVENTS / ACTIVITIES (ProjectTask) */}
      {activeTab === 'tasks' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                กิจกรรม/อีเว้นท์ในโครงการ ({tasks.length})
              </h2>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => setTaskViewMode('board')}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                    taskViewMode === 'board'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Kanban className="w-3.5 h-3.5" />
                  บอร์ด
                </button>
                <button
                  type="button"
                  onClick={() => setTaskViewMode('list')}
                  className={`min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                    taskViewMode === 'list'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  รายการ
                </button>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleCreateTask}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                required
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="เพิ่มกิจกรรม/อีเว้นท์ใหม่ในโครงการ (เช่น ประสานงานสถานที่, ลงพื้นที่อาสา)..."
                className="sm:col-span-6 min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />

              {/* Multi-select Org Members Assignee Picker (0..N) */}
              <div ref={taskAssigneeDropdownRef} className="sm:col-span-4 relative">
                <button
                  type="button"
                  onClick={() => setTaskAssigneeDropdownOpen((open) => !open)}
                  aria-expanded={taskAssigneeDropdownOpen}
                  aria-label="เลือกผู้รับผิดชอบจากสมาชิกในองค์กร (0 ถึง N คน)"
                  className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700/50"
                >
                  <span className="truncate">
                    {newTaskAssigneeIds.length === 0
                      ? 'ผู้รับผิดชอบ (0 คน)'
                      : `ผู้รับผิดชอบ (${newTaskAssigneeIds.length} คน)`}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      taskAssigneeDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {taskAssigneeDropdownOpen && (
                  <div className="absolute left-0 top-full mt-1.5 z-40 w-[min(calc(100vw-2.5rem),340px)] sm:w-[340px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden">
                    <div className="p-2 border-b border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-500">
                          เลือกสมาชิกในองค์กรนี้ (0..N คน)
                        </span>
                        {newTaskAssigneeIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setNewTaskAssigneeIds([])}
                            className="text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            ล้างทั้งหมด (0 คน)
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={taskAssigneeSearch}
                          onChange={(e) => setTaskAssigneeSearch(e.target.value)}
                          placeholder="ค้นหาชื่อหรืออีเมลสมาชิก..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="max-h-56 overflow-y-auto p-1.5 space-y-1">
                      {filteredOrgMembers.map((member) => {
                        const checked = newTaskAssigneeIds.includes(member.uid);
                        return (
                          <label
                            key={member.uid}
                            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer text-xs transition-colors ${
                              checked
                                ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setNewTaskAssigneeIds((prev) =>
                                  toggleAssigneeUid(prev, member.uid)
                                )
                              }
                              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-medium truncate">
                                {member.displayName || member.email || member.uid}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {member.email || member.uid} · {member.role}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                      {orgMembers.length === 0 && (
                        <p className="px-3 py-4 text-center text-xs text-slate-500">
                          ยังไม่มีสมาชิกในองค์กรนี้ (เลือกเป็น 0 คนได้ หรือเชิญสมาชิกเพิ่มในแท็บ ทีมและลิงก์เชิญ)
                        </p>
                      )}
                      {orgMembers.length > 0 && filteredOrgMembers.length === 0 && (
                        <p className="px-3 py-4 text-center text-xs text-slate-500">
                          ไม่พบสมาชิกที่ค้นหา
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <select
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as ProjectTask['priority'])}
                aria-label="ระดับความสำคัญ"
                className="sm:col-span-2 min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="low">ปกติ</option>
                <option value="medium">ปานกลาง</option>
                <option value="high">สำคัญ</option>
                <option value="urgent">เร่งด่วน</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-4 relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={newTaskLocation}
                  onChange={(e) => setNewTaskLocation(e.target.value)}
                  maxLength={200}
                  placeholder="สถานที่จัดกิจกรรม (ไม่บังคับ)"
                  aria-label="สถานที่จัดกิจกรรม/อีเว้นท์ (ไม่บังคับ)"
                  className="w-full min-h-[40px] pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="sm:col-span-4 relative">
                <Video className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={newTaskMeetingLink}
                  onChange={(e) => setNewTaskMeetingLink(e.target.value)}
                  maxLength={500}
                  placeholder="ลิงก์ประชุมออนไลน์ (ไม่บังคับ)"
                  aria-label="ลิงก์ประชุมออนไลน์ (ไม่บังคับ)"
                  className="w-full min-h-[40px] pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="sm:col-span-4 flex flex-wrap items-center gap-3 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50">
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="new-task-pricing"
                    value="free"
                    checked={newTaskPricingType === 'free'}
                    onChange={() => {
                      setNewTaskPricingType('free');
                      setNewTaskFeeAmount('');
                    }}
                    className="w-3.5 h-3.5 text-blue-600 focus:ring-blue-600"
                  />
                  <span>เข้าร่วมฟรี</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="new-task-pricing"
                    value="paid"
                    checked={newTaskPricingType === 'paid'}
                    onChange={() => setNewTaskPricingType('paid')}
                    className="w-3.5 h-3.5 text-blue-600 focus:ring-blue-600"
                  />
                  <span>มีค่าใช้จ่าย</span>
                </label>
                {newTaskPricingType === 'paid' && (
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step="1"
                    value={newTaskFeeAmount}
                    onChange={(e) => setNewTaskFeeAmount(e.target.value)}
                    placeholder="บาท (ถ้ามี)"
                    aria-label="จำนวนค่าใช้จ่าย (บาท)"
                    className="w-24 min-h-[30px] px-2 py-1 text-xs font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  />
                )}
              </div>
            </div>

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="new-task-start-date"
                    className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap"
                  >
                    วันเริ่ม
                  </label>
                  <input
                    id="new-task-start-date"
                    type="date"
                    value={newTaskStartDate}
                    onChange={(e) => setNewTaskStartDate(e.target.value)}
                    aria-label="วันเริ่มกิจกรรม/อีเว้นท์"
                    className="min-h-[40px] px-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="new-task-end-date"
                    className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap"
                  >
                    วันสิ้นสุด
                  </label>
                  <input
                    id="new-task-end-date"
                    type="date"
                    min={newTaskStartDate || undefined}
                    value={newTaskEndDate}
                    onChange={(e) => setNewTaskEndDate(e.target.value)}
                    aria-label="วันสิ้นสุดกิจกรรม/อีเว้นท์"
                    className="min-h-[40px] px-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <label className="inline-flex items-center gap-2 min-h-[36px] text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={newTaskUnlimited}
                    onChange={(e) => setNewTaskUnlimited(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>ไม่จำกัดผู้เข้าร่วม</span>
                </label>

                {!newTaskUnlimited && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="new-task-max-pax"
                      className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap"
                    >
                      จำนวนผู้เข้าร่วม (1 ถึง N):
                    </label>
                    <input
                      id="new-task-max-pax"
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={newTaskMaxPax}
                      onChange={(e) => setNewTaskMaxPax(e.target.value)}
                      placeholder="1..N"
                      className="w-28 min-h-[40px] px-3 py-1.5 text-xs font-mono-tabular rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <span className="text-xs text-slate-500">คน</span>
                  </div>
                )}

                {newTaskAssigneeIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {resolveOrgAssignees(newTaskAssigneeIds, orgMembers).assigneeIds.map(
                      (uid, idx) => {
                        const name =
                          resolveOrgAssignees(newTaskAssigneeIds, orgMembers).assigneeNames[idx] ||
                          uid;
                        return (
                          <button
                            key={uid}
                            type="button"
                            onClick={() =>
                              setNewTaskAssigneeIds((prev) => prev.filter((id) => id !== uid))
                            }
                            title="คลิกเพื่อนำออก"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[11px] font-medium hover:bg-blue-100 dark:hover:bg-blue-900/60"
                          >
                            <span className="truncate max-w-[140px]">{name}</span>
                            <X className="w-3 h-3 shrink-0" />
                          </button>
                        );
                      }
                    )}
                  </div>
                )}
              </div>

              <button
                type="submit"
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                เพิ่มกิจกรรม/อีเว้นท์
              </button>
            </div>
          </form>

          {taskViewMode === 'board' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {taskColumns.map((col) => {
                const colTasks = tasks.filter((t) => t.status === col.key);
                return (
                  <div
                    key={col.key}
                    className="bg-slate-100/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between px-1">
                      <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {col.label}
                      </h3>
                      <span className="text-xs font-mono-tabular text-slate-500">
                        {colTasks.length}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {colTasks.map((task) => {
                        const safeMeetingUrl = getSafeMeetingUrl(task.meetingLink);
                        return (
                        <div
                          key={task.id}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                              {task.title}
                            </p>
                            <div className="flex items-center gap-0.5 -mr-2 -mt-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditTaskModal(task)}
                                aria-label="แก้ไขกิจกรรม/อีเว้นท์"
                                className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTask(task)}
                                aria-label="ลบกิจกรรม/อีเว้นท์"
                                className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {task.description && (
                            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                              {task.description}
                            </p>
                          )}

                          <div className="space-y-1 text-xs text-slate-500">
                            <p className="text-slate-600 dark:text-slate-300">
                              {formatTaskAssigneesLabel(task)}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{formatTaskCapacityLabel(task)}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  task.pricingType === 'paid'
                                    ? 'text-amber-700 dark:text-amber-400 font-medium'
                                    : 'text-teal-700 dark:text-teal-400 font-medium'
                                }
                              >
                                {formatTaskPricingLabel(task)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  task.priority === 'urgent'
                                    ? 'text-red-600 font-medium'
                                    : task.priority === 'high'
                                    ? 'text-amber-600 font-medium'
                                    : ''
                                }
                              >
                                {task.priority === 'urgent'
                                  ? 'เร่งด่วน'
                                  : task.priority === 'high'
                                  ? 'สำคัญ'
                                  : task.priority === 'medium'
                                  ? 'ปานกลาง'
                                  : 'ปกติ'}
                              </span>
                              {formatTaskDateRangeLabel(task) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-tabular">
                                    {formatTaskDateRangeLabel(task)}
                                  </span>
                                </>
                              )}
                            </div>
                            {(task.location || safeMeetingUrl) && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                                {task.location && (
                                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                                    <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                    <span className="truncate max-w-[180px]">{task.location}</span>
                                  </span>
                                )}
                                {safeMeetingUrl && (
                                  <a
                                    href={safeMeetingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                                  >
                                    <Video className="w-3 h-3 shrink-0" />
                                    <span>ลิงก์ประชุม</span>
                                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                  </a>
                                )}
                              </div>
                            )}
                          </div>

                          <select
                            value={task.status}
                            onChange={(e) =>
                              void handleUpdateTaskStatus(task, e.target.value as ProjectTask['status'])
                            }
                            aria-label="เปลี่ยนสถานะกิจกรรม/อีเว้นท์"
                            className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                          >
                            {taskColumns.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                ย้ายไป: {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        );
                      })}
                      {colTasks.length === 0 && (
                        <p className="text-xs text-slate-400 text-center py-6">
                          ไม่มีกิจกรรม/อีเว้นท์ในคอลัมน์นี้
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
              {tasks.map((task) => {
                const safeMeetingUrl = getSafeMeetingUrl(task.meetingLink);
                return (
                <div
                  key={task.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {task.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="text-slate-600 dark:text-slate-300">
                        {formatTaskAssigneesLabel(task)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTaskCapacityLabel(task)}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          task.pricingType === 'paid'
                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                            : 'text-teal-700 dark:text-teal-400 font-medium'
                        }
                      >
                        {formatTaskPricingLabel(task)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {task.priority === 'urgent'
                          ? 'เร่งด่วน'
                          : task.priority === 'high'
                          ? 'สำคัญ'
                          : task.priority === 'medium'
                          ? 'ปานกลาง'
                          : 'ปกติ'}
                      </span>
                      {formatTaskDateRangeLabel(task) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {formatTaskDateRangeLabel(task)}
                          </span>
                        </>
                      )}
                      {task.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{task.location}</span>
                          </span>
                        </>
                      )}
                      {safeMeetingUrl && (
                        <>
                          <span aria-hidden="true">·</span>
                          <a
                            href={safeMeetingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                          >
                            <Video className="w-3 h-3 shrink-0" />
                            <span>ลิงก์ประชุม</span>
                            <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={task.status}
                      onChange={(e) =>
                        void handleUpdateTaskStatus(task, e.target.value as ProjectTask['status'])
                      }
                      aria-label="สถานะกิจกรรม/อีเว้นท์"
                      className="min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      {taskColumns.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => openEditTaskModal(task)}
                      aria-label="แก้ไขกิจกรรม/อีเว้นท์"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-blue-600"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTask(task)}
                      aria-label="ลบกิจกรรม/อีเว้นท์"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                );
              })}
              {tasks.length === 0 && (
                <p className="p-8 text-center text-xs text-slate-500">
                  ยังไม่มีกิจกรรม/อีเว้นท์ในโครงการนี้
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: DISCUSSION THREADS (NO VOICE/VIDEO CALL) */}
      {activeTab === 'threads' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <form
              onSubmit={handleCreateThread}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                เปิดกระทู้พูดคุยใหม่
              </h3>
              <input
                type="text"
                required
                value={newThreadTitle}
                onChange={(e) => setNewThreadTitle(e.target.value)}
                placeholder="หัวข้อกระทู้..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newThreadCategory}
                  onChange={(e) => setNewThreadCategory(e.target.value)}
                  placeholder="หมวดหมู่"
                  className="w-full min-w-0 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <select
                  value={newThreadLinkedTask}
                  onChange={(e) => setNewThreadLinkedTask(e.target.value)}
                  className="w-full min-w-0 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">เชื่อมโยงกิจกรรม/อีเว้นท์ (ถ้ามี)</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title.slice(0, 40)}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                required
                rows={3}
                value={newThreadBody}
                onChange={(e) => setNewThreadBody(e.target.value)}
                placeholder="รายละเอียดประเด็นที่ต้องการปรึกษาทีม..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <button
                type="submit"
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                ตั้งกระทู้
              </button>
            </form>

            <div className="space-y-2.5">
              {threads.map((th) => (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => setSelectedThread(th)}
                  className={`w-full text-left p-4 rounded-2xl border transition-colors ${
                    selectedThread?.id === th.id
                      ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{th.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{th.authorName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{th.replyCount || 0} ความเห็น</span>
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {th.title}
                  </h4>
                </button>
              ))}
              {threads.length === 0 && (
                <p className="text-xs text-slate-500 text-center py-8">
                  ยังไม่มีกระทู้ในโครงการนี้
                </p>
              )}
            </div>
          </div>

          <div className="lg:col-span-7">
            {selectedThread ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{selectedThread.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>โดย {selectedThread.authorName}</span>
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {selectedThread.title}
                  </h3>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                    {selectedThread.body}
                  </p>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
                  {threadComments.map((c) => (
                    <div
                      key={c.id}
                      className="py-3.5 first:pt-0 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {c.authorName}
                        </span>
                        <span className="font-mono-tabular">
                          {formatDateTimeDDMMYYYY(c.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{c.body}</p>
                    </div>
                  ))}
                  {threadComments.length === 0 && (
                    <p className="py-4 text-xs text-slate-400">ยังไม่มีความคิดเห็น</p>
                  )}
                </div>

                <form onSubmit={handleAddComment} className="flex items-center gap-2 pt-2 min-w-0">
                  <input
                    type="text"
                    required
                    value={newCommentBody}
                    onChange={(e) => setNewCommentBody(e.target.value)}
                    placeholder="พิมพ์ความเห็นตอบกลับ..."
                    className="flex-1 min-w-0 min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    ส่ง
                  </button>
                </form>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-500">
                เลือกกระทู้ทางด้านซ้ายเพื่ออ่านและร่วมพูดคุยกับทีมงาน
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: WEB 1 CMS PUBLISHER (CAMPAIGN PROMO + ARTICLES + EDITOR APPROVAL) */}
      {activeTab === 'cms' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                บทบาทของคุณ:{' '}
                <strong className="text-slate-800 dark:text-slate-200 font-mono">
                  {userRole}
                </strong>
              </span>
              <span>
                {isEditorOrAbove
                  ? 'สิทธิ์ Editor/Lead/Admin: อนุมัติเผยแพร่และแก้ไขโพสต์ที่เผยแพร่แล้วได้ทันที'
                  : 'สิทธิ์ Member: ร่างและส่งคำขออนุมัติเผยแพร่ให้ Editor/Lead/Admin ตรวจ'}
              </span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setCmsMode('campaign')}
                className={`flex-1 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                  cmsMode === 'campaign'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                กิจกรรมเปิดรับสมัคร
              </button>
              <button
                type="button"
                onClick={() => setCmsMode('recap')}
                className={`flex-1 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                  cmsMode === 'recap'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                ข่าวและสรุปผลโครงการ
              </button>
            </div>

            {cmsNotice && (
              <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 rounded-xl p-3">
                {cmsNotice}
              </p>
            )}
            {cmsError && (
              <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
                {cmsError}
              </p>
            )}

            {cmsMode === 'campaign' ? (
              <form onSubmit={handlePublishCampaign} className="space-y-3.5">
                {editingCampaignId && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
                    <span>กำลังแก้ไขกิจกรรม: {campTitle}</span>
                    <button
                      type="button"
                      onClick={resetCampaignForm}
                      className="underline font-medium"
                    >
                      ยกเลิกการแก้ไข
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    ชื่อกิจกรรมที่จะแสดงบนเว็บข่าว (Portal)
                  </label>
                  <input
                    type="text"
                    required
                    value={campTitle}
                    onChange={(e) => setCampTitle(e.target.value)}
                    placeholder="เช่น เวิร์กชอปออกแบบเมืองสีเขียว รุ่นที่ 5"
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    คำโปรยชวนเข้าร่วม
                  </label>
                  <input
                    type="text"
                    required
                    value={campSummary}
                    onChange={(e) => setCampSummary(e.target.value)}
                    placeholder="สรุปสั้นๆ 1-2 บรรทัด"
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <textarea
                  rows={3}
                  value={campContent}
                  onChange={(e) => setCampContent(e.target.value)}
                  placeholder="รายละเอียดกำหนดการและสิ่งที่ผู้เข้าร่วมจะได้รับ..."
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      วันเวลาเริ่ม (startAt) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={campStartLocal}
                      onChange={(e) => setCampStartLocal(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      วันเวลาสิ้นสุด (endAt) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={campEndLocal}
                      onChange={(e) => setCampEndLocal(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      ข้อความวัน-เวลาแสดงผลบนการ์ด
                    </label>
                    <input
                      type="text"
                      value={campDate}
                      onChange={(e) => setCampDate(e.target.value)}
                      placeholder="เช่น 19/12/2026 · 09:00 - 12:00 น."
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      สถานที่จัดกิจกรรม
                    </label>
                    <input
                      type="text"
                      value={campLocation}
                      onChange={(e) => setCampLocation(e.target.value)}
                      placeholder="สถานที่"
                      className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-4 border-y border-slate-100 dark:border-slate-800 items-end">
                  <div className="flex items-center min-h-[44px] sm:min-h-[40px]">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={campCapMode === 'unlimited'}
                        onChange={(e) =>
                          setCampCapMode(e.target.checked ? 'unlimited' : 'limited')
                        }
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span>ไม่จำกัดผู้เข้าร่วม</span>
                    </label>
                  </div>
                  {campCapMode === 'limited' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        จำนวนผู้เข้าร่วมสูงสุด (1 ถึง N คน)
                      </label>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        required
                        value={campMaxPax}
                        onChange={(e) => setCampMaxPax(e.target.value)}
                        placeholder="ระบุ 1..N"
                        className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      ภาพหน้าปก
                    </label>
                    <select
                      value={campCover}
                      onChange={(e) => setCampCover(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value={URBAN_FOREST_IMG}>กิจกรรมปลูกป่าชุมชน</option>
                      <option value={DIGITAL_RIGHTS_IMG}>เวิร์กชอปดิจิทัล</option>
                      <option value={HERO_CIVIC_IMG}>ประชุมวางแผนภาคพลเมือง</option>
                      <option value={CLIMATE_RECAP_IMG}>เวทีสาธารณะ</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <select
                    value={campStatus}
                    onChange={(e) => setCampStatus(e.target.value as Campaign['status'])}
                    className="w-full sm:w-auto min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {isEditorOrAbove && (
                      <option value="published">เผยแพร่ทันทีบนเว็บข่าว (Portal)</option>
                    )}
                    <option value="pending_review">ส่งขออนุมัติเผยแพร่ (Pending Review)</option>
                    <option value="draft">บันทึกเป็นฉบับร่าง (Draft)</option>
                    {isEditorOrAbove && editingCampaignId && (
                      <option value="closed">ปิดรับสมัคร (Closed)</option>
                    )}
                  </select>
                  <button
                    type="submit"
                    className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150 inline-flex items-center justify-center gap-2"
                  >
                    <Megaphone className="w-4 h-4" />
                    {editingCampaignId
                      ? 'บันทึกการแก้ไขกิจกรรม'
                      : isEditorOrAbove && campStatus === 'published'
                      ? 'เผยแพร่กิจกรรมขึ้นเว็บข่าว (Portal)'
                      : 'บันทึก / ส่งขออนุมัติ'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handlePublishRecap} className="space-y-3.5">
                {editingArticleId && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
                    <span>กำลังแก้ไขบทความ: {recapTitle}</span>
                    <button
                      type="button"
                      onClick={resetRecapForm}
                      className="underline font-medium"
                    >
                      ยกเลิกการแก้ไข
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    พาดหัวข่าว / บทความ
                  </label>
                  <input
                    type="text"
                    required
                    value={recapTitle}
                    onChange={(e) => setRecapTitle(e.target.value)}
                    placeholder="เช่น สรุปผลกิจกรรม: อาสาสมัคร 120 คนร่วมฟื้นฟูสวนชุมชนสำเร็จ"
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={recapExcerpt}
                  onChange={(e) => setRecapExcerpt(e.target.value)}
                  placeholder="บทคัดย่อสั้นๆ สำหรับการ์ดข่าวบนเว็บข่าว (Portal)"
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <textarea
                  required
                  rows={5}
                  value={recapContent}
                  onChange={(e) => setRecapContent(e.target.value)}
                  placeholder="เล่าผลลัพธ์ ตัวเลขผู้เข้าร่วม และก้าวต่อไปหลังจบโครงการ..."
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={recapType}
                    onChange={(e) => setRecapType(e.target.value as Article['articleType'])}
                    className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="project_recap">สรุปผลโครงการ</option>
                    <option value="news">ข่าวสารองค์กร</option>
                    <option value="campaign_promo">ประชาสัมพันธ์กิจกรรม</option>
                  </select>
                  <input
                    type="text"
                    value={recapCategory}
                    onChange={(e) => setRecapCategory(e.target.value)}
                    placeholder="หมวดหมู่"
                    className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <select
                    value={recapCover}
                    onChange={(e) => setRecapCover(e.target.value)}
                    className="w-full min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value={CLIMATE_RECAP_IMG}>เวทีสรุปผลสาธารณะ</option>
                    <option value={URBAN_FOREST_IMG}>ภาพลงพื้นที่ปลูกป่า</option>
                    <option value={DIGITAL_RIGHTS_IMG}>ภาพเวิร์กชอป</option>
                    <option value={HERO_CIVIC_IMG}>ภาพทีมวางแผน</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <select
                    value={recapStatus}
                    onChange={(e) =>
                      setRecapStatus(e.target.value as 'draft' | 'pending_review' | 'published')
                    }
                    className="w-full sm:w-auto min-w-0 min-h-[44px] sm:min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {isEditorOrAbove && (
                      <option value="published">เผยแพร่ทันทีบนเว็บข่าว (Portal)</option>
                    )}
                    <option value="pending_review">ส่งขออนุมัติเผยแพร่ (Pending Review)</option>
                    <option value="draft">บันทึกเป็นฉบับร่าง (Draft)</option>
                  </select>
                  <button
                    type="submit"
                    className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 active:scale-[0.98] transition-all duration-150 inline-flex items-center justify-center gap-2"
                  >
                    <FilePlus2 className="w-4 h-4" />
                    {editingArticleId
                      ? 'บันทึกการแก้ไขข่าว'
                      : isEditorOrAbove && recapStatus === 'published'
                      ? 'เผยแพร่ข่าวขึ้นเว็บข่าว (Portal)'
                      : 'บันทึก / ส่งขออนุมัติ'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="lg:col-span-5 space-y-4">
            {/* Pending Review Queue */}
            {(campaigns.some((c) => c.status === 'pending_review') ||
              articles.some((a) => a.status === 'pending_review')) && (
              <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  คิวรออนุมัติเผยแพร่ (Pending Review)
                </h3>
                <div className="divide-y divide-amber-200/70 dark:divide-amber-900/60">
                  {campaigns
                    .filter((c) => c.status === 'pending_review')
                    .map((c) => (
                      <div key={c.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                        <div>
                          <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            กิจกรรม · รออนุมัติ
                          </p>
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                            {c.title}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleEditCampaign(c)}
                            className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            แก้ไข
                          </button>
                          {isEditorOrAbove && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleCampaignStatusChange(c, 'published')}
                                className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                              >
                                อนุมัติและเผยแพร่
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCampaignStatusChange(c, 'draft')}
                                className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                              >
                                ส่งกลับ Draft
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  {articles
                    .filter((a) => a.status === 'pending_review')
                    .map((a) => (
                      <div key={a.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                        <div>
                          <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            บทความ · รออนุมัติ
                          </p>
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                            {a.title}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleEditArticle(a)}
                            className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            แก้ไข
                          </button>
                          {isEditorOrAbove && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleArticleStatusChange(a, 'published')}
                                className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                              >
                                อนุมัติและเผยแพร่
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleArticleStatusChange(a, 'draft')}
                                className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                              >
                                ส่งกลับ Draft
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                กิจกรรมทั้งหมด ({campaigns.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {campaigns.map((c) => {
                  const canEditItem =
                    isEditorOrAbove || c.status === 'draft' || c.status === 'pending_review';
                  const syncFailedOrPending =
                    c.status === 'published' && c.calendarSyncStatus !== 'synced';
                  return (
                    <div
                      key={c.id}
                      className="py-3.5 first:pt-0 last:pb-0 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {c.title}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {c.status === 'published'
                              ? 'เผยแพร่แล้ว'
                              : c.status === 'pending_review'
                              ? 'รออนุมัติ'
                              : 'ฉบับร่าง'}
                            {c.status === 'published' && (
                              <>
                                {' · '}
                                <span
                                  className={
                                    c.calendarSyncStatus === 'synced'
                                      ? 'text-teal-700 dark:text-teal-400 font-medium'
                                      : 'text-amber-700 dark:text-amber-400 font-medium'
                                  }
                                >
                                  {c.calendarSyncStatus === 'synced'
                                    ? 'ซิงก์ปฏิทินแล้ว'
                                    : 'รอซิงก์ปฏิทิน'}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      {syncFailedOrPending && c.calendarSyncError && (
                        <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg px-2.5 py-1.5">
                          {c.calendarSyncError}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
                        <span>
                          {c.capacityMode === 'unlimited'
                            ? `ผู้สมัคร ${c.confirmedCount || 0} · ผู้เข้าร่วม ${c.checkedInCount || 0} (ไม่จำกัด)`
                            : `ผู้สมัคร ${c.confirmedCount || 0}/${c.maxParticipants} · ผู้เข้าร่วม ${c.checkedInCount || 0}`}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {syncFailedOrPending && isEditorOrAbove && (
                            <button
                              type="button"
                              disabled={syncingCampaignId === c.id}
                              onClick={() => void handleRetryCalendarSync(c)}
                              className="min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-900 dark:text-amber-200 inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  syncingCampaignId === c.id ? 'animate-spin' : ''
                                }`}
                              />
                              ซิงก์ซ้ำ
                            </button>
                          )}
                          {canEditItem ? (
                            <button
                              type="button"
                              onClick={() => handleEditCampaign(c)}
                              className="min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              แก้ไข
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              เผยแพร่แล้ว (Editor+ แก้ได้)
                            </span>
                          )}
                          {isEditorOrAbove && c.status === 'published' && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignStatusChange(c, 'draft')}
                              className="min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              ซ่อนเป็น Draft
                            </button>
                          )}
                          {isEditorOrAbove && c.status === 'draft' && (
                            <button
                              type="button"
                              onClick={() => void handleCampaignStatusChange(c, 'published')}
                              className="min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                            >
                              เผยแพร่
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                ข่าวและสรุปผล ({articles.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {articles.map((a) => {
                  const artStatus = a.status || (a.published ? 'published' : 'draft');
                  const canEditArt =
                    isEditorOrAbove || artStatus === 'draft' || artStatus === 'pending_review';
                  return (
                    <div key={a.id} className="text-xs py-3 first:pt-0 last:pb-0 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{a.title}</p>
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            artStatus === 'published'
                              ? 'text-teal-700 dark:text-teal-400'
                              : artStatus === 'pending_review'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {artStatus === 'published'
                            ? 'เผยแพร่แล้ว'
                            : artStatus === 'pending_review'
                            ? 'รออนุมัติ'
                            : 'ฉบับร่าง'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                        <span>
                          {a.articleType === 'project_recap' ? 'สรุปผลโครงการ' : 'ข่าวสาร'} ·{' '}
                          {a.category}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {canEditArt && (
                            <button
                              type="button"
                              onClick={() => handleEditArticle(a)}
                              className="min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              แก้ไข
                            </button>
                          )}
                          {isEditorOrAbove && artStatus === 'published' && (
                            <button
                              type="button"
                              onClick={() => void handleArticleStatusChange(a, 'draft')}
                              className="min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              ซ่อน
                            </button>
                          )}
                          {isEditorOrAbove && artStatus === 'draft' && (
                            <button
                              type="button"
                              onClick={() => void handleArticleStatusChange(a, 'published')}
                              className="min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                            >
                              เผยแพร่
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: ONSITE CHECK-IN DESK & REGISTRATIONS */}
      {activeTab === 'registrations' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
            <div className="flex flex-wrap items-center gap-3 min-w-0 w-full sm:w-auto">
              <select
                value={selectedCampaignId}
                onChange={(e) => setSelectedCampaignId(e.target.value)}
                aria-label="เลือกแคมเปญ"
                className="w-full sm:w-auto max-w-full min-w-0 px-3 py-2 text-sm font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              {selectedCampaign && (
                <span className="text-xs text-slate-500 tabular-nums">
                  {selectedCampaign.capacityMode === 'unlimited'
                    ? 'ไม่จำกัดจำนวน'
                    : `โควตา ${selectedCampaign.maxParticipants} ที่นั่ง`}{' '}
                  · ผู้สมัคร {computeCampaignCountsFromRegistrations(registrations).applicantCount} ·
                  เช็กอินเข้าร่วมแล้ว {computeCampaignCountsFromRegistrations(registrations).checkedInCount}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setScannerError('');
                  setShowQrScanner(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5"
              >
                <Camera className="w-3.5 h-3.5" />
                เปิดกล้องสแกน QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeskError('');
                  setShowWalkInModal(true);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                เพิ่มผู้เข้าร่วม Walk-in
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {/* Search & Quick Ticket Check-in Bar */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={regSearchQuery}
                onChange={(e) => setRegSearchQuery(e.target.value)}
                placeholder="ค้นหาด้วย ชื่อ-นามสกุล, LINE ID, อีเมล, เบอร์โทร หรือรหัสตั๋ว..."
                className="w-full pl-10 pr-4 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              />
            </div>

            <form onSubmit={handleQuickTicketCheckIn} className="lg:col-span-6 flex items-center gap-2 min-w-0">
              <div className="relative flex-1 min-w-0">
                <QrCode className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={ticketCodeInput}
                  onChange={(e) => setTicketCodeInput(e.target.value)}
                  placeholder="กรอกรหัสตั๋ว (เช่น CH-A9F2K1) เพื่อเช็กอินทันที..."
                  className="w-full min-w-0 pl-10 pr-4 py-2.5 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                />
              </div>
              <button
                type="submit"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 whitespace-nowrap"
              >
                เช็กอินรหัสตั๋ว
              </button>
            </form>
          </div>

          {deskWarning && (
            <div className="flex items-start gap-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl p-3.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{deskWarning}</span>
            </div>
          )}
          {deskNotice && (
            <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 rounded-xl p-3">
              {deskNotice}
            </p>
          )}
          {deskError && (
            <p className="text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-3">
              {deskError}
            </p>
          )}

          <div
            role="tablist"
            aria-label="ตัวกรองรายชื่อผู้สมัคร"
            className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl overflow-x-auto w-fit max-w-full scroll-px-1 no-scrollbar"
          >
            {[
              { id: 'all' as const, label: 'ทั้งหมด', count: registrations.length },
              {
                id: 'confirmed' as const,
                label: 'รอเช็กอิน',
                count: registrations.filter((r) => r.status === 'confirmed').length,
              },
              {
                id: 'checked_in' as const,
                label: 'เช็กอินแล้ว',
                count: registrations.filter((r) => r.status === 'checked_in').length,
              },
              {
                id: 'walk_in' as const,
                label: 'Walk-in',
                count: registrations.filter((r) => r.registrationSource === 'walk_in').length,
              },
              {
                id: 'cancelled' as const,
                label: 'ยกเลิกแล้ว',
                count: registrations.filter((r) => r.status === 'cancelled').length,
              },
            ].map((f) => {
              const isSelected = regFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setRegFilter(f.id)}
                  className={`min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1 tabular-nums ${
                    isSelected
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{f.label}</span>
                  <span>({f.count})</span>
                </button>
              );
            })}
          </div>

          {/* Responsive Card List for Onsite Check-in & Registrations */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
            {filteredRegistrations.map((reg) => (
              <div
                key={reg.uid}
                className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {reg.participantCode || reg.uid.slice(0, 8).toUpperCase()}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500">
                      {reg.registrationSource === 'walk_in' ? 'Walk-in หน้างาน' : 'ลงทะเบียนล่วงหน้า'}
                    </span>
                    <span aria-hidden="true">·</span>
                    {reg.status === 'checked_in' ? (
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        เช็กอินแล้ว
                        {reg.checkedInAt ? ` (${formatTimeHHMM(reg.checkedInAt)})` : ''}
                      </span>
                    ) : reg.status === 'confirmed' ? (
                      <span className="font-medium text-blue-600 dark:text-blue-400">
                        รอเช็กอิน
                      </span>
                    ) : reg.status === 'cancelled' ? (
                      <span className="text-slate-400">ยกเลิกสิทธิ์แล้ว</span>
                    ) : (
                      <span className="text-slate-500">{reg.status}</span>
                    )}
                  </div>

                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {reg.fullName}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    {reg.lineUserId && (
                      <span className="font-mono text-teal-700 dark:text-teal-400">
                        LINE: {reg.lineUserId}
                      </span>
                    )}
                    {reg.contactPhone && (
                      <span className="font-mono">{reg.contactPhone}</span>
                    )}
                    {reg.contactEmail && <span>{reg.contactEmail}</span>}
                  </div>
                  {reg.note && (
                    <p className="text-xs text-slate-400">หมายเหตุ: {reg.note}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {reg.status === 'confirmed' ? (
                    <button
                      type="button"
                      onClick={() => void handleCheckInByReg(reg)}
                      className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      เช็กอินหน้างาน
                    </button>
                  ) : reg.status === 'checked_in' ? (
                    <button
                      type="button"
                      onClick={() => void handleUndoCheckIn(reg)}
                      className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-medium hover:bg-amber-50 dark:hover:bg-amber-950/30 inline-flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Undo เช็กอิน
                    </button>
                  ) : (
                    <span className="text-xs text-slate-400">-</span>
                  )}
                </div>
              </div>
            ))}
            {filteredRegistrations.length === 0 && (
              <p className="px-4 py-10 text-center text-xs text-slate-500">
                ไม่พบรายชื่อผู้สมัครที่ตรงกับเงื่อนไข
              </p>
            )}
          </div>
        </section>
      )}

      {/* TAB 5: GOOGLE DRIVE WORKSPACE */}
      {activeTab === 'drive' && <DriveWorkspace />}

      {/* TAB 6: GOOGLE CALENDAR WORKSPACE */}
      {activeTab === 'calendar' && (
        <CalendarWorkspace mode="hub" campaigns={campaigns} tasks={tasks} />
      )}

      {/* TAB 7: ORG TEAM, AUTO-INVITE LINKS & RBAC */}
      {activeTab === 'roles' && canManageTeamInvites && (
        <section className="space-y-6">
          {teamNotice && (
            <p className="text-xs text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 rounded-xl p-3">
              {teamNotice}
            </p>
          )}

          {/* Auto-Invite Link Generator */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  ลิงก์เชิญเข้าร่วมองค์กรอัตโนมัติ (Auto-Invite)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ผู้ที่กดลิงก์เชิญจะเข้าร่วมองค์กร "{activeOrg?.name || 'Change makers'}" ในบทบาท member ทันที โดยยังคงองค์กรหลักเดิมไว้
                </p>
              </div>
              <form onSubmit={handleCreateInviteLink} className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  value={inviteExpiresDays}
                  onChange={(e) => setInviteExpiresDays(Number(e.target.value))}
                  aria-label="อายุลิงก์เชิญ"
                  className="min-h-[44px] min-w-0 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value={1}>หมดอายุ 1 วัน</option>
                  <option value={7}>หมดอายุ 7 วัน</option>
                  <option value={30}>หมดอายุ 30 วัน</option>
                </select>
                <button
                  type="submit"
                  disabled={inviteBusy}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                >
                  <Link2 className="w-4 h-4" />
                  {inviteBusy ? 'กำลังสร้าง...' : 'สร้างลิงก์เชิญใหม่'}
                </button>
              </form>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {orgInvites.map((inv) => {
                const fullUrl = `${window.location.origin}/join/${inv.inviteCode}`;
                return (
                  <div
                    key={inv.inviteCode}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {inv.inviteCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            inv.isActive
                              ? 'text-teal-700 dark:text-teal-400 font-medium'
                              : 'text-slate-400'
                          }
                        >
                          {inv.isActive ? 'ใช้งานได้' : 'ปิดใช้งานแล้ว'}
                        </span>
                        {inv.expiresAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-500">
                              หมดอายุ {formatDateDDMMYYYY(inv.expiresAt)}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs font-mono text-slate-500 truncate">{fullUrl}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyInviteLink(inv.inviteCode)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {copiedInviteCode === inv.inviteCode ? (
                          <Check className="w-3.5 h-3.5 text-teal-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedInviteCode === inv.inviteCode ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleInviteActive(inv)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {inv.isActive ? 'ปิดลิงก์' : 'เปิดใช้งาน'}
                      </button>
                    </div>
                  </div>
                );
              })}
              {orgInvites.length === 0 && (
                <p className="p-6 text-center text-xs text-slate-400">
                  ยังไม่มีลิงก์เชิญสำหรับองค์กรนี้
                </p>
              )}
            </div>
          </div>

          {/* Organization Google Calendar Setting (Admin) */}
          {isAdmin && (
            <form
              onSubmit={handleSaveOrgCalendarId}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3"
            >
              <div className="flex-1 space-y-1">
                <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Google Calendar ID สำหรับซิงก์กิจกรรมขององค์กร
                </label>
                <p className="text-xs text-slate-500">
                  ค่าเริ่มต้นคือ <span className="font-mono">primary</span> หรือระบุ Calendar ID ของปฏิทินทีมงานเพื่อซิงก์อัตโนมัติเมื่ออนุมัติโพสต์กิจกรรม
                </p>
                <input
                  type="text"
                  value={orgCalendarIdInput}
                  onChange={(e) => setOrgCalendarIdInput(e.target.value)}
                  placeholder="primary หรือ xxx@group.calendar.google.com"
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 mt-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={savingOrgCal}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap disabled:opacity-60"
              >
                {savingOrgCal ? 'กำลังบันทึก...' : 'บันทึก Calendar ID'}
              </button>
            </form>
          )}

          {/* Organization Members Card List */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                สมาชิกในองค์กร "{activeOrg?.name || 'Change makers'}" ({orgMembers.length})
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                บทบาท editor มีสิทธิ์ของ member ทั้งหมด (กิจกรรม/อีเว้นท์, กระดานพูดคุย, เช็กอิน, Drive, Calendar และคลังรหัสผ่าน) พร้อมสิทธิ์แก้ไขและอนุมัติโพสต์ขึ้นเว็บข่าว (Portal)
              </p>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {orgMembers.map((m) => (
                <div
                  key={m.uid}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {m.displayName || m.uid}
                    </p>
                    <p className="text-xs text-slate-500 font-mono truncate">
                      {m.email || m.uid} · เข้าร่วมผ่าน {m.joinedVia}
                    </p>
                  </div>
                  {isAdmin ? (
                    <select
                      value={m.role}
                      onChange={(e) =>
                        void handleOrgMemberRoleUpdate(
                          m,
                          e.target.value as Exclude<OrgRoleType, 'public'>
                        )
                      }
                      aria-label="บทบาทในองค์กร"
                      className="w-full sm:w-auto max-w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="member">member (งานทีม & คลังทีม)</option>
                      <option value="editor">editor (สิทธิ์ member + แก้ไขโพสต์ &amp; อนุมัติเว็บข่าว (Portal))</option>
                      <option value="lead">lead (หัวหน้าทีม & สร้างลิงก์เชิญ)</option>
                      <option value="admin">admin (ผู้ดูแลองค์กร)</option>
                    </select>
                  ) : (
                    <span className="text-xs font-mono font-medium text-blue-600">
                      {m.role}
                    </span>
                  )}
                </div>
              ))}
              {orgMembers.length === 0 && (
                <p className="p-8 text-center text-xs text-slate-500">
                  ยังไม่มีสมาชิกในองค์กรนี้
                </p>
              )}
            </div>
          </div>

          {/* Global Org Roles (Admin only) */}
          {isAdmin && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  บัญชีผู้ใช้ทั้งหมดในระบบกลาง ({orgRoles.length})
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  ผู้ใช้ที่สมัครจากเว็บข่าว (Portal) จะเริ่มเป็น public — Admin สามารถกำหนดบทบาทกลางได้ที่นี่
                </p>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {orgRoles.map((r) => (
                  <div
                    key={r.uid}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {r.displayName || r.uid}
                      </p>
                      <p className="text-xs font-mono text-slate-500 truncate">
                        {r.email || '-'}
                      </p>
                    </div>
                    <select
                      value={r.role}
                      onChange={(e) =>
                        void handleRoleUpdate(r, e.target.value as OrgRoleType)
                      }
                      aria-label="บทบาทกลาง"
                      className="w-full sm:w-auto max-w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="public">public (เข้าได้เฉพาะเว็บข่าว (Portal))</option>
                      <option value="member">member (ทีมงานเว็บบริหารกลุ่ม (Org) &amp; เว็บจัดเก็บแอคเคาท์ (Vault))</option>
                      <option value="editor">editor (สิทธิ์ member + แก้ไขโพสต์ &amp; อนุมัติเว็บข่าว (Portal))</option>
                      <option value="lead">lead (หัวหน้าทีม)</option>
                      <option value="admin">admin (ผู้ดูแลระบบ)</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Camera QR Scanner Modal */}
      {showQrScanner && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/70 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  สแกน QR Code เช็กอินหน้างาน
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowQrScanner(false)}
                aria-label="ปิดกล้องสแกน QR"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative aspect-[4/3] bg-slate-950 rounded-xl overflow-hidden flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {scannerStatus && (
              <p className="text-xs text-slate-600 dark:text-slate-300 text-center">
                {scannerStatus}
              </p>
            )}
            {scannerError && (
              <p className="text-xs text-red-600 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-2.5">
                {scannerError}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Walk-in Attendee Modal */}
      {showWalkInModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <UserPlus className="w-4 h-4 text-teal-600 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  เพิ่มผู้เข้าร่วม Walk-in หน้างาน
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowWalkInModal(false)}
                aria-label="ปิดหน้าต่าง Walk-in"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWalkIn} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อ-นามสกุลผู้เข้าร่วม <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={walkInName}
                  onChange={(e) => setWalkInName(e.target.value)}
                  placeholder="ชื่อ-นามสกุล"
                  className="w-full min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  LINE ID สำหรับติดต่อหน้างาน <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={walkInLineId}
                  onChange={(e) => setWalkInLineId(e.target.value)}
                  placeholder="@line_id"
                  className="w-full min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="tel"
                  value={walkInPhone}
                  onChange={(e) => setWalkInPhone(e.target.value)}
                  placeholder="เบอร์โทร (ถ้ามี)"
                  className="w-full min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  type="email"
                  value={walkInEmail}
                  onChange={(e) => setWalkInEmail(e.target.value)}
                  placeholder="อีเมล (ถ้ามี)"
                  className="w-full min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <input
                type="text"
                value={walkInNote}
                onChange={(e) => setWalkInNote(e.target.value)}
                placeholder="หมายเหตุหน้างาน (ถ้ามี)"
                className="w-full min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />

              <button
                type="submit"
                disabled={walkInBusy}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-teal-700 text-white text-sm font-medium hover:bg-teal-800 disabled:opacity-60"
              >
                {walkInBusy ? 'กำลังบันทึก...' : 'บันทึกและเช็กอิน Walk-in ทันที'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Edit Project Event (ProjectTask) Modal */}
      {editingTask && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Edit3 className="w-4 h-4 text-blue-600 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  แก้ไขกิจกรรม/อีเว้นท์
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                aria-label="ปิดหน้าต่างแก้ไขกิจกรรม/อีเว้นท์"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateTaskDetails} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  ชื่อกิจกรรม/อีเว้นท์ <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editTaskTitle}
                  onChange={(e) => setEditTaskTitle(e.target.value)}
                  className="w-full min-w-0 min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  รายละเอียดกิจกรรม/อีเว้นท์ (ถ้ามี)
                </label>
                <textarea
                  rows={3}
                  value={editTaskDesc}
                  onChange={(e) => setEditTaskDesc(e.target.value)}
                  placeholder="ระบุรายละเอียดเพิ่มเติม..."
                  className="w-full min-w-0 px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    สถานะ
                  </label>
                  <select
                    value={editTaskStatus}
                    onChange={(e) => setEditTaskStatus(e.target.value as ProjectTask['status'])}
                    className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {taskColumns.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    ความสำคัญ
                  </label>
                  <select
                    value={editTaskPriority}
                    onChange={(e) =>
                      setEditTaskPriority(e.target.value as ProjectTask['priority'])
                    }
                    className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="low">ปกติ</option>
                    <option value="medium">ปานกลาง</option>
                    <option value="high">สำคัญ</option>
                    <option value="urgent">เร่งด่วน</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    วันเริ่มกิจกรรม/อีเว้นท์
                  </label>
                  <input
                    type="date"
                    value={editTaskStartDate}
                    onChange={(e) => setEditTaskStartDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    วันสิ้นสุดกิจกรรม/อีเว้นท์
                  </label>
                  <input
                    type="date"
                    min={editTaskStartDate || undefined}
                    value={editTaskEndDate}
                    onChange={(e) => setEditTaskEndDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    สถานที่จัดกิจกรรม (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={editTaskLocation}
                    onChange={(e) => setEditTaskLocation(e.target.value)}
                    placeholder="เช่น อาคาร Civic Lab หรือ ออนไลน์"
                    className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    ลิงก์ประชุมออนไลน์ (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={editTaskMeetingLink}
                    onChange={(e) => setEditTaskMeetingLink(e.target.value)}
                    placeholder="https://meet.google.com/..."
                    className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  รูปแบบค่าใช้จ่ายในการเข้าร่วม
                </label>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="radio"
                      name="edit-task-pricing"
                      value="free"
                      checked={editTaskPricingType === 'free'}
                      onChange={() => {
                        setEditTaskPricingType('free');
                        setEditTaskFeeAmount('');
                      }}
                      className="w-4 h-4 text-blue-600 focus:ring-blue-600"
                    />
                    <span>เข้าร่วมฟรี</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="radio"
                      name="edit-task-pricing"
                      value="paid"
                      checked={editTaskPricingType === 'paid'}
                      onChange={() => setEditTaskPricingType('paid')}
                      className="w-4 h-4 text-blue-600 focus:ring-blue-600"
                    />
                    <span>มีค่าใช้จ่าย</span>
                  </label>
                  {editTaskPricingType === 'paid' && (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        step="1"
                        value={editTaskFeeAmount}
                        onChange={(e) => setEditTaskFeeAmount(e.target.value)}
                        placeholder="จำนวนเงิน (ถ้ามี)"
                        className="w-36 min-h-[38px] px-3 py-1.5 text-xs font-mono-tabular rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <span className="text-xs text-slate-500">บาท</span>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    ผู้รับผิดชอบจากสมาชิกในองค์กร ({editTaskAssigneeIds.length} คน)
                  </label>
                  {editTaskAssigneeIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEditTaskAssigneeIds([])}
                      className="text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      ล้างผู้รับผิดชอบ (0 คน)
                    </button>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl p-2 space-y-1 bg-slate-50/70 dark:bg-slate-800/50">
                  {orgMembers.map((member) => {
                    const checked = editTaskAssigneeIds.includes(member.uid);
                    return (
                      <label
                        key={member.uid}
                        className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg cursor-pointer text-xs ${
                          checked
                            ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                            : 'hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEditTaskAssigneeIds((prev) => toggleAssigneeUid(prev, member.uid))
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                        />
                        <span className="truncate flex-1 font-medium">
                          {member.displayName || member.email || member.uid}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {member.role}
                        </span>
                      </label>
                    );
                  })}
                  {orgMembers.length === 0 && (
                    <p className="text-xs text-slate-500 text-center py-3">
                      ยังไม่มีสมาชิกในองค์กรนี้ (บันทึกแบบ 0 ผู้รับผิดชอบได้)
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={editTaskUnlimited}
                    onChange={(e) => setEditTaskUnlimited(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>ไม่จำกัดผู้เข้าร่วม</span>
                </label>

                {!editTaskUnlimited && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      จำนวนผู้เข้าร่วม (1 ถึง N คน) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={editTaskMaxPax}
                      onChange={(e) => setEditTaskMaxPax(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono-tabular rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={editTaskBusy}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {editTaskBusy ? 'กำลังบันทึก...' : 'บันทึกกิจกรรม/อีเว้นท์'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
