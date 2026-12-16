import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'

await build({entryPoints:['api/bootstrap-admin.ts'],outfile:'tmp/account-tests/api.cjs',bundle:true,platform:'node',format:'cjs',packages:'external'})
const module=await import(pathToFileURL(`${process.cwd()}/tmp/account-tests/api.cjs`).href)
const handler=module.default.default??module.default
test('login deletion protects owners, requires confirmation, preserves IDs and reports partial failures',async()=>{
  const originalFetch=globalThis.fetch,env={...process.env}
  const actorId='11111111-1111-4111-8111-111111111111',targetId='22222222-2222-4222-8222-222222222222'
  let actorEmail='fabioaf9@gmail.com',active=true,targetEmail='staff@example.invalid',authEmail=targetEmail
  let blockFailure=false,deleteFailure=false,markerFailure=false,deletions=0,updates=[]
  let target={id:targetId,email:targetEmail,is_active:true,login_deleted_at:null}
  const invoke=async(patch={},token='Bearer local')=>{
    let result
    await handler({method:'POST',headers:{authorization:token},body:{action:'delete-user',userId:targetId,confirmationEmail:targetEmail,...patch}},
      {status(status){this.code=status;return this},json(body){result={status:this.code,body};return this}})
    return result
  }
  try {
    Object.assign(process.env,{SUPABASE_URL:'https://account-test.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'local'})
    globalThis.fetch=async(input,init)=>{
      const url=new URL(typeof input==='string'?input:input.url??String(input)),method=init?.method??'GET'
      assert.equal(url.origin,'https://account-test.supabase.co')
      if(url.pathname==='/auth/v1/user')return Response.json({id:actorId,email:actorEmail})
      if(url.pathname===`/auth/v1/admin/users/${targetId}`) {
        if(method==='DELETE') {
          assert.equal(JSON.parse(init.body).should_soft_delete,true,'Never hard-delete UUIDs referenced by operation history')
          if(deleteFailure)return Response.json({message:'synthetic auth failure'},{status:503})
          deletions++;return Response.json({id:targetId})
        }
        return Response.json({id:targetId,email:authEmail})
      }
      assert.equal(url.pathname,'/rest/v1/user_profiles','Deletion must not touch business or financial records')
      if(method==='PATCH') {
        const patch=JSON.parse(init.body);updates.push(patch)
        if(blockFailure&&!patch.login_deleted_at||markerFailure&&patch.login_deleted_at)return Response.json({message:'synthetic write failure'},{status:503})
        Object.assign(target,patch);return new Response(null,{status:204})
      }
      return Response.json(url.searchParams.get('id')===`eq.${actorId}`?[{role:'admin',is_active:active,login_deleted_at:null}]:[{...target,email:targetEmail}])
    }
    assert.equal((await invoke({},'')).status,401)
    actorEmail='former-admin@example.invalid';assert.equal((await invoke()).status,403);actorEmail='fabioaf9@gmail.com'
    active=false;assert.equal((await invoke()).status,403);active=true
    assert.equal((await invoke({userId:actorId})).status,403)
    assert.equal((await invoke({confirmationEmail:'wrong@example.invalid'})).status,409)
    targetEmail='talitapreviatti@gmail.com';assert.equal((await invoke()).status,403);targetEmail='staff@example.invalid'
    authEmail='talitapreviatti@gmail.com';assert.equal((await invoke()).status,403);authEmail=targetEmail
    assert.equal(deletions,0);assert.equal(updates.length,0)
    blockFailure=true;assert.equal((await invoke()).status,500);blockFailure=false
    assert.equal(deletions,0);assert.equal(target.is_active,true)
    deleteFailure=true
    const blocked=await invoke();assert.equal(blocked.status,502);assert.match(blocked.body.error,/bloqueado.*nao|bloqueado.*não/)
    assert.equal(target.is_active,false);assert.equal(target.login_deleted_at,null)
    deleteFailure=false;markerFailure=true
    const partial=await invoke();assert.equal(partial.status,500);assert.match(partial.body.error,/Login excluído/)
    assert.equal(deletions,1);assert.equal(target.login_deleted_at,null)
    markerFailure=false
    assert.equal((await invoke()).body.deleted,true)
    assert.equal(target.id,targetId);assert.equal(target.email,'staff@example.invalid')
    assert.equal(target.is_active,false);assert.ok(target.login_deleted_at)
    assert.equal((await invoke()).body.deleted,true);assert.equal(deletions,2,'An already marked deletion is idempotent')
  } finally {
    globalThis.fetch=originalFetch
    for(const name of Object.keys(process.env))if(!(name in env))delete process.env[name]
    Object.assign(process.env,env)
  }
})
