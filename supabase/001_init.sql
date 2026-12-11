begin;
create extension if not exists vector with schema extensions;

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending','ready','failed')),
  created_at timestamptz not null default now()
);

create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  position integer not null,
  excerpt text not null,
  embedding extensions.vector(1536) not null,
  search tsvector generated always as (to_tsvector('english',excerpt)) stored,
  unique(document_id,position)
);
create index chunks_search on public.chunks using gin(search);
create index documents_owner on public.documents(owner_id,created_at desc);

create table public.runs (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  question text not null,
  result jsonb,
  status text not null default 'pending' check (status in ('pending','complete','failed')),
  created_at timestamptz not null default now()
);
create index runs_owner on public.runs(owner_id,created_at desc);
alter table public.documents enable row level security;
alter table public.chunks enable row level security;
alter table public.runs enable row level security;
revoke all on public.documents,public.chunks,public.runs from anon, authenticated;
grant select,insert,update,delete on public.documents,public.chunks,public.runs to service_role;

create function public.reserve_run(p_owner uuid,p_id uuid,p_question text)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,0));
  if (select count(*) from public.runs where owner_id=p_owner and created_at > now()-interval '1 minute') >= 5
     or (select count(*) from public.runs where owner_id=p_owner and created_at > now()-interval '1 day') >= 100 then
    return false;
  end if;
  insert into public.runs(id,owner_id,question) values(p_id,p_owner,p_question);
  return true;
end;
$$;

create function public.reserve_document(p_owner uuid,p_title text,p_body text)
returns uuid language plpgsql set search_path = '' as $$
declare new_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,1));
  if (select count(*) from public.documents where owner_id=p_owner) >= 100
     or (select count(*) from public.documents where owner_id=p_owner and created_at > now()-interval '1 minute') >= 5 then
    return null;
  end if;
  insert into public.documents(owner_id,title,body) values(p_owner,p_title,p_body) returning id into new_id;
  return new_id;
end;
$$;

create function public.finish_index(p_id uuid,p_chunks jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.documents where id=p_id for update;
  if not found then return; end if;
  delete from public.chunks where document_id=p_id;
  insert into public.chunks(document_id,position,excerpt,embedding)
  select p_id,(value->>'position')::integer,value->>'excerpt',(value->>'embedding')::extensions.vector(1536)
  from jsonb_array_elements(p_chunks);
  update public.documents set status='ready' where id=p_id;
end;
$$;

create function public.search_chunks(p_owner uuid,p_query text,p_embedding extensions.vector(1536))
returns table (id uuid,title text,excerpt text) language sql stable set search_path = 'extensions' as $$
  with authorized as materialized (
    select c.id,d.title,c.excerpt,c.embedding,c.search
    from public.chunks c join public.documents d on d.id=c.document_id
    where d.owner_id=p_owner and d.status='ready'
  ), semantic as (
    select id,row_number() over(order by embedding <=> p_embedding,id) as rank
    from authorized where 1-(embedding <=> p_embedding) >= .25 order by rank limit 20
  ), lexical as (
    select id,row_number() over(order by ts_rank_cd(search,websearch_to_tsquery('english',p_query)) desc,id) as rank
    from authorized where search @@ websearch_to_tsquery('english',p_query) order by rank limit 20
  ), ranked as (
    select coalesce(s.id,l.id) id,
      coalesce(1.0/(60+s.rank),0)+coalesce(1.0/(60+l.rank),0) as score
    from semantic s full join lexical l on s.id=l.id
  )
  select a.id,a.title,a.excerpt from ranked r join authorized a on a.id=r.id
  order by r.score desc,a.id limit 8;
$$;
revoke execute on function public.reserve_run(uuid,uuid,text),public.reserve_document(uuid,text,text),public.finish_index(uuid,jsonb),public.search_chunks(uuid,text,extensions.vector) from public, anon, authenticated;
grant execute on function public.reserve_run(uuid,uuid,text),public.reserve_document(uuid,text,text),public.finish_index(uuid,jsonb),public.search_chunks(uuid,text,extensions.vector) to service_role;
commit;
