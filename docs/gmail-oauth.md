# Envio fiscal pelo Gmail OAuth

O provedor Gmail usa a API oficial com escopo exclusivo de envio (`https://www.googleapis.com/auth/gmail.send`). O ERP nao recebe permissao para consultar a caixa de entrada. As credenciais ficam no servidor, e so podem ser usadas pela empresa e pelo remetente configurados.

1. No [Google Cloud](https://console.cloud.google.com/), habilite a **Gmail API**. Configure a tela de consentimento como **Interna** se o projeto pertencer ao Google Workspace da empresa. Use um app de producao para evitar tokens temporarios de apps externos em modo de teste.
2. Crie um cliente OAuth do tipo **Aplicativo da Web**. Para autorizar pelo [OAuth Playground](https://developers.google.com/oauthplayground/), cadastre `https://developers.google.com/oauthplayground` em **URIs de redirecionamento autorizados**.
3. No Playground, use **Use your own OAuth credentials**, selecione acesso **Offline** e autorize apenas o escopo `https://www.googleapis.com/auth/gmail.send`, entrando com a conta que vai enviar. Troque o codigo pelo token e guarde o **Refresh token**. Nao use as credenciais padrao do Playground: nesse caso os tokens de atualizacao sao revogados apos 24 horas.
4. No ambiente do ERP, configure `GMAIL_COMPANY_ID` com o UUID da empresa autorizada, `GMAIL_SENDER` com a conta autorizada, e `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_REFRESH_TOKEN` com as credenciais do Google. Nunca cole segredos no chat, em comandos ou no Git.
5. Depois de testar, configure as variaveis na Vercel e faca um redeploy. Na empresa autorizada, acesse **Configuracoes > E-mails**, selecione **Gmail (OAuth)** e salve exatamente o mesmo remetente. O Resend e o SendGrid continuam disponiveis. A troca no ERP passa a valer para os proximos envios reais. Os e-mails de acompanhamento sao enviados em copia oculta com Gmail.

Em **Configuracoes > E-mails**, o campo **Assunto dos e-mails fiscais** define o assunto usado nos proximos envios da empresa, para qualquer provedor. Deixe em branco para manter o assunto padrao de cada envio.

## Teste sem clientes

Com as credenciais da conta `financeiro1@mundolivre.com.br` no arquivo local ignorado pelo Git `.env.local` (ou ja no ambiente do processo), execute:

```bash
node --env-file-if-exists=.env.local --experimental-strip-types scripts/test-gmail-fiscal.mjs --send
```

O comando gera somente dois PDFs ficticios, envia uma mensagem apenas para essa conta e nao consulta o banco nem dispara o fluxo fiscal. O ID retornado confirma que o Gmail aceitou o envio. Confira o recebimento e os dois anexos na caixa do financeiro. Se a resposta do Gmail for incerta, confira a caixa e a pasta Enviados antes de repetir.
