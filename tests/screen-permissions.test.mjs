import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'

const code=buildSync({entryPoints:['src/screenPermissions.ts'],bundle:true,format:'esm',platform:'node',write:false}).outputFiles[0].text
const {screenAllowed}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
test('screen overrides preserve legacy access and cannot be bypassed by aliases, hashes or nested pages',()=>{
  for(const path of ['/','/last-mile-varzea/fechamento-quinzenal','/financeiro','/cadastros/last-mile']) assert.equal(screenAllowed({},path),true)
  const overrides={'/last-mile-varzea/tickets':false,'/last-mile-varzea/fechamento-quinzenal':false,'/financeiro/mais-envios/pagamento-total':false,'/financas':false,'/leitor-etiquetas':false}
  for(const path of ['/financeiro/jt/tickets','/last-mile-varzea/tickets#teste','/last-mile-varzea/fechamento-quinzenal/','/financeiro/mais-envios/qualquer','/financas/contas#teste','/bipar']) assert.equal(screenAllowed(overrides,path),false,path)
  assert.equal(screenAllowed(overrides,'/cadastros/last-mile'),true)
  assert.equal(screenAllowed({'/financeiro':false},'/financeiro#reembolso'),true)
  assert.equal(screenAllowed({'/financeiro#reembolso':false},'/financeiro#reembolso'),false)
})
