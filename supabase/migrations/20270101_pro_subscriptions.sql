create table if not exists public.project_subscriptions (
  project_id text primary key references public.projects(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro')),
  status text not null default 'inactive' check (status in ('inactive', 'pending', 'active', 'expired', 'cancelled')),
  monthly_price numeric(10, 2) not null default 100 check (monthly_price >= 0),
  starts_at timestamptz,
  expires_at timestamptz,
  checkout_request_id text,
  mpesa_receipt text,
  updated_at timestamptz not null default now()
);

alter table public.project_subscriptions enable row level security;

create or replace function public.has_pro_subscription(p_project_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_subscriptions subscription
    where subscription.project_id = p_project_id
      and subscription.plan = 'pro'
      and subscription.status = 'active'
      and (subscription.expires_at is null or subscription.expires_at > now())
  );
$$;

create or replace function public.get_project_subscription(p_project_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not public.is_project_member(p_project_id) then null
    else coalesce(
      (
        select to_jsonb(subscription)
        from public.project_subscriptions subscription
        where subscription.project_id = p_project_id
      ),
      jsonb_build_object(
        'project_id', p_project_id,
        'plan', 'free',
        'status', 'inactive',
        'monthly_price', 100,
        'starts_at', null,
        'expires_at', null,
        'checkout_request_id', null,
        'mpesa_receipt', null
      )
    )
  end;
$$;

create or replace function public.activate_project_subscription(
  p_project_id text,
  p_months integer default 1,
  p_mpesa_receipt text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription public.project_subscriptions%rowtype;
  v_starts_at timestamptz;
  v_expires_at timestamptz;
  v_current_expiry timestamptz;
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Tajiri platform administrator can activate subscriptions';
  end if;

  if p_months is null or p_months < 1 or p_months > 24 then
    raise exception 'Subscription months must be between 1 and 24';
  end if;

  if not exists (select 1 from public.projects where id = p_project_id) then
    raise exception 'Project not found';
  end if;

  select expires_at into v_current_expiry
  from public.project_subscriptions
  where project_id = p_project_id;

  v_starts_at := coalesce(v_current_expiry, now());
  if v_starts_at < now() then
    v_starts_at := now();
  end if;
  v_expires_at := v_starts_at + make_interval(months => p_months);

  insert into public.project_subscriptions (
    project_id, plan, status, monthly_price, starts_at, expires_at, mpesa_receipt, updated_at
  )
  values (
    p_project_id, 'pro', 'active', 100, v_starts_at, v_expires_at,
    nullif(btrim(coalesce(p_mpesa_receipt, '')), ''), now()
  )
  on conflict (project_id) do update set
    plan = excluded.plan,
    status = excluded.status,
    monthly_price = excluded.monthly_price,
    starts_at = coalesce(public.project_subscriptions.starts_at, excluded.starts_at),
    expires_at = greatest(coalesce(public.project_subscriptions.expires_at, excluded.expires_at), excluded.expires_at),
    mpesa_receipt = coalesce(excluded.mpesa_receipt, public.project_subscriptions.mpesa_receipt),
    updated_at = now()
  returning * into v_subscription;

  return to_jsonb(v_subscription);
end;
$$;

drop policy if exists project_subscriptions_select_member on public.project_subscriptions;
create policy project_subscriptions_select_member on public.project_subscriptions
  for select to authenticated
  using (public.is_platform_admin() or public.is_project_member(project_id));

revoke all on table public.project_subscriptions from public, anon;
grant select on public.project_subscriptions to authenticated;

revoke all on function public.has_pro_subscription(text) from public, anon;
revoke all on function public.get_project_subscription(text) from public, anon;
revoke all on function public.activate_project_subscription(text, integer, text) from public, anon;
grant execute on function public.has_pro_subscription(text) to authenticated;
grant execute on function public.get_project_subscription(text) to authenticated;
grant execute on function public.activate_project_subscription(text, integer, text) to authenticated;
