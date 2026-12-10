alter table public.transactions
  add column if not exists capture_key text;

create unique index if not exists transactions_user_capture_key_key
  on public.transactions (user_id, capture_key);
