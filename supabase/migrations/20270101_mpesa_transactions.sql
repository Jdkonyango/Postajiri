create table if not exists public.mpesa_transactions (
  id uuid primary key default gen_random_uuid(),
  project_id text not null references public.projects(id) on delete cascade,
  branch_id text,
  sale_id text,
  purpose text not null check (purpose in ('sale', 'subscription')),
  checkout_request_id text not null unique,
  phone text not null,
  amount numeric(14,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'successful', 'failed')),
  mpesa_receipt text,
  result_code integer,
  result_description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, branch_id) references public.branches(project_id, id)
);

create index if not exists mpesa_transactions_project_status_idx
  on public.mpesa_transactions(project_id, status, created_at desc);

alter table public.mpesa_transactions enable row level security;

drop policy if exists mpesa_transactions_select_member on public.mpesa_transactions;
create policy mpesa_transactions_select_member on public.mpesa_transactions
  for select to authenticated
  using (branch_id is null
    and public.is_project_member(project_id)
    or branch_id is not null
    and public.is_branch_member(branch_id));

grant select on public.mpesa_transactions to authenticated;
