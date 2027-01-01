create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text,
  email text,
  tier text not null default 'Retail' check (tier in ('Retail', 'Silver', 'Gold', 'VIP', 'Wholesale')),
  credit_limit numeric(14,2) not null default 0 check (credit_limit >= 0),
  credit_balance numeric(14,2) not null default 0 check (credit_balance >= 0),
  loyalty_points numeric(14,3) not null default 0 check (loyalty_points >= 0),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists customers_project_phone_unique
  on public.customers(project_id, phone) where phone is not null;

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text,
  email text,
  address text,
  balance numeric(14,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.returns (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  branch_id text not null,
  original_sale_id text not null references public.sales(id),
  type text not null check (type in ('refund', 'exchange', 'void')),
  reason text not null check (length(btrim(reason)) between 1 and 240),
  amount numeric(14,2) not null check (amount >= 0),
  status text not null default 'completed' check (status in ('pending', 'completed', 'cancelled')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (project_id, branch_id) references public.branches(project_id, id)
);

create table if not exists public.return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.returns(id) on delete cascade,
  sale_item_id bigint references public.sale_items(id),
  product_id text,
  name text not null,
  quantity numeric(14,3) not null check (quantity > 0),
  amount numeric(14,2) not null check (amount >= 0)
);

create table if not exists public.register_shifts (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  branch_id text not null,
  device_id text not null,
  opened_by uuid not null default auth.uid() references auth.users(id),
  closed_by uuid references auth.users(id),
  opening_float numeric(14,2) not null default 0 check (opening_float >= 0),
  expected_cash numeric(14,2),
  actual_cash numeric(14,2),
  variance numeric(14,2),
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  foreign key (project_id, branch_id) references public.branches(project_id, id)
);

create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.register_shifts(id) on delete cascade,
  type text not null check (type in ('drop', 'float', 'expense', 'refund')),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null check (length(btrim(reason)) between 1 and 240),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  branch_id text,
  actor_id uuid not null default auth.uid() references auth.users(id),
  action text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.customers enable row level security;
alter table public.suppliers enable row level security;
alter table public.returns enable row level security;
alter table public.return_items enable row level security;
alter table public.register_shifts enable row level security;
alter table public.cash_movements enable row level security;
alter table public.audit_events enable row level security;

drop policy if exists customers_member on public.customers;
create policy customers_member on public.customers for all to authenticated
  using (public.is_project_member(project_id))
  with check (public.is_project_member(project_id, array['owner','manager']::text[]));

drop policy if exists suppliers_manager on public.suppliers;
create policy suppliers_manager on public.suppliers for all to authenticated
  using (public.is_project_member(project_id, array['owner','manager']::text[]))
  with check (public.is_project_member(project_id, array['owner','manager']::text[]));

drop policy if exists returns_member on public.returns;
create policy returns_member on public.returns for all to authenticated
  using (public.is_branch_member(branch_id))
  with check (public.is_branch_member(branch_id, array['owner','manager','cashier']::text[]));

drop policy if exists shifts_member on public.register_shifts;
create policy shifts_member on public.register_shifts for all to authenticated
  using (public.is_branch_member(branch_id))
  with check (public.is_branch_member(branch_id));

drop policy if exists audit_member on public.audit_events;
create policy audit_member on public.audit_events for select to authenticated
  using (public.is_project_member(project_id, array['owner','manager']::text[]));

create or replace function public.save_customer(
  p_project_id text,
  p_customer jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_customer public.customers%rowtype; v_id uuid;
begin
  if not public.is_project_member(p_project_id, array['owner','manager','cashier']::text[]) then
    raise exception 'You are not authorized to manage customers';
  end if;
  v_id := nullif(p_customer->>'id','')::uuid;
  if v_id is null then
    insert into public.customers(project_id,name,phone,email,tier,credit_limit,tags)
    values(p_project_id,btrim(p_customer->>'name'),nullif(btrim(p_customer->>'phone'),''),
      nullif(lower(btrim(p_customer->>'email')),''),coalesce(p_customer->>'tier','Retail'),
      coalesce(nullif(p_customer->>'credit_limit','')::numeric,0),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_customer->'tags','[]'::jsonb))),'{}'::text[]))
    returning * into v_customer;
  else
    update public.customers set name=btrim(p_customer->>'name'),
      phone=nullif(btrim(p_customer->>'phone'),''),
      email=nullif(lower(btrim(p_customer->>'email')),''),
      tier=coalesce(p_customer->>'tier','Retail'),
      credit_limit=coalesce(nullif(p_customer->>'credit_limit','')::numeric,0),
      tags=coalesce(array(select jsonb_array_elements_text(coalesce(p_customer->'tags','[]'::jsonb))),'{}'::text[]),
      updated_at=now()
    where id=v_id and project_id=p_project_id returning * into v_customer;
  end if;
  if v_customer.id is null then raise exception 'Customer not found'; end if;
  return to_jsonb(v_customer);
end $$;

create or replace function public.open_register_shift(
  p_project_id text, p_branch_id text, p_device_id text, p_opening_float numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_shift public.register_shifts%rowtype;
begin
  if not public.is_branch_member(p_branch_id) then raise exception 'Not authorized for this branch'; end if;
  if p_opening_float is null or p_opening_float < 0 then raise exception 'Opening float is invalid'; end if;
  insert into public.register_shifts(project_id,branch_id,device_id,opening_float)
  values(p_project_id,p_branch_id,btrim(p_device_id),round(p_opening_float,2))
  returning * into v_shift;
  return to_jsonb(v_shift);
end $$;

create or replace function public.process_pos_return(
  p_project_id text,
  p_branch_id text,
  p_sale_id text,
  p_type text,
  p_reason text,
  p_amount numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_return public.returns%rowtype;
begin
  if not public.is_project_member(p_project_id, array['owner','manager','cashier']::text[]) then
    raise exception 'Not authorized to process returns';
  end if;
  if p_type not in ('refund','exchange','void') then raise exception 'Invalid return type'; end if;
  if length(btrim(coalesce(p_reason,''))) < 1 then raise exception 'A reason is required'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Invalid return amount'; end if;
  if not exists(select 1 from public.sales where id=p_sale_id and project_id=p_project_id and branch_id=p_branch_id) then
    raise exception 'Original sale not found';
  end if;
  insert into public.returns(project_id,branch_id,original_sale_id,type,reason,amount,created_by)
  values(p_project_id,p_branch_id,p_sale_id,p_type,btrim(p_reason),round(p_amount,2),auth.uid())
  returning * into v_return;
  insert into public.audit_events(project_id,branch_id,action,entity_type,entity_id,metadata)
  values(p_project_id,p_branch_id,'sale.'||p_type,'sale',p_sale_id,jsonb_build_object('reason',p_reason,'amount',p_amount));
  return to_jsonb(v_return);
end $$;

revoke all on table public.customers, public.suppliers, public.returns, public.return_items,
  public.register_shifts, public.cash_movements, public.audit_events from public, anon;
grant select, insert, update on public.customers, public.suppliers, public.register_shifts to authenticated;
grant select, insert on public.returns, public.return_items, public.cash_movements to authenticated;
grant select on public.audit_events to authenticated;
grant execute on function public.save_customer(text,jsonb) to authenticated;
grant execute on function public.open_register_shift(text,text,text,numeric) to authenticated;
grant execute on function public.process_pos_return(text,text,text,text,text,numeric) to authenticated;

notify pgrst, 'reload schema';
