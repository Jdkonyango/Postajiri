create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
revoke all on table public.platform_admins from public, anon, authenticated;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.platform_admins as admin
    where admin.user_id = auth.uid()
  );
$$;

revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

drop policy if exists projects_select_member on public.projects;
create policy projects_select_member on public.projects
  for select to authenticated
  using (public.is_platform_admin() or public.is_project_member(id));

drop policy if exists project_members_select_self_or_manager on public.project_members;
create policy project_members_select_self_or_manager on public.project_members
  for select to authenticated
  using (
    public.is_platform_admin()
    or user_id = auth.uid()
    or public.is_project_member(project_id, array['owner', 'manager']::text[])
  );

drop policy if exists branches_select_member on public.branches;
create policy branches_select_member on public.branches
  for select to authenticated
  using (public.is_platform_admin() or public.is_project_member(project_id));

drop policy if exists products_select_member on public.products;
create policy products_select_member on public.products
  for select to authenticated
  using (public.is_platform_admin() or public.is_project_member(project_id));

drop policy if exists branch_products_select_member on public.branch_products;
create policy branch_products_select_member on public.branch_products
  for select to authenticated
  using (public.is_platform_admin() or public.is_branch_member(branch_id));

drop policy if exists sales_select_member on public.sales;
create policy sales_select_member on public.sales
  for select to authenticated
  using (public.is_platform_admin() or public.is_branch_member(branch_id));

drop policy if exists sale_items_select_member on public.sale_items;
create policy sale_items_select_member on public.sale_items
  for select to authenticated
  using (
    public.is_platform_admin()
    or exists (
      select 1 from public.sales as sale
      where sale.id = sale_items.sale_id
        and public.is_branch_member(sale.branch_id)
    )
  );

drop policy if exists operating_expenses_select_manager on public.operating_expenses;
create policy operating_expenses_select_manager on public.operating_expenses
  for select to authenticated
  using (
    public.is_platform_admin()
    or public.is_project_member(project_id, array['owner', 'manager']::text[])
  );
