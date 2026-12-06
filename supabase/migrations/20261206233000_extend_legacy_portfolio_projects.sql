-- Extend the legacy Portfolio Project schema without replacing its UUID IDs.
set local lock_timeout = '5s';

alter table public.projects
    add column if not exists title text,
    add column if not exists category text,
    add column if not exists tech_stack text not null default '',
    add column if not exists github_url text not null default '',
    add column if not exists live_url text not null default '',
    add column if not exists featured boolean not null default false;

do $migration$
begin
    if not exists (
        select 1 from pg_constraint
        where conrelid = 'public.projects'::regclass
          and conname = 'portfolio_projects_allowed_category'
    ) then
        alter table public.projects add constraint portfolio_projects_allowed_category
            check (category in ('art', 'cybersec', 'gamedev')) not valid;
    end if;
end
$migration$;

create index if not exists projects_category_created_idx
    on public.projects (category, created_at desc);

-- Keep both site generations working: old clients may write name; new ones write title.
do $legacy$
begin
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'projects' and column_name = 'name') then
        update public.projects set title = name where title is null;
        execute $definition$
            create or replace function public.portfolio_sync_legacy_project_title()
            returns trigger
            language plpgsql
            security invoker
            set search_path = ''
            as $function$
            begin
                if tg_op = 'UPDATE' then
                    if new.title is distinct from old.title and new.title is not null then
                        new.name := new.title;
                    elsif new.name is distinct from old.name then
                        new.title := new.name;
                    end if;
                else
                    new.title := coalesce(new.title, new.name);
                    new.name := coalesce(new.name, new.title);
                end if;
                return new;
            end
            $function$
        $definition$;
        execute 'revoke all on function public.portfolio_sync_legacy_project_title() from public, anon, authenticated';
        if not exists (
            select 1 from pg_trigger where tgrelid = 'public.projects'::regclass
              and tgname = 'portfolio_sync_legacy_project_title'
        ) then
            execute 'create trigger portfolio_sync_legacy_project_title before insert or update of title, name
                on public.projects for each row execute function public.portfolio_sync_legacy_project_title()';
        end if;
    end if;
end
$legacy$;
