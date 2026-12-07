import React, { useState } from 'react';
import {
  CheckSquare,
  Copy,
  Link2,
  Plus,
  Shield,
  UserPlus,
  Users,
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import type {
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

  // Project & Task creation state
  const [projTitle, setProjTitle] = useState('');
  const [projCategory, setProjCategory] = useState('สิ่งแวดล้อมเมือง');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || '');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<ProjectTask['priority']>('medium');
  const [taskStart, setTaskStart] = useState('');
  const [taskEnd, setTaskEnd] = useState('');

  // Invite & Role state
  const [inviteCopied, setInviteCopied] = useState<string | null>(null);
  const [teamMsg, setTeamMsg] = useState<string | null>(null);

  const orgProjects = projects.filter((p) => p.orgId === activeOrg.id);
  const activeProject =
    orgProjects.find((p) => p.id === selectedProjectId) || orgProjects[0] || null;
  const activeProjectId = activeProject?.id || '';

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizePlainText(projTitle);
    if (clean.length < 2) return;
    const now = new Date().toISOString();
    const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: Project = {
      id,
      orgId: activeOrg.id,
      title: clean,
      category: sanitizePlainText(projCategory) || 'ทั่วไป',
      status: 'active',
      ownerId: currentUid,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(doc(db, 'projects', id), stripUndefined(payload as unknown as Record<string, unknown>));
    setProjTitle('');
    setSelectedProjectId(id);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId) return;
    const clean = sanitizePlainText(taskTitle);
    if (!clean) return;
    const now = new Date().toISOString();
    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: ProjectTask = {
      id,
      projectId: activeProjectId,
      orgId: activeOrg.id,
      title: clean,
      status: 'todo',
      priority: taskPriority,
      startDate: taskStart || undefined,
      endDate: taskEnd || undefined,
      createdBy: currentUid,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(
      doc(db, 'projects', activeProjectId, 'tasks', id),
      stripUndefined(payload as unknown as Record<string, unknown>)
    );
    setTaskTitle('');
  };

  const handleToggleTaskStatus = async (task: ProjectTask, nextStatus: ProjectTask['status']) => {
    await setDoc(
      doc(db, 'projects', task.projectId, 'tasks', task.id),
      stripUndefined({
        ...task,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      })
    );
  };

  const handleCreateInvite = async () => {
    if (!isLeadOrAdmin) return;
    const code = `inv_${activeOrg.id.slice(0, 10)}_${Math.random().toString(36).slice(2, 8)}`;
    const payload: OrgInvite = {
      inviteCode: code,
      orgId: activeOrg.id,
      orgName: activeOrg.name,
      defaultRole: 'member',
      createdBy: currentUid,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'org_invites', code), stripUndefined(payload as unknown as Record<string, unknown>));
    setTeamMsg(`สร้างลิงก์เชิญสมาชิกใหม่แล้ว (/join/${code})`);
  };

  const handleRoleChange = async (member: OrgMember, nextRole: OrgMember['role']) => {
    if (!isAdmin) return;
    await setDoc(
      doc(db, 'organizations', activeOrg.id, 'members', member.uid),
      stripUndefined({
        ...member,
        role: nextRole,
      })
    );
    setTeamMsg(`อัปเดตสิทธิ์ของ ${member.displayName || member.uid} เป็น ${nextRole} แล้ว`);
  };

  if (section === 'team') {
    const activeInvites = orgInvites.filter((i) => i.orgId === activeOrg.id && i.isActive);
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
            <button
              type="button"
              onClick={() => void handleCreateInvite()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <UserPlus className="h-4 w-4" />
              สร้างลิงก์เชิญ (/join/...)
            </button>
          )}
        </div>

        {teamMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {teamMsg}
          </div>
        )}

        {isLeadOrAdmin && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-1.5 text-sm font-bold">
              <Link2 className="h-4 w-4 text-blue-600" />
              ลิงก์เชิญเข้าร่วมองค์กรอัตโนมัติ (รับบทบาทเริ่มต้น member)
            </h3>
            {activeInvites.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">ยังไม่มีลิงก์เชิญที่เปิดใช้งาน</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {activeInvites.map((inv) => {
                  const fullUrl = `https://change-makers.ai.studio/join/${inv.inviteCode}`;
                  return (
                    <li
                      key={inv.inviteCode}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
                    >
                      <span className="font-mono break-all text-slate-700 dark:text-slate-300">
                        {fullUrl}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(fullUrl);
                          setInviteCopied(inv.inviteCode);
                          window.setTimeout(() => setInviteCopied(null), 2000);
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded border border-slate-300 px-2.5 font-medium"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        {inviteCopied === inv.inviteCode ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
                      </button>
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
            {orgMembers.map((m) => (
              <div
                key={m.uid}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    {m.displayName || m.uid}
                  </p>
                  <p className="text-xs text-slate-500">
                    เข้าร่วมเมื่อ {formatDateTimeDDMMYYYY(m.joinedAt)} · ผ่าน {m.joinedVia}
                  </p>
                </div>

                {isAdmin && m.uid !== currentUid ? (
                  <select
                    value={m.role}
                    onChange={(e) =>
                      void handleRoleChange(m, e.target.value as OrgMember['role'])
                    }
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="member">member</option>
                    <option value="editor">editor (ห้ามเข้า Vault)</option>
                    <option value="lead">lead</option>
                    <option value="admin">admin</option>
                  </select>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                    <Shield className="h-3.5 w-3.5" />
                    {m.role}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Projects & Tasks view (FR-BOARD-12 linkable entities)
  const visibleTasks = tasks.filter(
    (t) => t.orgId === activeOrg.id && (!activeProjectId || t.projectId === activeProjectId)
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          โครงการและงานภายในองค์กร (Project Tasks)
        </h2>
        <p className="text-xs text-slate-500">
          สามารถแนบลิงก์งานเหล่านี้เข้าในกระดานพูดคุย (#บอร์ด) เพื่อติดตามความคืบหน้าได้
        </p>
      </div>

      <form
        onSubmit={(e) => void handleCreateProject(e)}
        className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="min-w-[200px] flex-1">
          <label className="block text-xs font-semibold">สร้างโครงการใหม่</label>
          <input
            type="text"
            value={projTitle}
            onChange={(e) => setProjTitle(e.target.value)}
            placeholder="ชื่อโครงการ..."
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <div className="w-44">
          <label className="block text-xs font-semibold">หมวด</label>
          <input
            type="text"
            value={projCategory}
            onChange={(e) => setProjCategory(e.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <button
          type="submit"
          className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          สร้างโครงการ
        </button>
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
            </div>
          )}

          <form
            onSubmit={(e) => void handleCreateTask(e)}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="ชื่องานย่อย (ProjectTask)..."
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
            />
            <select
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
              className="min-h-[44px] rounded-lg bg-slate-800 px-4 text-sm font-semibold text-white dark:bg-slate-700"
            >
              เพิ่มงานย่อย
            </button>
            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">วันเริ่ม (ถ้ามี)</label>
              <input
                type="date"
                value={taskStart}
                onChange={(e) => setTaskStart(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">วันสิ้นสุด (ถ้ามี)</label>
              <input
                type="date"
                value={taskEnd}
                onChange={(e) => setTaskEnd(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </form>

          <div className="space-y-2">
            {visibleTasks.map((task) => (
              <div
                key={task.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {sanitizePlainText(task.title)}
                    </p>
                    <p className="text-xs text-slate-500">
                      ความสำคัญ: {task.priority}
                      {task.startDate ? ` · เริ่ม ${formatDateDDMMYYYY(task.startDate)}` : ''}
                      {task.endDate ? ` · ถึง ${formatDateDDMMYYYY(task.endDate)}` : ''}
                    </p>
                    {task.description && (
                      <div className="mt-2 whitespace-pre-line break-words rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                        {sanitizePlainText(task.description)}
                      </div>
                    )}
                  </div>
                </div>
                <select
                  value={task.status}
                  onChange={(e) =>
                    void handleToggleTaskStatus(task, e.target.value as ProjectTask['status'])
                  }
                  className="min-h-[40px] shrink-0 rounded-lg border border-slate-300 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="todo">รอดำเนินการ</option>
                  <option value="in_progress">กำลังดำเนินการ</option>
                  <option value="review">รอตรวจ</option>
                  <option value="done">เสร็จสิ้น</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
