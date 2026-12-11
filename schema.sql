-- =====================================================================
-- HMGRANITOS GPS — schema Supabase
-- Executar em: Supabase → SQL Editor → New query → colar → Run
-- (é seguro correr mais do que uma vez)
-- =====================================================================

-- ---------- função genérica: actualiza updated_at ----------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------- VIAGENS (antes: HM_LOGISTICA_DB) ----------
create table if not exists public.viagens (
  id          uuid primary key,                 -- gerado na app (offline-first)
  seq         bigint generated always as identity, -- preserva a ordem de inserção
  date        date,
  driver      text not null default '',
  truck       text not null default '',
  brand       text not null default '',
  client      text not null default '',
  route       text not null default '',
  qty         integer not null default 1,
  dep         text not null default '',         -- partida (HH:MM)
  arr_dest    text not null default '',         -- chegada ao destino
  dep_volta   text not null default '',         -- partida da volta
  arr         text not null default '',         -- chegada à base
  t_ida       text not null default '',
  t_volta     text not null default '',
  time_total  text not null default '',
  stop        text not null default '00:00',
  km          integer not null default 0,
  blocks      integer not null default 0,
  status      text not null default 'CONCLUIDA'
              check (status in ('CONCLUIDA','INTERMEDIA','INCOMPLETA')),
  breakdown   text not null default '',
  extra       jsonb not null default '{}'::jsonb, -- campos desconhecidos/futuros
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists viagens_date_idx   on public.viagens (date);
create index if not exists viagens_driver_idx on public.viagens (driver);
create index if not exists viagens_truck_idx  on public.viagens (truck);
create index if not exists viagens_route_idx  on public.viagens (route);
create index if not exists viagens_seq_idx    on public.viagens (seq);

-- ---------- OFICINA (antes: HM_OFICINA_DB) ----------
create table if not exists public.oficina (
  id            text primary key,               -- a app já gera ids tipo "17000_ab12cd"
  seq           bigint generated always as identity,
  truck         text not null default '',
  brand         text not null default '',
  driver        text not null default '',
  avaria        text not null default '',
  data_entrada  date,
  hora_entrada  text not null default '',
  data_saida    date,
  hora_saida    text not null default '',
  estado        text not null default 'EM_REPARACAO'
                check (estado in ('EM_REPARACAO','AGUARDA_PECAS','REPARADO')),
  peca          text not null default '',
  obs           text not null default '',
  auto_saida    boolean not null default false,
  extra         jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists oficina_truck_idx on public.oficina (truck);

-- ---------- ROTAS PERSONALIZADAS (antes: HM_CUSTOM_ROUTES) ----------
create table if not exists public.rotas_custom (
  nome        text primary key,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- AJUSTES DE BLOCOS (antes: HM_BLOCK_ADJUSTMENTS) ----------
create table if not exists public.ajustes_blocos (
  rota        text primary key,
  valor       integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- triggers updated_at ----------
do $$
declare t text;
begin
  foreach t in array array['viagens','oficina','rotas_custom','ajustes_blocos'] loop
    execute format('drop trigger if exists trg_%1$s_updated on public.%1$s', t);
    execute format('create trigger trg_%1$s_updated before update on public.%1$s
                    for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- ---------- SEGURANÇA (RLS) ----------
-- A chave "anon" fica visível no código do site. Quem protege os dados é o RLS:
-- só utilizadores autenticados (os que TU criares) leem/escrevem.
do $$
declare t text;
begin
  foreach t in array array['viagens','oficina','rotas_custom','ajustes_blocos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "auth_all" on public.%I', t);
    execute format('create policy "auth_all" on public.%I
                    for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Garante que o papel anónimo não tem qualquer acesso
revoke all on public.viagens, public.oficina, public.rotas_custom, public.ajustes_blocos from anon;
grant select, insert, update, delete on
  public.viagens, public.oficina, public.rotas_custom, public.ajustes_blocos to authenticated;
