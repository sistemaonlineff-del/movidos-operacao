import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'

export const actor='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222'
export const retainedTestPath='/last-mile-varzea/retidos-sem-movimentacao'
export const batchMigration='supabase/migrations/20261218122000_last_mile_retained_batch.sql'
export async function retainedDatabase({legacy=false}={}){
  const db=new PGlite()
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.user',true),'')::uuid$$;
      create table user_profiles(id uuid primary key,is_active boolean not null default true);
      create table user_module_permissions(user_id uuid primary key,screen_access jsonb,screen_access_version integer default 2);
      create function is_admin() returns boolean language sql as $$select false$$;
      create function is_active_user() returns boolean language sql security definer as $$select coalesce((select is_active from public.user_profiles where id=auth.uid()),false)$$;
      create function screen_permission_rules() returns table(screen text,capabilities text[]) language sql as $$select '/last-mile-varzea/tickets'::text,array['last_mile_tickets_access']$$;
      insert into user_profiles(id) values('${actor}'),('${other}');
      insert into user_module_permissions(user_id,screen_access) values('${actor}','{"${retainedTestPath}":true}'),('${other}','{"/last-mile-varzea/tickets":true}');
      select set_config('test.user','${actor}',false);`)
    const permissionSql=await readFile('supabase/migrations/20261216170000_screen_permissions_authority.sql','utf8')
    const hasScreen=permissionSql.match(/create or replace function public\.has_screen_access\(path text\)[\s\S]*?\$\$;/)
    if(!hasScreen)throw new Error('Authoritative screen permission function not found')
    await db.exec(hasScreen[0])
    await db.exec(await readFile('supabase/migrations/20261217110000_last_mile_retained.sql','utf8'))
    if(!legacy)await db.exec(await readFile(batchMigration,'utf8'))
    return db
  }catch(error){await db.close();throw error}
}
