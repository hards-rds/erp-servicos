# Motorista: CT-e pelo celular

## Ativar no ambiente de teste

1. Aplicar a migracao `20261215214811_cte_driver_mobile.sql` junto com a nova versao do ERP. Esta migracao nao altera os acessos dos usuarios do painel.
2. Na transportadora piloto, cadastrar A1, IE, RNTRC, endereco e CRT em **Configuracoes Gerais**, alem de uma serie e dos CFOPs do piloto em **CT-e pelo motorista (homologacao)**. Para CRT 3, o fiscal deve conferir e habilitar somente operacoes com CST 00, IBS/CBS integral e base igual ao frete. O motorista nao pode substituir essas regras.
3. Acessar **Transporte > Motoristas > Editar > Acesso pelo celular** com um usuario master. Criar uma conta dedicada com um e-mail que ainda nao tenha usuario no ERP. Usar `/motorista/entrar`. Pausar o acesso retira a permissao do portal imediatamente, inclusive de sessoes ja abertas.
4. `CTE_MG_HOMOLOGATION=true` habilita a transmissao para homologacao. O piloto nao suporta producao, e o CT-e exige a viagem iniciada em MG com NF-e vinculada. A foto e lida no navegador e nao e enviada ao servidor.
5. Para testar o e-mail, configurar um remetente autorizado **da transportadora** e `CTE_HOMOLOGATION_EMAIL_ENABLED=true`. O unico destinatario permitido por codigo e `lucas@mundolivre.com.br`; o sistema nao consulta destinatarios/copia fiscal de clientes nesse fluxo. O Gmail continua exigindo autorizacao para a empresa configurada. Nenhum envio e habilitado por padrao.

## Verificacao do piloto

- Entrar como motorista no celular, criar uma viagem com clientes e veiculo ativos e usar **Fotografar DANFE** ou **Selecionar imagem**. O leitor busca barras, QR Code com chave embutida e, se necessario, os numeros impressos.
- Fotografar de perto, com o codigo completo ou a linha dos 44 numeros. Se o DANFE estiver em PDF, tambem e possivel colar a chave diretamente. A foto e processada no navegador e nenhum link do QR Code e aberto.
- Conferir a chave: o piloto aceita NF-e modelo 55, nao NFC-e modelo 65.
- **Importar XML da NF-e** le o arquivo processado no navegador e sugere a rota, carga, peso e valor quando presentes. Somente os documentos dos participantes vao ao ERP para localizar cadastros ativos da empresa. O motorista confere os dados e completa frete, veiculo e saida.

## Busca da NF-e pela chave

1. Aplique a migracao `20261216103418_nfe_dfe_lookup_limits.sql` antes de habilitar a consulta. Em `NFE_DFE_LOOKUP_COMPANY_ID`, informe somente o ID da transportadora piloto que tem certificado A1 ativo e acesso ao XML.
2. `NFE_DFE_LOOKUP_ENV=homologation` consulta NF-e de teste. `production-readonly` consulta NF-e reais pelo servico de distribuicao em modo de leitura. Ausente ou com qualquer outro valor, a busca fica desabilitada. Nenhuma opcao habilita emissao de CT-e em producao.
3. No portal, digite ou leia a chave e pressione **Buscar NF-e**. O ERP pede uma chave por vez; se a SEFAZ devolver um XML autorizado da chave e do ambiente esperados, preenche os mesmos campos do importador. Frete, veiculo e saida continuam para conferencia.
4. A SEFAZ so disponibiliza o XML a empresas autorizadas e aplica prazo de ate 90 dias. Resumo, nota indisponivel ou falha na consulta nao geram preenchimento. **Importar XML da NF-e** continua disponivel. O ERP faz no maximo 15 consultas por hora por CNPJ e ambiente e pausa por uma hora se receber a rejeicao 656.

Referencia: [Nota Tecnica 2014.002, versao 1.40](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=uWO2d/gTuWg=).
- Selecionar a origem pelo nome na lista de municipios de MG. O codigo IBGE vem da tabela oficial, sem consulta externa durante o preenchimento.
- Conferir origem/destino, peso, carga e frete. Se a foto trouxer a chave, isso nao implica importacao dos dados do XML da NF-e.
- Emitir e aguardar o retorno da homologacao. Em retorno inconclusivo, consultar a chave. Somente quando a SEFAZ confirmar que nao encontrou o documento o mesmo XML pode ser retransmitido.
- Baixar DACTE e XML na mesma tela autorizada. Confirmar recebimento dos dois anexos exclusivamente na caixa interna. Falha de e-mail nao impede o download nem a emissao; um envio incerto deve ser conferido na caixa antes de qualquer nova tentativa.
