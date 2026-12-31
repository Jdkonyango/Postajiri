create table if not exists public.operating_expenses (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  branch_id text not null,
  description text not null check (length(btrim(description)) between 1 and 160),
  category text not null check (length(btrim(category)) between 1 and 60),
  amount numeric(12, 2) not null check (amount > 0),
  expense_date date not null,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (project_id, branch_id) references public.branches(project_id, id)
);

create index if not exists operating_expenses_scope_date_idx
  on public.operating_expenses (project_id, branch_id, expense_date desc);

alter table public.operating_expenses enable row level security;

drop policy if exists operating_expenses_select_manager on public.operating_expenses;
create policy operating_expenses_select_manager on public.operating_expenses
  for select to authenticated
  using (public.is_project_member(project_id, array['owner', 'manager']::text[]));

create or replace function public.record_operating_expense(
  p_project_id text,
  p_branch_id text,
  p_description text,
  p_category text,
  p_amount numeric,
  p_expense_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expense public.operating_expenses%rowtype;
begin
  if not public.is_project_member(p_project_id, array['owner', 'manager']::text[]) then
    raise exception 'Owner or manager access is required to record expenses';
  end if;
  if not exists (
    select 1 from public.branches
    where project_id = p_project_id and id = p_branch_id
  ) then
    raise exception 'Branch not found in this project';
  end if;
  if length(btrim(coalesce(p_description, ''))) not between 1 and 160
    or length(btrim(coalesce(p_category, ''))) not between 1 and 60
    or p_amount is null or p_amount <= 0
    or p_expense_date is null then
    raise exception 'Enter a description, category, positive amount, and valid date';
  end if;

  insert into public.operating_expenses (
    project_id, branch_id, description, category, amount, expense_date, created_by
  )
  values (
    p_project_id, p_branch_id, btrim(p_description), btrim(p_category),
    round(p_amount, 2), p_expense_date, auth.uid()
  )
  returning * into v_expense;

  return to_jsonb(v_expense);
end;
$$;

grant select on public.operating_expenses to authenticated;
revoke all on function public.record_operating_expense(text, text, text, text, numeric, date) from public, anon;
grant execute on function public.record_operating_expense(text, text, text, text, numeric, date) to authenticated;
