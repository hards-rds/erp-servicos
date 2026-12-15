# Piloto de CT-e rodoviario em Minas Gerais

Escopo: modelo 57, CT-e normal, prestacao iniciada em MG, com remetente ou destinatario como tomador e NF-e referenciada. O ERP nao transmite para producao, nao emite MDF-e e nao envia os documentos por e-mail. O DACTE do piloto e identificado como **sem valor fiscal**.

## Antes do primeiro envio

1. Aplicar a migracao `20261215211603_cte_mg_homologacao.sql` junto com a versao do ERP que usa as novas regras de acesso. Ela protege a gravacao do protocolo e impede duas transmissoes para a mesma viagem. Nao habilitar a integracao antes da migracao.
2. Na empresa piloto de segmento Transportadora, cadastrar CNPJ, CRT, codigo IBGE e os dados de **Emitente do CT-e (MG)** em Configuracoes Gerais: inscricao estadual, RNTRC e endereco completo. Cadastrar o A1 da empresa pela tela de certificados e confirmar o [credenciamento na SEFAZ-MG](https://portalsped.fazenda.mg.gov.br/spedmg/cte/credenciamento/index.html).
3. Com o fiscal, confirmar a serie livre em homologacao, o CFOP e a tributacao do primeiro caso. O piloto suporta CRT 1 ou CRT 3 com ICMS CST 00; para IBS/CBS, suporta tributacao integral (000 / 000001), sem reducoes. Operacoes com DIFAL, subcontratacao, redespacho, contingencia e demais regimes ficam fora do piloto.
4. Somente no ambiente em que sera testado o ERP, definir `CTE_MG_HOMOLOGATION=true` e publicar novamente. Essa variavel habilita exclusivamente os [servicos de homologacao de MG](https://portalsped.fazenda.mg.gov.br/spedmg/cte/webservice/index.html).

## Fluxo de teste

1. Em Viagens, preparar uma viagem de teste com os tres participantes, municipios/IBGE, carga, frete e chave de NF-e. O remetente e o destinatario precisam ter CPF/CNPJ e endereco completos. O campo tomador deve apontar para o cadastro que corresponde ao papel selecionado.
2. Abrir **Fiscal > Emissao de CT-e**, conferir e clicar em **Validar CT-e**. Se houver erro, corrigir na viagem, no cliente ou nas configuracoes e validar novamente.
3. Clicar em **Transmitir em homologacao**. O ERP salva a chave e o XML assinado antes de transmitir. Em caso de resposta inconclusiva, usar **Consultar SEFAZ**. Se a SEFAZ informar que a chave ainda nao existe, o ERP oferece reenviar exatamente o mesmo XML, sem reservar outro numero.
4. Apos autorizacao, baixar **XML autorizado** e **DACTE** no detalhe. Conferir chave, protocolo e dados da viagem. A validacao local e o PDF de teste nao substituem o primeiro teste de autorizacao com certificado valido no autorizador.

## Verificacao sem certificado real

`CTE_SCHEMA_DIR='/caminho/para/schemas' node --experimental-strip-types --test tests/cte-mg*.test.ts`

Use o pacote CT-e 4.00 da [lista oficial de schemas](https://www.cte.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=0xlG1bdBass%3D). Os testes assinam XML com um certificado ficticio, simulam respostas da SEFAZ e usam `xmllint` para conferir XML normal, Simples Nacional, modal e XML processado. Nao enviam requisicoes reais.
