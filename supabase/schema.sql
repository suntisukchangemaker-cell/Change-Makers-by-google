-- CivicHub Unified Platform — Supabase PostgreSQL Schema & RLS
-- Run this entire script once in Supabase SQL Editor (https://supabase.com/dashboard -> SQL Editor)

-- 1. Helper Functions (non-recursive SECURITY DEFINER)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'suntisuk.changemaker@gmail.com'
    or exists (
      select 1
      from public.org_roles r
      where r.uid = auth.uid()
        and r.role = 'admin'
    );
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_admin()
    or exists (
      select 1
      from public.org_roles r
      where r.uid = auth.uid()
        and r.role in ('member', 'lead', 'admin')
    );
$$;

-- 2. Users & Organization Roles
create table if not exists public.users_public (
  uid uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  photo_url text,
  department text,
  auth_provider text not null default 'email',
  updated_at timestamptz not null default now()
);

create table if not exists public.users_private (
  uid uuid primary key references auth.users(id) on delete cascade,
  email text,
  phone text,
  line_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.org_roles (
  uid uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'public' check (role in ('public', 'member', 'lead', 'admin')),
  assigned_by uuid references auth.users(id) on delete set null,
  display_name text,
  email text,
  updated_at timestamptz not null default now()
);

-- 3. Web 2: Projects, Tasks, Threads & Comments
create table if not exists public.projects (
  id text primary key,
  title text not null,
  description text,
  category text not null,
  status text not null default 'active' check (status in ('planning', 'active', 'completed', 'archived')),
  owner_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.project_members (
  project_id text not null references public.projects(id) on delete cascade,
  uid uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner',
  display_name text,
  added_at timestamptz not null default now(),
  primary key (project_id, uid)
);

create table if not exists public.project_tasks (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  title text not null,
  description text,
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'review', 'done')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  assignee_id uuid references auth.users(id) on delete set null,
  assignee_name text,
  due_date text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.threads (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  title text not null,
  body text not null,
  category text not null,
  linked_task_id text,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  reply_count integer not null default 0,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.thread_comments (
  id text primary key,
  thread_id text not null references public.threads(id) on delete cascade,
  body text not null,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  created_at timestamptz not null default now()
);

-- 4. Web 1 <-> Web 2: Campaigns, Registrations & Articles
create table if not exists public.campaigns (
  id text primary key,
  source_project_id text not null,
  title text not null,
  summary text not null,
  content text,
  cover_image text,
  category text,
  event_date text,
  location text,
  pricing_type text not null default 'free' check (pricing_type in ('free', 'paid')),
  fee_amount numeric not null default 0,
  prompt_pay_id text,
  capacity_mode text not null default 'unlimited' check (capacity_mode in ('unlimited', 'limited')),
  max_participants integer not null default 0,
  confirmed_count integer not null default 0,
  active_hold_count integer not null default 0,
  status text not null default 'published' check (status in ('draft', 'published', 'closed', 'completed')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campaign_registrations (
  campaign_id text not null references public.campaigns(id) on delete cascade,
  uid uuid not null references auth.users(id) on delete cascade,
  full_name text not null,
  contact_email text,
  contact_phone text,
  note text,
  status text not null check (status in ('confirmed', 'pending_payment', 'pending_approval', 'expired', 'cancelled')),
  payment_channel text not null check (payment_channel in ('free', 'qr_webhook', 'cash', 'proxy_transfer')),
  payment_status text not null check (payment_status in ('not_required', 'awaiting_qr', 'verified_auto', 'pending_staff_approval', 'verified_manual', 'expired', 'rejected')),
  amount_due numeric not null default 0,
  match_amount numeric,
  hold_expires_at_ms bigint,
  matched_bank_tx_id text,
  webhook_receipt_sig text,
  slip_data_url text,
  slip_file_name text,
  slip_uploaded_by uuid references auth.users(id) on delete set null,
  slip_uploaded_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (campaign_id, uid)
);

create table if not exists public.articles (
  id text primary key,
  source_project_id text,
  article_type text not null default 'news' check (article_type in ('news', 'campaign_promo', 'project_recap')),
  title text not null,
  excerpt text not null,
  content text not null,
  cover_image text,
  category text not null,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Web 3: Passbolt-style Vault & Immutable Audit Logs
create table if not exists public.vault_folders (
  id text primary key,
  name text not null,
  scope text not null check (scope in ('personal', 'team')),
  owner_id uuid not null references auth.users(id) on delete cascade,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.vault_permissions (
  folder_id text not null references public.vault_folders(id) on delete cascade,
  uid uuid not null references auth.users(id) on delete cascade,
  access text not null check (access in ('read', 'update', 'owner')),
  display_name text,
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (folder_id, uid)
);

create table if not exists public.vault_items (
  id text primary key,
  folder_id text not null references public.vault_folders(id) on delete cascade,
  scope text not null check (scope in ('personal', 'team')),
  title text not null,
  username text not null default '',
  url text,
  notes text,
  encrypted_password text not null,
  totp_secret text,
  owner_id uuid not null references auth.users(id) on delete cascade,
  password_strength text not null default 'fair' check (password_strength in ('weak', 'fair', 'strong')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vault_audit_logs (
  id text primary key,
  item_id text,
  item_title text,
  folder_id text,
  action text not null check (action in ('read', 'copy', 'create', 'update', 'share', 'import_kdbx', 'export_kdbx')),
  actor_uid uuid not null references auth.users(id) on delete cascade,
  actor_name text not null,
  detail text,
  created_at timestamptz not null default now()
);

-- Vault Helper Functions
create or replace function public.can_access_vault_folder(fid text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff() and exists (
    select 1
    from public.vault_folders f
    where f.id = fid
      and (
        f.scope = 'team'
        or f.owner_id = auth.uid()
        or exists (
          select 1 from public.vault_permissions vp
          where vp.folder_id = f.id and vp.uid = auth.uid()
        )
      )
  );
$$;

create or replace function public.can_write_vault_folder(fid text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff() and exists (
    select 1
    from public.vault_folders f
    where f.id = fid
      and (
        f.scope = 'team'
        or f.owner_id = auth.uid()
        or exists (
          select 1 from public.vault_permissions vp
          where vp.folder_id = f.id
            and vp.uid = auth.uid()
            and vp.access in ('update', 'owner')
        )
      )
  );
$$;

-- 6. Indexes
create index if not exists idx_project_tasks_project on public.project_tasks(project_id);
create index if not exists idx_threads_project on public.threads(project_id);
create index if not exists idx_thread_comments_thread on public.thread_comments(thread_id, created_at);
create index if not exists idx_campaigns_status on public.campaigns(status);
create index if not exists idx_articles_published on public.articles(published);
create index if not exists idx_vault_items_folder on public.vault_items(folder_id);
create index if not exists idx_vault_audit_logs_created on public.vault_audit_logs(created_at desc);

-- 7. Enable Row-Level Security (RLS)
alter table public.users_public enable row level security;
alter table public.users_private enable row level security;
alter table public.org_roles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_tasks enable row level security;
alter table public.threads enable row level security;
alter table public.thread_comments enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_registrations enable row level security;
alter table public.articles enable row level security;
alter table public.vault_folders enable row level security;
alter table public.vault_permissions enable row level security;
alter table public.vault_items enable row level security;
alter table public.vault_audit_logs enable row level security;

-- 8. RLS Policies
drop policy if exists "users_public_select" on public.users_public;
create policy "users_public_select" on public.users_public
  for select to authenticated using (true);

drop policy if exists "users_public_upsert_own" on public.users_public;
create policy "users_public_upsert_own" on public.users_public
  for insert to authenticated with check (auth.uid() = uid);

drop policy if exists "users_public_update_own" on public.users_public;
create policy "users_public_update_own" on public.users_public
  for update to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);

drop policy if exists "users_private_select_own_or_admin" on public.users_private;
create policy "users_private_select_own_or_admin" on public.users_private
  for select to authenticated using (auth.uid() = uid or public.is_admin());

drop policy if exists "users_private_insert_own" on public.users_private;
create policy "users_private_insert_own" on public.users_private
  for insert to authenticated with check (auth.uid() = uid);

drop policy if exists "users_private_update_own" on public.users_private;
create policy "users_private_update_own" on public.users_private
  for update to authenticated using (auth.uid() = uid) with check (auth.uid() = uid);

drop policy if exists "org_roles_select" on public.org_roles;
create policy "org_roles_select" on public.org_roles
  for select to authenticated using (auth.uid() = uid or public.is_staff());

drop policy if exists "org_roles_insert_self_or_admin" on public.org_roles;
create policy "org_roles_insert_self_or_admin" on public.org_roles
  for insert to authenticated
  with check (
    public.is_admin()
    or (auth.uid() = uid and role = 'public')
  );

drop policy if exists "org_roles_update_admin" on public.org_roles;
create policy "org_roles_update_admin" on public.org_roles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "projects_staff_all" on public.projects;
create policy "projects_staff_all" on public.projects
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "project_members_staff_all" on public.project_members;
create policy "project_members_staff_all" on public.project_members
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "project_tasks_staff_all" on public.project_tasks;
create policy "project_tasks_staff_all" on public.project_tasks
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "threads_staff_all" on public.threads;
create policy "threads_staff_all" on public.threads
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "thread_comments_staff_all" on public.thread_comments;
create policy "thread_comments_staff_all" on public.thread_comments
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "campaigns_public_read" on public.campaigns;
create policy "campaigns_public_read" on public.campaigns
  for select to anon, authenticated
  using (status in ('published', 'closed', 'completed') or public.is_staff());

drop policy if exists "campaigns_staff_write" on public.campaigns;
create policy "campaigns_staff_write" on public.campaigns
  for insert to authenticated with check (public.is_staff());

drop policy if exists "campaigns_staff_update" on public.campaigns;
create policy "campaigns_staff_update" on public.campaigns
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "campaigns_staff_delete" on public.campaigns;
create policy "campaigns_staff_delete" on public.campaigns
  for delete to authenticated using (public.is_staff());

drop policy if exists "articles_public_read" on public.articles;
create policy "articles_public_read" on public.articles
  for select to anon, authenticated
  using (published = true or public.is_staff());

drop policy if exists "articles_staff_write" on public.articles;
create policy "articles_staff_write" on public.articles
  for insert to authenticated with check (public.is_staff());

drop policy if exists "articles_staff_update" on public.articles;
create policy "articles_staff_update" on public.articles
  for update to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "articles_staff_delete" on public.articles;
create policy "articles_staff_delete" on public.articles
  for delete to authenticated using (public.is_staff());

drop policy if exists "registrations_select_own_or_staff" on public.campaign_registrations;
create policy "registrations_select_own_or_staff" on public.campaign_registrations
  for select to authenticated using (auth.uid() = uid or public.is_staff());

drop policy if exists "registrations_update_own_slip_or_staff" on public.campaign_registrations;
create policy "registrations_update_own_slip_or_staff" on public.campaign_registrations
  for update to authenticated
  using (auth.uid() = uid or public.is_staff())
  with check (auth.uid() = uid or public.is_staff());

drop policy if exists "vault_folders_select" on public.vault_folders;
create policy "vault_folders_select" on public.vault_folders
  for select to authenticated using (public.can_access_vault_folder(id));

drop policy if exists "vault_folders_insert" on public.vault_folders;
create policy "vault_folders_insert" on public.vault_folders
  for insert to authenticated with check (public.is_staff() and owner_id = auth.uid());

drop policy if exists "vault_folders_update" on public.vault_folders;
create policy "vault_folders_update" on public.vault_folders
  for update to authenticated
  using (public.is_staff() and (owner_id = auth.uid() or public.is_admin()))
  with check (public.is_staff());

drop policy if exists "vault_folders_delete" on public.vault_folders;
create policy "vault_folders_delete" on public.vault_folders
  for delete to authenticated
  using (public.is_staff() and (owner_id = auth.uid() or public.is_admin()));

drop policy if exists "vault_permissions_select" on public.vault_permissions;
create policy "vault_permissions_select" on public.vault_permissions
  for select to authenticated using (public.can_access_vault_folder(folder_id));

drop policy if exists "vault_permissions_manage" on public.vault_permissions;
create policy "vault_permissions_manage" on public.vault_permissions
  for all to authenticated
  using (
    public.is_staff() and (
      exists (select 1 from public.vault_folders f where f.id = folder_id and f.owner_id = auth.uid())
      or public.is_admin()
      or granted_by = auth.uid()
    )
  )
  with check (public.is_staff());

drop policy if exists "vault_items_select" on public.vault_items;
create policy "vault_items_select" on public.vault_items
  for select to authenticated using (public.can_access_vault_folder(folder_id));

drop policy if exists "vault_items_insert" on public.vault_items;
create policy "vault_items_insert" on public.vault_items
  for insert to authenticated
  with check (public.can_write_vault_folder(folder_id) and owner_id = auth.uid());

drop policy if exists "vault_items_update" on public.vault_items;
create policy "vault_items_update" on public.vault_items
  for update to authenticated
  using (public.can_write_vault_folder(folder_id))
  with check (public.can_write_vault_folder(folder_id));

drop policy if exists "vault_items_delete" on public.vault_items;
create policy "vault_items_delete" on public.vault_items
  for delete to authenticated
  using (public.is_staff() and (owner_id = auth.uid() or public.is_admin() or public.can_write_vault_folder(folder_id)));

drop policy if exists "vault_audit_logs_select_staff" on public.vault_audit_logs;
create policy "vault_audit_logs_select_staff" on public.vault_audit_logs
  for select to authenticated using (public.is_staff());

drop policy if exists "vault_audit_logs_insert_staff" on public.vault_audit_logs;
create policy "vault_audit_logs_insert_staff" on public.vault_audit_logs
  for insert to authenticated
  with check (public.is_staff() and actor_uid = auth.uid());

-- 9. Atomic RPC Functions
create or replace function public.register_for_campaign(
  p_campaign_id text,
  p_full_name text,
  p_contact_email text,
  p_contact_phone text,
  p_note text,
  p_payment_channel text,
  p_match_amount numeric default null,
  p_hold_expires_at_ms bigint default null
)
returns public.campaign_registrations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_camp public.campaigns%rowtype;
  v_existing public.campaign_registrations%rowtype;
  v_status text;
  v_pay_status text;
  v_amount_due numeric;
  v_inserted public.campaign_registrations%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_camp
  from public.campaigns
  where id = p_campaign_id
  for update;

  if not found then
    raise exception 'Campaign not found';
  end if;

  select * into v_existing
  from public.campaign_registrations
  where campaign_id = p_campaign_id and uid = v_uid;

  if found then
    raise exception 'คุณได้สมัครกิจกรรมนี้ไว้แล้ว';
  end if;

  if v_camp.capacity_mode = 'limited'
     and (v_camp.confirmed_count + v_camp.active_hold_count) >= v_camp.max_participants then
    raise exception 'ขออภัย ที่นั่งสำหรับกิจกรรมนี้เต็มแล้ว';
  end if;

  if v_camp.pricing_type = 'free' then
    v_status := 'confirmed';
    v_pay_status := 'not_required';
    v_amount_due := 0;
  elsif p_payment_channel = 'qr_webhook' then
    v_status := 'pending_payment';
    v_pay_status := 'awaiting_qr';
    v_amount_due := v_camp.fee_amount;
  elsif p_payment_channel in ('cash', 'proxy_transfer') then
    v_status := 'pending_approval';
    v_pay_status := 'pending_staff_approval';
    v_amount_due := v_camp.fee_amount;
  else
    raise exception 'Invalid payment channel';
  end if;

  insert into public.campaign_registrations (
    campaign_id, uid, full_name, contact_email, contact_phone, note,
    status, payment_channel, payment_status, amount_due,
    match_amount, hold_expires_at_ms
  ) values (
    p_campaign_id, v_uid, p_full_name, p_contact_email, p_contact_phone, p_note,
    v_status, case when v_camp.pricing_type = 'free' then 'free' else p_payment_channel end,
    v_pay_status, v_amount_due,
    case when p_payment_channel = 'qr_webhook' then p_match_amount else null end,
    case when p_payment_channel = 'qr_webhook' then p_hold_expires_at_ms else null end
  )
  returning * into v_inserted;

  if v_camp.pricing_type = 'free' then
    update public.campaigns
    set confirmed_count = confirmed_count + 1, updated_at = now()
    where id = p_campaign_id;
  else
    update public.campaigns
    set active_hold_count = active_hold_count + 1, updated_at = now()
    where id = p_campaign_id;
  end if;

  return v_inserted;
end;
$$;

create or replace function public.confirm_qr_webhook_payment(
  p_campaign_id text,
  p_matched_tx_id text,
  p_webhook_sig text
)
returns public.campaign_registrations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_reg public.campaign_registrations%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_reg
  from public.campaign_registrations
  where campaign_id = p_campaign_id and uid = v_uid
  for update;

  if not found then
    raise exception 'Registration not found';
  end if;

  if v_reg.payment_status = 'verified_auto' then
    return v_reg;
  end if;

  update public.campaign_registrations
  set status = 'confirmed',
      payment_status = 'verified_auto',
      matched_bank_tx_id = p_matched_tx_id,
      webhook_receipt_sig = p_webhook_sig,
      updated_at = now()
  where campaign_id = p_campaign_id and uid = v_uid
  returning * into v_reg;

  update public.campaigns
  set confirmed_count = confirmed_count + 1,
      active_hold_count = greatest(0, active_hold_count - 1),
      updated_at = now()
  where id = p_campaign_id;

  return v_reg;
end;
$$;

create or replace function public.approve_campaign_registration(
  p_campaign_id text,
  p_target_uid uuid,
  p_approve boolean
)
returns public.campaign_registrations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_reg public.campaign_registrations%rowtype;
begin
  if not public.is_staff() then
    raise exception 'Staff permission required';
  end if;

  select * into v_reg
  from public.campaign_registrations
  where campaign_id = p_campaign_id and uid = p_target_uid
  for update;

  if not found then
    raise exception 'Registration not found';
  end if;

  if v_reg.payment_status <> 'pending_staff_approval' then
    return v_reg;
  end if;

  update public.campaign_registrations
  set status = case when p_approve then 'confirmed' else 'cancelled' end,
      payment_status = case when p_approve then 'verified_manual' else 'rejected' end,
      approved_by = v_uid,
      updated_at = now()
  where campaign_id = p_campaign_id and uid = p_target_uid
  returning * into v_reg;

  update public.campaigns
  set confirmed_count = case when p_approve then confirmed_count + 1 else confirmed_count end,
      active_hold_count = greatest(0, active_hold_count - 1),
      updated_at = now()
  where id = p_campaign_id;

  return v_reg;
end;
$$;

create or replace function public.add_thread_comment(
  p_comment_id text,
  p_thread_id text,
  p_body text,
  p_author_name text
)
returns public.thread_comments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_inserted public.thread_comments%rowtype;
begin
  if not public.is_staff() then
    raise exception 'Staff permission required';
  end if;

  insert into public.thread_comments (id, thread_id, body, author_id, author_name)
  values (p_comment_id, p_thread_id, p_body, v_uid, p_author_name)
  returning * into v_inserted;

  update public.threads
  set reply_count = reply_count + 1,
      updated_at = now()
  where id = p_thread_id;

  return v_inserted;
end;
$$;

-- 10. Realtime Publication
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'projects',
    'project_tasks',
    'threads',
    'thread_comments',
    'campaigns',
    'campaign_registrations',
    'articles',
    'org_roles',
    'vault_folders',
    'vault_permissions',
    'vault_items',
    'vault_audit_logs'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
