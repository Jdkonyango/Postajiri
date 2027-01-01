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

create or replace function public.verify_mpesa_sale_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transaction public.mpesa_transactions%rowtype;
  v_expected numeric;
begin
  if new.payment not in ('M-Pesa', 'Split') then
    return new;
  end if;
  if new.payment = 'Split' and new.split_method is distinct from 'M-Pesa' then
    return new;
  end if;

  v_expected := case
    when new.payment = 'M-Pesa' then new.total
    else new.split_other
  end;

  select transaction.*
    into v_transaction
  from public.mpesa_transactions as transaction
  where transaction.project_id = new.project_id
    and transaction.branch_id = new.branch_id
    and transaction.sale_id = new.id
    and transaction.purpose = 'sale'
    and transaction.status = 'successful'
  order by transaction.updated_at desc
  limit 1;

  if v_transaction.id is null then
    raise exception 'M-Pesa payment is not confirmed for this sale';
  end if;
  if v_transaction.amount <> round(v_expected, 2) then
    raise exception 'M-Pesa amount does not match the sale';
  end if;
  if v_transaction.phone <> coalesce(new.phone, '') then
    raise exception 'M-Pesa phone number does not match the sale';
  end if;
  if v_transaction.mpesa_receipt is null
    or (new.reference is null or position(v_transaction.mpesa_receipt in new.reference) = 0) then
    raise exception 'M-Pesa receipt is not confirmed for this sale';
  end if;

  return new;
end;
$$;

drop trigger if exists verify_mpesa_sale_payment on public.sales;
create trigger verify_mpesa_sale_payment
before insert on public.sales
for each row execute function public.verify_mpesa_sale_payment();
