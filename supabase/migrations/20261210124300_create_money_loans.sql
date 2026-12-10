create table public.money_loans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  direction text not null check (direction in ('lent', 'borrowed')),
  person text not null check (length(trim(person)) > 0),
  principal numeric(12, 2) not null check (principal > 0),
  amount_paid numeric(12, 2) not null default 0
    check (amount_paid >= 0 and amount_paid <= principal),
  date date not null default current_date,
  due_date date,
  notes text,
  created_at timestamptz not null default now()
);

create index money_loans_user_date_idx
  on public.money_loans (user_id, date desc);

alter table public.money_loans enable row level security;

grant select, insert, update, delete on public.money_loans to authenticated;

create policy "Users manage their own money loans"
  on public.money_loans for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table public.loan_repayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.money_loans on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  date date not null default current_date,
  created_at timestamptz not null default now()
);

create index loan_repayments_user_loan_date_idx
  on public.loan_repayments (user_id, loan_id, date desc);

alter table public.loan_repayments enable row level security;

grant select, insert on public.loan_repayments to authenticated;

create policy "Users view their own loan repayments"
  on public.loan_repayments for select to authenticated
  using (auth.uid() = user_id);

create policy "Users add repayments for their own loans"
  on public.loan_repayments for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.money_loans
      where money_loans.id = loan_id
        and money_loans.user_id = auth.uid()
    )
  );

create or replace function public.record_loan_repayment(
  p_loan_id uuid,
  p_amount numeric,
  p_date date default current_date
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Repayment amount must be greater than zero';
  end if;

  update public.money_loans
  set amount_paid = amount_paid + p_amount
  where id = p_loan_id
    and user_id = auth.uid()
    and amount_paid + p_amount <= principal;

  if not found then
    raise exception 'Loan not found or repayment exceeds its outstanding balance';
  end if;

  insert into public.loan_repayments (loan_id, user_id, amount, date)
  values (p_loan_id, auth.uid(), p_amount, coalesce(p_date, current_date));
end;
$$;

revoke all on function public.record_loan_repayment(uuid, numeric, date)
  from public, anon;

grant execute on function public.record_loan_repayment(uuid, numeric, date)
  to authenticated;
