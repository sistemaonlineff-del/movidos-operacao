# Movidos — Operação Integrada

Aplicação que substitui o sistema Excel/VBA + Access por React/Vite, Flask e Supabase.

## Ajustes de cadastros, permissoes e fechamentos (dezembro)

### Limpeza visual conservadora

Sem SQL novo, alteracao de cores, remocao de funcoes ou mudanca de permissoes.
O menu principal abre somente um grupo por vez (Cadastros, Last Mile ou
Fechamento); o grupo da rota atual e restaurado ao navegar, voltar ou recarregar.
As telas operacionais J&T abrem Last Mile, sem abrir Fechamento junto.
Em janelas estreitas, o menu acompanha a rolagem e nao encobre o conteudo.

Quando o modulo tem seu proprio titulo principal, o titulo repetido do layout
fica oculto. Telas sem titulo proprio continuam usando o titulo do layout.
Instrucoes auxiliares de importacao, e-mail e Pix ficam em **Ajuda**; os botoes
principais, valores, tarifas, erros, pendencias, dados nao salvos e confirmacoes
continuam visiveis. Acoes de correcao/exclusao de um fechamento ficam em
**Mais opcoes do fechamento**, mantendo motivo, confirmacao e autorizacao.
Anotacoes, historico e dados financeiros nao foram apagados.

Validacao: build e navegadores do App compilado (Mais Envios, Last Mile,
J&T e Financeiro privado), incluindo menu por teclado/historico, titulo unico,
ajuda recolhida, acoes secundarias sem gravacao ao abrir, permissoes e
regressoes de envio, vinculo Pix e CNAB. Nenhum e-mail ou pagamento real.

### Pix salvo com nome de PDV diferente do fechamento

Aplicar [Vinculos CNAB Mais Envios](supabase/migrations/20261216130000_mais_envios_cnab_links.sql)
antes de publicar esta correcao. Nao reaplicar nem reimportar os fechamentos.

Um nome `LICENCA SMART ...` no fechamento pode corresponder a um cadastro salvo
como `PDV SMART ...`. O Pix nao desapareceu: sem um identificador vinculado,
o sistema nao pode presumir que nomes diferentes representam o mesmo beneficiario.
Em **CNAB Banco Inter > Preparar CNAB > Vincular cadastro existente**, escolha
o cadastro, confira seu nome/responsavel e use **Salvar vinculo**. O vinculo fica
salvo somente nesse fechamento, reaparece apos recarga e tambem e usado pelo
servidor no envio de revisao. Nao renomeia cadastros, nao altera Pix, destinatarios,
valores ou o snapshot confirmado. Nao vincula automaticamente por nome aproximado,
responsavel ou caracteres visualmente parecidos.

Somente quem gerencia o financeiro e pode consultar cadastros pode salvar o
vinculo. O banco valida a Smart/registro, bloqueia escrita direta e rejeita
alteracoes concorrentes sobre um vinculo desatualizado. Se o salvamento ou a
recarga falhar, a previa anterior fica indisponivel ate atualizar. Selecoes
ainda nao salvas bloqueiam os downloads, evitando usar o Pix anterior por engano.

O **Baixar CNAB Banco Inter** agora fica acima dos beneficiarios, junto da data
e da conferencia. O rascunho fica recolhido em **Rascunho de conferencia (nao
bancario)**; nao e uma remessa valida, mesmo que seu nome fosse alterado.
Edicoes manuais nos campos da previa continuam temporarias, com aviso explicito.
Para guardar uma chave, use **Editar Pix no cadastro** e depois atualize a previa.

Testes focados conferem nomes PDV/fechamento diferentes, identificador explicito,
persistencia apos recarga, cancelamento, falha/concorrencia, permissoes, bloqueio
de vinculo nao salvo e download bancario de 240 colunas com Pix/data/valor corretos.
Nao enviam pagamentos ao banco.

### Envio operacional de Mais Envios (16/12)

Em **Pagamento total** ou **Pagamento detalhes**, selecione o fechamento confirmado.
O painel **Enviar fechamento por e-mail** permite editar assunto/texto, **Salvar
modelo**, selecionar destinatarios e **Enviar e-mails**. O modelo e exclusivo de
Mais Envios (`email_templates`, chave `mais_envios_closing`), compartilhado entre
operadores autorizados e independente do snapshot financeiro. Use `{periodo}` no
modelo para substituir pelo periodo selecionado. Salvar nao envia nada; e possivel
enviar o texto editado sem salvar o modelo para os proximos fechamentos.

Sugestoes de e-mail continuam exigindo conferencia e **Salvar e-mail**. O painel
mostra pendencias e tentativas anteriores; **Conferir destinatarios** abre as
correcoes. Apenas os destinatarios selecionados entram na confirmacao, que mostra
remetente, periodo, assunto e enderecos. Cada um recebe seu proprio PDF gerado no
servidor. Assunto/texto efetivamente enviados ficam registrados na reserva, sem
mudar o fechamento. O lote para na primeira falha, informa quantos foram aceitos
e nao repete tentativas incertas. `MAIL_TEST_RECIPIENT` continua bloqueando clientes.
Os atalhos individuais e os rascunhos Outlook usam o mesmo texto editado.
**Baixar rascunhos Outlook** gera um ZIP de arquivos EML com PDF; nao envia nem
salva rascunhos na caixa postal. Nao envie novamente no sistema se ja enviou no Outlook.

Administradores tambem podem **Verificar conexao** (autenticacao SMTP sem enviar)
e **Enviar teste**: amostra real com o texto editado, PDF e rascunho CNAB para o
e-mail cadastrado do administrador conectado, confirmado antes do envio. Usa uma
Smart selecionada com saldo a pagar, ou a primeira nessa condicao, sempre nomeada
na confirmacao. Nao marca clientes como enviados. Repetir o mesmo teste nao
reenvia; mudar o texto cria uma nova amostra explicitamente confirmada.

**CNAB Banco Inter > Preparar CNAB** disponibiliza **Baixar rascunho CNAB (nao
bancario)** mesmo com Pix pendente. Mantem todos os valores a pagar, deixa campos
incompletos/datas em branco e avisa **NAO IMPORTAR NO BANCO**. O botao **Baixar CNAB
Banco Inter** continua exigindo todos os Pix, data e conferencia do lote.

Antes do deploy, aplicar somente a nova migracao
[Conteudo enviado Mais Envios](supabase/migrations/20261216120000_mais_envios_mail_content.sql)
se as migracoes anteriores ja estiverem aplicadas. Ela e repetivel e mantem
conteudo historico desconhecido como NULL; nao inventa textos enviados no passado.
Nao cria nova funcao Vercel. Provedor aceitar um e-mail nao comprova recebimento.

Validacao: `node --test tests/mais-envios-closing.test.mjs tests/mais-envios-closing-api.test.mjs tests/closing-mail.test.mjs tests/last-mile-mail.test.mjs`,
`npm run build` e `npm run test:mais-envios-closing-browser` contra o preview do
build, com `MAIS_ENVIOS_BASE_URL`. O navegador cobre edicao no fechamento salvo,
modelo apos recarga, rascunhos, destinatarios selecionados, cancelamento,
teste administrativo, interrupcao incerta, modo de teste, permissoes e os dois
downloads CNAB. Os testes isolam banco/provedor com dados sinteticos; nao enviam
e-mails reais nem realizam pagamentos.

### Revisao administrativa de Mais Envios

No fechamento salvo, um administrador pode abrir **CNAB Banco Inter > Enviar
documentos para revisao**. A confirmacao mostra o destinatario administrativo fixo,
o mesmo do teste de e-mail. Envia um PDF real por Smart e um TXT de conferencia
do CNAB; nao altera destinatarios, valores ou registros de envio aos clientes.
Os documentos sao gerados pelo servidor, sem aceitar anexos ou destinatario do navegador.

O TXT e sempre **RASCUNHO / NAO IMPORTAR NO BANCO**, inclusive quando os Pix estao
completos. Contem avisos fora do layout bancario, datas de pagamento em branco e
campos do beneficiario em branco quando ha pendencias; conserva todos os valores
a pagar. A exportacao de remessa valida continua exigindo todos os Pix, data e revisao.
Os PDFs de revisao usam compressao sem remover paginas ou alterar o texto.
Limite agregado dos anexos: 2 MB. A reserva em `email_logs` bloqueia repeticao
para o mesmo fechamento, destinatario, dados Pix e texto de teste; falhas incertas nao sao reenviadas.
O modo de revisao isolado nao exige SQL novo nem funcao Vercel adicional. Aceitacao do provedor nao comprova
recebimento. Confira a caixa de entrada antes de encerrar a revisao.

Para conferencia assistida, o mesmo `POST /api/financial/mais-envios` com
`mode: "review"` e `confirmReview: true` aceita `sampleSmart` (nome de uma Smart
do fechamento) e `reviewerId` (UUID de um administrador ativo). O servidor busca
o e-mail desse perfil; nao aceita um endereco livre. Sem esses campos, mantem
o envio completo ao destinatario administrativo fixo. A amostra inclui somente
o PDF e o rascunho daquela Smart, que precisa ter saldo a pagar para compor o CNAB.
Cada destinatario tem reserva propria; confirmar uma amostra nao dispara
documentos para clientes nem altera seus contatos.

Antes de publicar esta versao, aplicar nesta ordem:

1. [Campos de CNH e banco do motorista](supabase/migrations/20261216090000_last_mile_driver_fields.sql).
2. [Restricoes de telas](supabase/migrations/20261216091000_screen_access.sql).
3. [Registro e protecao do envio Last Mile](supabase/migrations/20261216092000_last_mile_closing_mail.sql).

As migracoes sao repetiveis e nao reimportam fechamentos nem apagam dados. Dependem
das tabelas de usuarios, permissoes e Last Mile ja existentes.

- **Menus e permissoes:** Novo cadastro fica junto de Drop off e Mais Envios.
  Motoristas continua tendo seu proprio Novo cadastro. Em Configuracoes, as telas
  podem ser desmarcadas individualmente, incluindo o fechamento quinzenal.
  Nenhuma restricao nova e aplicada por padrao. Administradores ativos mantem
  acesso; as restricoes anteriores do financeiro privado e dos modulos permanecem.
  Ocultar uma tela tambem bloqueia sua URL. As permissoes de dados por modulo
  continuam valendo; esta configuracao nao cria isolamento por registro ou motorista.
- **Motoristas:** cadastro sem fotos, datas de operacao, parceiro, tarifas e cidades
  de entrega. Dados antigos continuam guardados. CNH (emissao e registro), banco,
  agencia e conta podem ser preenchidos e editados; dias de trabalho, empresa,
  contratos e distratos permanecem. Lista com nome, CPF, telefone, placa e cidade.
- **Modelos Last Mile:** independentes de Drop off, em `contract-templates/last-mile/`.
  O administrador deve enviar o Word proprio antes de gerar documentos Last Mile.
  Nao ha uso automatico do contrato de Drop off. Variaveis adicionais: `nomeMotorista`,
  `cpfMotorista`, `dataEmissaoCNH`, `registroCNH`, `banco`, `agencia`, `conta`.
- **J&T mensal:** informar o mes completo. As tarifas por pacote sao conferidas
  no fechamento, nao no cadastro do motorista. A tarifa antiga e sugerida quando
  existe; campos vazios bloqueiam a confirmacao. O valor confirmado vale para todos
  os dias desse fechamento e nao altera o cadastro nem fechamentos anteriores.
  iMile continua quinzenal, sem mudanca na regra de calculo.
- **Tickets:** analise e mensagens em cards separados; escolher o modelo aplica o
  texto. As mensagens ficam somente para leitura ate clicar em Editar msg.
  Salvar ticket fica fora do card de mensagens. Historico e opcoes auxiliares ficam
  recolhidos. Abrir WhatsApp nao e comprovante de envio.
- **E-mail quinzenal Last Mile:** assunto e mensagem editaveis, rascunho Outlook e
  envio direto por motorista, com confirmacao. A API usa o e-mail do cadastro,
  recalcula a planilha e gera o PDF no servidor; nao aceita PDF ou total arbitrario.
  Exige acesso financeiro de gerenciamento, cadastros e a tela quinzenal.
  Usa as mesmas variaveis SMTP/Microsoft 365 e `MAIL_TEST_RECIPIENT` dos demais envios.
  Planilhas de ate 3 MB podem ser enviadas diretamente; as maiores, ate o limite
  de importacao de 8 MB, continuam com PDF/Outlook.
  O banco reserva uma tentativa por quinzena e codigo JMS, e tambem por cadastro.
  Tentativas incertas nao sao reenviadas automaticamente. Conferir a caixa remetente
  antes de qualquer conciliacao manual. Aceitacao do provedor nao confirma entrega.
  O fechamento continua local no navegador; cada tentativa guarda o retrato do
  motorista, os valores e os dados do envio em `last_mile_closing_mail`.
  A rota `/api/financial/last-mile` compartilha a funcao `send-closing` por rewrite,
  mantendo as 12 funcoes permitidas no plano Hobby da Vercel. O handler Last Mile
  fica em `server/last-mile-closing-mail.ts`, com suas proprias verificacoes de acesso.
- **Notas fiscais de motoristas:** em **Last Mile Varzea > Fechamento > Notas
  fiscais de motoristas**, selecione o motorista, o mes e a quinzena e gere um
  link com validade de 1 a 30 dias. Copie-o antes de sair: o servidor guarda
  somente o hash do token. Revogar ou expirar impede novos envios sem apagar
  os recebimentos; um novo link para a mesma quinzena preserva o historico.
  O envio sem login aceita PDF ou XML fiscal de ate 3 MB, com limite de 20
  arquivos por motorista e quinzena. A lista interna permite baixar os
  recebimentos do armazenamento privado. Requer a permissao da tela e a
  [migracao de recebimentos](supabase/migrations/20261220112000_last_mile_driver_invoices.sql).

Validacao focada: `tests/last-mile-mail.test.mjs`, `tests/screen-permissions.test.mjs`,
`tests/talita-browser.mjs`, `tests/last-mile-closing-browser.mjs` e os testes existentes
de cadastros, contratos, Tickets, financeiro e Mais Envios. Testes de navegador
simulam banco e envio; nao disparam e-mails ou pagamentos reais.

## Importacao de roteiros e link para motorista

**Importar roteiro** no menu recebe PDF de rota do Routal (texto, tabela numerada e total de paradas) ou CSV com **Ordem** / **#** e **Endereco** / **Localizacao**. CSV aceita tambem **Municipio** / **Cidade** e **UF**. Cabecalhos com acentos sao aceitos. A ordem deve ser 1, 2, 3 e assim por diante, sem lacunas ou repeticoes; enderecos repetidos sao preservados. Limites: 200 paradas, 30 paginas e 10 MB. PDFs escaneados, tabelas nao reconhecidas ou total divergente sao bloqueados, sem importar parcialmente nem usar OCR externo. A exportacao CSV do provedor pode exigir adequar os cabecalhos ao formato documentado.

Sem PDF, **Montar roteiro sem PDF** aceita uma linha por parada no formato `Rua e numero; bairro`, com municipio e UF informados (por padrao Varzea Paulista/SP). **Agrupar por bairro e rua** ordena bairros e ruas alfabeticamente e numeros da mesma rua em ordem crescente; confira a sequencia e use as setas para ajustar antes de gerar o link. Este agrupamento gratuito nao calcula distancias, vias ou transito e nao deve ser apresentado como a melhor rota do Google.

**Importar e gerar link** prepara o roteiro automaticamente: le o arquivo, completa municipio/UF ausentes pelo CEP e salva o link, sem formulario ou checkbox no caminho normal. Usa a consulta ViaCEP ja existente, enviando somente o CEP, sem arquivo, numero da casa, credenciais ou referencia da pagina. Cada CEP e consultado uma vez por importacao, com ate tres consultas simultaneas e timeout. Campos de municipio/UF ja completos sao preservados e dispensam consulta. Rua, numero, complemento, CEP e sequencia do arquivo nao sao reescritos.

Ao selecionar o arquivo, a operadora autoriza criar o link, conforme aviso junto ao seletor. Se faltar CEP e municipio/UF, houver mais de um CEP, conflito com campos preenchidos, numero ausente ou falha na consulta, o roteiro inteiro permanece pendente e nenhum link e criado. Os dados resolvidos ficam preenchidos; **Tentar completar automaticamente** repete as consultas necessarias, ou **Salvar correcoes e gerar link** conclui apos correcao manual das excecoes. Nao inventamos localidade nem coordenadas, e consultar o CEP nao verifica a existencia de cada numero de porta. Sair da tela durante a leitura/consulta cancela a preparacao e impede iniciar a gravacao. Nenhuma leitura, pacote ou registro da base de rotas e criado.

O link `/roteiro#<segredo>` abre no celular sem login ou assinatura do Routal para o destinatario. Cada parada tem Google Maps e Waze. Os navegadores calculam o caminho ate **um destino**, nao importam o percurso completo do Routal; no Waze, sem coordenadas verificadas, pode ser necessario escolher o resultado da busca. Volte a lista para abrir a proxima parada. A posicao e guardada apenas neste navegador, sem comprovante de entrega ou rastreamento GPS. Nao ha geocodificacao, otimizacao ou API paga neste fluxo.

**Implantacao inicial obrigatoria:** apos backup, aplicar pessoalmente [20261130120000_shared_delivery_routes.sql](supabase/migrations/20261130120000_shared_delivery_routes.sql) antes do frontend. Exige a migracao existente `20261111230000_delegated_route_management.sql`. Se ambas ja foram aplicadas, a importacao automatica exige apenas publicar o frontend: **sem SQL novo**. Usa Supabase RPC, sem nova funcao Vercel ou variavel de ambiente. A biblioteca PDF existente passa a dependencia de runtime, carregada apenas ao importar PDF.

Somente contas ativas com a permissao existente de gerenciar rotas podem criar roteiros. Cada criador ve e gerencia apenas seus roteiros, com paginacao de 50. O segredo aleatorio de 256 bits fica no fragmento do link; apenas seu SHA-256 e armazenado no banco. A consulta publica retorna somente o roteiro correspondente e verifica validade, revogacao e acesso atual do criador. Sem acesso direto anonimo a tabela. Nao encaminhe o link a terceiros: quem o possui pode ler os enderecos.

Links duram 7 dias. **Gerar novo link** renova por 7 dias e invalida o anterior; **Revogar link** bloqueia novas consultas. A pagina revalida ao voltar ao navegador e a cada minuto enquanto visivel; dados ja copiados ou uma navegacao ja aberta nao podem ser apagados remotamente. O segredo nao aparece na lista: copie apos gerar, ou gere um novo. Falhas de resposta mantem a tentativa fixa e **Repetir confirmacao** nao duplica o roteiro nem renova novamente o prazo. Fechar a tentativa descarta a conferencia local; confira a lista antes de criar outro.

Validacao: `npm run test:shared-routes` executa parser, banco PGlite e navegador real com dados sinteticos e ViaCEP simulado, sem chamadas externas. Inclui PDF multipagina/CSV gerando link so ao selecionar o arquivo, deduplicacao de CEP, limite de concorrencia, cancelamento, pendencias/recuperacao, ordem preservada, resposta perdida, persistencia, celular sem login, permissoes, links expirados/revogados e renovacao. `npm run build` valida os tipos e o bundle. A leitura do PDF fornecido pela operadora tambem foi conferida localmente com suas 10 paradas, sem armazenar os enderecos no repositorio ou publica-los. Nenhuma migracao remota ou publicacao automatica.

Teste adicional no navegador com o PDF fornecido e ViaCEP real: as 10 paradas foram preparadas com municipio/UF sem nenhum preenchimento manual, usando 9 consultas de CEP (um CEP repetido). A gravacao foi simulada: nenhum roteiro real foi salvo ou compartilhado nesse teste.

Compatibilidade de importacao: o leitor PDF e seu worker usam juntos o build `legacy` oficial do PDF.js, que inclui suporte a funcoes JavaScript recentes ausentes em navegadores mais antigos. O teste de navegador remove `Promise.try` e os metodos novos de Map/WeakMap tanto da pagina quanto do worker; valida a importacao automatica e a geracao do link. Nao exige SQL novo nem preenchimento manual. Essa simulacao nao substitui a verificacao no iPhone fisico nem garante suporte a todas as versoes antigas de iOS; APIs minimas do PDF.js, como `Promise.withResolvers`, continuam necessarias.

## Fechamento J&T (14/12/2026)

**Fechamento > J&T Express > Pagamento total / Pagamento detalhes** agora tem telas proprias. Em **Baixar modelo / importar planilha**, baixe o Excel, preencha e envie com as mesmas abas e colunas da iMile: Fechamento, Extravios e Pagamento Total. Use `J&T EXPRESS LTDA` em Parceiro e o nome cadastrado em Last Mile na coluna Drop.

Regra confirmada pelo responsavel: todos os pacotes usam **Valor por pacote semanal** do cadastro Last Mile, inclusive domingos/feriados. Nao usa o valor de domingo/feriado nem o valor mensal do cadastro DROP. Mantem os calculos iMile, a validacao da quinzena, a conferencia dos responsaveis e os snapshots de dados/tarifa; nomes ambiguos e tarifas ausentes nao devem ser resolvidos por palpite.

Views, periodos, pagamentos, extravios, auditoria e logs de e-mail J&T ficam nas tabelas `jt_*`, com chaves estrangeiras proprias, sem copiar ou alterar a base iMile. PDF, Excel, edicao de totais/detalhes, anotacoes da view e envio confirmado de e-mail usam esse escopo; o modelo de e-mail tem a chave independente `jt_financial_closing`. A substituicao da base historica iMile nao aparece na J&T. Notas fiscais/contestacoes e Financeiro privado continuam nos seus fluxos anteriores; nao foram integrados a esse novo fechamento.

**Publicacao:** aplicar [20261215010000_jt_financial_closing.sql](supabase/migrations/20261215010000_jt_financial_closing.sql) antes do deploy. Requer as migracoes financeiras anteriores. Nao reaplicar o schema nem reimportar periodos iMile. Leitura e escrita exigem, respectivamente, permissoes financeiras de consulta e gerenciamento, ou administrador ativo. O SQL mantem a conta administrativa designada da Talita, sem promover outros usuarios nem reativar contas desativadas. Incluir essa conta nas verificacoes de acesso de novas funcionalidades deste projeto.

Tickets: a selecao de **Motorista do cadastro** fica na analise do ticket e continua consultando somente cadastros Last Mile nao desativados, com permissao de leitura de cadastros. A lista vazia explica onde cadastrar; **Atualizar motoristas do cadastro** recarrega sem descartar o ticket. Isso nao importa automaticamente os nomes da planilha Feishu.

## Importacao do fechamento iMile

A data de **Pagamento Total** serve de padrao para os DROPs daquele fechamento, parceiro e empresa. Os PDFs novos (baixados ou gerados para envio) usam a data atual. Uma data informada explicitamente em **Pagamento Detalhes** prevalece para aquele pagamento; limpe o campo se quiser voltar a usar a data do total. Datas antigas do historico sem essa marcacao sao usadas quando nao existe data no total.

Na importacao iMile, a aba **Pagamento Total** exige uma **DataPagamento** valida para cada parceiro/CNPJ. Use uma data Excel ou `DD/MM/AAAA`, nunca `-` ou vazio. Datas invalidas bloqueiam antes de qualquer gravacao; a mensagem junto ao upload identifica a linha Excel e a empresa e fica visivel tambem no celular. Corrija a planilha e anexe novamente. Nenhuma data e preenchida automaticamente.

Validacao: `node --test --test-name-pattern="closing template|closing summary|closing totals" tests/financial.test.mjs` e, com o Vite local na porta 5173, `FINANCIAL_UPLOAD_ONLY=1 npm run test:browser` (PowerShell: `$env:FINANCIAL_UPLOAD_ONLY='1'; npm run test:browser`). O teste de navegador usa planilha sintetica e banco simulado, sem importar dados reais.

## Contestacoes de fechamento

O link publico `/contestar-fechamento` recebe a sigla do DROP, o responsavel, um periodo existente no fechamento e ate 100 linhas de Waybill/saca. Cada linha tem seu codigo, uma observacao opcional de ate 2000 caracteres e seus proprios comprovantes; varios arquivos podem pertencer ao mesmo codigo. O limite existente continua sendo **cinco arquivos no total por envio**, de ate 25 MB cada (fotos, PDF, MP4, MOV ou WEBM), nao cinco por linha. Observacoes gerais continuam opcionais. A pessoa recebe um protocolo. Os anexos ficam em armazenamento privado; a equipe financeira confere e baixa os arquivos no sistema, podendo registrar revisao ou rejeicao. O envio nao altera automaticamente extravios, pagamentos ou valores do fechamento.
O seletor publico apresenta cada periodo uma unica vez, sem expor nomes de parceiros ou responsaveis cadastrados nos fechamentos.

No painel interno, as evidencias e observacoes aparecem agrupadas por Waybill/saca. Selecione DROP e periodo para baixar uma planilha CSV com codigo, **observacoes gerais e observacao especifica do pacote/saca em colunas separadas**, protocolo e nome de cada evidencia, ou um ZIP com essa mesma planilha e todos os comprovantes nomeados com DROP, codigo e protocolo. Pacotes sem arquivo tambem entram na planilha, com sua observacao. Lotes grandes sao divididos em partes de ate 150 MB; o navegador pode pedir autorizacao para varios downloads. Entradas antigas sem codigo por arquivo aparecem como `Codigo nao informado`, sem associacao inventada; observacoes antigas continuam gerais.

Antes de publicar API/frontend desta organizacao por pacote, aplicar pessoalmente [20261210130500_contestation_identifier_observations.sql](supabase/migrations/20261210130500_contestation_identifier_observations.sql), apos as duas migracoes existentes de contestacoes de 03/12/2026 e backup. Acrescenta somente a coluna de observacoes por codigo e sua validacao, preservando arquivos, protocolos, observacoes antigas, quotas e permissoes. SQL nao executado remotamente pelo assistente. Validacao: `node --test --test-concurrency=1 tests/contestations.test.mjs tests/contestations-browser.test.mjs` e `npm run build`, com dados sinteticos, migracao repetida, compatibilidade legada e downloads reais CSV/ZIP no navegador.

## Indicadores diarios J&T

Em **Last Mile Varzea > Indicadores SLA**, selecione a data e importe o **Excel exportado do JMS**, nao a planilha de trabalho `_F VZPA- SP.xlsm`. O arquivo precisa da aba `sheet0` com Numero da Remessa, Tipo Problematico e Horario da entrega; formatos `.xlsx`, `.xls` ou `.xlsm`, ate 8 MB e 20.000 linhas.

O indicador calcula pacotes com horario de entrega / total x 100 (ex.: 2.432 / 2.446 = 99,43%). No PNG, os rotulos do modelo operacional usam um asterisco: "entregas no prazo" significa com horario no JMS, "fora do prazo" significa sem horario. Isso nao comprova o cumprimento do prazo prometido. O percentual fica no calendario mensal deste navegador, separado por conta; reimportar na mesma data atualiza a entrada. Gere um unico PNG com SLA, semana e tipos A-Z; a tabela oculta Sem tipo informado sem retirar remessas do total. Nao ha sincronizacao com outros navegadores, envio automatico nem execucao de macros.

Em **Last Mile Varzea > Fim de expedicao**, a base e **F VZPA-SP**. Preencha o ID, a data, os numeros, a chegada, o status e as fotos. **Salvar rascunho** preserva campos incompletos e fotos selecionadas neste navegador, por conta; nao envia arquivos ao servidor. **Total expedido (JMS)** repete **Expedicao JMS**, como a linha amarela `F8=F5`; nao e uma soma presumida. A observacao opcional do piso (ate 160 caracteres) aparece acima da foto. Gere, confira e copie ou baixe o PNG horizontal. Backlog, volume avulso e os demais numeros sao manuais.

## Monitoramento de entregas J&T

Em **Last Mile Varzea > Monitoramento de entregas** (`/financeiro/jt/monitoramento`), importe o Excel original exportado do JMS, com a aba `sheet0` e as colunas **Numero de pedido JMS** (ou **Numero da Remessa**), **Entregador**, **Tempo de digitacao** e **Horario Registro Pacote Problematico**. Aceita `.xlsx`, `.xls` ou `.xlsm`, ate 8 MB, 20.000 linhas e 200 motoristas; nao executa macros.

**Tempo de digitacao** preenchido indica entrega. Quando a coluna inteira estiver vazia e houver **Horario da entrega**, usa esse horario e avisa na tela. Sem horario na coluna usada, registro de pacote problematico indica insucesso; sem os dois, fica pendente. A taxa e **entregue / expedido**, nao SLA de prazo nem media das porcentagens. Remessas repetidas continuam contadas por linha, com aviso.

A base e **F VZPA-SP**. O quadro vermelho usa a data e hora locais da geracao da imagem; o periodo dos dados continua sendo o da exportacao do JMS. As bolinhas seguem os limites da planilha: verde a partir de 98%, amarela de 96% a menos de 98% e laranja abaixo de 96%. Gere imagens de ate 35 motoristas por pagina e use **Copiar imagem** ou **Baixar PNG**. Os dados ficam na memoria da tela; nao ha historico persistente nem envio automatico. As tres telas operacionais J&T mantem a permissao `financeiro_view`; acesso somente a tickets nao libera essas ferramentas.

Validacao: `node --test --test-concurrency=1 tests/jt-monitoring.test.mjs tests/jt-dispatch.test.mjs tests/jt-dispatch-browser.test.mjs tests/last-mile-tickets-access.test.mjs`. Para conferir tambem formulas e totais em cache do modelo privado, defina `JT_MONITORING_WORKBOOK` com o caminho local da planilha antes de executar; nao importa registros no banco nem inclui dados privados no repositorio. O teste de navegador usa arquivos sinteticos, verifica paginacao, PNG, copia, download e bloqueio de acesso. Uma exportacao nova e real do JMS ainda deve ser conferida pela operacao.

## Tickets Last Mile Varzea

O acesso fica no modulo **Last Mile Varzea > Tickets**, separado do Fechamento, em `/last-mile-varzea/tickets`. A URL antiga `/financeiro/jt/tickets` redireciona para esse modulo, sem dispensar a permissao propria.

No menu lateral, a seta de **Last Mile Varzea** abre ou fecha a lista sem trocar de pagina, assim como em **Cadastros**, **Novo cadastro** e **Fechamento**.

A lista de cadastros Last Mile fica em **Last Mile Varzea > Motoristas**, com a mesma permissao `cadastros_view`. Na analise do ticket, quem possui essa permissao pode selecionar um motorista para preencher nome e telefone (principal ou alternativo valido); quem tem apenas Tickets continua com preenchimento manual. A lista de tickets vem antes da conferencia de remessas. Na analise, a data de registro vem antes do vencimento calculado; valor e campos de bipagem nao aparecem, mas seus dados antigos sao preservados.

Antes de publicar esta separacao, aplique [20261209193000_last_mile_tickets_access.sql](supabase/migrations/20261209193000_last_mile_tickets_access.sql). Depois, em Configuracoes, um administrador deve habilitar **Last Mile Varzea - Tickets** para a funcionaria e pedir que ela recarregue a pagina. O perfil rapido **Somente tickets Last Mile Varzea** substitui as permissoes da conta: use a caixa individual se quiser preservar os outros acessos. Administradores ativos acessam automaticamente; nenhuma outra conta recebe acesso automatico. A permissao nao libera Fechamento ou Financeiro.

### Lista salva e atendimento

**Antes de publicar a lista persistente**, aplique [20261209203000_last_mile_tickets.sql](supabase/migrations/20261209203000_last_mile_tickets.sql). Ela tambem cria a coluna de permissao caso ainda nao exista. As tabelas `last_mile_tickets` e `last_mile_ticket_history` sao compartilhadas somente entre administradores ativos e contas ativas com `last_mile_tickets_access`. Acesso financeiro nao libera os tickets. Nao concede permissoes automaticamente nem importa os dados reais da planilha.

Use **+ Novo ticket** para copiar e colar os campos do JMS manualmente, conferir e salvar. A tela nao importa nem le prints; os tickets anteriores e seu historico continuam disponiveis.

**Vencimento = data de registro + 22 horas**, conforme a regra confirmada pela operacao. O campo de vencimento e somente leitura e acompanha a edicao do registro, incluindo viradas de dia/mes/ano. Informe registro completo com horario (`DD/MM/AAAA HH:mm:ss` ou `AAAA-MM-DD HH:mm:ss`); sem data/hora valida nao ha calculo nem prazo inventado. A operacao usa o horario mostrado no JMS, sem converter pelo fuso do navegador. Tickets antigos sao normalizados ao carregar e ao salvar: se o prazo mudar, perdem a marcacao de revisado e recebem aviso para conferir os textos e salvar novamente. O historico conserva os valores originais de cada versao. Tickets/historicos sem registro continuam abrindo; nao e necessaria nova migracao.

A lista mostra remessa, situacao, vencimento, tipo, motorista, reclamacao do cliente e tratativa/observacoes. O filtro de situacao fica ao lado da busca. Os campos retirados da lista continuam disponiveis na analise. Em aberto aparece por vencimento crescente, sem data valida no fim; resolvidos ficam depois dos abertos quando incluidos. Uma remessa de 15 digitos continua unica na base.

Abra **Analisar**, confira/corrija os campos e escolha um dos 15 scripts fornecidos pela operacao: atendimento ativo/ticket TikTok, pesquisa de satisfacao, endereco incompleto, ausencia de numero, endereco incorreto/impreciso, local exato nao localizado, avaria, ausencia do destinatario, endereco nao localizado/inacessivel, em rota, extravio, recusa e erro de triagem. Os textos de cliente e motorista sao distintos, editaveis e salvos por ticket. **Os modelos para cliente preenchem o pedido/remessa, sem trecho de data nem exigencia de preencher data da ocorrencia.** O prazo interno de registro + 22 horas permanece inalterado. Ajuste Talita quando outra pessoa atender; primeiro contato/pesquisa citam o TikTok e so devem ser usados nessa compra.

Informe o **Nome de quem atende** antes de aplicar o modelo para preencher `{{atendente}}`. O nome e opcional e nao altera mensagens ja salvas. A caixa de conferencia foi retirada; para abrir o WhatsApp ou registrar o envio, ainda e preciso salvar o ticket e ter remessa unica e telefone valido. O envio continua manual no WhatsApp.

Para disponibilizar os modelos compartilhados, aplique [20261212143000_last_mile_ticket_templates.sql](supabase/migrations/20261212143000_last_mile_ticket_templates.sql). Administradores podem importar texto de arquivo `.txt` e editar os modelos; usuarios com acesso a Tickets podem aplica-los sem alterar os textos ja salvos em outros tickets.

Mensagens manuais sao preservadas; use **Aplicar modelo neste ticket** para trocar o texto inteiro. Apenas a frase literal do marcador antigo `, na data de [data da ocorrência],` e removida na leitura/salvamento da mensagem atual, sem apagar datas digitadas manualmente nem alterar snapshots do historico. A limpeza pede nova revisao e so persiste ao salvar. Alterar campos do ticket regenera os textos para nao usar dados antigos. Marque a conferencia dos campos/textos e use **Salvar ticket**; escolha Cliente ou Motorista e clique em **Enviar pelo WhatsApp**, sem o antigo check adicional de confirmacao de telefone. Continua exigindo ticket salvo/revisado, remessa e telefone validos e nenhuma duplicidade. O texto abre pronto na conversa e a pessoa clica em enviar no WhatsApp. **Abrir nao marca como enviado**: somente **Ja enviei - registrar envio** grava uma confirmacao manual, sem alegar entrega ou leitura. Nao ha API de envio direto, automacao de respostas ou sincronizacao com JMS.

Edicoes manuais precisam de **Salvar ticket** antes de sair. Atualizacoes usam a versao carregada: se outra pessoa alterar o mesmo ticket, a gravacao nao sobrescreve silenciosamente; atualize a lista e confira a versao salva. O historico guarda os campos/textos e o usuario/data de cada gravacao; usuarios nao podem apagar tickets ou editar o historico. Para encerrar, use a situacao Resolvido.

Validacao local: `node --test --test-concurrency=1 tests/jt-tickets.test.mjs tests/jt-tickets-layout.test.mjs tests/jt-tickets-database.test.mjs tests/jt-tickets-browser.test.mjs tests/last-mile-tickets-access.test.mjs`. Usa dados sinteticos (incluindo os dois layouts e paginas), PostgreSQL local (PGlite) e Supabase/WhatsApp simulados no navegador; nao envia mensagens reais nem aplica SQL em producao.

Para publicar, aplique `supabase/migrations/20261203120000_financial_contestations.sql` e depois `supabase/migrations/20261203230000_contestation_observations.sql` no Supabase (a segunda tambem serve se a primeira ja foi aplicada). Confira se o limite global de uploads do projeto aceita arquivos de 25 MB e publique frontend e API juntos. Nao divulgue o link antes da migracao e do deploy. O acesso publico e compartilhado; repasse somente a quem deve enviar evidencias e mantenha a conferencia interna.

## Datas de operacao em massa

Em **Cadastros > DROP**, contas com **Editar cadastros** podem selecionar registros individuais ou todos da pagina e usar **Alterar datas em massa**. A selecao e limpa ao trocar filtros/pagina ou atualizar. Escolha inicio e/ou fim, confira a previa por ID/parceiro/responsavel e confirme. Por padrao, somente datas vazias sao preenchidas; desmarcar essa opcao substitui as datas dos campos marcados. Campos desmarcados nao mudam e a ferramenta nao apaga datas.

Use as datas reais de operacao, nao as datas do fechamento. Para quem continua operando, deixe o fim desmarcado. A validacao considera as datas preservadas de cada cadastro e bloqueia fim anterior ao inicio antes de qualquer gravacao. As regras existentes do banco para sobreposicao e permissoes continuam valendo.

As gravacoes sao sequenciais, com verificacao da versao apresentada na previa. Se um cadastro mudou, uma permissao foi revogada ou ocorrer erro, o lote para e informa quantas gravacoes foram confirmadas; nao desfaz as anteriores nem repete automaticamente. Feche e confira a lista antes de selecionar novamente, inclusive em caso de resposta perdida. Sem migracao nova, alteracao automatica de dados reais ou publicacao.

## Carregamento da API de expedicao (13/11/2026)

"Expedicao indisponivel neste ambiente" significa que a resposta nao tem Content-Type JSON; nao prova falta de coluna ou necessidade de repetir SQL. No dominio oficial informado pela operadora, `https://movidos-operacao.vercel.app`, GET sem autenticacao em `/api/label-dispatch?day=2026-11-13` e `/api/label-volume` retornou HTTP 500, HTML e `FUNCTION_INVOCATION_FAILED`. `/api/label-routes` retornou HTTP 401 JSON, esperado sem sessao. A falha da funcao foi reproduzida no dominio oficial, sem acessar dados ou alterar permissoes; nao e apenas protecao da URL de deploy.

Corrigido o import de `labelExtraction.js` no modulo compartilhado `labelDispatch`: o teste nativo ESM, sem bundling, reproduziu ERR_MODULE_NOT_FOUND antes da correcao e passou depois. O middleware/proxy Vite agora inclui `/api/label-dispatch`; teste HTTP GET/POST verifica JSON 503 de configuracao quando nao ha backend, em vez do HTML da SPA. Nao remove protecoes nem configura automaticamente servidor remoto. Os testes anteriores de API empacotavam os modulos e nao detectavam a extensao ausente.

Sem SQL novo ou publicacao automatica. A falha HTTP e compativel com o defeito ESM reproduzido localmente, mas os logs da funcao ainda sao necessarios para confirmar a causa exata em producao. A correcao depende de merge e deploy; depois, verificar novamente a resposta da API no dominio oficial. Nao recarregar a pagina com fotos pendentes na memoria; a atualizacao dentro da expedicao nao apaga a fila.

## Endereco para Maps e cinquenta pacotes (13/11/2026)

O endereco completo do pacote continua na conferencia e no Excel. Para navegação, `maps_address` e gravado separadamente: fotos novas usam os campos estruturados da leitura, excluem o complemento inteiro (casa/apto/bloco/etc.) e abreviam o prefixo Rua para R., preservando numero, bairro, cidade e CEP. Nao inventa UF, CEP, coordenadas ou dados ausentes. Rua/R. e uma convencao de exibicao, nao uma exigencia universal do Google nem garantia de geocodificacao.

Na expedicao, **Endereco para Maps** pode ser corrigido sem alterar o endereco completo. Alteracoes em qualquer endereco bloqueiam os links ate salvar a conferencia; mudar o endereco completo atualiza o texto sugerido para Maps. Registros antigos sem `maps_address` recebem somente uma limpeza conservadora no momento da exibicao/exportacao: prefixo Rua e componentes isolados como casa 9, apto 42 ou bloco B. Complementos livres antigos que nao possam ser reconhecidos exigem correcao no campo Maps; o endereco original nao e reescrito automaticamente.

**Paradas por trecho** oferece ate quatro destinos no navegador movel ou ate dez no aplicativo/PC. A [documentacao oficial de Maps URLs](https://developers.google.com/maps/documentation/urls/guide#directions-action) limita waypoints a tres no navegador movel e nove nos demais casos; o destino final e uma parada adicional. Cinquenta pacotes curtos geram treze ou cinco trechos, respectivamente, sem perder destinos ou mudar a ordem. Links acima de 2048 caracteres sao divididos em trechos menores; se nem uma parada couber, a exportacao e bloqueada. Alguns produtos Google podem ignorar waypoints: nao oferecer cinquenta destinos em um unico link como se fossem suportados. Mantem limites, nao ativa servico pago ou otimizacao automatica.

Os links incluem `dir_action=navigate`: o Google pode iniciar navegacao ou apenas mostrar previa, dependendo do produto, localizacao disponivel e proximidade da partida. A origem pode ser preenchida no sistema; sem ela, o Google tenta a localizacao do dispositivo. Nao ha consulta ou envio ao Google antes de o usuario abrir um link.

Requer aplicar pessoalmente, apos backup e antes da API/frontend, [supabase/migrations/20261113220000_delivery_maps_address.sql](supabase/migrations/20261113220000_delivery_maps_address.sql), alem das migracoes anteriores do leitor. A nova coluna nullable preserva dados antigos, RLS e grants. Nenhum SQL remoto, merge ou publicacao automatica. Testes locais cobrem formato/complementos, migracao repetida, API/validacao/reenvio, cinquenta capturas em cada viewport, treze/cinco links com todos os destinos, URL limitada, correcao independente e complemento/numeracao no Excel e apos reload. Nao foi verificada a geocodificacao dos enderecos reais do print nem navegacao por voz em aparelho fisico.

## Correcao das leituras pendentes e Maps (13/11/2026)

Enderecos completos, sem avisos/campos incertos do OCR e com correspondencia segura na base, continuam gravados e conferidos automaticamente, sem clicar em cada pacote. Isso nao e verificacao externa do endereco nem autorizacao para marcar leituras incompletas/ambiguas como conferidas. O Maps mantem somente os volumes salvos/conferidos da lista selecionada, em trechos de ate quatro paradas; nao foi adicionada API paga ou otimizacao automatica.

Fotos da camera sem rota segura, fora da base ou com erro de OCR aparecem como pendentes na expedicao. **Editar** na fila abre a foto e o formulario nessa area: corrigir rua/numero/cidade/CEP, escolher explicitamente uma rota da base e salvar. Dispatcher pode escolher um motorista autorizado para esse pacote ainda nao salvo; operador permanece na propria conta. Nao altera o motorista das proximas capturas. A foto seguinte continua liberada, sem confirmacao no caminho das leituras seguras.

A primeira tentativa da correcao fixa endereco, rota, motorista, chave e numero da foto. Em caso de falha, **Repetir salvamento** e **Reprocessar falhas** mantem esses dados e dispensam novo OCR. Sucesso aparece somente apos a resposta da API, e a lista/Excel/Maps passam a incluir o pacote. Falhas de salvamento anteriores sem correcao mantem a recuperacao original, sem permitir reatribuir uma gravacao possivelmente ja feita. As imagens e correcoes nao salvas ficam apenas na memoria: nao feche/recarregue a pagina com pendencias.

Validacao: suite de navegador completa em celular/desktop, capturas com Maps sem cliques de conferencia, correcao de rota ambigua com escolha de motorista, fora da base, campos incertos/OCR indisponivel, rejeicao de endereco incompleto, falha de salvamento/resposta perdida sem duplicatas ou novo OCR, numero da foto no Excel e captura seguinte sem pausa. `LABEL_READER_CASE=correction` limita `npm run test:label-reader` aos cenarios novos. Imagens sinteticas em `tmp/label-reader/screenshots/correction-mobile.png` e `correction-desktop.png`. O editor isolado nao exige coluna nova, mas o endereco separado para Maps descrito acima requer a migracao correspondente, alem do schema do leitor e numero da foto. Nenhuma escrita remota, publicacao automatica ou teste de navegacao em telefone fisico.

## Numero original da foto no Excel (12/11/2026)

A camera envia o numero exibido em `#1`, `#2`, etc. junto da chave e do motorista da captura. A API grava `capture_number`, valida inteiro positivo e preserva o numero original em reenvios, inclusive quando a nova requisicao tenta fornecer outro numero. A expedicao exibe **Foto** e o Excel inclui **Numero da foto**, separado de **Ordem**, **Sequencia da base** e do identificador tecnico **Leitura**. Reordenar a lista ou otimizar nao renumera os pacotes; o numero acompanha a captura original.

Requer aplicar pessoalmente, apos backup e antes da publicacao da API/frontend, `supabase/migrations/20261112160000_delivery_capture_number.sql`. A coluna e opcional, sem alteracao de dados existentes, RLS ou permissoes. Capturas antigas, fotos avulsas e arquivos em massa que nao tinham numero da camera permanecem vazios no Excel, sem deduzir numero pela ordem ou UUID. Nao recupera numeros antigos que existiam somente na memoria da fila. Mantem o contador atual da sessao da camera: nao e uma numeracao global unica entre sessoes/dispositivos.

Validacao: migracao repetida/dados e RLS preservados, API/validacao/idempotencia, fotos 4 e 10 em ordem distinta, download real do Excel com trinta capturas em ordem inversa e numeros preservados apos reload no celular e desktop. Nenhuma escrita remota, envio de endereco real ao Google ou publicacao automatica.

## Recuperacao da bipagem e acesso ao Maps (12/11/2026)

A fila continua com captura sem pausa, ate tres trabalhos simultaneos e vinte fotos pendentes, sem conferencia ou confirmacao por pacote. Requisicoes repetem no maximo duas vezes em falhas temporarias informadas pela API (429/502/504 ou 503 explicitamente transitorio), respeitando Retry-After de ate sessenta segundos por espera. Erros de permissao, configuracao, migracao ou dados nao entram em repeticao automatica. Falha de rede no OCR nao dispara outra leitura automaticamente; o salvamento pode ser repetido com seguranca usando a mesma chave e motorista da captura. Nao ha fallback pago nem mudanca de modelo ou ativacao de faturamento.

Os totais da camera distinguem salvos, em andamento e nao salvos. Falhas ao gravar ficam destacadas, mesmo quando a rota foi reconhecida. **Reprocessar falhas** e uma acao coletiva opcional: preserva a chave/motorista e reutiliza a extracao quando apenas a gravacao falhou, sem novo OCR. Enderecos ambiguos ou fora da base continuam sem gravacao automatica. As imagens e pendencias permanecem apenas na memoria da tela; nao feche/recarregue antes de resolver as falhas.

Atalhos no inicio do leitor e no cabecalho da fila levam a **Expedicao por motorista**, mantida ao final da tela. A lista inicia na propria conta, inclusive para administrador, e o controle Google Maps permanece visivel quando bloqueado. Somente volumes realmente gravados, com motorista selecionado e todos os enderecos completos/conferidos, geram links. Mantem trechos de ate quatro paradas, continuidade, ordem da base e exportacao Excel; nao e otimizacao de trajeto nem envia enderecos automaticamente ao Google.

As APIs agora distinguem erros permanentes do provedor e falta de atualizacao do banco, sem expor chaves, imagens, enderecos ou mensagens brutas. Falha na consulta de idempotencia impede a tentativa de insercao. Logs fixos `label-read provider error` e `label-volume storage error` fornecem somente classificacoes/codigos para diagnostico administrativo. Os prints nao provam excesso de velocidade nem identificam sozinhos a causa em producao: conferir os logs do ambiente se persistir. Nao foi verificado/corrigido o provedor ou banco real.

Validacao local: testes de API/recuperacao/seguranca e App real com trinta capturas sinteticas em celular e desktop, 429 com espera, resposta perdida depois de gravar, falha permanente sem repeticao, reprocessamento sem novo OCR de volume ja lido, motorista original, nenhuma duplicata, oito trechos cobrindo as trinta paradas e fluxos anteriores de foto/lote/camera/Excel. Capturas em `tmp/label-reader/screenshots/recovery-maps-mobile.png`, `recovery-maps-desktop.png`, `recovery-queue-mobile.png` e `recovery-queue-desktop.png`. Sem SQL/dependencia nova, dados reais, merge ou publicacao automatica.

## Fechamento e acesso as rotas (11/11/2026)

A mesma planilha aceita MOVIDOS e BELLY na aba Pagamento Total, com uma linha por periodo/parceiro/CNPJReferencia; os totais permanecem separados. O erro "Datas de operacao sobrepostas ou ausentes" nao e causado por haver dois CNPJs: indica cadastros do mesmo ponto/parceiro com operacoes simultaneas. A mensagem agora informa IDs, responsaveis, inicio/fim e quinzena para localizar o conflito em Cadastros. Nenhuma data e corrigida automaticamente, nenhum cadastro e escolhido ao acaso e a importacao continua bloqueada ate resolver o conflito. Em troca de responsavel, informe o fim real do anterior e o inicio real do sucessor sem sobreposicao; nao ajuste datas apenas para passar na validacao.

Configuracoes inclui **Gerenciar rotas** e o perfil **Somente rotas**, independente de **Leitor de etiquetas**. Requer aplicar pessoalmente `supabase/migrations/20261111230000_delegated_route_management.sql` antes deste frontend. A coluna inicia desativada para todos e a funcao RLS existente passa a aceitar a permissao explicita de contas ativas, preservando administradores e o acesso legado. As politicas existentes, dados de rotas e permissoes dos outros modulos nao sao reescritos. A permissao da tela de gestao nao concede o leitor nem amplia a funcao de dispatcher na API do leitor.

Cada lote em **Rotas de entrega > Volumes e pre-rota** oferece Google Maps para paradas com endereco completo ja conferido, na sequencia cadastrada, dividido em trechos de ate quatro paradas com continuidade. Usa links comuns, sem chave, API paga ou otimizacao automatica. Lotes legados ou com enderecos nao conferidos ficam sem link; mantenha a conferencia dos enderecos completos na expedicao existente. Os links nao foram abertos com dados reais.

Validacao: testes financeiros de dois CNPJs/datas e diagnostico, PGlite com migracao repetida/opt-in/RLS/conta inativa/revogacao/tentativa de autoliberacao, e App real com Configuracoes/conta exclusiva de rotas/Maps celular e desktop. Imagens sinteticas em `tmp/label-reader/screenshots/route-maps-mobile.png` e `route-maps-desktop.png`. Nenhuma alteracao remota de cadastros, SQL, permissao ou publicacao automatica.

## Bipagem automatica sem confirmacao (11/11/2026)

A fila da camera nao exige **Conferir** nem **Confirmar este destino**. Capture o pacote e siga: quando a busca identifica uma unica rota com seguranca, a gravacao e automatica, mantendo a chave e o motorista da captura original. Isso substitui a conferencia manual adicionada anteriormente. O sucesso so e mostrado depois da resposta da API; falhas de gravacao continuam visiveis sem bloquear a captura seguinte.

Corrigida uma causa da falsa segunda possibilidade: a comparacao do logradouro agora para antes da linha do bairro, cidade ou CEP. Por exemplo, uma avenida cujo nome aparece apenas no bairro nao compete com a rua lida. Usa os campos ja separados pelo OCR, sem consultas externas ou alteracao da base. A busca compartilhada por foto, camera e lote recebe a mesma correcao.

Corrigida tambem a falsa correspondencia com ruas de ate duas letras: o conectivo "e" de um nome maior nao identifica "Rua E". Nomes curtos exigem o nome inteiro do logradouro lido; ruas realmente chamadas E ou A continuam reconhecidas. Testes cobrem CEP igual e diferente para o candidato indevido, enderecos legitimos com e sem prefixo, e salvamento automatico no navegador. Imagens sinteticas em `tmp/label-reader/screenshots/letter-route-mobile.png` e `letter-route-desktop.png`.

Conflitos reais ou leituras inseguras continuam sem gravacao, com **Rota nao definida - nao salvo**, sem botao de escolha e sem atribuir arbitrariamente uma rota. A API, permissoes e idempotencia permanecem inalteradas. A causa da falha de gravacao em producao exibida no print nao foi diagnosticada nem resolvida por esta melhoria.

Validacao: teste unitario reproduziu a falsa segunda rota antes da correcao e passou depois, com e sem prefixo de rua. `npm run test:label-reader` cobre celular/desktop, rota correta gravada sem confirmacao, motorista original durante OCR, ausencia de botoes nos pacotes, conflitos sem gravacao e captura seguinte funcionando apos falha. Mantidos os fluxos existentes de foto/lote/camera. Imagens sinteticas em `tmp/label-reader/screenshots/automatic-route-mobile.png` e `automatic-route-desktop.png`. Sem SQL, dependencia nova, dados reais ou publicacao automatica.

## Possibilidades repetidas no leitor (11/11/2026)

A busca distingue ambiguidade da base de volumes gravados. Linhas identicas em rua, bairro, CEP, cidade, zona, regiao, rota, sequencia e links contam como uma possibilidade na busca, mesmo quando vieram de arquivos/linhas de origem diferentes. Preserva o primeiro registro para a gravacao existente e nao modifica nem exclui linhas da base. Qualquer divergencia nessas informacoes continua separada; nao escolhe automaticamente uma rota conflitante.

Capturas distintas continuam sendo volumes distintos, mesmo com o mesmo endereco. Reenvio da mesma chave de leitura continua protegido pela API existente. Nao foi implementada deduplicacao de pacotes fisicos por endereco/foto: varios pacotes podem ter o mesmo destinatario. O print recebido nao comprova duas gravacoes do mesmo pacote e tambem apresenta falha de gravacao; esta correcao nao resolve nem oculta aquela falha de API/banco.

Sem SQL novo, alteracao de permissao ou publicacao automatica. Testes focados em `tests/label-api.test.mjs` reproduziram a falsa ambiguidade antes da correcao; conferem base original preservada e conflitos de rota/CEP/sequencia/links separados. `npm run test:label-reader` confere no App real nove volumes por foto/lote/camera com uma base contendo linhas repetidas e uma leitura com duas rotas conflitantes sem gravacao automatica. `node --test tests/label-api.test.mjs tests/label-dispatch.test.mjs` confere idempotencia e seguranca. Captura sintetica em `tmp/label-reader/screenshots/unresolved-route-mobile.png`; nenhuma leitura ou exclusao de dados de producao.

## Camera independente da lista de expedicao (11/11/2026)

Corrigido o bloqueio de camera, foto e leitura em massa quando a API de expedicao nao consegue carregar a lista de motoristas. O leitor inicializa o motorista com a propria conta autenticada, sem aguardar essa lista nem substituir uma selecao ja feita. Base e OCR disponiveis continuam sendo requisitos; autenticacao, aprovacao do leitor e validacoes de cada gravacao no servidor permanecem iguais. O aviso de falha da expedicao continua visivel; abrir a camera nao comprova que uma lista ou pacote foi salvo.

Sem SQL, dependencia ou permissao nova. Validacao: `npm run test:label-reader` com `LABEL_BASE_URL` apontando para o Vite local e `npm run build`. O teste reproduziu o bloqueio antes da correcao e passou depois: expedir retorna 503, mas camera com video, captura e foto funcionam para operador no celular e administrador no desktop, atribuidas a propria conta. Tambem confere os fluxos existentes de lote, troca de motorista durante OCR, isolamento e revogacao. Somente dados/camera sinteticos e chamadas simuladas; nenhum teste no aparelho fisico ou ajuste de producao. Alteracoes locais, sem publicacao automatica.

## Varios documentos do funcionario (10/11/2026)

**Funcionarios > Documentos > Anexar documentos** permite selecionar varios arquivos de uma vez. O lote inteiro e validado antes de iniciar as gravacoes e depois enviado sequencialmente, com progresso por arquivo, sempre para o funcionario selecionado. Mantidos PDF/Word/JPEG/PNG/WebP, limite de 15 MB **por arquivo**, bucket privado, permissoes e caminhos unicos sem sobrescrita.

Se um arquivo falhar durante o envio, o lote para e informa quantos foram confirmados antes da tentativa e quantos nao foram iniciados. Arquivos ja enviados nao sao apagados nem reenviados automaticamente. Conferir a lista e usar os controles existentes para confirmar/remover eventual pendencia antes de reenviar, pois uma resposta perdida pode ter ocorrido depois da gravacao. Arquivo invalido no lote bloqueia todos antes da primeira gravacao.

Sem SQL, dependencia ou permissao nova; a migracao existente dos documentos continua sendo requisito. Testes: `node --test tests/employee-documents.test.mjs` e `npm run build`. Incluem selecao multipla real no navegador, PDF+PNG, validacao previa, falha parcial recuperavel, bloqueio durante envio, privacidade, reabertura, download/exclusao e desktop/celular. Dados e documentos sinteticos, sem uploads reais ou publicacao automatica. A importacao bancaria descrita abaixo continua recebendo o **CSV inteiro** em uma unica selecao, nao um arquivo por lancamento.

## Extrato bancario e reembolso iMile (10/11/2026)

**Financeiro > Importar extrato** agora esta disponivel tambem na visao geral; o acesso em Fluxo de caixa continua igual. O modal existente seleciona o CSV, mostra previa/erros/duplicados e so salva com **Confirmar importacao**. Mantidas as mesmas contas autorizadas e revisao de concorrencia. O extrato bancario e separado dos CSVs Marketplace/Postagem do fechamento Mais Envios.

Validado o formato recebido: metadados de conta/periodo/saldo, cabecalho `Data Lancamento;Descricao;Valor;Saldo`, separador `;`, datas brasileiras, aspas internas, valores negativos e milhares/centavos brasileiros. O arquivo fornecido foi analisado somente em memoria: 177 lancamentos de 17 a 20/10/2026, sem erros ou duplicados; repetir gerou zero linhas novas. Nao foi copiado para o repositorio nem importado na producao. Saldos, sinais e descricoes sao preservados, inclusive Pix devolvido; classificacoes sugeridas precisam ser revisadas. Nao foram presumidas novas regras de categorias, lucro, imposto ou conciliacao.

**Fechamento > iMile > Reembolso iMile** leva a selecao do periodo e depois ao campo ja existente, em `/financeiro#reembolso`. Le valores atuais ou legados das notas sem apagar metadados; a gravacao e as permissoes continuam as mesmas. Reembolso permanece apenas registro do periodo, sem criar automaticamente recebimento bancario ou alterar as formulas dos pagamentos. Escolher o periodo continua obrigatorio.

Sem SQL novo, dependencia ou funcao serverless nesta rodada; migracoes anteriores continuam necessarias. Alteracoes locais, sem publicacao automatica. Testes: `npm run test:financas` (inclui fixture bancaria ficticia, sem dados do extrato), `npm run test:financas-app` com `FINANCAS_APP_BASE_URL=http://127.0.0.1:5175` definido no terminal, `npm run test:mais-envios-closing-browser` e `npm run build`. Navegador desktop/celular confere previa e cancelamento sem gravacoes, acesso ao reembolso legado sem alterar notas/valores, contas autorizadas/negadas e viewport de 980px preservado. Capturas em `tmp/financas-app/statement-preview-*.png` e `imile-reimbursement-*.png`.

## Telefone no mapa e prioridade da leitura (10/11/2026)

No leitor `/bipar`, foto, destino e resultados aparecem antes dos demais controles; **Expedicao por motorista** agora fica no final, depois da leitura em massa. Mantidos selecao de motorista, permissoes, captura, OCR e atribuicao dos pacotes. Mudar a posicao nao corrige nem oculta eventual aviso de indisponibilidade da API/migracao da expedicao.

O mapa publico `/mapa-drops` mostra **somente o telefone principal** do Drop na lista e no marcador, com link para ligar. Nao publica telefone alternativo e nao o usa como substituto quando o principal esta vazio. Requer aplicar pessoalmente [20261110163000_public_drop_contact_phone.sql](supabase/migrations/20261110163000_public_drop_contact_phone.sql) **depois da migracao original do mapa e antes do deploy do frontend**. O SQL substitui a assinatura da RPC em transacao para acrescentar `phone`, preservando filtros de Drops ativos/coordenadas validas e sem liberar leitura direta da tabela ou outros campos privados. Reaplicacao testada; nao reaplicar o SQL original do mapa depois deste. Frontend tolera respostas antigas sem telefone ate o banco ser atualizado.

Alteracoes locais, sem publicacao ou SQL remoto automaticos. Validacao: `npm run test:public-map`, `LABEL_BASE_URL=http://127.0.0.1:5175 npm run test:label-reader` (definir a variavel com a sintaxe do seu terminal) e `npm run build`. Testes de upgrade SQL com PGlite e navegador desktop/celular com dados sinteticos conferem um telefone por Drop, marcador, ausencia de telefone vazio/alternativo, filtros, bloqueio da tabela privada, ordem visual do leitor e captura/atribuicao/exportacao existentes. Capturas em `tmp/public-map` e `tmp/label-reader/screenshots`.

## Conferencia da lista e organizacao dos menus (10/11/2026)

A lista recebida repete entregas anteriores: mapa publico dos Drops ativos, leitor isolado, rotas dos pacotes no Maps, resumo diario por motorista e financeiro Mais Envios conforme a planilha fornecida. Essas implementacoes foram preservadas, sem refazer calculos, importacoes, permissao ou atribuicao de pacotes.

Pendencias desta rodada: o acesso antes chamado **Financeiro** agora se chama **Fechamento** (tambem no atalho da visao geral); o acesso privado antes chamado **Financas** agora se chama **Financeiro**, com as mesmas contas autorizadas. URLs `/financeiro/*` e `/financas/*` e permissoes permanecem iguais. O menu Fechamento separa iMile, J&T Express e Mais Envios em grupos recolhiveis; links de cada empresa ficam recuados sob seu titulo, e o grupo da pagina atual abre ao entrar, voltar ou recarregar. Notas Fiscais Drops permanece como acesso comum. J&T continua aguardando seu modelo, sem criar regras ou habilitar telas inexistentes.

Alteracoes locais, sem commit/push/PR ou producao automaticos. Nao exige novo SQL, variavel de ambiente ou funcao serverless. Testes do App real: `npm run test:mais-envios-closing-browser` e `npm run test:financas-app` (aceita `FINANCAS_APP_BASE_URL`, padrao localhost:5173), com dados sinteticos e chamadas externas bloqueadas. Conferem nomes, grupos/recuo, retorno e recarga, desktop/celular, fluxo Mais Envios e bloqueio das contas nao autorizadas ao Financeiro privado. Preservado o viewport legado de 980px fora do leitor/mapa publicos.

## Limite de funcoes Vercel Hobby (10/11/2026)

A expedicao acrescentou uma 13a funcao e excedeu o limite de 12 do plano Hobby. A correcao mantem `/api/label-dispatch`, mas encaminha essa URL em `vercel.json` para a funcao existente `/api/label-volume`; sua implementacao fica como modulo interno em `server/label-dispatch.ts`, fora da descoberta de funcoes. Total: 12 pontos de entrada em `api/`, sem remover recursos ou mudar autenticacao/permissoes. O rewrite especifico deve permanecer antes do fallback da SPA. Nao exige plano pago, novo SQL, variavel de ambiente ou mudanca de URL no frontend.

Publicar a correcao e fazer deploy do novo commit; repetir o deploy do commit anterior continua com 13 funcoes. `npm run test:label-dispatch` confere o limite, o rewrite e a autorizacao do endpoint consolidado. Validacao local nao substitui conferir o resultado do deploy na Vercel.

## Mapa publico e expedicao por motorista (10/11/2026)

Publicacao por PR, sem merge ou SQL remoto automaticos. O usuario informou em 10/11/2026 que aplicou os dois SQLs corrigidos abaixo; o assistente nao executou nem verificou o banco remoto. Em outros ambientes, aplicar pessoalmente nesta ordem antes de publicar frontend e APIs:

1. [20261110100000_public_active_drop_map.sql](supabase/migrations/20261110100000_public_active_drop_map.sql): RPC original publica somente nome, endereco e coordenadas de Drops `drop_off`, status exatamente `ATIVO`, ativos, nao excluidos e com coordenadas brasileiras validas. O telefone principal e acrescentado somente pela migracao incremental descrita acima. CPF/CNPJ, PIX, fotos, documentos e demais contatos continuam privados, sem permissao de leitura direta da tabela. Status de espera de login/insumos ficam fora.
2. [20261110110000_label_driver_dispatch.sql](supabase/migrations/20261110110000_label_driver_dispatch.sql): acrescenta identidade do motorista e endereco do pacote; preserva historico antigo sem adivinhar motorista pelo nome. Leitura direta limitada a propria conta ativa com acesso ao leitor, alem das politicas administrativas existentes; nenhuma nova escrita direta pelo cliente.

Link externo `/mapa-drops`, anonimo e sem menus internos, filtra endereco/nome, cidade e bairro. Configuracoes permite copiar esse link. A RPC limita os campos no servidor; nao depende de ocultar dados privados no navegador. Mapa utiliza os tiles publicos do OpenStreetMap; limites/atribuicao do provedor devem ser respeitados e nao ha garantia de SLA para grande volume. Apenas abrir "Como chegar" envia o destino escolhido ao Google.

Contas somente leitor ou ainda sem aprovacao sao direcionadas para `/bipar`, inclusive quando abrem `/`, `/documentos`, `/mensagens` ou outra URL interna. Nao recebem o menu geral. Cadastro iniciado no leitor pede confirmacao de email de volta para `/bipar`: configurar tambem o endereco HTTPS de producao com esse caminho em **Supabase Authentication > URL Configuration > Redirect URLs**. Nenhuma configuracao remota foi alterada. A migracao de opt-in do leitor de 09/11 continua sendo requisito; nao reaplicar os scripts antigos 05/06 por cima dela.

Na expedicao, admin ou a conta gestora de rotas ja autorizada escolhe o motorista das proximas leituras entre contas ativas aprovadas para o leitor. O motorista comum so pode bipar para si e consultar a propria lista. Cada foto/captura guarda o motorista escolhido naquele instante, mesmo trocando a selecao durante o OCR; o lote guarda a selecao feita ao iniciar. Resultado seguro e unico da base grava o volume; enderecos ambiguos ou fora da base nao contam como salvos e precisam ser conferidos em nova leitura individual. Falhas de gravacao no lote permitem repetir a mesma chave sem duplicar. Chave identifica captura/tentativa, nao codigo de rastreio fisico: fotografar novamente o mesmo pacote como nova captura nao e deduplicado automaticamente.

Filtro diario usa dia de Sao Paulo. Administracao ve total de volumes bipados, motoristas com volumes e quantidade por motorista; conta comum ve apenas seus proprios volumes. Historico sem motorista aparece separado para a administracao. **Volumes bipados/atribuidos nao significam entregas concluidas**; nao existe evento de baixa de entrega nesta etapa. Limites existentes de 100 volumes por lote e por nome de motorista/dia continuam valendo.

OCR agora preserva numero e complemento, mas a consulta de correspondencia continua usando rua/bairro/cidade/CEP. Sem numero, cidade, CEP ou quando houver aviso/incerteza, o endereco fica pendente de conferencia. Revisar e confirmar endereco completo antes dos links de navegacao; alteracoes nao confirmadas bloqueiam Maps e Excel, e nao sao perdidas quando outra leitura termina. Excel pode exportar registros ainda pendentes, identificados como tal.

Google Maps comum abre navegação de carro na sequencia cadastrada na base e, no desempate, por horario/ID. **Nao otimiza automaticamente as paradas.** Para compatibilidade movel, links sao divididos em trechos de ate quatro paradas (tres intermediarias e destino), continuando do destino do trecho anterior. Nenhum pacote e descartado. A partida pode ser informada; sem ela, o primeiro trecho usa a localizacao escolhida pelo Maps. Links muito extensos sao bloqueados, nunca truncados.

Otimizacao real e opcional e vem desativada sem `GOOGLE_ROUTES_API_KEY` **somente no servidor**. Se desejada, o responsavel configura a propria conta Google Routes, restricoes e faturamento; nao fornecer chave no chat ou no frontend. Botao solicita confirmacao antes de enviar enderecos ao Google/gerar eventual cobranca. Aceita 2 a 25 paradas do mesmo motorista e origem explicita; otimiza intermediarias mantendo a ultima parada como destino fixo. A ordem retornada e validada e nao sobrescreve a base. Nao e otimizacao conjunta de frota, nem promessa de melhor percurso global. Nao foi ativado servico pago ou enviado endereco real nesta implementacao.

Verificacoes: `npm test`, `npm run test:label-dispatch`, `npm run test:public-map`, `npm run test:label-reader` e `npm run build`. Navegador com Vite em 127.0.0.1:5175 (`LABEL_BASE_URL` para leitor, `MAP_BASE_URL` para mapa), contas/endereco/base sinteticos, chamadas externas bloqueadas ou simuladas; SQL testado com PGlite. Nao substitui homologacao no celular/Safari, OCR real ou banco/provedores de producao.

## Textos e fotos do pre-cadastro (09/11/2026)

Na revisao, **Aprovar sem ativar** confere duplicados automaticamente. Se houver correspondencias, a pessoa precisa reconhece-las antes de confirmar; editar os dados invalida a conferencia. **Salvar revisao** guarda apenas as correcoes, sem criar um Drop. A aprovacao continua criando um **INTERESSADO**, sem datas operacionais, e o banco revalida duplicidade e revisao.

Ao abrir um cadastro aprovado, **Fotos do ponto > Fotos do pre-cadastro** apresenta e permite baixar os arquivos originais, inclusive de aprovacoes anteriores. Usa o vinculo `approved_drop_id`, sem copiar arquivos nem alterar registros. As fotos de origem sao somente leitura e continuam privadas, acessiveis apenas a administradores ativos ou contas ativas com criar e editar cadastros, como na revisao. **Atualizar fotos do pre-cadastro** renova os links temporarios; falhas sao informadas sem ocultar as demais fotos anexadas.

No mapa operacional interno, o popup de cada ponto oferece **Abrir cadastro** para contas com acesso a tela de cadastro (`cadastros_create`). Abre o ID exato do ponto, sem procurar pelo nome ou endereco. O mapa publico continua sem acesso a cadastros privados. Estes ajustes nao exigem SQL novo; dependem das migracoes existentes de pre-cadastro e da publicacao da API/frontend. Nenhuma aprovacao ou alteracao remota e executada automaticamente. Validacao: `npm run test:drop-registration` e `npm run build`.

O formulario publico `/cadastrar-drop` inclui a orientacao do Google Maps junto a latitude/longitude, o campo "Fale um pouco sobre voce e suas experiencias" e o pedido de fotos da fachada e espaco interno. Novos envios exigem **3 a 5 fotos** no formulario, API e reserva do banco. Mantidos formatos JPEG/PNG/WebP, 2 MB no total, privacidade, quotas, protocolo de recuperacao e aprovacao sem ativacao automatica.

Novo SQL incremental: [20261109150000_drop_registration_three_to_five_photos.sql](supabase/migrations/20261109150000_drop_registration_three_to_five_photos.sql), depois da migracao original de pre-cadastros. O usuario informou em 09/11/2026 que ja o aplicou; o assistente nao executou nem verificou o banco remoto. Preserva linhas e fotos antigas com 1 ou 2 arquivos, que continuam disponiveis para revisao; nao reaplicar scripts antigos por cima desta migracao. Nao altera a chave `notes` nem os textos/dados ja recebidos. Testes: `npm run test:drop-registration` (inclui limites 0/1/2/3/4/5/6, banco repetivel, preservacao de RLS/dados, textos e navegador celular/desktop).

## Last Mile Várzea — Fechamento quinzenal

**Cadastro em lote:** em **Last Mile Várzea → Motoristas → Importar motoristas**, baixe o modelo `.xlsx`, preencha a aba `Motoristas` (até 500) e confira a prévia antes de confirmar. Nome e CPF são obrigatórios; e-mail e telefones são opcionais. O lote cria apenas novos cadastros como `INTERESSADO` e ignora CPFs que já existem no Last Mile, inclusive desativados. Para ver os novos na lista, filtre por `INTERESSADO` ou limpe o filtro de status. Aplique a migração `20261215194500_last_mile_driver_import.sql` antes de liberar o importador.

**Last Mile Várzea — Fechamento quinzenal:** importe o `.xlsx` com `BASE DE DADOS` e, quando houver descontos, a aba `DESCONTOS PNR`. O bruto usa R$ 2,40 de segunda a sábado (inclusive feriados) e R$ 2,90 aos domingos. O sistema desconta a coluna `Valor Total do Desconto` pelo código do entregador, conferindo também o nome. Descontos sem vínculo ficam pendentes na tela e não entram no líquido; o rodapé `TOTAL GERAL` não é um lançamento. Tela e PDF mostram bruto, desconto PNR e líquido. Bônus, ônus e avarias continuam fora. O e-mail direto continua exigindo confirmação e recálculo no servidor. Teste: `node --test tests/last-mile-closing.test.mjs`.

## Financeiro Mais Envios (09/11/2026)

Em **Cadastros > Mais Envios**, a seção opcional **Pix para pagamentos** guarda chave, tipo, titular e CPF/CNPJ do titular. Depois de aplicar a [migração do Pix da Smart](supabase/migrations/20261215213000_mais_envios_smart_pix.sql), o CNAB prioriza esses dados quando a Smart tem um cadastro vinculado. Se não houver Pix próprio, mantém a busca pelo CNPJ no Drop off. O cadastro não muda o fechamento confirmado nem o fluxo de e-mail.

O cadastro Pix começa só pela chave. O tipo aparece como seleção apenas quando o formato não permite identificá-lo, como em 11 dígitos sem pontuação. Chaves CPF e CNPJ usam o próprio número como documento do titular; nos demais tipos, informe o CPF/CNPJ confirmado no banco, não necessariamente o da Smart. Para telefone, pode digitar no formato `(DDD) número`; o sistema guarda a chave com `+55`.

Para corrigir destinatarios de um fechamento confirmado, aplique antes do deploy a migracao [20261215210000_mais_envios_mail_recipients.sql](supabase/migrations/20261215210000_mais_envios_mail_recipients.sql). Em **Pagamento total > Contatos e e-mail do fechamento**, quem gerencia o financeiro pode conferir as sugestoes dos cadastros e clicar em **Salvar e-mail** por Smart. Depois, pode baixar o rascunho ou confirmar o envio pelo Movidos. Salvar nao envia e-mail nem altera o fechamento original. Depois de uma tentativa de envio pelo Movidos, o destinatario e bloqueado para aquela Smart naquele fechamento.

Em **Fechamento > Mais Envios > Pagamento total**, selecione um fechamento confirmado e clique em **Preparar CNAB**. O Banco Inter recebe somente os resultados positivos da direção **+Envios paga para Smart**. Para quem pode gerenciar fechamentos e consultar cadastros, a prévia reaproveita Pix de Drop offs ativos, vinculados pelo CNPJ da Smart. Cadastros ausentes, inativos ou divergentes e dados Pix incompletos são sinalizados. Corrija a origem e atualize a prévia ou complete os dados conferidos na própria tela (sem gravá-los no cadastro ou no fechamento). O lote completo só pode ser baixado depois de resolver todas as pendências e conferir os dados e a data. O sistema não envia o arquivo ao banco, não marca nada como pago e não exige novo SQL.

Modelo novo recebido e VBA inspecionado estaticamente, sem executar macros ou importar dados privados: financeiro em `/financeiro/mais-envios/pagamento-total` e `/financeiro/mais-envios/pagamento-detalhes`. Importa os CSVs Marketplace/Postagem, revisa codigos e status manuais, vincula a Smart das postagens, calcula resumo por Smart, exporta Excel/PDF/ZIP, prepara rascunho com PDF anexo e permite envio direto explicitamente confirmado usando a conexao de e-mail existente. Confirmacao salva snapshot imutavel de linhas, contatos e texto; nao altera fechamentos iMile, Financas privadas ou cadastros.

O importador também aceita o CSV de Reversa (`Id;Numero;Etiqueta;Atendimento;Nome;Telefone;Email;CPF/CNPJ;Conteudo;Atendente;Data Criacao`). Usa `Numero` como código e `Atendente` como Smart. Objetos válidos entram a R$ 0,50 no mesmo total de Marketplace, sem cobrar duas vezes um código repetido, e aparecem na seção **REVERSA** do PDF. Não requer SQL novo.

Novo SQL obrigatorio antes do deploy: [20261109130000_mais_envios_closings.sql](supabase/migrations/20261109130000_mais_envios_closings.sql), a executar pessoalmente pelo responsavel. Nao foi aplicado pelo assistente. Regras reais, correcoes das formulas, limites, permissao financeira, envio sem repeticao e testes em [docs/MAIS-ENVIOS-FINANCEIRO.md](docs/MAIS-ENVIOS-FINANCEIRO.md). A divisao 15%/85% e a remuneracao de objetos sao do fechamento Smart/+Envios, nao uma regra de lucro da Movidos. Nenhuma regra adicional de custo, imposto ou ganho proprio foi presumida.

## Leitor dos motoristas e busca de cadastros (09/11/2026)

Entrada isolada `/bipar`, com o login/primeiro acesso atuais, sem menu geral e sem criar ficha de funcionario. Cada motorista cria sua conta e confirma o email; um administrador seleciona **Somente leitor de etiquetas** em Configuracoes. O botao **Copiar link do leitor** compartilha somente o endereco, nao uma credencial. Para revogar, aplicar **Sem acesso** ou retirar a permissao de leitor. Administradores ativos continuam tendo acesso completo e nao devem ser usados como contas de motoristas. Nao ha nova autorizacao a outros modulos; perfis rapidos agora concedem apenas as permissoes declaradas, sem adicionar o leitor implicitamente.

Antes de liberar novas contas, o responsavel deve executar manualmente [20261109120000_label_reader_opt_in.sql](supabase/migrations/20261109120000_label_reader_opt_in.sql). Altera somente o DEFAULT do leitor para false; nao modifica contas existentes, outras permissoes ou RLS. Nao reaplicar 05/06 antigos depois desta migracao, pois voltariam a conceder acesso automatico. O assistente nao executou SQL remoto. A tela consulta permissoes a cada 15 segundos enquanto ativa e ao recuperar foco/visibilidade; navegadores podem atrasar tarefas em segundo plano. Todas as operacoes do leitor continuam exigindo identidade/perfil ativo/permissao atuais no servidor. A revogacao nao apaga informacao ja vista nem desfaz leituras ja aceitas. Camera, OCR e validacao de enderecos foram mantidos.

Cadastros aceita qualquer trecho numerico do telefone (por exemplo os quatro ultimos digitos), com ou sem mascara, no telefone principal **ou alternativo**, tanto no filtro Telefone quanto na busca geral. Os demais filtros continuam combinados, incluindo o status inicial ATIVO. Para achar um interessado aprovado, selecionar INTERESSADO ou limpar o status.

Um envio publico recebido fica em **Cadastros > Pre-cadastros**, nao em Interessados. Revisar e aprovar cria INTERESSADO, sem ativar operacao. A revisao agora busca nome, responsavel, municipio, protocolo e trecho dos telefones **entre os registros carregados**; ajustar Status e usar Carregar mais quando necessario. Nenhum cadastro foi ativado ou alterado na producao.

O arquivo novo do Mais Envios foi fornecido depois desta etapa inicial; a implementacao e o SQL proprio estao na secao acima. Os arquivos financeiros anteriores nao foram usados como fonte das novas regras. Nenhum e-mail real foi disparado ou dado privado importado.

Verificacoes: `npm test`, `npm run test:drop-registration`, `node --test tests/cadastros-filters.test.mjs`, `npm run build`. `npm run test:label-reader` usa o App real com Vite em 127.0.0.1:5174 (ou LABEL_BASE_URL), contas/base sinteticas e rede externa bloqueada; confere login movel, isolamento desktop/celular, revogacao/reliberacao, conta inativa e saida. Capturas em tmp/label-reader/screenshots. Testes SQL em PGlite; sem homologacao de dispositivo fisico/Safari ou banco remoto. Alteracoes locais, sem commit/push/PR/deploy automaticos.

## Fechamentos e cadastro publico (08/11/2026)

Nova aba Financas > Fechamentos para revisar Talita/Jorge e valor da NF, escolher destino empresa/pessoal, classificar, planejar/confirmar recebimento e calcular imposto com base/aliquota explicitas. Preserva origem e snapshots, bloqueia reimportacao e nao presume pagamento, lucro ou regra fiscal. O financeiro Mais Envios continua aguardando a planilha da cliente.

Novo link publico `/cadastrar-drop` para contato, endereco, PIX, fotos e localizacao, com recebimento pendente e revisao em Cadastros > Pre-cadastros. Aprovar cria INTERESSADO, sem iniciar operacao. Dados e fotos privados, sem lista publica. **Unico SQL novo desta rodada:** [20261108140000_public_drop_registration.sql](supabase/migrations/20261108140000_public_drop_registration.sql), a executar manualmente antes do deploy. Nao confundir com o SQL de Financas ja informado como aplicado pelo usuario. Nenhum SQL desta rodada foi executado pelo assistente.

Decisoes conservadoras, campos/origens, passos, limites e testes em [docs/NOVAS-SOLICITACOES-20261108.md](docs/NOVAS-SOLICITACOES-20261108.md). Implementacao local, sem commit/push/PR automaticamente.

## Financas privadas e visual integrado (08/11/2026)

Integracao local das nove telas existentes em Movidos-Financeiro sob `/financas`, com o login atual e menu Financas somente para os perfis ativos de `fabioaf9@gmail.com` e `talitapreviatti@gmail.com`. Outros administradores nao recebem acesso automatico. O modulo reutiliza calculos, importacao CSV, planejamento, projecao e CNAB da origem; funcionalidades ainda ausentes na origem nao foram inventadas. Financeiro iMile continua separado, com suas rotas, dados e regras existentes.

O responsavel deve revisar backup e executar integralmente [20261108120000_private_finances.sql](supabase/migrations/20261108120000_private_finances.sql) no Supabase atual. Este e o unico SQL novo desta integracao. Requer ambas as contas Auth existentes/confirmadas e a tabela user_profiles existente; nao cria contas, nao ativa perfis e nao concede privilegios nos modulos antigos. Cria namespace `financas_*`, RLS restrito aos dois usuarios, livro inicialmente vazio, RPC com revisao/lock e historico privado. Nao executar o schema inicial do projeto externo. Nenhum SQL ou carga real desta entrega foi executado pelo assistente.

Dados locais nao entram no frontend publico: exportar a base ativa pelo app fonte e restaurar em Financas > Configuracoes usando a conta autorizada, depois do SQL. A restauracao substitui somente o livro novo e arquiva seu estado anterior; nao mescla nem altera fechamentos iMile. Conferir quantidades e totais antes/depois. Procedimento completo e limites em [docs/FINANCAS.md](docs/FINANCAS.md).

Visual: camada CSS global inspirada no financeiro, DM Sans local, menu escuro, superficies claras e controles teal; sem alteracao dos calculos, permissoes anteriores ou comportamento da camera. Mantido o viewport global width=980 e a excecao do leitor. Validacao: `npm test`, `npm run test:financas`, `npm run test:financas-browser`, `npm run test:financas-app` (Vite em localhost:5173) e `npm run build`. Testes usam dados sinteticos/PGlite e bloqueiam rede real. SQL remoto, importacao real, dispositivos reais e CNAB bancario continuam exigindo homologacao. Entrega ainda local, sem publicacao automatica.

## Desativacao de cadastro (05/11/2026)

Para corrigir o bloqueio ao selecionar EXCLUIDO em cadastros com sobreposicoes legadas, o responsavel deve revisar backup e executar pessoalmente [20261105120000_allow_legacy_operation_deactivation.sql](supabase/migrations/20261105120000_allow_legacy_operation_deactivation.sql), depois do sucessor de 03/11. Nenhum SQL desta entrega foi executado em producao pelo assistente. A nova excecao permite apenas desativar um cadastro ativo com mesma identidade normalizada (nome, parceiro, municipio e tipo), mantendo ou reduzindo seu periodo. Nao permite ampliar datas sobrepostas, mudar identidade para contornar duplicidade, reativar duplicados ou criar nova duplicidade. Datas invertidas continuam rejeitadas. Preserva permissoes, triggers e historico financeiro; nao remove sobreposicoes antigas nem recalcula fechamentos. Nao reaplicar guards anteriores depois deste sucessor.

O formulario mostra um unico campo Motivo da desativacao ao selecionar EXCLUIDO, sem janela prompt. O motivo continua obrigatorio para desativar, permanece preenchido em caso de falha e e salvo com usuario/data. Ao reabrir um cadastro ja desativado, o motivo salvo aparece somente para leitura. Sem exclusao fisica ou alteracao de PDFs.

Validacao local: `node --test tests/operation-deactivation.test.mjs tests/operation-interval-reduction.test.mjs`, `node --test tests/registration-improvements.test.mjs` com Vite em 127.0.0.1:5173, e `npm run build`. Banco PGlite e rede simulada, sem gravacoes reais. Conferencia do cadastro real apos aplicacao manual do SQL permanece necessaria.

## Encerramento de operacao e menu (03/11/2026)

Antes de usar a correcao do ultimo dia trabalhado, o responsavel deve revisar backup e executar pessoalmente [20261103120000_allow_operation_interval_reduction.sql](supabase/migrations/20261103120000_allow_operation_interval_reduction.sql). Requer o guard e as colunas de vigencia existentes. Em 03/11/2026, o responsavel confirmou ter executado o SQL; o assistente nao executou nem verificou a aplicacao em producao. Permite reduzir estritamente o periodo de um cadastro existente, com nome/parceiro/municipio/tipo e situacao preservados, mesmo quando existem sobreposicoes legadas. Datas nulas representam limites abertos. Nao permite ampliar o periodo sobreposto, inserir nova duplicidade ou inverter datas. Nao corrige automaticamente outros cadastros e nao recalcula historico financeiro; sobreposicoes residuais ainda exigem conferencia antes de importar fechamentos. Nao reaplicar guards antigos depois deste sucessor.

Menu financeiro organizado em iMile, J&T Express e Mais Envios, conforme solicitado. iMile preserva as rotas atuais e identifica Notas Fiscais Drops. Pagamento total/detalhes dos dois novos grupos ficam desabilitados, com indicacao de que aguardam modelos/regras: nao apontam para dados iMile nem criam calculos presumidos. Cadastros/Novo cadastro mantem os tres tipos existentes. Publicacao e homologacao real pendentes.

## Celular e CNAB (29/10/2026)

Listas Drop off/Last Mile e Mais Envios deixam de alterar o viewport para largura de celular e passam a herdar o modo global de computador (`width=980`), como as demais telas. Leitor de etiquetas continua com largura do aparelho; camera e fila nao foram alteradas.

CNAB: aceita o formato legado em que a coluna CPF/CNPJ repete exatamente a chave Pix por e-mail (comparacao sem diferenciar maiusculas). Nesse caso nao extrai os numeros do e-mail como documento: usa chave tipo e-mail, inscricao nao informada (tipo 0 e zeros), como o fluxo ja existente para documento vazio. Documento real valido continua preservado; e-mail divergente ou documento numerico de tamanho invalido bloqueia. Vale tanto para planilha quanto para dados preparados do financeiro. Nao grava dados, nao transmite pagamentos e nao garante aceitacao do arquivo pelo Banco Inter: homologar documento nao informado no banco e preferir CPF/CNPJ real do favorecido quando disponivel. Sem SQL novo, implementacao local ate publicacao.

## Melhorias cadastrais (23/10/2026)

Implementacao local, sem importacao da planilha pessoal e sem alterar dados ou arquivos de producao. Antes de publicar, o responsavel deve revisar backup e executar pessoalmente os scripts novos abaixo, na ordem. Nao reaplicar schema inicial nem guards antigos depois destes sucessores:

1. [Documentos de funcionarios](supabase/migrations/20261023120000_employee_documents.sql): depende do modulo de funcionarios e das funcoes existentes de usuario ativo/permissao. Cria metadados e bucket privado, acesso por permissoes de funcionarios, arquivos ate 15 MB. Upload incompleto permanece pendente, com confirmacao ou exclusao pela interface; nao e apresentado como concluido. Download exige arquivo confirmado. Exclusao remove o arquivo e preserva metadados auditados. Validacao de formato nao substitui antivirus.
2. [Mais Envios](supabase/migrations/20261023130000_mais_envios.sql): tabela propria, historico imutavel das seis etapas com usuario/data e RLS por permissoes de cadastros. Exige visualizar para criar/editar, sem liberar permissao automaticamente. Nao integra drops nem financeiro. Atualizacoes comparam a versao para evitar sobrescrever outra pessoa.
3. [Nome opcional do Drop](supabase/migrations/20261023140000_optional_drop_name.sql): requer o guard de sucessores de 14/10. Permite nome vazio sem comparar rascunhos como duplicados; nomes preenchidos mantem protecao contra duplicidade e operacoes sobrepostas. Nao altera registros existentes, NOT NULL, permissoes nem valores financeiros.

CEP: ViaCEP nos enderecos de Drop off, empresa, Last Mile e Mais Envios. Oito digitos disparam consulta; numero/complemento permanecem manuais. Divergencia de endereco exige Aplicar endereco, preservando edicoes durante a consulta. CEP geral nao apaga campos; falha permite repetir e nao bloqueia salvar. O CEP e enviado ao ViaCEP, sem outros dados cadastrais. Nao consulta coordenadas nem garante disponibilidade do servico externo.

Listas Drop off/Last Mile: filtros combinaveis de ID, status, nome, parceiro, responsavel, telefone, CNPJ, logradouro, numero, complemento, bairro, municipio, UF, CEP e zona. Exportacoes usam os mesmos filtros/tipo; Todos os status remove somente filtro de status. Salvar e permanecer reutiliza o ID confirmado; resposta perdida pode ser conferida na nova tentativa pelo mesmo UUID, sem novo cadastro. Nome do Drop pode ser vazio apos o terceiro SQL.

Menu: Cadastros e Novo cadastro, cada um com Drop off, Last Mile e Mais Envios. Financeiro existente identificado como iMile. Mais Envios inclui listagem, consulta, criacao/edicao e progresso das seis etapas, atualizadas manualmente; nao gera contratos nem cria Smart/logins, envios de kits ou agendamentos externos. Os 12 registros da planilha enviada nao foram importados.

PDFs: removida a linha extra Data do contrato no topo; data legal do documento permanece. Preserva quebras de linha e centralizacao do DOCX em assinaturas, nome, CNPJ, papeis e testemunhas existentes. Modelos privados nao foram alterados e nao ha garantia de conversao Word integral. PDFs ja emitidos permanecem intactos.

Pendentes por falta de especificacao: financeiro Mais Envios/J&T e respectivas regras/planilhas. Nao criar telas financeiras vazias nem copiar calculos da iMile. Geocodificacao e otimizacao de rotas nao fazem parte desta entrega.

Validacao: `npm test`, `npm run build`, `npm run test:improvements` e `npm run test:cadastros`. Os dois ultimos testes integrados requerem servidor Vite em `http://127.0.0.1:5173` (iniciar com `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`); testes dedicados usam banco local PGlite e rede simulada. Homologar SQL e storage em ambiente autorizado antes do uso real e conferir PDFs/modelos privados e Safari no aparelho. Nenhum SQL foi executado em producao.

## Download de contratos (19/10/2026)

O gerador de contrato/distrato passa a ser carregado com a aplicacao, sem importacao dinamica no clique que poderia solicitar um chunk antigo apos um deploy. Isso aumenta o pacote inicial; nao altera modelos, datas ou permissoes. Inicio/fim da operacao continuam opcionais e independentes da data do contrato/distrato. A data do proprio documento continua exigida. Sem SQL adicional. Apos publicar, salvar o cadastro antes de atualizar abas antigas. O teste CONTRACT_ONLY=1 npm run test:browser baixa ambos os PDFs com datas operacionais vazias, banco simulado e nenhuma gravacao. Nao garante funcionamento offline nem corrige outras falhas de rede ou modulos de outras telas.

## Importacao de trechos por CEP (19/10/2026)

Corrige o bloqueio da planilha de Varzea Paulista: mesma rua/bairro/cidade/zona pode ter varios CEPs legitimos. A reimportacao reconhece cada trecho pelo CEP e atualiza a rota existente, sem usar o nome do motorista como identidade do endereco. A coluna MOTORISTA e aceita como alternativa a ROTA (ROTA tem prioridade). Colunas ocultas sao lidas normalmente; nao remover CIDADE ou ZONA so por estarem ocultas. CEP preenchido nunca e substituido: CEP diferente representa outro trecho. CEP vazio so e completado se houver correspondencia unica; ambiguidades e rotas conflitantes para o mesmo trecho bloqueiam antes das gravacoes. Comparacao de atualizacao da rota inclui o CEP original para nao sobrescrever mudancas concorrentes.

O arquivo original tem 746 linhas, 735 com Zona e 13 nomes de motorista. As linhas Excel 693 a 703 estao sem cidade e zona; a 695 tambem nao tem CEP. Nao foram preenchidas por inferencia. A interface pede confirmacao para ignorar linhas sem Zona e informa a quantidade ao terminar. A aba Observacao cita 786 registros, mas nao corresponde a contagem real da aba de ruas. Arquivo original preservado; nada importado na producao.

Antes do frontend, aplicar pessoalmente [supabase/migrations/20261019120000_route_postal_segments.sql](supabase/migrations/20261019120000_route_postal_segments.sql), apos backup e revisao. A protecao antiga do banco tambem ignorava CEP; alterar apenas o frontend nao basta. A migracao troca somente o guard de rotas e inclui CEP na verificacao de duplicidade; nao importa, apaga ou altera linhas, politicas, permissoes ou auditoria de limpeza. Requer a funcao route_identity de cinco argumentos ja instalada pela migracao de guards de 12/10. Nao reaplicar a migracao antiga apos esta. Ver detalhes em [supabase/README.md](supabase/README.md).

Teste opcional do arquivo original: definir ROUTE_WORKBOOK com seu caminho antes de npm test ou npm run test:browser. Os testes padrao usam uma planilha sintetica com colunas ocultas e a avenida em dois CEPs; nao dependem do arquivo pessoal. Integracao e otimizacao do Google Maps nao fazem parte desta correcao.

## Complementos de 19/10/2026

- Leitor: leitura em massa fica no final da tela, depois da base completa. Camera, fila e concorrencia permanecem iguais.
- Reimportacao de rotas: rua, bairro, cidade e zona identificam o endereco, sem depender do nome da rota. Uma rota informada atualiza a existente apos confirmacao; rota vazia ou A definir nao apaga um nome salvo. CEP preenchido, sequencia e outros campos sao preservados; CEP vazio pode ser completado. Multiplas rotas ou CEPs conflitantes na planilha e multiplos enderecos ativos correspondentes bloqueiam antes de gravar. Mesmo CEP em ruas diferentes continua permitido. Falha parcial informa as quantidades confirmadas; nao e sincronizacao integral nem transacao de arquivo inteiro.
- Datas do drop: inicio ou encerramento dentro da quinzena e permitido, inclusive encerramento no dia 10 sem sucessor. A importacao pede conferencia e salva o intervalo efetivo junto ao cadastro historico. O pagamento continua sendo quantidade de pacotes importada vezes tarifa acordada, com descontos existentes; NAO presume valor fixo mensal nem rateio por dias. A planilha precisa conter os pacotes efetivos da operacao. Trocas de responsavel exigem divisao explicita dos pacotes; sobreposicoes e lacunas entre responsaveis continuam bloqueadas. Periodos fora da vigencia nao selecionam esse cadastro. Fechamentos anteriores nao sao recalculados.

Estes complementos nao exigem novo SQL. Implementacao local ate publicacao e homologacao no aparelho.

## Ajustes solicitados em 18/10/2026

Em 19/10, a correção abaixo remove o giro indevido do cenário. Também foi reforçado o salvamento cadastral para usar o ID já confirmado caso a navegação ainda não reflita esse ID, evitando reinclusão. A exclusão administrativa da View **35. 2Q DE SETEMBRO** está preparada, mas depende da conferência do UUID e execução pessoal no Supabase: ver [supabase/README.md](supabase/README.md). Nenhuma View real foi alterada; a retirada é do uso e cálculos, com auditoria preservada, não apagamento físico.

Correção adicional da câmera: o celular permanece em pé e o cenário mantém sua orientação natural, sem giro de 90 graus. Visor e JPEG usam o mesmo recorte central horizontal 16:9, sem deformar a imagem; parte das bordas pode ficar fora do enquadramento. A tela do aparelho não é bloqueada em paisagem. Controles, fila e demais telas não mudam. Testes simulam ambas as dimensões nativas e verificam por pixels que o topo continua no topo e a base na base; ainda requer conferência no aparelho real. Esta correção substitui o giro descrito na entrega anterior.

- Mapa: busca por palavras combinadas em nome do DROP, responsável, endereço, número, complemento, bairro, CEP, cidade, estado, status e parceiro, sem diferenciar acentos/caixa. Mantém os filtros de cidade/status/situação; **Limpar mapa** limpa também a busca. Marcadores e legenda de ativos agora são amarelos, sem alterar cores de status nas outras telas.
- Câmera: somente a imagem vertical da câmera e a foto capturada são giradas para paisagem. Imagem já horizontal, botões, fila, três leituras simultâneas e layout não mudam. A rotação de tela quando suportada continua existente. Teste local com vídeo vertical e cores conhecidas verifica dimensões, orientação do preview e pixels da captura; homologar no aparelho real, especialmente Safari.
- Contratos/distratos: corpo justificado, última linha à esquerda, títulos/alinhamento de cabeçalhos preservados. Quebra de página, margens e rodapé continuam. A justificação foi medida no PDF extraído, não apenas na opção da biblioteca. Não reescreve PDFs antigos nem modelos armazenados.
- Rotas: reimportar consulta a base novamente, ignora endereços já existentes e permite preencher **somente CEPs vazios**, com confirmação e comparação do valor anterior. CEP preenchido e demais campos não são sobrescritos. Mesma rua/bairro/cidade/zona/rota com CEPs conflitantes na planilha ou duplicidade já existente na base bloqueia antes de gravar. Ruas diferentes com o mesmo CEP são legítimas. Importação segue sequencial e informa quantidades confirmadas em falhas parciais; não remove registros antigos nem limpa CEPs reais automaticamente.
- View 35: os comandos existentes **Corrigir período** e **Excluir view** continuam testados. Para dados corretos com título errado, preferir corrigir para `35. 1Q DE SETEMBRO`; excluir é desativação auditada. Nenhuma View real foi renomeada ou excluída nesta entrega.
- J&T e Mais Envios: telas financeiras novas permanecem pendentes dos modelos de planilha, colunas e regras de cálculo. Não foram criadas telas vazias nem presumidas regras iguais às da iMile.

### Link único de notas fiscais

O endereço público reutilizável é `/enviar-nf`, copiado em **Financeiro > Notas fiscais > Copiar link de envio**, para envio manual por e-mail. Não expira por quinzena e não tem botões individuais de gerar/renovar/revogar na tabela principal. A lista e o seletor de quinzenas ficam em ordem numérica decrescente. A página pública não consulta a lista de cadastros/fechamentos nem mostra notas de outras pessoas.

Quem envia preenche DROP, responsável, quinzena, parceiro e empresa e anexa PDF/XML de até 3 MB. O arquivo fica privado em **Notas para conferência**, com a identificação declarada, **sem marcar automaticamente o pagamento como recebido**. Um usuário com gerenciamento financeiro baixa/confere o arquivo, seleciona o pagamento salvo correto e confirma o vínculo; só então ele aparece como recebido naquele período/cadastro. A API confere a identidade salva no fechamento, período ativo e tamanho/hash do arquivo, sem buscar dados atuais para substituir o histórico. Leitores financeiros podem consultar/baixar, não aprovar. Envios já conferidos fora da base ativa permanecem acessíveis.

O portal não autentica a pessoa que envia nem comprova autenticidade fiscal: a conferência é obrigatória. Hash da identificação e conteúdo impede duplicação exata; os arquivos têm caminhos únicos e sem sobrescrita. Reservas incertas podem ser verificadas pelo financeiro e repetidas com o mesmo conteúdo sem substituir arquivos. Limites atômicos: 50 tentativas por origem/dia UTC e 1000 globais/dia, incluindo reenvios; origem é resumida por HMAC diário, sem persistir IP bruto. Não substitui proteção de borda contra abuso ou análise antivírus. Links individuais antigos continuam funcionando com suas validações e arquivos originais; o endereço comum não altera sua validade.

**SQL necessário antes de publicar frontend e API:** executar pessoalmente [supabase/migrations/20261018120000_shared_invoice_intake.sql](supabase/migrations/20261018120000_shared_invoice_intake.sql), após a migração de NFs de 12/10 já exigida. Cria duas tabelas privadas e função de cotas exclusiva da chave de serviço, sem alterar dados existentes, políticas das outras tabelas ou o bucket privado. Foi testado localmente e **não foi aplicado no Supabase**. Não reaplicar schema inicial/backfills antigos. Usa as variáveis de servidor Supabase já existentes, sem novas credenciais. Publicar frontend/API juntos após o SQL e homologar o fluxo em ambiente autorizado.

## Layout no celular e modelos Word (15/10/2026)

O viewport do dispositivo fica restrito à rota do leitor de etiquetas, sem bloquear zoom. Nas demais telas, o HTML explicita a largura de 980 pixels usada anteriormente pelo navegador sem viewport, restaurando o layout da Visão Geral, Cadastros e demais telas no celular, com menu lateral e escala de desktop. Ao sair do leitor, inclusive pelo histórico do navegador, essa configuração é restaurada; apenas remover a tag não restaura a escala em todos os navegadores. O leitor usa uma barra compacta em celulares e telas com toque, sem herdar a altura inteira da barra lateral; os submenus ficam na rolagem horizontal. A barra lateral de desktop mantém a rolagem vertical. Anotações do financeiro ocupam a largura disponível, com fonte legível, campo delimitado e as mesmas permissões e gravação.

Para editar o modelo de contrato ou distrato, com acesso de administrador:

1. Na seção **Modelo geral de contrato** ou **Modelo geral de distrato**, clicar em **1. Baixar modelo para editar (Word)**. Sem personalização ativa, o download é do modelo original.
2. Editar o arquivo no Word e salvar como `.docx`, preservando os campos automáticos entre chaves.
3. Clicar em **2. Enviar e usar como modelo geral**, selecionar o arquivo e confirmar que a alteração vale para todos os cadastros. Aguardar a confirmação de ativação.

O modelo atualizado passa a valer para os próximos documentos de todos os cadastros, não somente o cadastro aberto. Contrato e distrato têm modelos independentes. Não há modelo temporário separado nem retorno automático. Para reutilizar a edição anterior, guarde o Word antes de trocar e envie-o novamente depois. **Voltar ao modelo original do sistema** reúne o download original e a restauração, que exige confirmação; ela não recupera a edição anterior. Documentos já emitidos/anexados não são reescritos. A edição do texto acontece no Word, não dentro do app; as limitações de conversão para PDF descritas abaixo continuam e o documento gerado deve ser conferido. Falhas na consulta do modelo bloqueiam ações até nova consulta, sem apresentar um original como se fosse o ativo.

Esta alteração não exige nova migração SQL nem modifica permissões. Validação local com rede simulada: anotações salvas/reabertas, download do DOCX original e ativo, envio e restauração independentes, recuperação de falhas, acesso administrativo e leitor/câmera em telas de 390, 844, 932 e 1024 pixels com toque. Não substitui a conferência no Safari do aparelho real. Nenhum modelo ou dado de produção foi alterado.

## Cópia cadastral dos fechamentos (14/10/2026)

Ao importar uma nova View, informar início e fim da quinzena, com ano: 1 a 15 ou 16 ao último dia do mês. O nome do período é conferido quando contém mês, ano ou indicação 1Q/2Q; a data do upload não define quem recebe. A seleção considera o nome do ponto, parceiro e vigência inclusiva de cada cadastro, incluindo desativados com datas históricas. Um único cadastro ativo sem datas continua compatível como vigência aberta; ambiguidades, sobreposições ou dias sem responsável bloqueiam a importação. Sem cadastro elegível, o sistema não escolhe a pessoa atual.

Exemplo: Davi termina em 10/10 e Gustavo começa em 11/10. Setembro seleciona Davi; 1Q de outubro abre **Divisão por responsável**; 2Q de outubro seleciona Gustavo. A divisão exige quantidade inteira para cada responsável, inclusive zero, e soma igual ao total da linha da planilha. Não há divisão automática por dias. Extravios na quinzena da troca também exigem escolha explícita do responsável. Nenhuma View é criada antes da confirmação; cancelar não grava nada. Os cadastros e tarifas são conferidos novamente ao confirmar; se mudarem durante a conferência, cancelar e revisar a planilha. A importação após a confirmação continua sequencial, com aviso de View incompleta em falhas posteriores, sem repetição automática.

A opcao **Usar cadastro ATIVO nos conflitos cadastrais** tambem permite revisar lacunas entre dois responsaveis quando existe exatamente um cadastro ATIVO elegivel, com tarifa preenchida. A conferencia identifica as datas da lacuna, exige confirmacao da atribuicao financeira ao ativo e salva o aviso e os IDs ignorados no fechamento. Nenhuma data cadastral e alterada, nenhum rateio por dias e calculado e a validacao estrita continua bloqueando lacunas quando a opcao esta desmarcada.

Cada linha salva responsável, PIX, titular, documento, e-mail, ID e datas de operação/período em `financial_drop_items.registration_snapshot`. O valor acordado vem daquele cadastro, incluindo zero. Para cadastros com vigência, tarifa ausente bloqueia: não se usa a tarifa de outro responsável. Somente cadastros legados sem datas mantêm a alternativa de tarifa histórica do mesmo DROP/parceiro/empresa (ou zero se não houver). Alterar, renomear ou desativar o cadastro depois não muda o fechamento, os cálculos, o PDF ou o Excel. Davi e Gustavo têm linhas, descontos, destinatários e vínculos de NF separados. O PDF identifica o responsável e inclui somente os extravios atribuídos a ele.

A edição financeira continua disponível para quem tem gerenciamento financeiro. Ela salva os dados históricos, incluindo campos apagados, sem mudar o cadastro ou outros fechamentos. E-mail, CPF/CNPJ, titular do PIX e vínculo cadastral podem ser revisados explicitamente no pagamento. O envio de e-mail usa o destinatário salvo no financeiro, conferido pelo servidor, sem consultar o cadastro atual; mantém permissões, modo de teste, reserva e bloqueio de reenvios incertos. Destinatários diferentes não são agrupados. A chave de envio existente foi mantida: pagamentos do mesmo DROP/View já enviados continuam exigindo conferência, sem liberação automática de novos disparos.

**Histórico anterior:** não é possível reconstruir automaticamente dados nunca gravados. Valores financeiros e campos históricos existentes são preservados; responsável pode usar o responsável/nome legado já salvo no período. Campos sem cópia histórica ficam vazios, sem buscar a pessoa atual. Revisar no financeiro com a planilha/documento original antes de pagar ou enviar; a atualização não recupera automaticamente o antigo responsável Davi de um cadastro já alterado para Gustavo. A substituição administrativa de toda a base continua usando os dados históricos do arquivo, sem completar informações ausentes com cadastros atuais.

Antes de publicar frontend e API juntos, aplicar pessoalmente [supabase/migrations/20261014120000_financial_registration_snapshots.sql](supabase/migrations/20261014120000_financial_registration_snapshots.sql) e depois [supabase/migrations/20261014130000_registration_operation_successors.sql](supabase/migrations/20261014130000_registration_operation_successors.sql). A segunda permite cadastros sucessores do mesmo ponto/parceiro/município/tipo com operações não sobrepostas; também verifica alterações das datas, inclusive em históricos desativados com vigência. Manter um cadastro por responsável, sem substituir os dados de Davi pelos de Gustavo. As migrações são repetíveis, sem backfill, sem alteração de políticas ou de valores existentes. Não reaplicar a migração antiga de duplicidade depois da nova. SQL não foi aplicado à produção nesta entrega.

## Atualização operacional e financeira (12/10/2026)

Implementada localmente; publicação não aplica SQL automaticamente. Antes do uso real, revisar backup e seguir a ordem em [supabase/README.md](supabase/README.md#atualização-de-12102026). Nenhuma View, NF, rota ou cadastro real foi alterado nesta entrega.

- **Rotas:** Esvaziar CEPs filtrados exige motivo e guarda valores anteriores na auditoria. Limpa somente endereços-base ativos do filtro; não altera volumes. Importação ignora duplicados existentes e repetidos na planilha pela combinação rua, bairro, cidade, zona e rota, ignorando CEP/sequência. O banco também protege contra inserções concorrentes. Registros antigos não são apagados.
- **Cadastros:** duplicidade bloqueada por nome, parceiro, município e tipo, normalizando caixa, acentos e espaços. Mesmo nome em parceiros/cidades diferentes continua permitido. CPF/CNPJ não vira chave única. Busca recebe foco ao abrir a lista. Início e fim da operação são independentes de contrato/distrato e não mudam status; fim não pode preceder início.
- **Mapa:** filtros combináveis de cidade, status e situação cadastral (não desativados/desativados/todos), ajustados para celular. Somente coordenadas válidas já cadastradas são exibidas.
- **Financeiro:** Pagamento Total e filtros separam MOVIDOS, BELLY e JOTA EXPRESS. O modelo inclui `CNPJReferencia` também em Pagamento Total, uma linha por parceiro/empresa. Modelo antigo sem referência só é aceito com uma empresa possível. Alterar referência de um pagamento não modifica o período compartilhado; pagamento manual de outra empresa sem líquido próprio fica pendente, sem usar o líquido da MOVIDOS.
- **Views:** Corrigir período renomeia a View e rótulos vinculados em uma transação, sem reimportar valores. Excluir view desativa View/períodos/itens/pagamentos/extravios, preservando registros e auditoria. Exigem gerenciamento financeiro e motivo; correção bloqueia conflitos e e-mails já registrados. Alterações do período revogam links de NF, preservando arquivos. Substituição da base inteira fica separada em Administração da base histórica e exige administrador, inclusive na API.
- **Anotações:** gerais do financeiro e específicas por View. Anotação da View e reembolso comparam o conteúdo anterior para não sobrescrever alterações concorrentes. Nova View não regrava as demais.
- **Contratos/distratos:** dois modelos DOCX administrativos independentes, sem sobrescrever o outro modelo ou PDFs armazenados. PDFs com margens A4, alinhamento, negrito de parágrafo, paginação de textos longos e rodapé numerado. Não é conversão fiel de todo recurso do Word: imagens, tabelas complexas, estilos mistos e cabeçalhos personalizados exigem conferência. Modelo indisponível gera erro em vez de usar silenciosamente versão antiga.
- **CNAB:** data e CPF/CNPJ opcionais na planilha, inclusive cabeçalhos. Data ausente usa a padrão editável; preenchida inválida bloqueia. Documento pode ser derivado de PIX CPF/CNPJ; caso ausente, usa tipo zero e documento zerado. Aceitação desse caso pelo Banco Inter ainda exige homologação; nenhum arquivo foi transmitido ou pagamento efetuado. Referência financeira identifica empresa, não substitui documento fiscal nem altera automaticamente a conta pagadora do CNAB.

### Notas fiscais por DROP

**Financeiro > Notas fiscais** parte dos pagamentos/itens do fechamento, incluindo quem não enviou. Filtros: quinzena, parceiro, empresa e recebimento. Uma solicitação por período interno e DROP; novos períodos nunca reutilizam a anterior.

Gerentes geram/copiam links individuais e os enviam manualmente. `/enviar-nf#token=...` dispensa login e mostra apenas o escopo daquele link e nomes/datas dos arquivos recebidos. Validade de 30 dias; renovar invalida o anterior e mantém arquivos. Quem possuir o link pode enviar e consultar esse resumo: tratá-lo como confidencial. Não há envio automático por WhatsApp/e-mail.

PDF/XML de até 3 MB, até 20 reservas por solicitação. API valida extensão/conteúdo, rejeita entidades XML externas, confere vínculo/período ativo e salva caminhos únicos em bucket privado. Hash impede repetição idêntica dentro da solicitação. Validação estrutural não comprova autenticidade fiscal nem substitui antivírus; revisão fiscal continua necessária. Recebida exige armazenamento e registro confirmados, não apenas geração do link.

Falha de confirmação aparece em **Envios sem confirmação**. **Conferir armazenamento** exige gerenciamento financeiro e compara tamanho/hash antes de confirmar, sem reenviar. **Notas fora da base ativa** mantém downloads de fechamentos arquivados. Downloads autenticados usam URL assinada por 60 segundos; página pública não baixa NFs. Nomes ambíguos exigem vínculo explícito no pagamento. CNPJ do pagamento manual divergente do período bloqueia o link até regularizar o fechamento.

Servidor Vercel reutiliza `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, somente no servidor. Não colocar chave de serviço em `VITE_*`. Vite simples não executa a nova API; testes de navegador usam respostas simuladas. Publicar frontend/API após SQL para homologar o fluxo em ambiente autorizado.

Verificação: `npm test`, `npm run build`, TypeScript das APIs e `npm run test:browser`. Testes interceptam rede externa e cobrem NFs, permissões/recuperação, Views, datas, mapa, rotas, CNAB e PDFs renderizados; capturas em `tmp/browser-tests`. Homologação Supabase/Vercel, validade fiscal e aceitação bancária não foram executadas.

## Primeira entrega

- Login seguro via Supabase Auth e recuperação de senha por e-mail.
- Painel com indicadores operacionais.
- Cadastro, busca, edição e status de Drops.
- Estrutura segura no Supabase para financeiro, extravios, anexos, e-mails e auditoria.

## Configuração local

1. Crie um projeto no Supabase e rode `supabase/schema.sql` no SQL Editor.
2. Copie `.env.example` para `.env.local` e preencha apenas a URL e a chave anônima do Supabase.
3. Execute `npm install` e `npm run dev`.
4. Para o backend, copie `backend/.env.example` para `backend/.env`, instale `backend/requirements.txt` e execute `python backend/app.py`.

## Publicação

O frontend está pronto para Vercel. Cadastre no projeto Vercel as variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`; nunca publique uma chave `service_role` no frontend.

## Migração

A base Access foi inventariada e contém 1.102 Drops, 1.623 itens financeiros, 4.154 extravios e 480 registros de e-mail. A importação será feita apenas após a criação do projeto Supabase, para não expor nem duplicar dados.

## Revisão do documento Movidos (15/09/2026)

- Contratos usam a data selecionada no cadastro. Distratos incluem as datas e o motivo preenchido; salvar o cadastro persiste esses campos. O rascunho em Mensagens prontas já possui salvamento e foi validado após recarregar a página.
- A câmera aceita capturas consecutivas com até 20 fotos pendentes e três leituras simultâneas, em ordem de captura. A fila não pode ser apagada enquanto está processando. Falhas na gravação da pré-rota ficam visíveis; fotos da fila permanecem apenas na sessão da página.
- Pagamento Detalhes separa Responsável e Parceiro. `logistics_partner` representa o parceiro logístico; o campo antigo `partner` dos períodos é preservado para não fundir períodos históricos nem alterar seus vínculos. A migração atribui IMILE aos registros existentes e MOVIDOS à referência financeira, sem modificar o CNPJ/CPF real dos drops.
- O modelo inclui **Pagamento Total**, com `Periodo`, `Parceiro`, `TotalLiquidoAReceber`, `DataPagamento` e `CNPJReferencia`. Uma linha por parceiro/empresa e um período por arquivo. Zero é aceito; valores ausentes, datas inválidas e resumos duplicados bloqueiam a importação. Período divergente em qualquer aba é recusado. Modelos anteriores sem período usam o da tela; sem CNPJ de referência só são aceitos se a empresa for inequívoca.
- Os seletores de período das telas financeiras e as linhas de Pagamento Total usam a numeração dos fechamentos em ordem decrescente, com os mais recentes primeiro. As fórmulas e os registros históricos não são alterados.
- **Total líquido a receber** tem separadores verticais no cabeçalho, no total filtrado e em todas as linhas, mantendo a cor de alerta para valores negativos.
- **Pagamento Detalhes:** o botão superior **Baixar Excel do fechamento** baixa `pagamento-detalhes.xlsx` com as mesmas quinze colunas de dados, ordem das linhas, filtros de período/parceiro/DROP e total filtrado da tela. Não inclui botões de ação. Valores e quantidades são números; PIX e demais identificadores permanecem texto, incluindo zeros à esquerda. Datas são exibidas no formato brasileiro da tabela. O **Gerar PDF** individual e os anexos de e-mail continuam em PDF.
- **Extravios:** filtros de texto em cada uma das dez colunas de dados (exceto Ação), combinados com período, parceiro, DROP, status e observações. A pesquisa ignora maiúsculas e acentos; recebimento aceita data brasileira ou ISO e valor aceita vírgula ou ponto. Quantidade e totais acompanham os filtros; **Limpar filtros** restaura todos os registros carregados. Waybills não vazios repetidos são destacados em amarelo com **Duplicado (N)** e podem ser selecionados por **Somente Waybills duplicados**. A contagem considera toda a base de extravios carregada, inclusive outros períodos e parceiros, normalizando caixa e espaços; filtros não escondem o aviso se restar apenas uma ocorrência visível. É um alerta para conferência: nenhuma ocorrência é apagada, deduplicada ou descontada dos totais automaticamente. Estes ajustes de modelo e consulta não exigem SQL.
- **Editar extravio** e **Adicionar extravio** usam o mesmo formulário completo: período, parceiro, DROP, Waybill, código da etiqueta, saca, status, seller, recebimento, valor e observações. Exigem usuário ativo com `financeiro_manage`; leitores não veem os comandos. Novos registros e mudanças de período/parceiro exigem um único fechamento existente para essa combinação. Parceiros históricos não são convertidos automaticamente. O vínculo de DROP é preservado se a identidade não mudou; em mudanças, busca-se um cadastro único por nome e parceiro logístico, mantendo apenas o nome histórico se não houver cadastro. Não são criados períodos nem cadastros de DROP pelo formulário.
- **Editar selecionados:** caixas por extravio e seleção de todos os resultados filtrados, com estado parcial e contagem. Registros escondidos por um novo filtro são desmarcados; atualizar os dados, mudar de tela ou concluir uma tentativa limpa a seleção. O diálogo altera somente os campos explicitamente marcados, com os mesmos novos valores para cada registro selecionado e confirmação da quantidade. Campo desmarcado não é enviado; campo opcional marcado e vazio limpa esse campo; valor zero é permitido. Campos de identidade também atualizam os vínculos associados, mantendo as regras do editor individual. Todas as linhas são validadas antes da primeira gravação; exigem ID e `updated_at`, além de usuário ativo com `financeiro_manage` e RLS do banco.
- A edição em massa salva uma linha por vez, com comparação de versão; não é uma transação única. A primeira recusa, conflito ou resposta incerta interrompe o lote e mostra a quantidade confirmada, sem reenviar nem desfazer automaticamente as linhas anteriores. A última tentativa sem confirmação pode já ter sido salva. O lote fica bloqueado para reaplicação: fechar, conferir os dados recarregados e selecionar novamente apenas o necessário. Nenhum SQL novo é exigido por esta seleção ou pela exportação.
- O editor de extravios preserva IDs, origem legada, auditoria e data/hora de recebimento quando não alterada; uma data/hora editada é interpretada no fuso local do navegador. Zero é válido e datas vazias são permitidas. Erros mantêm o formulário preenchido. Atualizações conferem `updated_at` quando disponível e exigem confirmação do registro retornado. Inclusões reutilizam o mesmo UUID nas tentativas do formulário aberto, bloqueando submissões simultâneas e evitando outra linha se a primeira tentativa já foi salva. Diante de confirmação incerta, conferir a lista antes de abrir outra inclusão. O salvamento recarrega as consultas, sem regravar fechamentos históricos ou remover ocorrências repetidas. Não há migração SQL nova; as políticas financeiras existentes continuam sendo exigidas no banco.
- W2D soma PUDO Missing e PUDO Missing - não cobrei; D2D soma D2D Missing e D2D Missing - não cobrei. Total de extravios = W2D + D2D; bruto = líquido informado + extravios. Pagamento aos drops = soma de Total a receber; Talita e Jorge = líquido - pagamento aos drops. Reembolso erro iMile é apenas registro no Pagamento Total. Líquido não informado não é estimado.
- CNAB aceita datas nativas do Excel (calendários 1900 e 1904), texto brasileiro e ISO, validando o calendário.
- Mensagens prontas consulta apenas chaves `ready-message-%`. A proteção de modelos, logs e anotações financeiras também depende das políticas SQL abaixo.

### Aplicação no Supabase

Antes de publicar o frontend, aplicar em ambiente autorizado, após backup e revisão, as migrações pendentes em ordem. Não executar novamente o schema inicial na base existente.

1. Confirmar que `20260915094000_persist_ready_message_draft.sql` já foi aplicada.
2. Aplicar `20260916010000_isolate_financial_emails.sql` para restringir leitura/escrita financeira no banco.
3. Aplicar `20260916011000_financial_logistics_partner.sql` para criar os campos e atualizar as referências financeiras existentes, sem remover registros.

As duas novas migrações foram testadas em PostgreSQL local em memória, **não aplicadas ao Supabase de produção**. A filtragem na interface sozinha não substitui a política de acesso do banco. A importação e edição que usam os novos campos precisam da migração antes do uso real.

### Validação local

- `npm test`: cálculos, planilhas, CNAB e migrações/RLS em PostgreSQL em memória.
- `npm run build`: TypeScript e bundle de produção.
- Com `npm run dev -- --host 127.0.0.1` na porta 5173 e Microsoft Edge instalado, executar `npm run test:browser`. O teste usa sessão fictícia, câmera simulada e intercepta todas as chamadas externas; não grava dados reais. Capturas e PDFs ficam em `tmp/browser-tests`, fora do Git.
- A aplicação interativa local continua apontando para o Supabase configurado em `src/lib/supabase.ts`. Não usar registros reais como dados de teste. As APIs Vercel `/api/label-*` não são servidas pelo Vite; o OCR e a pré-rota reais exigem o backend configurado. Os testes de câmera validam a fila e os resultados com respostas simuladas, não a precisão do OCR real.

### Leitor na prévia local

O Vite não executa as funções Vercel. Sem backend, as rotas do leitor retornam JSON com status 503 e uma mensagem de configuração, sem tentar carregar o código da API como frontend.

Para usar um backend publicado autorizado, definir `MOVIDOS_BACKEND_URL` em `.env.local` com a origem HTTPS oficial (sem `/api`, parâmetros ou credenciais) e reiniciar o Vite. Somente `/api/label-routes`, `/api/label-read`, `/api/label-volume` e `/api/financial/send-closing` são encaminhadas. A autenticação existente é mantida e o TLS é validado; não colocar chaves Gemini ou service_role em variáveis `VITE_*`.

A sessão será encaminhada ao backend escolhido. Capturar etiquetas pode consumir a API de OCR e gravar pré-rotas nesse ambiente. Não apontar para produção sem autorização. Nenhum endereço remoto foi configurado automaticamente.

As funções do leitor dependem de `server/label-auth.ts`, incluído no projeto e resolvido pelos imports `.js` durante a compilação. O módulo valida o token no Supabase, o perfil ativo e a permissão `label_reader_access`; administradores ativos têm acesso. O backend requer `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, e o OCR requer `GEMINI_API_KEY`, somente no servidor. `npm test` também compila e carrega as três APIs e valida a autorização com chamadas simuladas, sem consumir OCR nem gravar volumes. O build do frontend sozinho não valida essas funções.

### Recuperação dos Totais Históricos

A migração `supabase/migrations/20260916030000_recover_historical_net.sql` complementa os 33 fechamentos da importação `0000 - CONTROLE FINANCEIRO com macro.xlsx` com líquido e data da aba **Pgto Total** do arquivo original `.xlsm`. Os 33 valores conferidos somam **R$ 2.150.390,90**. O hash SHA-256 da fonte e a linha de origem ficam nas observações estruturadas de cada fechamento; o texto anterior é preservado em `originalNotes`. Linhas futuras sem líquido e linhas adicionais de reembolso não entram na recuperação.

Em 15/09/2026, a complementação equivalente foi aplicada aos 33 registros existentes via sessão administrativa autorizada, com comparação das observações anteriores antes de cada gravação. A releitura confirmou todos os líquidos e a preservação dos demais registros: 1.449 períodos, 1.519 pagamentos históricos, 1.519 itens e 5.299 extravios. Nenhum histórico foi apagado/recriado. O arquivo SQL não foi executado no banco nem registrado automaticamente no controle de migrações; sua execução posterior reconhece os resumos completos e iguais como já recuperados e não os sobrescreve.

O SQL é transacional: exige uma única view por período da fonte histórica, confere os vínculos e rejeita valores/datas conflitantes. Não grava o líquido em cada período de responsável, o que duplicaria o total. Não altera pagamentos de DROPs, extravios ou reembolsos. Em uma base sem essa importação específica, não faz alterações.

O bruto segue a regra atual, **líquido + extravios W2D/D2D dos status definidos**, e Talita/Jorge = líquido - total dos DROPs. Os períodos 01, 02, 03, 04, 05 e 08 têm bruto diferente da coluna antiga da planilha porque seus status legados não entram na regra atual; não foram reclassificados. Exemplo validado no fechamento 33: líquido **R$ 153.227,51**, extravios **R$ 31.349,36**, bruto **R$ 184.576,87**, data **16/09/2026**. A suíte SQL usa o cálculo real da aplicação e testa preservação, repetição sem alterações e rollback por conflito, inclusive líquido zero.

### Last Mile e pagamento total

**Correção de veículo e parceiro:** aplicar `supabase/migrations/20260917100000_add_last_mile_vehicle_type.sql` antes de publicar o formulário atualizado. O SQL adiciona somente `drops.vehicle_type`, preserva registros e políticas, pode ser repetido e solicita a atualização do cache de esquema do PostgREST. Não é executado automaticamente pelo deploy. **Tipo de veículo** passa a usar Moto, Carro, Utilitário, Van, Caminhão, Bicicleta e Outro, gravados separadamente de **Tipo de chave PIX**. A edição pela lista também mostra veículo, placa e tipo PIX. Os dados antigos de PIX não são reinterpretados como veículo; cadastros anteriores ficam sem veículo até que essa informação seja preenchida.

Parceiro não selecionado é gravado como `NULL`, conforme a restrição existente `drops_partner_check`; o texto vazio que causava a rejeição não é enviado. Parceiros selecionados continuam limitados à lista canônica. Não reaplicar a migração histórica de parceiros para este erro, pois ela também atualiza registros antigos. Falhas de salvamento mantêm os campos preenchidos e ficam visíveis; anexos continuam vinculados ao mesmo ID.

No formulário comum de cadastro (também usado ao reabrir Last Mile), **Salvar e permanecer** mantém os campos e o ID salvo na URL; novos salvamentos atualizam o mesmo registro. **Salvar e sair** retorna à lista correspondente; na criação esse botão continua chamado **Salvar cadastro**. A mudança para **EXCLUÍDO** exige motivo e grava a desativação lógica, sem excluir o histórico. Os status usam a lista canônica de `dropOptions`, compatível com a restrição SQL, inclusive os acentos de EXCLUÍDO e APROVAÇÃO. Falhas de gravação ficam visíveis e preservam os dados digitados e o motivo. Esta correção de salvamento não exige SQL novo nem altera permissões.

O cadastro Last Mile inclui as mesmas seções de fotos, contratos e distratos do cadastro comum. Os anexos são liberados após salvar, vinculados ao ID salvo e continuam disponíveis ao reabrir o cadastro pela lista. Salvar novamente atualiza o mesmo registro. Administradores ativos também podem baixar o modelo geral, editar o DOCX externamente, enviar a nova versão e restaurar o original; o modelo é compartilhado com os demais cadastros, não exclusivo do Last Mile, e permanece ativo até nova alteração.

Aplicar `supabase/migrations/20260916040000_protect_contract_templates.sql` no Supabase antes de liberar a administração de modelos. A API já restringe as alterações a administradores ativos; a migração adiciona políticas restritivas para criação, atualização e exclusão de objetos da pasta `contract-templates/`, inclusive tentativas diretas fora da tela, sem restringir anexos em `drops/`. Não exclui nem regrava arquivos existentes. O deploy não executa esta migração automaticamente.

Em **Pagamento Total**, usuários ativos com `financeiro_manage` podem editar apenas **Total líquido a receber** e **Data do pagamento** por período/parceiro. Os cálculos de bruto, extravios e pagamento aos DROPs permanecem automáticos. Um período único usa `financial_periods.net_amount/payment_date`; históricos com vários responsáveis e sem líquidos individuais usam o resumo existente da view, desde que ela pertença inteiramente ao mesmo período/parceiro. Outras combinações ambíguas são bloqueadas, sem ratear nem duplicar o líquido. A data do total prevalece sobre datas individuais dos DROPs, que não são alteradas. Metadados históricos são preservados e gravações concorrentes sobre valores modificados são rejeitadas. Não há alteração automática dos dados de produção.

Em **Pagamento Detalhes**, **Adicionar pagamento** inclui uma linha independente para um fechamento existente e um DROP cadastrado do parceiro selecionado. Os filtros preenchem a seleção quando existe uma única correspondência. Responsável, PIX, data e valores podem ser informados para a parcela proporcional; não há divisão automática por dias. Ajuste a linha anterior separadamente quando necessário. O registro manual preserva as linhas importadas, seus rateios e o líquido/data do período; o CNPJ de referência fica no próprio registro. Permissões existentes são mantidas e cada inclusão usa um ID estável para evitar duplicidade em cliques concorrentes ou nova tentativa após resposta perdida. Erros preservam o formulário. Excel e PDF incluem as linhas nos filtros correspondentes. Não exige SQL adicional além das migrações financeiras já documentadas.

### Envio direto dos fechamentos

Exceção restrita ao teste fictício: depois de **Enviar teste** retornar um registro original `incerto`, o botão passa a **Repetir teste**. Um administrador ativo deve confirmar que conferiu os Enviados e a entrada/spam do destinatário e não encontrou a mensagem. A API aceita `mode: test`, `retryOf: <id original>` e `reconciled: true`, valida o registro original e mantém destino/PDF fixos. Cria uma nova reserva única derivada do ID original (`sha256(mail-test-retry:<id>)`), sem apagar, liberar ou alterar a tentativa anterior. Cliques concorrentes, administradores diferentes e recarregamentos reutilizam a mesma reserva. Uma repetição aceita, incerta ou ainda em andamento não dispara novamente; não é possível encadear repetições. Nenhuma migração adicional é necessária. Isso não libera fechamentos reais nem comprova entrega; aceitação do provedor e recebimento são estados diferentes.

O botão **Verificar conexão** autentica no SMTP com TLS validado, sem chamar `sendMail`, gerar PDF, gravar logs ou alterar reservas. É exclusivo de administrador ativo, funciona sem filtros financeiros e sem depender da migração `email_logs`. A resposta de sucesso confirma somente conexão/autenticação, não entrega, autorização do remetente ou capacidade de aceitar qualquer mensagem. Microsoft Graph não é verificado por esse botão. A tentativa anterior incerta permanece bloqueada, inclusive após redeploy ou diagnóstico bem-sucedido; não remover a reserva sem reconciliação e autorização.

Falhas futuras são traduzidas em categorias fixas (autenticação, conexão, envelope ou mensagem), sem expor respostas brutas, credenciais ou tokens. O registro retém a orientação para consultas posteriores; erros antigos genéricos não permitem recuperar a causa original. **PREPARADO** corresponde a rascunhos legados, não a e-mails enviados. Se `has_module_permission(text)` estiver ausente apesar da tabela de permissões existir, aplicar `20260916015000_restore_permission_helper.sql` antes da migração de envio: ela cria apenas a função ausente, respeita usuários ativos e preserva concessões existentes. Não executada automaticamente pelo frontend/deploy.

O botão **Enviar e-mails** envia um PDF por grupo de pagamentos do mesmo período, DROP, empresa e destinatário salvo, após confirmação. Não baixa `.eml` nem depende do Outlook instalado. O destinatário é conferido nos dados financeiros persistidos pelo servidor, nunca no cadastro atual; somente administrador ativo ou usuário ativo com `financeiro_manage` pode enviar. A resposta **ACEITO** significa aceitação pelo provedor, não comprovação de entrega na caixa do destinatário.

O botão **Enviar teste** faz um envio real exclusivamente para `fabioaf9@gmail.com`, autorizado para este piloto, sem selecionar DROP, parceiro ou período. Apenas administrador ativo pode executá-lo. Assunto, texto e PDF fictício são gerados no servidor; destinatário e conteúdo enviados pelo navegador não são utilizados. Não consulta dados financeiros nem modifica fechamentos. Registra o teste em `email_logs` e permite uma reserva por dia UTC para esse destinatário, compartilhada entre administradores; repetição não dispara outra mensagem. Envio incerto continua bloqueado. Exige as mesmas credenciais `MAIL_*` e a migração do envio direto; não é uma simulação de entrega. Se `MAIL_TEST_RECIPIENT` estiver definido, precisa corresponder ao endereço autorizado. A confirmação de entrega é feita conferindo a caixa de entrada/spam do destinatário.

Diagnóstico: HTTP 500 com `FUNCTION_INVOCATION_FAILED` e conteúdo não JSON indica falha ao iniciar/executar a função Vercel, não entrega de e-mail. Conferir os logs da função e o deploy. A dependência transitiva `financialData` usa import com extensão `.js` para resolução nativa do Node; a suíte inclui carregamento ESM sem bundler para detectar regressões que o build Vite ou bundle de testes ocultariam. Configuração ausente deve retornar erro JSON 503, e acesso sem sessão deve retornar JSON 401.

Antes de ativar, confirmar a conta remetente e o provedor, publicar via PR e aplicar `20260916020000_direct_closing_email.sql` após as migrações anteriores. A migração é testada localmente, não aplicada automaticamente ao banco real. Configurar `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e as variáveis `MAIL_*` somente no servidor Vercel, nunca no frontend, Git ou conversa. Sem configuração ou migração, o envio retorna erro e não simula sucesso.

- Microsoft 365 empresarial: `MAIL_PROVIDER=microsoft365`, `MAIL_FROM` com a caixa remetente, `MAIL_MS_TENANT_ID`, `MAIL_MS_CLIENT_ID` e `MAIL_MS_CLIENT_SECRET`. Requer registro de aplicativo no Entra ID com envio de aplicação autorizado pelo administrador. Restringir o aplicativo à caixa remetente usando os controles de acesso do Exchange Online (RBAC for Applications ou política de acesso suportada), evitando acesso a todas as caixas. As mensagens são solicitadas com cópia em Itens Enviados. Este fluxo de aplicação não atende contas pessoais Outlook.com/Hotmail.
- SMTP: `MAIL_PROVIDER=smtp`, `MAIL_FROM`, `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT` (465 com TLS ou 587 com STARTTLS obrigatório), `MAIL_SMTP_USER` e `MAIL_SMTP_PASSWORD`. Usar credencial específica de aplicativo/serviço autorizada pelo provedor, quando suportada. Não habilitar autenticação legada no Microsoft 365 para contornar políticas; nesse caso usar a integração Microsoft Graph. Gmail pode exigir senha de aplicativo e verificação em duas etapas, conforme política da conta.
- Piloto: definir `MAIL_TEST_RECIPIENT` para **um endereço de teste autorizado**. Outros destinatários são bloqueados, não redirecionados. Usar DROP e fechamento de teste em ambiente de homologação; não alterar e-mails de cadastros reais para testar. Validar recebimento e PDF antes de remover a restrição com autorização. Nenhum envio real foi realizado pelos testes automatizados.

Para liberar os clientes depois do piloto autorizado: na Vercel, abrir o projeto, **Settings > Environment Variables**, remover `MAIL_TEST_RECIPIENT` do ambiente **Production** e fazer um novo deploy (o merge da PR pode gerar esse deploy depois da alteração). Apenas alterar a variável não modifica uma versão já publicada. O diagnóstico autenticado agora informa a restrição, e a interface bloqueia o lote antes de gerar PDFs quando há um destinatário fora dela. Variável vazia equivale a piloto desligado. **Enviar teste** continua restrito ao destinatário fictício autorizado; reservas de envios aceitos/incertos não são removidas. Sucesso em **Verificar conexão** não indica que o piloto foi desligado nem comprova entrega. As configurações da Vercel não são alteradas pelo código ou pela PR.

Cada combinação de fechamento, parceiro e DROP tem uma reserva única persistente no banco. Cliques concorrentes, recarregamento da página e repetição do mesmo lote não reenviam mensagens aceitas. Erro de rede, envio interrompido ou falha ao finalizar o registro deixam o envio **INCERTO** ou **ENVIANDO**, bloqueando novas tentativas. O operador deve conferir a caixa remetente/provedor antes de qualquer intervenção autorizada na reserva; não remover reservas automaticamente. A interface interrompe o lote em resultados incertos. Reenvio deliberado de fechamentos reais não está disponível nesta versão.

O PDF do fechamento é gerado pela interface financeira autorizada e validado no servidor quanto a formato e limite de 1 MB; o servidor confere vínculo do DROP e período e não aceita destinatário arbitrário. O `GET /api/financial/send-closing` verifica configuração e schema, mas não autentica antecipadamente no provedor. A conexão real e a entrega precisam ser confirmadas no piloto. Contas pessoais Microsoft exigem um fluxo OAuth delegado próprio, ainda não implementado.

`npm test` cobre conectores simulados, permissões, destinatário cadastrado, reserva concorrente, resultado incerto e RLS. `npm run test:browser` verifica confirmação, envio do PDF sem download e estados de erro, sem chamadas externas. Para verificar tipos da API: `npx tsc --noEmit --skipLibCheck --module esnext --moduleResolution bundler --target es2022 --esModuleInterop api/financial/send-closing.ts`.
