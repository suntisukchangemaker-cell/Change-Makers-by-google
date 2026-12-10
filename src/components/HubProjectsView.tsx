import React, { useState } from 'react';
import {
  CheckSquare,
  Copy,
  Edit3,
  HardDrive,
  Kanban,
  Link2,
  List,
  Plus,
  Power,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { deleteDoc, deleteField, doc, setDoc, updateDoc } from 'firebase/firestore';
import type {
  DriveAttachmentRef,
  OrgInvite,
  OrgMember,
  OrgRoleType,
  Organization,
  Project,
  ProjectTask,
} from '../types';
import { db, stripUndefined } from '../lib/firebase';
import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY } from '../lib/dateFormat';
import { sanitizePlainText } from '../lib/sanitize';
import { MentionInput } from './MentionInput';
import { DriveAttachButton } from './DriveAttachButton';
import { formatJoinedViaThai, formatOrgRoleThai } from '../lib/roleLabels';

interface HubProjectsViewProps {
  section: 'projects' | 'team';
  activeOrg: Organization;
  orgRole: OrgRoleType;
  currentUid: string;
  currentDisplayName: string;
  projects: Project[];
  tasks: ProjectTask[];
  orgMembers: OrgMember[];
  orgInvites: OrgInvite[];
}

function generateSecureInviteCode(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `inv_${hex}`;
  }
  return `inv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

const TASK_STATUS_LABEL: Record<ProjectTask['status'], string> = {
  todo: 'รอดำเนินการ',
  in_progress: 'กำลังดำเนินการ',
  review: 'รอตรวจ',
  done: 'เสร็จสิ้น',
};

const TASK_PRIORITY_LABEL: Record<ProjectTask['priority'], string> = {
  low: 'ต่ำ',
  medium: 'กลาง',
  high: 'สูง',
  urgent: 'ด่วน',
};

export const HubProjectsView: React.FC<HubProjectsViewProps> = ({
  section,
  activeOrg,
  orgRole,
  currentUid,
  projects,
  tasks,
  orgMembers,
  orgInvites,
}) => {
  const isLeadOrAdmin = orgRole === 'lead' || orgRole === 'admin';
  const isAdmin = orgRole === 'admin';
  const isOrgTeamStaff = orgRole !== 'web_member';
  const adminCount = orgMembers.filter((m) => m.role === 'admin').length;

  // Project & Task creation state
  const [projTitle, setProjTitle] = useState('');
  const [projCategory, setProjCategory] = useState('สิ่งแวดล้อมเมือง');
  const [projDesc, setProjDesc] = useState('');
  const [projDriveFiles, setProjDriveFiles] = useState<DriveAttachmentRef[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || '');

  const [taskViewMode, setTaskViewMode] = useState<'list' | 'board'>('list');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskDriveFiles, setTaskDriveFiles] = useState<DriveAttachmentRef[]>([]);
  const [taskPriority, setTaskPriority] = useState<ProjectTask['priority']>('medium');
  const [taskStart, setTaskStart] = useState('');
  const [taskEnd, setTaskEnd] = useState('');
  const [taskAssignees, setTaskAssignees] = useState<string[]>([]);

  const [projMsg, setProjMsg] = useState<string | null>(null);
  const [projErr, setProjErr] = useState<string | null>(null);
  const [projBusy, setProjBusy] = useState(false);

  // Edit/Delete task modals
  const [editingTask, setEditingTask] = useState<ProjectTask | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskDesc, setEditTaskDesc] = useState('');
  const [editTaskDriveFiles, setEditTaskDriveFiles] = useState<DriveAttachmentRef[]>([]);
  const [editTaskStatus, setEditTaskStatus] = useState<ProjectTask['status']>('todo');
  const [editTaskPriority, setEditTaskPriority] = useState<ProjectTask['priority']>('medium');
  const [editTaskStart, setEditTaskStart] = useState('');
  const [editTaskEnd, setEditTaskEnd] = useState('');
  const [editTaskAssignees, setEditTaskAssignees] = useState<string[]>([]);
  const [editTaskErr, setEditTaskErr] = useState<string | null>(null);
  const [deleteTaskConfirm, setDeleteTaskConfirm] = useState<ProjectTask | null>(null);

  // Invite & Role state
  const [inviteExpiryDays, setInviteExpiryDays] = useState<1 | 7 | 30>(7);
  const [inviteCopied, setInviteCopied] = useState<string | null>(null);
  const [teamMsg, setTeamMsg] = useState<string | null>(null);
  const [teamErr, setTeamErr] = useState<string | null>(null);
  const [teamBusy, setTeamBusy] = useState(false);
  const [removeMemberTarget, setRemoveMemberTarget] = useState<OrgMember | null>(null);
  const [deleteInviteTarget, setDeleteInviteTarget] = useState<OrgInvite | null>(null);

  const orgProjects = projects.filter((p) => p.orgId === activeOrg.id);
  const activeProject =
    orgProjects.find((p) => p.id === selectedProjectId) || orgProjects[0] || null;
  const activeProjectId = activeProject?.id || '';

  const toggleAssigneeInList = (list: string[], uid: string): string[] =>
    list.includes(uid) ? list.filter((id) => id !== uid) : [...list, uid];

  const resolveAssigneeNames = (uids: string[]): string[] =>
    uids
      .map((uid) => orgMembers.find((m) => m.uid === uid)?.displayName || uid)
      .filter(Boolean);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setProjErr(null);
    setProjMsg(null);
    if (!isOrgTeamStaff) {
      setProjErr('เฉพาะสมาชิกองค์กรขึ้นไปเท่านั้นที่สร้างโครงการได้');
      return;
    }
    const clean = sanitizePlainText(projTitle);
    if (clean.length < 2) {
      setProjErr('ชื่อโครงการต้องมีความยาวอย่างน้อย 2 ตัวอักษร');
      return;
    }
    setProjBusy(true);
    try {
      const now = new Date().toISOString();
      const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const payload: Project = {
        id,
        orgId: activeOrg.id,
        title: clean,
        description: sanitizePlainText(projDesc) || undefined,
        category: sanitizePlainText(projCategory) || 'ทั่วไป',
        status: 'active',
        ownerId: currentUid,
        driveAttachments: projDriveFiles.length > 0 ? projDriveFiles : undefined,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(
        doc(db, 'projects', id),
        stripUndefined(payload as unknown as Record<string, unknown>)
      );
      setProjTitle('');
      setProjDesc('');
      setProjDriveFiles([]);
      setSelectedProjectId(id);
      setProjMsg(`สร้างโครงการ "${clean}" เรียบร้อยแล้ว`);
    } catch (err) {
      setProjErr(err instanceof Error ? err.message : 'ไม่สามารถสร้างโครงการได้');
    } finally {
      setProjBusy(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId) return;
    setProjErr(null);
    setProjMsg(null);
    if (!isOrgTeamStaff) {
      setProjErr('เฉพาะสมาชิกองค์กรขึ้นไปเท่านั้นที่สร้างงานย่อยได้');
      return;
    }
    const clean = sanitizePlainText(taskTitle);
    if (!clean) {
      setProjErr('กรุณาระบุชื่องานย่อย');
      return;
    }
    const taskStartMs = taskStart ? Date.parse(taskStart) : NaN;
    const taskEndMs = taskEnd ? Date.parse(taskEnd) : NaN;
    if (
      Number.isFinite(taskStartMs) &&
      Number.isFinite(taskEndMs) &&
      taskEndMs < taskStartMs
    ) {
      setProjErr('วันสิ้นสุดต้องไม่มาก่อนวันเริ่ม');
      return;
    }
    const validAssigneeIds = taskAssignees.filter((uid) =>
      orgMembers.some((m) => m.uid === uid)
    );
    setProjBusy(true);
    try {
      const now = new Date().toISOString();
      const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const payload: ProjectTask = {
        id,
        projectId: activeProjectId,
        orgId: activeOrg.id,
        title: clean,
        description: sanitizePlainText(taskDesc) || undefined,
        status: 'todo',
        priority: taskPriority,
        assigneeIds: validAssigneeIds.length > 0 ? validAssigneeIds : undefined,
        assigneeNames:
          validAssigneeIds.length > 0 ? resolveAssigneeNames(validAssigneeIds) : undefined,
        startDate: taskStart || undefined,
        endDate: taskEnd || undefined,
        driveAttachments: taskDriveFiles.length > 0 ? taskDriveFiles : undefined,
        createdBy: currentUid,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(
        doc(db, 'projects', activeProjectId, 'tasks', id),
        stripUndefined(payload as unknown as Record<string, unknown>)
      );
      setTaskTitle('');
      setTaskDesc('');
      setTaskDriveFiles([]);
      setTaskStart('');
      setTaskEnd('');
      setTaskAssignees([]);
      setProjMsg(`เพิ่มงาน "${clean}" เรียบร้อยแล้ว`);
    } catch (err) {
      setProjErr(err instanceof Error ? err.message : 'ไม่สามารถสร้างงานย่อยได้');
    } finally {
      setProjBusy(false);
    }
  };

  const handleToggleTaskStatus = async (task: ProjectTask, nextStatus: ProjectTask['status']) => {
    setProjErr(null);
    if (!isOrgTeamStaff) {
      setProjErr('ไม่มีสิทธิ์แก้ไขสถานะงาน');
      return;
    }
    try {
      await updateDoc(doc(db, 'projects', task.projectId, 'tasks', task.id), {
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setProjErr(err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะงานได้');
    }
  };

  const openEditTaskModal = (task: ProjectTask) => {
    setEditingTask(task);
    setEditTaskTitle(task.title);
    setEditTaskDesc(task.description || '');
    setEditTaskDriveFiles(task.driveAttachments || []);
    setEditTaskStatus(task.status);
    setEditTaskPriority(task.priority);
    setEditTaskStart(task.startDate || '');
    setEditTaskEnd(task.endDate || '');
    setEditTaskAssignees(task.assigneeIds || []);
    setEditTaskErr(null);
  };

  const handleSaveEditedTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    setEditTaskErr(null);
    if (!isOrgTeamStaff) {
      setEditTaskErr('ไม่มีสิทธิ์แก้ไขงาน');
      return;
    }
    const clean = sanitizePlainText(editTaskTitle);
    if (!clean) {
      setEditTaskErr('กรุณาระบุชื่องานย่อย');
      return;
    }
    const editStartMs = editTaskStart ? Date.parse(editTaskStart) : NaN;
    const editEndMs = editTaskEnd ? Date.parse(editTaskEnd) : NaN;
    if (
      Number.isFinite(editStartMs) &&
      Number.isFinite(editEndMs) &&
      editEndMs < editStartMs
    ) {
      setEditTaskErr('วันสิ้นสุดต้องไม่มาก่อนวันเริ่ม');
      return;
    }
    const validAssignees = editTaskAssignees.filter((uid) =>
      orgMembers.some((m) => m.uid === uid)
    );
    setProjBusy(true);
    try {
      // Update only the edited fields: a full setDoc from an old snapshot
      // would overwrite newer changes made by other members.
      await updateDoc(
        doc(db, 'projects', editingTask.projectId, 'tasks', editingTask.id),
        stripUndefined({
          title: clean,
          description: sanitizePlainText(editTaskDesc) || deleteField(),
          status: editTaskStatus,
          priority: editTaskPriority,
          assigneeIds: validAssignees.length > 0 ? validAssignees : deleteField(),
          assigneeNames:
            validAssignees.length > 0 ? resolveAssigneeNames(validAssignees) : deleteField(),
          startDate: editTaskStart || deleteField(),
          endDate: editTaskEnd || deleteField(),
          driveAttachments: editTaskDriveFiles.length > 0 ? editTaskDriveFiles : deleteField(),
          updatedAt: new Date().toISOString(),
        })
      );
      setEditingTask(null);
      setProjMsg(`บันทึกการแก้ไขงาน "${clean}" แล้ว`);
    } catch (err) {
      setEditTaskErr(err instanceof Error ? err.message : 'ไม่สามารถบันทึกการแก้ไขงานได้');
    } finally {
      setProjBusy(false);
    }
  };

  const handleDeleteTask = async (task: ProjectTask) => {
    setProjErr(null);
    if (!isOrgTeamStaff) {
      setProjErr('ไม่มีสิทธิ์ลบงาน');
      return;
    }
    setProjBusy(true);
    try {
      await deleteDoc(doc(db, 'projects', task.projectId, 'tasks', task.id));
      setDeleteTaskConfirm(null);
      setProjMsg(`ลบงาน "${task.title}" แล้ว`);
    } catch (err) {
      setProjErr(err instanceof Error ? err.message : 'ไม่สามารถลบงานได้');
    } finally {
      setProjBusy(false);
    }
  };

  const handleCreateInvite = async () => {
    if (!isLeadOrAdmin) return;
    setTeamErr(null);
    setTeamMsg(null);
    setTeamBusy(true);
    try {
      const code = generateSecureInviteCode();
      const nowMs = Date.now();
      const expiresAtMs = nowMs + inviteExpiryDays * 86_400_000;
      const payload: OrgInvite = {
        inviteCode: code,
        orgId: activeOrg.id,
        orgName: activeOrg.name,
        defaultRole: 'member',
        createdBy: currentUid,
        expiresAt: new Date(expiresAtMs).toISOString(),
        expiresAtMs,
        isActive: true,
        createdAt: new Date(nowMs).toISOString(),
      };
      await setDoc(
        doc(db, 'org_invites', code),
        stripUndefined(payload as unknown as Record<string, unknown>)
      );
      setTeamMsg(
        `สร้างลิงก์เชิญสมาชิกใหม่แล้ว (/join/${code}) · อายุ ${inviteExpiryDays} วัน`
      );
    } catch (err) {
      setTeamErr(err instanceof Error ? err.message : 'ไม่สามารถสร้างลิงก์เชิญได้');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleToggleInviteActive = async (inv: OrgInvite) => {
    if (!isLeadOrAdmin) return;
    setTeamErr(null);
    setTeamMsg(null);
    try {
      await updateDoc(doc(db, 'org_invites', inv.inviteCode), {
        isActive: !inv.isActive,
      });
      setTeamMsg(
        inv.isActive
          ? `ปิดใช้งานลิงก์เชิญ /join/${inv.inviteCode} แล้ว`
          : `เปิดใช้งานลิงก์เชิญ /join/${inv.inviteCode} แล้ว`
      );
    } catch (err) {
      setTeamErr(err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนสถานะลิงก์เชิญได้');
    }
  };

  const handleDeleteInvite = async (inv: OrgInvite) => {
    if (!isLeadOrAdmin) return;
    setTeamErr(null);
    setTeamMsg(null);
    setTeamBusy(true);
    try {
      await deleteDoc(doc(db, 'org_invites', inv.inviteCode));
      setDeleteInviteTarget(null);
      setTeamMsg(`ลบลิงก์เชิญ /join/${inv.inviteCode} แล้ว`);
    } catch (err) {
      setTeamErr(err instanceof Error ? err.message : 'ไม่สามารถลบลิงก์เชิญได้');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleRoleChange = async (member: OrgMember, nextRole: OrgMember['role']) => {
    if (!isAdmin) return;
    setTeamErr(null);
    setTeamMsg(null);
    if (member.uid === activeOrg.ownerUid) {
      setTeamErr('ไม่สามารถเปลี่ยนสิทธิ์ผู้ก่อตั้งองค์กรได้');
      return;
    }
    if (member.uid === currentUid) {
      setTeamErr('ไม่สามารถเปลี่ยนสิทธิ์ของบัญชีตนเองได้');
      return;
    }
    if (member.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
      setTeamErr('ไม่สามารถลดสิทธิ์ admin คนสุดท้ายได้ ต้องมี admin อย่างน้อย 1 คน');
      return;
    }
    try {
      await updateDoc(doc(db, 'organizations', activeOrg.id, 'members', member.uid), {
        role: nextRole,
      });
      setTeamMsg(`อัปเดตสิทธิ์ของ ${member.displayName || member.uid} เป็น ${nextRole} แล้ว`);
    } catch (err) {
      setTeamErr(err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนสิทธิ์สมาชิกได้');
    }
  };

  const handleRemoveMember = async (member: OrgMember) => {
    if (!isAdmin) return;
    if (member.uid === currentUid || member.uid === activeOrg.ownerUid) {
      setTeamErr('ไม่สามารถลบผู้ก่อตั้งองค์กรหรือบัญชีตนเองได้');
      setRemoveMemberTarget(null);
      return;
    }
    if (member.role === 'admin' && adminCount <= 1) {
      setTeamErr('ไม่สามารถลบ admin คนสุดท้ายได้ ต้องมี admin อย่างน้อย 1 คน');
      setRemoveMemberTarget(null);
      return;
    }
    setTeamErr(null);
    setTeamMsg(null);
    setTeamBusy(true);
    try {
      await deleteDoc(doc(db, 'organizations', activeOrg.id, 'members', member.uid));
      setRemoveMemberTarget(null);
      setTeamMsg(`นำ ${member.displayName || member.uid} ออกจากองค์กรแล้ว`);
    } catch (err) {
      setTeamErr(err instanceof Error ? err.message : 'ไม่สามารถลบสมาชิกออกจากองค์กรได้');
    } finally {
      setTeamBusy(false);
    }
  };

  if (section === 'team') {
    const orgInviteList = orgInvites
      .filter((i) => i.orgId === activeOrg.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              สมาชิกองค์กร & ลิงก์เชิญอัตโนมัติ
            </h2>
            <p className="text-xs text-slate-500">
              องค์กร: {activeOrg.name} · สมาชิกทั้งหมด {orgMembers.length} คน
            </p>
          </div>
          {isLeadOrAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="อายุลิงก์เชิญ"
                value={inviteExpiryDays}
                onChange={(e) => setInviteExpiryDays(Number(e.target.value) as 1 | 7 | 30)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
              >
                <option value={1}>หมดอายุใน 1 วัน</option>
                <option value={7}>หมดอายุใน 7 วัน</option>
                <option value={30}>หมดอายุใน 30 วัน</option>
              </select>
              <button
                type="button"
                disabled={teamBusy}
                onClick={() => void handleCreateInvite()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <UserPlus className="h-4 w-4" />
                สร้างลิงก์เชิญ (/join/...)
              </button>
            </div>
          )}
        </div>

        {teamMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {teamMsg}
          </div>
        )}
        {teamErr && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
            {teamErr}
          </div>
        )}

        {isLeadOrAdmin && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-1.5 text-sm font-bold">
              <Link2 className="h-4 w-4 text-blue-600" />
              ลิงก์เชิญเข้าร่วมองค์กรอัตโนมัติ (รับบทบาทเริ่มต้น: สมาชิกองค์กร)
            </h3>
            {orgInviteList.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">ยังไม่มีลิงก์เชิญ</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {orgInviteList.map((inv) => {
                  const fullUrl = `https://change-makers.ai.studio/join/${inv.inviteCode}`;
                  const isExpired =
                    (typeof inv.expiresAtMs === 'number' && inv.expiresAtMs <= Date.now()) ||
                    (inv.expiresAt ? Date.parse(inv.expiresAt) <= Date.now() : false);
                  return (
                    <li
                      key={inv.inviteCode}
                      className="rounded-xl border border-slate-200 p-3 dark:border-slate-700"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                          ลิงก์เชิญ
                        </p>
                        <p className="mt-0.5 break-all font-mono text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                          {fullUrl}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          {!inv.isActive
                            ? 'ปิดใช้งานแล้ว'
                            : isExpired
                            ? 'หมดอายุแล้ว'
                            : inv.expiresAt
                            ? `หมดอายุ ${formatDateTimeDDMMYYYY(inv.expiresAt)}`
                            : 'ไม่กำหนดวันหมดอายุ'}
                        </p>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(fullUrl);
                            setInviteCopied(inv.inviteCode);
                            window.setTimeout(() => setInviteCopied(null), 2000);
                          }}
                          className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white sm:col-auto"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {inviteCopied === inv.inviteCode ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleInviteActive(inv)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-medium"
                        >
                          <Power className="h-3.5 w-3.5" />
                          {inv.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteInviteTarget(inv)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-rose-300 px-3 text-xs font-medium text-rose-700 dark:border-rose-800 dark:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          ลบ
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="flex items-center gap-1.5 text-sm font-bold">
            <Users className="h-4 w-4 text-blue-600" />
            รายชื่อสมาชิกในองค์กร
          </h3>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {orgMembers.map((m) => {
              const isOwner = m.uid === activeOrg.ownerUid;
              const canManageMember = isAdmin && m.uid !== currentUid && !isOwner;
              return (
                <div
                  key={m.uid}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {m.displayName || m.uid}{' '}
                      {isOwner && (
                        <span className="ml-1 text-xs font-normal text-slate-500">
                          (ผู้ก่อตั้งองค์กร)
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      เข้าร่วมเมื่อ {formatDateTimeDDMMYYYY(m.joinedAt)} · ผ่าน {formatJoinedViaThai(m.joinedVia)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {canManageMember ? (
                      <>
                        <select
                          aria-label={`สิทธิ์ของ ${m.displayName || m.uid}`}
                          value={m.role}
                          onChange={(e) =>
                            void handleRoleChange(m, e.target.value as OrgMember['role'])
                          }
                          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="member">สมาชิกองค์กร</option>
                          <option value="editor">บรรณาธิการ</option>
                          <option value="lead">หัวหน้าทีม</option>
                          <option value="admin">ผู้ดูแลระบบ</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setRemoveMemberTarget(m)}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/30"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                          ลบสมาชิก
                        </button>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                        <Shield className="h-3.5 w-3.5" />
                        {formatOrgRoleThai(m.role)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Confirm remove member modal */}
        {removeMemberTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                ยืนยันการลบสมาชิก
              </h3>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                ต้องการนำ{' '}
                <strong>{removeMemberTarget.displayName || removeMemberTarget.uid}</strong>{' '}
                ออกจากองค์กร {activeOrg.name} ใช่หรือไม่?
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRemoveMemberTarget(null)}
                  className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={teamBusy}
                  onClick={() => void handleRemoveMember(removeMemberTarget)}
                  className="min-h-[40px] rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  ยืนยันลบสมาชิก
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Confirm delete invite modal */}
        {deleteInviteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                ยืนยันการลบลิงก์เชิญ
              </h3>
              <p className="mt-2 font-mono text-xs break-all text-slate-600 dark:text-slate-300">
                /join/{deleteInviteTarget.inviteCode}
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteInviteTarget(null)}
                  className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={teamBusy}
                  onClick={() => void handleDeleteInvite(deleteInviteTarget)}
                  className="min-h-[40px] rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  ยืนยันลบลิงก์
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Projects & Tasks view (FR-BOARD-12 linkable entities)
  const visibleTasks = tasks.filter(
    (t) => t.orgId === activeOrg.id && (!activeProjectId || t.projectId === activeProjectId)
  );

  const renderDriveAttachmentChips = (
    list: DriveAttachmentRef[] | undefined,
    onRemove?: (fileId: string) => void
  ) => {
    if (!list || list.length === 0) return null;
    return (
      <div className="flex flex-wrap gap-1.5">
        {list.map((att) => (
          <span
            key={att.fileId}
            className="inline-flex max-w-full items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200"
          >
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            <a href={att.url} target="_blank" rel="noopener noreferrer" className="truncate font-medium underline-offset-2 hover:underline">
              {att.name}
            </a>
            {onRemove && (
              <button
                type="button"
                aria-label={`เอาไฟล์ ${att.name} ออก`}
                onClick={() => onRemove(att.fileId)}
                className="inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded text-blue-700 hover:bg-blue-100 dark:text-blue-200 dark:hover:bg-blue-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        ))}
      </div>
    );
  };

  const appendDriveFile = (
    att: DriveAttachmentRef,
    setter: React.Dispatch<React.SetStateAction<DriveAttachmentRef[]>>,
    current: DriveAttachmentRef[],
    onFull: () => void
  ) => {
    if (current.length >= 5) {
      onFull();
      return;
    }
    setter((prev) => (prev.some((f) => f.fileId === att.fileId) ? prev : [...prev, att]));
  };

  const renderTaskCard = (task: ProjectTask) => (
    <div
      key={task.id}
      className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {sanitizePlainText(task.title)}
            </p>
            <p className="text-xs text-slate-500">
              ความสำคัญ: {TASK_PRIORITY_LABEL[task.priority] || task.priority}
              {task.startDate ? ` · เริ่ม ${formatDateDDMMYYYY(task.startDate)}` : ''}
              {task.endDate ? ` · ถึง ${formatDateDDMMYYYY(task.endDate)}` : ''}
            </p>
            {task.assigneeNames && task.assigneeNames.length > 0 && (
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                ผู้รับผิดชอบ: {task.assigneeNames.map((n) => sanitizePlainText(n)).join(', ')}
              </p>
            )}
          </div>
        </div>
        <select
          aria-label={`สถานะของงาน ${task.title}`}
          value={task.status}
          onChange={(e) =>
            void handleToggleTaskStatus(task, e.target.value as ProjectTask['status'])
          }
          className="min-h-[38px] shrink-0 rounded-lg border border-slate-300 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
        >
          <option value="todo">รอดำเนินการ</option>
          <option value="in_progress">กำลังดำเนินการ</option>
          <option value="review">รอตรวจ</option>
          <option value="done">เสร็จสิ้น</option>
        </select>
      </div>

      {task.description && (
        <div className="whitespace-pre-line break-words rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          {sanitizePlainText(task.description)}
        </div>
      )}

      {renderDriveAttachmentChips(task.driveAttachments)}

      <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
        <button
          type="button"
          onClick={() => openEditTaskModal(task)}
          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <Edit3 className="h-3.5 w-3.5" />
          แก้ไข
        </button>
        <button
          type="button"
          onClick={() => setDeleteTaskConfirm(task)}
          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-300 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/30"
        >
          <Trash2 className="h-3.5 w-3.5" />
          ลบ
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            โครงการและงานภายในองค์กร (Project Tasks)
          </h2>
          <p className="text-xs text-slate-500">
            สามารถแนบลิงก์งานเหล่านี้เข้าในกระดานพูดคุย (#บอร์ด) เพื่อติดตามความคืบหน้าได้
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setTaskViewMode('list')}
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-3 text-xs font-semibold ${
              taskViewMode === 'list' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            List
          </button>
          <button
            type="button"
            onClick={() => setTaskViewMode('board')}
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-md px-3 text-xs font-semibold ${
              taskViewMode === 'board' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Kanban className="h-3.5 w-3.5" />
            Board
          </button>
        </div>
      </div>

      {projMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {projMsg}
        </div>
      )}
      {projErr && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          {projErr}
        </div>
      )}

      <form
        onSubmit={(e) => void handleCreateProject(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="sm:col-span-2">
          <label htmlFor="project-title" className="block text-xs font-semibold">สร้างโครงการใหม่</label>
          <input
            id="project-title"
            type="text"
            value={projTitle}
            onChange={(e) => setProjTitle(e.target.value)}
            placeholder="ชื่อโครงการ..."
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <div>
          <label htmlFor="project-category" className="block text-xs font-semibold">หมวด</label>
          <input
            id="project-category"
            type="text"
            value={projCategory}
            onChange={(e) => setProjCategory(e.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={projBusy}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            สร้างโครงการ
          </button>
        </div>
        <div className="sm:col-span-4">
          <input
            type="text"
            value={projDesc}
            onChange={(e) => setProjDesc(e.target.value)}
            placeholder="รายละเอียดโครงการ (ไม่บังคับ)..."
            className="min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
          <DriveAttachButton
            uid={currentUid}
            isOrgMember={isOrgTeamStaff}
            orgId={activeOrg.id}
            kind="any"
            label="แนบไฟล์จาก Google Drive"
            onSelectAttachment={(att) =>
              appendDriveFile(att, setProjDriveFiles, projDriveFiles, () =>
                setProjErr('แนบไฟล์ในโครงการได้สูงสุด 5 ไฟล์')
              )
            }
          />
          {renderDriveAttachmentChips(projDriveFiles, (fileId) =>
            setProjDriveFiles((prev) => prev.filter((f) => f.fileId !== fileId))
          )}
        </div>
      </form>

      {orgProjects.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {orgProjects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                onClick={() => setSelectedProjectId(proj.id)}
                className={`min-h-[44px] rounded-lg border px-4 text-sm font-semibold ${
                  activeProjectId === proj.id
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {proj.title}
              </button>
            ))}
          </div>

          {activeProject && (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {sanitizePlainText(activeProject.title)}
                </p>
                <span className="text-xs text-slate-500">
                  หมวด: {sanitizePlainText(activeProject.category)}
                </span>
              </div>
              {activeProject.description && (
                <p className="mt-1.5 whitespace-pre-line break-words text-xs text-slate-600 dark:text-slate-300">
                  {sanitizePlainText(activeProject.description)}
                </p>
              )}
              <div className="mt-2">{renderDriveAttachmentChips(activeProject.driveAttachments)}</div>
            </div>
          )}

          <form
            onSubmit={(e) => void handleCreateTask(e)}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              aria-label="ชื่องานย่อยใหม่"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="ชื่องานย่อย (ProjectTask)..."
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              aria-label="ลำดับความสำคัญงานใหม่"
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as ProjectTask['priority'])}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="low">ลำดับ: ต่ำ</option>
              <option value="medium">ลำดับ: กลาง</option>
              <option value="high">ลำดับ: สูง</option>
              <option value="urgent">ลำดับ: ด่วน</option>
            </select>
            <button
              type="submit"
              disabled={projBusy}
              className="min-h-[44px] rounded-lg bg-slate-800 px-4 text-sm font-semibold text-white disabled:opacity-50 dark:bg-slate-700"
            >
              เพิ่มงานย่อย
            </button>
            <div className="sm:col-span-4">
              <textarea
                rows={2}
                value={taskDesc}
                onChange={(e) => setTaskDesc(e.target.value)}
                placeholder="รายละเอียดงาน (ไม่บังคับ)..."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
              <DriveAttachButton
                uid={currentUid}
                isOrgMember={isOrgTeamStaff}
                orgId={activeOrg.id}
                kind="any"
                label="แนบไฟล์จาก Google Drive"
                onSelectAttachment={(att) =>
                  appendDriveFile(att, setTaskDriveFiles, taskDriveFiles, () =>
                    setProjErr('แนบไฟล์ในงานได้สูงสุด 5 ไฟล์')
                  )
                }
              />
              {renderDriveAttachmentChips(taskDriveFiles, (fileId) =>
                setTaskDriveFiles((prev) => prev.filter((f) => f.fileId !== fileId))
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">วันเริ่ม (ถ้ามี)</label>
              <input
                aria-label="วันเริ่มงานใหม่"
                type="date"
                value={taskStart}
                onChange={(e) => setTaskStart(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">วันสิ้นสุด (ถ้ามี)</label>
              <input
                aria-label="วันสิ้นสุดงานใหม่"
                type="date"
                value={taskEnd}
                onChange={(e) => setTaskEnd(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            {orgMembers.length > 0 && (
              <div className="sm:col-span-4">
                <MentionInput
                  id="task-assignees"
                  label="ผู้รับผิดชอบ (0..N คน)"
                  hint="พิมพ์ @ ตามด้วยชื่อหรืออีเมล แล้วเลือกจากรายการ"
                  members={orgMembers}
                  value={taskAssignees}
                  onChange={setTaskAssignees}
                />
              </div>
            )}
          </form>

          {taskViewMode === 'list' ? (
            <div className="space-y-2">{visibleTasks.map((task) => renderTaskCard(task))}</div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              {(['todo', 'in_progress', 'review', 'done'] as ProjectTask['status'][]).map(
                (colStatus) => {
                  const colTasks = visibleTasks.filter((t) => t.status === colStatus);
                  return (
                    <div
                      key={colStatus}
                      className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-100/70 p-3 dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                          {TASK_STATUS_LABEL[colStatus]}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">
                          {colTasks.length}
                        </span>
                      </div>
                      {colTasks.length === 0 ? (
                        <p className="py-4 text-center text-xs text-slate-400">ไม่มีรายการ</p>
                      ) : (
                        colTasks.map((task) => renderTaskCard(task))
                      )}
                    </div>
                  );
                }
              )}
            </div>
          )}
        </div>
      )}

      {/* Edit Task Modal */}
      {editingTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={(e) => void handleSaveEditedTask(e)}
            className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900"
          >
            <div role="dialog" aria-modal="true" className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                แก้ไขงานย่อย
              </h3>
              <button
                type="button"
                aria-label="ปิดหน้าต่างแก้ไขงาน"
                onClick={() => setEditingTask(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editTaskErr && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {editTaskErr}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold">ชื่องาน</label>
              <input
                type="text"
                value={editTaskTitle}
                onChange={(e) => setEditTaskTitle(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold">รายละเอียด</label>
              <textarea
                rows={3}
                value={editTaskDesc}
                onChange={(e) => setEditTaskDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold">ไฟล์แนบจาก Google Drive</label>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <DriveAttachButton
                  uid={currentUid}
                  isOrgMember={isOrgTeamStaff}
                  orgId={activeOrg.id}
                  kind="any"
                  label="แนบไฟล์จาก Google Drive"
                  onSelectAttachment={(att) =>
                    appendDriveFile(att, setEditTaskDriveFiles, editTaskDriveFiles, () =>
                      setEditTaskErr('แนบไฟล์ในงานได้สูงสุด 5 ไฟล์')
                    )
                  }
                />
                {renderDriveAttachmentChips(editTaskDriveFiles, (fileId) =>
                  setEditTaskDriveFiles((prev) => prev.filter((f) => f.fileId !== fileId))
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold">สถานะ</label>
                <select
                  value={editTaskStatus}
                  onChange={(e) => setEditTaskStatus(e.target.value as ProjectTask['status'])}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="todo">รอดำเนินการ</option>
                  <option value="in_progress">กำลังดำเนินการ</option>
                  <option value="review">รอตรวจ</option>
                  <option value="done">เสร็จสิ้น</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold">ความสำคัญ</label>
                <select
                  value={editTaskPriority}
                  onChange={(e) => setEditTaskPriority(e.target.value as ProjectTask['priority'])}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="low">ต่ำ</option>
                  <option value="medium">กลาง</option>
                  <option value="high">สูง</option>
                  <option value="urgent">ด่วน</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold">วันเริ่ม</label>
                <input
                  type="date"
                  value={editTaskStart}
                  onChange={(e) => setEditTaskStart(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold">วันสิ้นสุด</label>
                <input
                  type="date"
                  value={editTaskEnd}
                  onChange={(e) => setEditTaskEnd(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            {orgMembers.length > 0 && (
              <div>
                <MentionInput
                  id="edit-task-assignees"
                  label="ผู้รับผิดชอบ (0..N คน)"
                  hint="พิมพ์ @ ตามด้วยชื่อหรืออีเมล แล้วเลือกจากรายการ"
                  members={orgMembers}
                  value={editTaskAssignees}
                  onChange={setEditTaskAssignees}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={projBusy}
                className="min-h-[40px] rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                บันทึกการแก้ไข
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm delete task modal */}
      {deleteTaskConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              ยืนยันการลบงานย่อย
            </h3>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              ต้องการลบงาน <strong>{deleteTaskConfirm.title}</strong> ออกจากโครงการใช่หรือไม่?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTaskConfirm(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs font-medium"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={projBusy}
                onClick={() => void handleDeleteTask(deleteTaskConfirm)}
                className="min-h-[40px] rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                ยืนยันลบงาน
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
