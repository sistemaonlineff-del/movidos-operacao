## Siglas repetidas no cadastro de Drop (17/12/2026)

Apos backup, executar **somente** [20261217180000_allow_repeated_drop_codes.sql](migrations/20261217180000_allow_repeated_drop_codes.sql) na base atualizada. Esta correcao muda a regra anterior: a sigla do Drop pode se repetir, inclusive no mesmo parceiro/municipio, com datas sobrepostas ou nao preenchidas e em qualquer status valido. Permite criar outro ponto, renomear cadastros existentes e alternar ATIVO, ATIVO - AG. INSUMOS e EXCLUIDO sem a trava de sigla. Vale tambem para registros antigos com tipo vazio.

Nao e uma concessao de acesso: somente quem ja tem permissao para criar/editar continua podendo salvar. Last Mile, pre-cadastro, motivo de exclusao e validacao de fim anterior ao inicio mantem suas protecoes. Nenhum registro, ID, data, contrato, pagamento ou historico e unido, transferido ou alterado pela migracao. O SQL pode ser repetido e nao exige reset de permissoes nem reimportacao de dados.

O financeiro continua exigindo identificacao segura do responsavel: siglas repetidas nao autorizam escolher arbitrariamente um beneficiario. Datas ambiguas seguem as regras existentes de bloqueio ou confirmacao explicita, quando houver um unico ATIVO elegivel. Fechamentos e pagamentos anteriores permanecem vinculados aos seus IDs/snapshots. Para substituir um ponto, criar outro cadastro; renomear nao transfere o historico.

Esta migracao substitui **somente no cadastro de Drop** a exigencia de intervalos sem sobreposicao mencionada nas instrucoes anteriores. Nao reaplicar migracoes antigas de duplicidade depois dela. O assistente nao executou SQL nem modificou cadastros em producao.

Validacao: `node --test tests/operation-deactivation.test.mjs tests/financial.test.mjs`. Os testes reproduzem o bloqueio anterior, exercitam gravacoes reais no PostgreSQL local e conferem IDs, historico, repeticao, datas invalidas, Last Mile e permissoes. O caso opcional de navegador usa `DROP_CODES_BASE_URL` apontando para um preview local do App compilado: reproduz o erro no formulario e valida salvar, recarregar, excluir e reativar depois do SQL, com banco local e rede externa interceptada.

## Retidos e sem movimentacao - Last Mile Varzea (17/12/2026)

Na base ja atualizada, fazer backup e executar **somente** [20261217110000_last_mile_retained.sql](migrations/20261217110000_last_mile_retained.sql), antes do deploy. Requer a autoridade de permissoes por tela existente. Nao reaplicar reset de acessos, schema ou importacoes antigas. A migracao cria uma lista vazia compartilhada e historico imutavel; pode ser repetida sem apagar os dados. Nao foi aplicada em producao pelo assistente.

Abrir **Last Mile Varzea > Retidos e sem movimentacao**. Fabio e Talita mantem o acesso administrativo; para outras pessoas, conceder especificamente essa nova tela em **Configuracoes**. Essa concessao nao libera Financeiro nem Cadastros.

1. Selecionar **Importar relatorios JMS** e escolher juntos os relatorios completos das categorias desejadas. O XLSM recebido e apenas referencia: seu historico nao e importado e nenhuma macro e executada.
2. Conferir categorias e contagens na previa, marcar a confirmacao de relatorios completos e confirmar a importacao. So entra F VZPA-SP; novas remessas precisam de pelo menos quatro dias. Existentes atualizam dias e status mesmo abaixo de quatro, preservando data, problema, responsavel e tratativas originais. Retido tem prioridade sobre Sem movimentacao; dentro da categoria prevalece o maior numero de dias.
3. **Tratar** salva tratativas e analise no sistema, disponiveis depois de fechar e para os demais usuarios autorizados. O historico mostra versoes anteriores, autor e data. Conflito ou resposta perdida exige atualizar a lista e conferir o que ficou salvo antes de repetir.
4. **Exportar sem analise** consulta novamente o banco e gera XLSX sem macros, com as nove colunas originais, datas e tratativas amarelas. Inclui todas as remessas sem analise, independentemente dos filtros da tela.

**Nao importar listas parciais:** os ausentes das categorias importadas recebem a mensagem automatica de saida na analise, substituindo a analise atual como no botao original. A versao anterior fica no historico; nenhuma remessa e apagada. Categorias nao importadas permanecem intactas. Ao retornar, apenas a mensagem automatica e limpa. Linhas com dias invalidos sao informadas e contam como presentes, sem atualizar valores.

Limites por lote: 20 arquivos, 80 MB no total, 40 MB por arquivo e 20 mil linhas de origem. Nao dividir a mesma categoria em importacoes parciais para contornar limites. A identificacao usa nome da aba, cabecalho especializado, nome do arquivo e cores estaticas de XLSX/XLSM, nessa ordem. Cor condicional no cabecalho ou XLS ambiguo exige identificar a aba como Retidos ou Sem movimentacao; o sistema nao adivinha a categoria. Numeros de remessa longos precisam estar como texto na origem para preservar a precisao.

Validacao local: `node --test tests/last-mile-retained.test.mjs tests/screen-permissions.test.mjs`. O teste privado opcional usa `RETAINED_REFERENCE_WORKBOOK` somente para comparar cabecalhos e confirmar a rejeicao do historico. Depois de `npm run build`, iniciar preview em 127.0.0.1:5187 e executar `node tests/last-mile-retained-browser.mjs`: navegador com PostgreSQL local e rede externa interceptada, sem dados reais, e-mails ou pagamentos.

## Correcao de quantidade Mais Envios e substituicao de ponto (16/12/2026)

Na base ja atualizada, fazer backup e executar **somente os dois SQLs novos**, nesta ordem, antes do deploy:

1. [20261216190000_mais_envios_quantity_corrections.sql](migrations/20261216190000_mais_envios_quantity_corrections.sql): quantidade efetiva, historico imutavel e controle de envio por versao. Requer o fechamento Mais Envios e as migracoes existentes de destinatarios e texto de e-mail.
2. [20261216191000_excluded_drop_consistency.sql](migrations/20261216191000_excluded_drop_consistency.sql): corrige cadastros EXCLUIDOS com flag ativo inconsistente e impede novas inconsistencias. Preserva IDs, datas operacionais, motivos existentes e vinculos financeiros. Quando falta motivo, registra explicitamente a correcao tecnica; a data desse reparo nao e uma data operacional.

**Nao reaplicar o reset de acessos, schema ou importacoes antigas.** Ambos os SQLs sao transacionais e podem ser repetidos sem apagar correcoes ou historico. O assistente nao os executou em producao.

Talita: **Mais Envios > Fechamentos > Pagamento total > selecionar fechamento > Editar quantidade** na Smart. Conferir a quantidade, informar o motivo e confirmar **Salvar correcao**. O sistema preserva as linhas importadas e registra original, anterior, novo, motivo, usuario e data. PDF, Excel e nova previa CNAB usam o valor corrigido. Salvar **nao envia e-mail nem pagamento**. Conferir o PDF e clicar em **Reenviar correcao** (ou Enviar e-mail, se nunca enviado), confirmando o destinatario. A mesma versao nao e reenviada automaticamente e as outras Smarts continuam protegidas contra duplicacao.

A correcao exige a permissao financeira existente. Tentativas de e-mail em andamento ou sem confirmacao bloqueiam novas correcoes daquela Smart ate serem conferidas/resolvidas; nao apagar logs para forcar outro envio. Edicoes concorrentes exigem atualizar a tela. A previa CNAB anterior e descartada, mas um arquivo ja baixado/enviado ao banco nao pode ser cancelado pelo aplicativo: conferir o pagamento antes de gerar/submeter outro.

Para substituir um Drop, criar **outro cadastro**, com a mesma sigla quando necessario e a data real de inicio posterior ao fim do anterior. EXCLUIDO sem datas e incorretamente ativo deixa de bloquear indefinidamente, mas um historico datado continua protegido contra sobreposicao. Exemplo: encerramento em 15/12 permite inicio a partir de 16/12, se forem as datas reais. Nenhum inicio/fim e inventado e nenhum historico financeiro e transferido.

A divergencia relatada de 62 para 81 nao foi presumida como correta nem alterada em producao. Esses numeros foram usados somente em testes sinteticos. A operadora deve conferir os comprovantes antes de salvar. Testes de envio interceptam o provedor; nao demonstram entrega real na caixa de entrada.

## Permissoes por tela, Pix da empresa e Feishu (16/12/2026)

**Esta atualizacao zera os acessos existentes, inclusive de outros administradores. Somente Fabio e Talita mantem administracao e Financeiro privado.** Fazer backup e combinar a janela de implantacao. SQL preparado/testado localmente nao significa aplicado em producao.

Na base ja atualizada, aplicar nesta ordem, antes do novo frontend/API:

1. [20261216170000_screen_permissions_authority.sql](migrations/20261216170000_screen_permissions_authority.sql): autoridade por tela, reset unico, bloqueios por escopo no banco e protecao dos logins excluidos. Requer as tabelas dos modulos existentes; se algum pre-requisito faltar, a transacao aborta. Nao substituir por reaplicacao de schema ou importacoes antigas.
2. [20261216172000_company_smart_pix.sql](migrations/20261216172000_company_smart_pix.sql): Pix da empresa Mais Envios; requer a migracao anterior de campos Pix.
3. [20261216173000_feishu_driver_import.sql](migrations/20261216173000_feishu_driver_import.sql): importacao de motoristas com campos Feishu; requer os campos Last Mile existentes.

Se a primeira versao do SQL 1 falhou com `Tabela obrigatoria ausente: route_postal_changes`, copiar novamente o arquivo atualizado inteiro e executar o SQL 1 antes dos demais. A transacao com erro nao confirma o reset. A versao corrigida cria somente essa tabela auxiliar de auditoria quando ausente, com RLS, sem alterar CEPs, rotas ou registros existentes. Nao e necessario reaplicar a antiga migracao de rotas. Outras tabelas obrigatorias ausentes sao informadas juntas; nesse caso, parar e conferir as dependencias, sem pular protecoes.

Depois do deploy, Fabio ou Talita devem abrir **Configuracoes**, selecionar cada usuario e conceder somente suas telas. Contas novas iniciam sem Home, Mensagens, Documentos ou Leitor. A selecao de formulario/importador inclui a respectiva lista; importar nao permite editar cadastros existentes. As colunas antigas de modulos sao derivadas automaticamente, nao uma segunda concessao. A migracao pode ser repetida sem apagar os acessos atribuidos depois do reset (`screen_access_version=2`).

**Excluir usuario** exige digitar o e-mail e remove irreversivelmente o login usando a exclusao logica definitiva do Supabase Auth. O UUID e os registros de autoria permanecem para conservar o historico; a conta fica inativa e nao pode ser reativada. O e-mail pode ser usado por um novo login sem substituir o perfil historico. Falhas parciais sao exibidas: nao confundir acesso bloqueado com exclusao concluida.

**Recuperacao de senha:** em Supabase > Authentication > URL Configuration, autorizar `https://movidos-operacao.vercel.app/recuperar-senha` e o endereco equivalente dos ambientes autorizados. Conferir Site URL, modelo de Recovery e configuracao de e-mail do Auth. O fluxo usa `resetPasswordForEmail` e aceita troca apenas com sessao de recuperacao valida. Testes locais interceptam o provedor; nao comprovam entrega na caixa de entrada.

**Pix Mais Envios:** o formulario pede apenas a chave; tipo, nome e documento sao derivados. O beneficiario bancario deve corresponder ao nome da Smart e ao CNPJ da empresa vinculada. Chave valida pode ser salva com CNPJ ainda pendente, mas CNPJ invalido, documento divergente ou cadastro nao vinculado bloqueiam o CNAB bancario. A previa nao permite trocar o titular/documento por terceiros. Corrigir o cadastro real, sem inventar documentos. Vinculos explicitos entre nomes de fechamento e PDV continuam preservados.

**Feishu:** importar em Last Mile Varzea > Motoristas > Importar motoristas. Aceita a aba `cadastro de motoristas` ou o modelo `Motoristas`. Ignora anexos e colunas vazias; preserva dados pessoais, Pix, veiculo e campos bancarios informados. A previa lista erros por linha e exige marcar e confirmar a importacao somente das validas. Pendencias permanecem visiveis. Novos registros entram como INTERESSADO; CPFs ja cadastrados, inclusive inativos, nao sao alterados nem reativados. O fechamento ja ignora um prefixo `F ` ao comparar nomes completos, sem escolher automaticamente nomes ambiguos.

As instrucoes historicas abaixo sobre concessoes por modulo ou promocao de outros administradores nao se aplicam depois desta atualizacao. Nao reaplicar migracoes antigas de permissao sobre esta versao.

## Fechamento J&T separado (14/12/2026)

Aplicar, apos backup e antes do deploy, [migrations/20261215010000_jt_financial_closing.sql](migrations/20261215010000_jt_financial_closing.sql). Requer as tabelas e migracoes financeiras existentes, incluindo snapshots, logs de envio direto e controle de Views. Cria tabelas J&T vazias com as mesmas colunas financeiras, relacionamentos proprios, RLS, indices e exclusao apenas logica. Nao copia dados, nao altera valores iMile e pode ser reaplicada sem apagar o J&T salvo.

Mantem administrador o perfil ativo designado da Talita, sem promover outras contas ou reativar perfis. Os demais usuarios continuam sujeitos a `financeiro_view`/`financeiro_manage`. Aplicar o SQL nao importa motoristas nem planilhas. Nao reaplicar `schema.sql` nem reimportar o periodo 40.

## Endereco separado para Maps (13/11/2026)

Aplicar pessoalmente, apos backup e antes da API/frontend correspondentes, [migrations/20261113220000_delivery_maps_address.sql](migrations/20261113220000_delivery_maps_address.sql). Requer `delivery_volumes` e as migracoes anteriores do leitor, incluindo o numero da foto. Adiciona somente `maps_address text` nullable e recarrega o schema PostgREST. Nao altera enderecos completos, confirmacao, dados anteriores, RLS, grants ou atribuicoes. Nao reaplicar schema ou `06_delivery_routes.sql`.

Fotos novas gravam o endereco sem complemento a partir dos campos estruturados. Registros antigos ficam nulos e usam limpeza conservadora ao montar os links, sem backfill automatico. A expedicao permite corrigir so o texto de Maps preservando `recipient_address`. Testes locais conferem migracao repetida, legado/RLS, API/validacao e reenvios sem sobrescrever os dados. Nenhum SQL remoto foi executado pelo assistente.

## Numero original da foto (12/11/2026)

Aplicar pessoalmente, apos backup e antes da API/frontend correspondentes, [migrations/20261112160000_delivery_capture_number.sql](migrations/20261112160000_delivery_capture_number.sql). Requer `delivery_volumes` existente. Adiciona somente `capture_number integer` nullable com verificacao de valor positivo e notifica o PostgREST para recarregar o esquema. Nao altera RLS, grants, atribuicoes, `scan_key` ou dados antigos. Nao reaplicar schema ou importacoes.

A coluna armazena o numero original exibido pela camera e permite uma coluna independente da ordem da rota no Excel. Historico sem numero permanece nulo; nao preencher pelo UUID ou pela ordem de entrega. O contador da camera continua por sessao, nao e identificador global. Testes locais cobrem migracao repetida, preservacao de dados/RLS, numeros invalidos e reenvio sem alterar o numero original. Nenhum SQL remoto foi executado pelo assistente.

## Reparo da coluna scan_key ausente (12/11/2026)

A consulta do usuario confirmou `scan_key` ausente em `delivery_volumes`. Aplicar pessoalmente, apos backup, somente [migrations/20261112140000_delivery_volumes_scan_key.sql](migrations/20261112140000_delivery_volumes_scan_key.sql). Requer a tabela existente; adiciona a coluna nullable e indice unico, reutilizando o nome do indice da estrutura original, e notifica o PostgREST para recarregar o esquema. Nao altera linhas, RLS, grants, atribuicoes de motorista ou permissoes. Nao reaplicar schema, `06_delivery_routes.sql` ou importacoes antigas.

Volumes anteriores permanecem com `scan_key` nulo; nao sao apagados, mas nao entram automaticamente na expedicao de leituras, que filtra chaves preenchidas. Pacotes que falharam antes de gravar nao sao recuperados por adicionar a coluna. Depois do SQL, usar **Atualizar expedicao** na propria tela; nao recarregar/fechar a pagina enquanto houver fotos pendentes na memoria. A falha de leitura do provedor e independente deste reparo. Teste PostgreSQL local confere repeticao, indice em coluna ja existente, dados e RLS preservados, multiplos nulos e bloqueio de chave repetida. Nenhum SQL remoto foi executado pelo assistente.

## Diagnostico da lista de expedicao (12/11/2026)

A antiga mensagem "Lista indisponivel. Confira a migracao dos motoristas" era usada para qualquer falha na consulta de `delivery_volumes`; o print sozinho nao confirma migracao ausente. A API agora distingue esquema ausente, permissao negada e falha de consulta, registrando somente codigo/classificacao em `label-dispatch storage error`, sem mensagens brutas ou dados de pacotes. Teste focado cobre esses tres caminhos e mantem isolamento e idempotencia.

No SQL Editor do projeto correto, execute primeiro somente a consulta de leitura abaixo. Ela retorna os campos ausentes; resultado vazio confirma apenas a presenca das colunas, nao permissoes, disponibilidade nem cache da API.

```sql
select required.column_name as campo_faltando
from unnest(array[
	'id', 'delivery_date', 'scan_key', 'driver_id', 'driver_name', 'capture_number',
	'recipient_address', 'maps_address', 'address_confirmed', 'delivery_sequence',
	'created_at', 'street', 'neighborhood', 'city', 'postal_code'
]) as required(column_name)
where not exists (
	select 1 from information_schema.columns existing
	where existing.table_schema = 'public'
		and existing.table_name = 'delivery_volumes'
		and existing.column_name = required.column_name
)
order by required.column_name;
```

`driver_id`, `recipient_address` e `address_confirmed` sao adicionados por [migrations/20261110110000_label_driver_dispatch.sql](migrations/20261110110000_label_driver_dispatch.sql), diferente da permissao configuravel de rotas de 11/11. Conferir os campos faltantes e backup antes de o usuario aplicar pessoalmente a migracao adequada. Nao reaplicar `06_delivery_routes.sql`, schema, importacoes ou permissoes globais para resolver a mensagem. Se nenhuma coluna faltar, conferir os logs do ambiente e a configuracao do projeto/servidor; nao presumir que adicionar colunas resolve. Nenhuma consulta ou alteracao remota foi executada pelo assistente.

## Permissao configuravel de rotas (11/11/2026)

Antes de publicar o frontend correspondente, aplicar pessoalmente [migrations/20261111230000_delegated_route_management.sql](migrations/20261111230000_delegated_route_management.sql) no SQL Editor, apos backup. Requer `user_profiles`, `user_module_permissions`, `auth.uid()` e as politicas de rotas que usam `can_manage_delivery_routes()`. Nao reaplicar schema, imports de base, `05_user_permissions.sql` ou `06_delivery_routes.sql` para esta alteracao.

Adiciona `delivery_routes_manage` com default false e atualiza somente o helper de RLS: conta ativa com permissao explicita, administrador ou e-mail legado autorizado. Preserva dados, politicas e demais permissoes. Em Configuracoes, marque **Gerenciar rotas** na conta desejada e salve; **Somente rotas** substitui as demais permissoes, portanto use a caixa individual para preservar acessos existentes. Leitor e dispatcher da API continuam com as regras anteriores. Validar com conta autorizada e nao autorizada apos aplicar. Nenhum SQL foi executado remotamente pelo assistente.

# Migração do Access para Supabase

## Trechos da mesma rua com CEPs distintos (19/10/2026)

Aplicar somente [migrations/20261019120000_route_postal_segments.sql](migrations/20261019120000_route_postal_segments.sql), pessoalmente no SQL Editor, apos backup e antes do frontend correspondente. Requer delivery_route_base e route_identity(text,text,text,text,text), ja preparados pelos guards de 12/10. Nao reaplicar schema, importacoes iniciais nem a antiga migracao completa para corrigir somente rotas.

O SQL e repetivel: substitui guard_route_duplicate e seu trigger para considerar o CEP normalizado junto a rua/bairro/cidade/zona/rota. Permite dois CEPs da mesma avenida; continua bloqueando nova duplicidade do mesmo trecho, inclusive em UPDATE de CEP. Nao altera linhas existentes, RLS, grants, financeiro ou cadastros. A limpeza autorizada de CEPs continua exigindo motivo e preservando auditoria; se deixar varias linhas sem CEP no mesmo endereco, a proxima reimportacao exige revisao da ambiguidade, sem escolher um trecho arbitrariamente. Nenhum SQL foi executado na producao por esta correcao.

Conferencia somente leitura apos aplicar:

```sql
select pg_get_triggerdef(oid)
from pg_trigger
where tgrelid = 'public.delivery_route_base'::regclass
	and tgname = 'guard_route_duplicate';
```

O trigger deve incluir postal_code nos campos de UPDATE. A funcao guard_route_duplicate deve conter a normalizacao de new.postal_code. Aplicar SQL nao publica o frontend nem importa a planilha. No arquivo original de Varzea Paulista, as linhas 693 a 703 precisam ter cidade/zona revisadas; a 695 tambem esta sem CEP. Nao apagar colunas ocultas CIDADE/ZONA.

## View incorreta de setembro (19/10/2026)

Não instalar novamente migrações antigas. A câmera não exige SQL. Para retirar a **35. 2Q DE SETEMBRO** incorreta, preservando **35. 1Q DE SETEMBRO** e **36. 2Q DE SETEMBRO**:

1. Fazer backup e executar somente a consulta [maintenance/inspect_september_views.sql](maintenance/inspect_september_views.sql) no SQL Editor. Conferir ID, título, situação, parceiros, empresas e períodos vinculados. Se o nome real for diferente ou houver ambiguidade, interromper e revisar; não escolher por aproximação.
2. Preferencialmente, no app, selecionar a View errada e usar **Excluir view**, informando o motivo. O app aplica a exclusão auditada com a identidade do usuário autorizado.
3. Como alternativa administrativa, revisar [maintenance/exclude_wrong_september_view.sql](maintenance/exclude_wrong_september_view.sql) e substituir somente `target_id uuid := null;` pelo UUID conferido entre aspas. Executar o arquivo completo em sessão administrativa do SQL Editor. Sem UUID, com outro título ou com períodos de outro nome, o script aborta. Mantém o ator nulo, com indicação explícita de execução administrativa na auditoria; não simula usuário nem altera permissões.
4. Executar a consulta novamente: a View errada deve retornar `is_active = false`; conferir as corretas sem alterações. Atualizar as telas do aplicativo para remover dados já carregados.

É exclusão **do uso do sistema**, não `DELETE` físico: a View e seus períodos, itens, pagamentos e extravios vinculados ficam inativos em uma transação e saem das consultas/cálculos padrão. Documentos, arquivos de NF, e-mails e auditoria são preservados. Registros sem vínculo com essa View não são alterados. O script não é migração automática, não foi executado na produção e não deve ser incluído em execução automática de migrações.

Reimportação de rotas compara rua/bairro/cidade/zona/rota, não CEP isolado: identidade já existente não é inserida outra vez; CEP vazio pode ser preenchido após confirmação. Não é sincronização/substituição integral: mudar um componente da identidade pode criar outra linha; CEP já preenchido não é atualizado automaticamente. No financeiro, novas Views com período/parceiro/empresa já ativos são bloqueadas; isso não limpa duplicidades históricas.

## Cópia histórica do cadastro (14/10/2026)

Aplicar [migrations/20261014120000_financial_registration_snapshots.sql](migrations/20261014120000_financial_registration_snapshots.sql) no SQL Editor após revisão e antes de publicar frontend/API. Adiciona somente `financial_drop_items.registration_snapshot` (JSONB nullable) e recarrega o schema. É repetível; não preenche dados antigos nem altera valores, cadastros, políticas ou permissões. Não reaplicar schema/importações/backfills antigos.

Em seguida, aplicar [migrations/20261014130000_registration_operation_successors.sql](migrations/20261014130000_registration_operation_successors.sql), **depois** da antiga migração de cadastros/rotas, caso ainda precise aplicá-la. Atualiza o guard de duplicidade para permitir o mesmo nome/parceiro/município/tipo em intervalos de operação distintos. As datas são inclusivas: fim em 10/10 e início do sucessor em 11/10 são aceitos; início em 10/10 se sobrepõe e é recusado. Datas ausentes são limites abertos; cadastros desativados com datas também participam da proteção. Não cria, modifica ou desativa nenhum cadastro na instalação. Não altera RLS, concessões ou permissões individuais.

Para importar uma quinzena, manter cadastros históricos separados com datas e tarifas corretas. O formulário usa datas explícitas da quinzena, incluindo ano, e consulta também históricos desativados. Sobreposição, lacuna ou ausência de cadastro elegível exige revisão. Na troca, a quantidade é informada por responsável, com soma exata; extravios recebem vínculo individual. A View salva `notes.operationPeriod`, e cada item salva vigência e período no snapshot, sem colunas extras de período. Não confundir com bloquear edições: os botões do financeiro continuam permitidos aos gestores.

Conferência somente leitura:

```sql
select column_name, data_type
from information_schema.columns
where table_schema = 'public'
	and table_name = 'financial_drop_items'
	and column_name = 'registration_snapshot';

select pg_get_triggerdef(oid)
from pg_trigger
where tgrelid = 'public.drops'::regclass
	and tgname = 'guard_drop_duplicate';
```

Deve retornar uma linha com tipo `jsonb`; o trigger deve incluir `operation_started_at` e `operation_ended_at` entre os campos de UPDATE. Novas importações e inclusões manuais guardam cópia cadastral; edição financeira salva a cópia em `observation.movidosClosing.registrationSnapshot`, preservando o item original. Não existe atualização de fechamentos disparada por alterações no cadastro. Campos antigos sem cópia não são preenchidos com o responsável/PIX atual: revisar usando documentação histórica, pela edição do financeiro. E-mail, documento, titular e vínculo podem ser corrigidos explicitamente nessa edição. Não houve execução destes SQLs nem recuperação de dados reais nesta entrega.

## Atualização de 12/10/2026

**Base existente: não executar novamente schema ou importação inicial.** SQLs testados localmente, não aplicados à produção. Aplicar pessoalmente no SQL Editor após backup/revisão, antes de publicar.

1. Confirmar pré-requisitos existentes: `financial_views`, campos `is_active`/`deactivated_*`, `drops.registration_type`, `delivery_route_base`, `email_logs`, `app_notes`, helpers `is_active_user`, `is_admin`, `has_module_permission` e `can_manage_delivery_routes`. Se faltarem só colunas logísticas, primeiro [migrations/20260917130000_prepare_financial_logistics_columns.sql](migrations/20260917130000_prepare_financial_logistics_columns.sql). Não reaplicar o antigo backfill de parceiros/referências.
2. [migrations/20261012100000_financial_view_controls.sql](migrations/20261012100000_financial_view_controls.sql): índice passa a incluir referência CNPJ; prevenção de novos fechamentos repetidos; correção/desativação transacional auditada. Nenhuma View é modificada ao instalar. Duplicidades legadas entre Views não são apagadas; novas gravações conflitantes são recusadas.
3. [migrations/20261012110000_registration_route_guards.sql](migrations/20261012110000_registration_route_guards.sql): datas de operação, proteção contra novos cadastros/endereços repetidos e limpeza auditada de CEPs selecionados. Não apaga registros nem limpa CEPs na instalação. Datas antigas não são validadas retroativamente; novas gravações precisam respeitar a ordem.
4. [migrations/20261012120000_financial_invoices.sql](migrations/20261012120000_financial_invoices.sql): solicitações/arquivos, bucket privado, reservas limitadas/únicas e revogação em alterações de período. Tabelas de NF não permitem acesso direto anônimo/autenticado; a API confere permissões financeiras e usa service_role só no servidor. Política restritiva protege o bucket mesmo diante de regras antigas permissivas. Não tornar público.
5. Confirmar [migrations/20260916040000_protect_contract_templates.sql](migrations/20260916040000_protect_contract_templates.sql) e políticas financeiras já aplicadas. Proteção de `contract-templates/` cobre contrato e distrato. Nenhuma permissão individual é concedida pelos novos SQLs.

Os três novos arquivos são transacionais/repetíveis. RPCs exigem sessão e permissão; não são chamadas automaticamente na instalação. Auditoria guarda motivo/autor/data; limpeza de CEP guarda os valores anteriores. NFs de fechamentos desativados continuam disponíveis em Notas fora da base ativa.

### Período 35

**35. 2Q DE SETEMBRO não foi alterado nesta entrega.** Após implantar, selecionar a View correta e usar **Corrigir período** para `35. 1Q DE SETEMBRO`, com motivo. Mantém valores/vínculos sem duplicar importação. E-mails registrados bloqueiam renomeação para conferência humana; não apagar logs para contornar.

Para reimportar deliberadamente, usar **Excluir view**, conferir a saída dos totais e só então importar o arquivo correto. Exclusão lógica/transacional preserva histórico. Importação comum permanece sequencial; falha posterior identifica View incompleta e exige conferência antes de repetir. **Substituir base financeira** desativa toda a base ativa e não deve ser usada para corrigir uma quinzena.

### Conferência somente leitura

```sql
select indexname,indexdef from pg_indexes
where schemaname='public' and tablename='financial_periods';
select to_regprocedure('public.change_financial_view(uuid,text,text,text,text)'),
			 to_regprocedure('public.clear_route_postal_codes(uuid[],text)');
select id,name,public,file_size_limit,allowed_mime_types
from storage.buckets where id='financial-invoices';
select column_name,data_type from information_schema.columns
where table_schema='public' and table_name='drops'
	and column_name in ('operation_started_at','operation_ended_at');
```

Bucket deve estar privado, com 3145728 bytes e PDF/XML. Conferir permissões de gerente e leitor financeiro. Homologar com dados fictícios em ambiente autorizado: fechamento por empresa, link/recebimento/revogação, notas arquivadas, correção/desativação e cancelamento da limpeza de CEP. Deploy não executa migrações.

## Instalação inicial

1. No Supabase, abra **SQL Editor** e execute o conteúdo de `schema.sql`, seguido de `02_post_schema.sql`.
2. No computador local, execute `./supabase/export_access.ps1`. A exportação é somente leitura e gera os JSONs de conferência em `supabase/staging`.
3. Após criar uma conta pelo sistema, no SQL Editor execute (trocando pelo e-mail utilizado):

```sql
update public.user_profiles set role = 'admin' where email = 'seu-email@empresa.com';
```

4. A importação definitiva será executada por `python .\\supabase\\import_to_supabase.py`, usando a **Secret key** somente como variável temporária da sessão, nunca em arquivo ou no front-end.

As tabelas estão protegidas por RLS. A chave `publishable` fica apenas no front-end; a chave `secret` fica apenas no processo de migração/backend.

## Erro ao importar fechamento: coluna logística ausente

Em 17/09/2026, a consulta somente leitura do incidente de **34. 2Q DE AGOSTO** confirmou `42703: column financial_periods.logistics_partner does not exist`. A coluna logística também estava ausente em `financial_payment_history`. As duas tentativas visíveis criaram Views em `rascunho`, sem períodos vinculados; a consulta não encontrou períodos 34. Nenhum dado de produção foi alterado no diagnóstico.

Executar [migrations/20260917130000_prepare_financial_logistics_columns.sql](migrations/20260917130000_prepare_financial_logistics_columns.sql) no SQL Editor do Supabase. É uma correção aditiva: inclui as colunas logísticas previstas e `financial_periods.responsible` apenas se faltarem, e solicita recarga do schema PostgREST. Não atualiza parceiros, responsáveis, valores, referências, datas, Views ou políticas. Pode ser repetida e preserva valores já preenchidos. Não reaplicar a migração antiga `20260916011000_financial_logistics_partner.sql` apenas para resolver esse erro: ela também reescreve referências e complementa registros históricos.

Conferência após o SQL:

```sql
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
	and ((table_name in ('financial_periods', 'financial_payment_history', 'loss_events')
				and column_name = 'logistics_partner')
			 or (table_name = 'financial_periods' and column_name = 'responsible'))
order by table_name, column_name;
```

A interface confere as colunas de importação e consulta valores acordados antes de criar a View. Erros retornados como objetos do Supabase agora exibem mensagem, código e etapa. O mesmo arquivo pode ser selecionado de novo após uma falha. Se uma etapa posterior falhar, o aviso identifica a View possivelmente incompleta: conferir o que foi salvo antes de reenviar. A importação continua usando requisições separadas, não uma transação única; não há exclusão nem repetição automática. Os dois rascunhos antigos foram preservados e não são completados automaticamente pelo SQL. Aplicar a correção, conferir os registros e fazer uma única nova tentativa; a planilha real do incidente não foi fornecida para validação local. Merge/deploy não executam este SQL.

## Erro de RLS ao cadastrar funcionário

`new row violates row-level security policy for table "employees"` significa que a política do banco negou a criação. As correções de campos vazios do formulário não removem esse bloqueio. Não desative RLS, não coloque a chave de serviço no navegador e não transforme a conta em administrador apenas para contornar o erro.

### Diagnóstico somente leitura

Um administrador do projeto deve executar estas consultas no SQL Editor do Supabase. Substitua `EMAIL_DA_CONTA` pelo login da pessoa que recebeu o erro, não pelo administrador que está fazendo o diagnóstico. Não é necessário compartilhar senhas, tokens ou documentos de funcionários.

```sql
select profile.email, profile.role, profile.is_active,
	   coalesce(permission.funcionarios_view, false) as funcionarios_view,
	   coalesce(permission.funcionarios_manage, false) as funcionarios_manage
from public.user_profiles as profile
left join public.user_module_permissions as permission on permission.user_id = profile.id
where lower(profile.email::text) = lower('EMAIL_DA_CONTA');

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename in ('employees', 'employee_dependents')
order by tablename, policyname;

select to_regprocedure('public.is_active_user()') as active_helper,
	   to_regprocedure('public.has_module_permission(text)') as permission_helper;
```

- Conta inexistente, inativa ou sem `funcionarios_manage` (e sem papel `admin` ativo): o bloqueio é esperado. O responsável deve avaliar em **Configurações** se a pessoa deve receber **Ver Funcionários** e **Gerenciar Funcionários**. Não conceder automaticamente.
- Conta ativa autorizada, mas somente políticas legadas `employees_admin_only`/`employee_dependents_admin_only` ou ausência das políticas de gravação: restaurar as regras de módulo conforme abaixo. O teste local reproduz o mesmo erro para um gestor autorizado sob a política legada; isso não confirma quais políticas estão hoje no banco real.
- Políticas de módulo já corretas: não remover restrições adicionais. Conferir a sessão da pessoa, as funções auxiliares e eventuais políticas restritivas personalizadas. Sair e entrar atualiza a sessão, mas não conserta políticas ausentes.

### Recuperação das políticas de módulo

Depois de confirmar a divergência, executar [migrations/20260916050000_restore_employee_module_policies.sql](migrations/20260916050000_restore_employee_module_policies.sql) no SQL Editor. Se apenas `has_module_permission(text)` estiver ausente, primeiro executar [migrations/20260916015000_restore_permission_helper.sql](migrations/20260916015000_restore_permission_helper.sql). Não reaplicar os scripts completos de instalação como reparo: eles contêm operações de inicialização e concessão de acesso para outros módulos.

A migração é transacional e pode ser repetida. Substitui somente os nomes de políticas padrão de funcionários e dependentes; mantém RLS habilitada, políticas adicionais, funções, contas, permissões individuais, dados e gatilhos de auditoria. Usuários ativos com `funcionarios_view` podem consultar; usuários ativos com `funcionarios_manage` e administradores ativos podem consultar, inserir e atualizar. A leitura para quem gerencia permite confirmar o registro devolvido pelo salvamento. Não cria política de exclusão física; a desativação continua por atualização com motivo.

Reexecutar a consulta de políticas e testar com a conta que recebeu o erro. Merge/deploy não executam este SQL. Esta migração foi validada localmente, mas não foi aplicada ao banco de produção nesta correção; a conta e as políticas da tentativa original ainda precisam ser confirmadas.

## Importacao Com Conflitos Cadastrais

Para a solicitacao posterior de continuar a importacao apesar dos conflitos, a tela `/financeiro` oferece a opcao **Usar cadastro ATIVO nos conflitos cadastrais**, desmarcada por padrao. Quando ha sobreposicao, essa excecao so aceita exatamente um candidato com status ATIVO, nao desativado, do mesmo parceiro e com tarifa cadastrada. Antes de qualquer gravacao, exibe responsavel, documento, PIX e tarifa escolhidos e exige confirmacao explicita para a quinzena. Quantidades e extravios nao sao omitidos nem rateados por dias; mudancas nos dados durante a conferencia interrompem o envio. Dois cadastros ATIVOS concorrentes, ausencia de tarifa, periodo invalido e demais erros continuam bloqueados.

A excecao nao corrige datas ou documentos cadastrais e nao altera historicos. O snapshot do novo item registra `registrationResolution` (modo `current-active-override`, aviso e IDs ignorados); as notas da View guardam as excecoes e a confirmacao. O modo estrito permanece inalterado quando a opcao nao e marcada. Nao exige novo SQL de correcao no Supabase; a funcionalidade precisa estar na versao publicada do frontend para aparecer no site.

Quando nenhum cadastro corresponde as datas da quinzena, a mesma opcao permite atribuir os valores a exatamente um cadastro ATIVO, nao desativado, do mesmo parceiro e com tarifa propria. A revisao exige confirmar que os valores pertencem ao responsavel, mesmo fora das datas operacionais; nao representa correcao retroativa da operacao. O snapshot preserva as datas originais, registra `current-active-outside-period` e deixa `effectiveStart` e `effectiveEnd` nulos, pois nao existe intersecao operacional com a quinzena. Cadastros historicos elegiveis continuam tendo precedencia sobre essa excecao. Caso confirmado: 1265 pacotes de outubro do BRA 108 pertencem a Fabiana, cujo inicio cadastrado e 03/11/2026.

Validacao: testes unitarios e cenario de navegador `FINANCIAL_CONFLICT_ONLY` com conflitos, um drop valido e BRA 108 fora do periodo (1155 pacotes e 11 extravios ficticios). Com `FINANCIAL_WORKBOOK` apontando para a planilha real, confere 122 drops, 961608 pacotes e 300 extravios, preservando MOVIDOS e BELLY separadamente. Backend, tarifas e documentos do navegador sao simulados, mas o fixture de BRA 108 reproduz o inicio de 03/11. Nenhuma gravacao ocorre antes da confirmacao; alteracoes de tarifa ou datas durante a conferencia e reenvio duplicado sao bloqueados. Cadastros e historico permanecem inalterados.
## Ajustes de 18/12/2026

**Complemento do Mais Envios:** após as migrações anteriores, aplique [`20261218232000_mais_envios_validity_agf.sql`](./migrations/20261218232000_mais_envios_validity_agf.sql) antes de publicar o complemento. Ela adiciona **AGF parceira** ao cadastro e a revisão auditada de **Válido?** por código, preservando o fechamento original. Essa revisão recalcula o total a partir das linhas, substituindo eventual quantidade manual. Após salvar, confira o PDF e gere novamente qualquer prévia CNAB; nenhum e-mail nem pagamento é disparado automaticamente.

Antes de publicar a aplicação, aplique as seguintes migrações em ordem, sobre o banco já atualizado até o lote anterior:

1. [`20261218122000_last_mile_retained_batch.sql`](./migrations/20261218122000_last_mile_retained_batch.sql) — guarda as tratativas em lote em uma única transação e mantém Análise sob controle da importação.
2. [`20261218130000_contestation_partner_periods.sql`](./migrations/20261218130000_contestation_partner_periods.sql) — preserva as contestações anteriores e cria os períodos por parceiro. Após publicar, abra o período desejado para J&T e/ou iMile na tela de Contestações e distribua os links novos. O formulário legado deixa de receber envios.

- **SLA:** o relatório usa `Data prevista de entrega` para o dia e `Entregue no prazo` para o numerador; linhas sem confirmação de prazo continuam no total. O calendário inicia no mês atual e mantém o histórico no navegador da conta. Reimporte os relatórios das datas calculadas pela regra antiga para atualizar os percentuais.
- **Motoristas:** o importador aceita o Excel do Feishu e permite corrigir as linhas pendentes na prévia. Importar não altera CPFs já cadastrados.
- **Mais Envios:** configurar `MAIS_ENVIOS_RECEIVING_CNPJ` e `MAIS_ENVIOS_RECEIVING_HOLDER` no servidor antes da publicação, com a chave e o titular confirmados pela operação. Não usar prefixo `VITE_`. Somente PDFs de cobrança (Smart paga para +Envios) exibem esses dados. Sem configuração válida, a geração desses documentos e o respectivo envio são bloqueados, sem afetar o CNAB.

## Rotina Last Mile Várzea

1. Aplique [`20261220110000_last_mile_routine.sql`](./migrations/20261220110000_last_mile_routine.sql).
2. Aplique [`20261220112000_last_mile_driver_invoices.sql`](./migrations/20261220112000_last_mile_driver_invoices.sql).
3. Após publicar, libere as novas telas em Configurações somente para a equipe responsável. Publique os materiais autorizados pela biblioteca no Checklist diário; os arquivos não fazem parte da migração. O limite é 50 MB por material, sujeito ao limite do projeto Supabase.

O checklist usa o dia de São Paulo e compartilha as marcações com quem tem acesso à tela. Para gerar a imagem de um dia antigo no SLA, o relatório completo precisa ter sido salvo: reimporte o Excel dos dias que tinham apenas o percentual local. No Monitoramento, use o Excel JMS com a coluna **Motivos dos pacotes problemáticos**; o campo de horário sozinho não caracteriza tentativa de entrega.

## Timeout no financeiro iMile

Antes de publicar a correção, aplique [`20261225223000_imile_financial_read_timeout.sql`](./migrations/20261225223000_imile_financial_read_timeout.sql) após a migração de permissões por tela. A migração reduz as avaliações repetidas das mesmas permissões nas leituras financeiras; não altera os acessos concedidos, os dados ou o limite de tempo do banco. O app passa a percorrer itens, pagamentos e extravios pelo identificador e reduz o lote se uma página atingir o limite. O envio continua bloqueado se a atualização não for concluída.
