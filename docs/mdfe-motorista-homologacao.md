# MDF-e no portal do motorista

## Habilitar a homologacao

1. Aplicar a migracao `20261217154149_mdfe_santos_felipe_homologacao.sql` e publicar o codigo. A tabela aceita apenas o ID da Santos & Felipe e o ambiente `homologacao`; motoristas nao acessam a tabela diretamente.
2. Definir `MDFE_MG_HOMOLOGATION=true` no servidor para abrir a secao do piloto. Os servicos da SVRS e o `tpAmb=2` sao fixos no codigo. Nao ha configuracao que permita transmitir MDF-e em producao.
3. Usar o A1 ativo da transportadora e um CT-e normal rodoviario ja autorizado em homologacao, iniciado em MG. A serie 801 fica reservada para este piloto; nao a use em outro emissor de homologacao do mesmo CNPJ.

## Testar pelo celular

- Na viagem, abra **MDF-e > Dados do manifesto**. O ERP recupera do XML autorizado o emitente, o RNTRC, os municipios, o tomador, o frete, o valor e o peso da carga. Confirme os CEPs efetivos de carga e descarga. Placa, tara, capacidade e CPF do condutor vem dos cadastros.
- Informe rodado, carroceria, tipo de carga, NCM, CIOT e seu responsavel, seguro da transportadora e pagamento. O piloto suporta frota propria, ate um reboque proprio, um CT-e, um ponto de descarga, carga nao perigosa e pagamento em parcela unica via Pix. Quando houver vale-pedagio, o piloto trata o tomador do CT-e como pagador.
- Toque em **Emitir MDF-e em homologacao**. Em caso de resposta inconclusiva, use **Consultar MDF-e**. A retransmissao so reutiliza o XML assinado para a mesma chave. Uma rejeicao confirmada permite corrigir dados, mantendo a numeracao do manifesto.
- Depois da autorizacao, confira o protocolo e baixe o XML na viagem. Confirme o ultimo descarregamento e toque em **Encerrar MDF-e**. O protocolo e o XML de encerramento ficam na mesma tela quando confirmados pela SVRS. O piloto nao envia e-mail, nao altera o status operacional da viagem e nao emite DAMDFE.

Referencias: [servicos e schemas da SVRS](https://dfe-portal.svrs.rs.gov.br/MDFe/Documentos), [leiaute da recepcao sincrona](https://moc.sped.fazenda.pr.gov.br/MDFe/MDFeRecepcaoSinc.html) e [evento de encerramento](https://moc.sped.fazenda.pr.gov.br/MDFe/EventosEspecificos.html).
