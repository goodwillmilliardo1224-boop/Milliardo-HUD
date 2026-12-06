-- Read-only inventory: schema, RLS, constraints, and storage metadata.
select to_regclass('public.projects') as projects,
       to_regclass('public.push_subscriptions') as push_subscriptions;

select table_name, column_name, data_type, is_nullable, is_identity, column_default
from information_schema.columns
where table_schema = 'public' and table_name in ('projects', 'push_subscriptions')
order by table_name, ordinal_position;

select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('projects', 'push_subscriptions');

select c.relname as table_name, p.conname, pg_get_constraintdef(p.oid) as definition
from pg_constraint p join pg_class c on c.oid = p.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('projects', 'push_subscriptions');

select table_name, grantee, privilege_type from information_schema.role_table_grants
where table_schema = 'public' and table_name in ('projects', 'push_subscriptions')
and grantee in ('anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'project-images';
