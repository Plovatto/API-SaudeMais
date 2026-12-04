<div align="center">
  <a href="https://saudemais-api.plovatto.dev/docs/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="./.github/assets/hero-still-pt.webp">
      <img alt="Saúde+ API: API de agendamento para pacientes, médicos e administradores. Cada horário reservado uma vez só, mesmo ao mesmo tempo. Uma animação mostra Ana e Bruno pedindo o mesmo horário de cardiologia das 9h30 no mesmo milissegundo: o log da API responde 201 para Ana e 409 SLOT_TAKEN para Bruno, e a tabela de agendamentos, protegida por uma exclusion constraint, guarda só o agendamento de Ana. Abaixo, as tags Node.js 22, Express 5, PostgreSQL 18, Drizzle, Zod e Docker" src="./.github/assets/hero-pt.webp" width="100%">
    </picture>
  </a>

  <br>
  <br>

<a href="https://saudemais-api.plovatto.dev/docs/"><img alt="Docs da API" src="./.github/assets/btn-docs-pt.webp" height="48"></a>
&nbsp;
<a href="https://saudemais.plovatto.dev/"><img alt="Abrir o Saúde+" src="./.github/assets/btn-app-pt.webp" height="48"></a>
&nbsp;
<a href="README.md"><img alt="English version" src="./.github/assets/btn-lang-pt.webp" height="48"></a>

  <br>
  <br>

<a href="https://github.com/Plovatto/API-SaudeMais/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Plovatto/API-SaudeMais/ci.yml?branch=main&style=flat-square&label=CI"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/Plovatto/API-SaudeMais"><img alt="OpenSSF Scorecard" src="https://img.shields.io/ossf-scorecard/github.com/Plovatto/API-SaudeMais?style=flat-square&label=OpenSSF%20Scorecard&color=brightgreen"></a>
<a href="https://saudemais-api.plovatto.dev/docs/openapi.json"><img alt="OpenAPI 3.1" src="https://img.shields.io/badge/OpenAPI-3.1-brightgreen?style=flat-square"></a>
<a href="LICENSE"><img alt="Licença MIT" src="https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square"></a>
</div>

<br>

<p align="center">A Saúde+ API é o servidor por trás do <a href="https://saudemais.plovatto.dev/">Saúde+</a>, um sistema de agendamento de consultas e exames com perfis de paciente, médico e administrador. Ela cuida de contas, agendas, agendamentos, resultados de exame vindos do laboratório, documentos assinados, notificações e relatórios. Este repositório é o servidor. O cliente web fica em <a href="https://github.com/Plovatto/SaudeMais">SaudeMais</a>.</p>

<p align="center"><img alt="" src="./.github/assets/profile-stripe.svg" width="100%" height="8"></p>

<details>
<summary><strong>Sumário</strong></summary>

- [Arquitetura](#arquitetura)
- [Como um agendamento funciona](#como-um-agendamento-funciona)
- [Funcionalidades](#funcionalidades)
- [A API em resumo](#a-api-em-resumo)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Qualidade](#qualidade)
- [Como executar](#como-executar)
- [Configuração](#configuração)
- [Tradução de conteúdo](#tradução-de-conteúdo)
- [Scripts](#scripts)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Deploy](#deploy)
- [Como contribuir](#como-contribuir)
- [Como relatar vulnerabilidades](#como-relatar-vulnerabilidades)
- [Changelog](#changelog)
- [Autora](#autora)
- [Licença](#licença)

</details>

## Arquitetura

<img alt="Como as peças se ligam. O app web em saudemais.plovatto.dev conversa com a API por HTTPS em /api com um token de sessão, e as integrações de laboratório e de assinatura usam chaves de API próprias. A API roda Express 5 em Docker atrás do Caddy, valida cada entrada com Zod e tem módulos como users, appointments, exam-bookings, exam-results, doctor-agenda, patient-chart, clinical-documents, notifications, admin-reports e assistant, além da tradução Bergamot num worker e da manutenção agendada. Ela se conecta ao PostgreSQL 18 no Neon com Drizzle, a um bucket S3 privado, ao SMTP, ao Web Push e ao Google Gemini, que é opcional" src="./.github/assets/arch-pt.webp" width="100%">

## Como um agendamento funciona

```mermaid
sequenceDiagram
    autonumber
    participant P as Paciente
    participant API as Saúde+ API
    participant DB as PostgreSQL
    participant D as Médico
    P->>API: GET /api/doctors/{id}/availability
    API->>DB: Lê agenda, horário da unidade, fechamentos e política
    API-->>P: Vagas livres (horário de São Paulo)
    P->>API: POST /api/appointments { doctorId, startsAt }
    API->>API: Confere sessão, perfil, limites da política e vaga
    API->>DB: INSERT do agendamento (exclusion constraint)
    alt A vaga ainda está livre
        DB-->>API: Gravado como pendente
        API-->>P: 201 Created
        API-->>D: Notificação
    else Outra pessoa chegou antes
        DB-->>API: Violação da constraint
        API-->>P: 409 SLOT_TAKEN
    end
    D->>API: POST /api/appointments/{id}/confirm
```

Depois, o médico confirma, conclui a consulta com pressão e peso ou registra a falta. A manutenção vence os pedidos não confirmados, envia lembretes e conclui consultas automaticamente.

## Funcionalidades

<table>
  <tr>
    <td width="50%" valign="top">
      <p><img alt="" src="./.github/assets/icons/booking.svg" width="40" height="40"><br><strong>Agendamento</strong><br>Vagas geradas pela agenda do médico, pelo horário da unidade, pelos fechamentos e por uma política editável, com reserva dupla barrada no banco.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/signature.svg" width="40" height="40"><br><strong>Documentos assinados</strong><br>Receitas, atestados e declarações assinados com Ed25519 por um provedor de assinatura, com verificação pública por código.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/notifications.svg" width="40" height="40"><br><strong>Notificações</strong><br>Avisos por perfil, e-mails de confirmação e lembrete e Web Push prioritário para o app instalado.</p>
    </td>
    <td width="50%" valign="top">
      <p><img alt="" src="./.github/assets/icons/results.svg" width="40" height="40"><br><strong>Integração com laboratório</strong><br>Resultados de exame recebidos do laboratório por chave de API, em versões imutáveis, com imagens num bucket privado.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/translate.svg" width="40" height="40"><br><strong>Tradução própria</strong><br>Respostas em português e inglês, além de um motor de tradução médica que roda no servidor, sem serviço externo.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/assistant.svg" width="40" height="40"><br><strong>Assistente</strong><br>Um assistente opcional com o Google Gemini, que ajuda cada perfil e prepara ações para a pessoa confirmar.</p>
    </td>
  </tr>
</table>

<details>
<summary>Ver todas as funcionalidades</summary>

<br>

- Cadastro só depois da confirmação do e-mail por link, sem revelar quais e-mails já têm conta; os pedidos não confirmados vencem em 24 horas e são apagados
- Login com token opaco guardado como hash, sessões revogáveis e redefinição de senha por e-mail
- Perfis de paciente, médico e administrador, concedidos só pelo administrador
- Vagas geradas pela agenda do médico, pelo horário da unidade e pela política, no fuso de São Paulo
- Reserva dupla impedida no próprio banco por exclusion constraints, mesmo com pedidos simultâneos
- Exames com capacidade por vaga e código público para apresentar na unidade
- Reagendamento e cancelamento conforme a política, com cancelamento tardio dentro da janela
- Política de agendamento editável pelo administrador: janelas, reagendamentos, horizonte, antecedência e limites de agendamentos ativos por paciente; os limites de segurança, como login e redefinição de senha, ficam fixos no código
- Confirmação, conclusão com pressão e peso e registro de falta pelo médico
- Prontuário com alergias, problemas com CID-10, medicamentos e registros de consulta
- Resultados de exame recebidos de um laboratório por chave de API, em versões imutáveis, com um simulador que publica os resultados a cada 2h30
- Notificações por perfil, relatórios do administrador em PDF ou planilha e log de auditoria
- Consentimentos registrados, exportação dos próprios dados e exclusão da conta
- Manutenção automática que deixa o banco do Neon desligar quando não há uso
- Documentação interativa (Swagger UI) gerada a partir dos schemas Zod

</details>

## A API em resumo

Cada rota é descrita com Zod, e a documentação é gerada a partir desses schemas. A documentação no ar fica em [saudemais-api.plovatto.dev/docs](https://saudemais-api.plovatto.dev/docs/), e o contrato em [`/docs/openapi.json`](https://saudemais-api.plovatto.dev/docs/openapi.json).

<img alt="Documentada a partir do código: a página Swagger UI da Saúde+ API com os grupos Accounts e Profile, ao lado da rota POST /api/users/login aberta, com a descrição, os limites, o cabeçalho Accept-Language e o exemplo de corpo. 163 operações em 12 grupos, em português e inglês" src="./.github/assets/docs-pt.webp" width="100%">

| Grupo          | Operações | O que cobre                                                                             |
| :------------- | --------: | :-------------------------------------------------------------------------------------- |
| Administration |        47 | Usuários, perfis, dados de médico, catálogo, horários, política, relatórios e auditoria |
| Doctor         |        41 | Agenda, rotina, prontuário, registros de consulta, documentos e indicadores             |
| Patient        |        17 | Início, agendamentos, plano de cuidado e resultados de exame                            |
| Profile        |        12 | Dados da conta, senha, sessões, consentimentos, exportação e exclusão                   |
| Scheduling     |        11 | Médicos, vagas livres, pedidos de consulta e agendamento de exames                      |
| Notifications  |         9 | Avisos por perfil e inscrições de Web Push                                              |
| Assistant      |         7 | Conversas, modos e ações preparadas                                                     |
| Accounts       |         6 | Cadastro, confirmação de e-mail, login, logout e redefinição de senha                   |
| Integrations   |         5 | Rotas do laboratório e do provedor de assinatura, autenticadas por `X-Api-Key`          |
| Attendance     |         4 | Confirmação de presença pelo e-mail de lembrete                                         |
| Catalog        |         3 | Especialidades, unidades e tipos de exame ativos                                        |
| Documents      |         1 | Verificação pública de documentos assinados                                             |

Teste pelo terminal:

```bash
curl https://saudemais-api.plovatto.dev/health

curl -X POST https://saudemais-api.plovatto.dev/api/users/login \
  -H "Content-Type: application/json" -H "Accept-Language: pt" \
  -d '{"email":"paciente@saudemais.test","password":"paciente-demo-123"}'
```

Todo erro tem o mesmo formato, com um `code` estável (como `SLOT_TAKEN`) e uma mensagem no idioma pedido em `Accept-Language`.

## Segurança e privacidade

<img alt="Feita para dados de saúde. Contas: senhas com scrypt (N = 2^15), token opaco guardado só como hash, sessões revogáveis de 12 horas ou 7 dias e cadastro sem revelar e-mails existentes. Dados: reserva dupla barrada no banco, resultados em versões imutáveis, receitas e atestados assinados com Ed25519 e log de auditoria das ações do admin. Borda: Helmet, CORS só para o app, Zod em cada requisição, limites por rota, IP e e-mail e erros com código estável em português e inglês. Privacidade: consentimentos registrados, exportação dos próprios dados, exclusão da conta e cadastros não confirmados apagados em 24 horas. Integrações: chaves com escopo mostradas uma vez, bucket privado de imagens, URLs de leitura de 5 minutos e envio direto em 10 minutos. Operação: imagem Docker sem root, HTTPS automático com o Caddy, SSH só por chave com ufw e fail2ban e volta automática se o healthcheck falhar" src="./.github/assets/security-pt.webp" width="100%">

<details>
<summary>Onde cada proteção está no código</summary>

| Proteção                                 | Código                                                                                                                             |
| :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| Hash de senha com scrypt                 | [`user.password.ts`](src/modules/users/user.password.ts)                                                                           |
| Sessões, perfis, chaves de API e limites | [`src/middleware`](src/middleware)                                                                                                 |
| Constraints contra reserva dupla         | [`drizzle/0012_bookings_no_overlap.sql`](drizzle/0012_bookings_no_overlap.sql)                                                     |
| Constraint contra agenda sobreposta      | [`drizzle/0009_doctor_schedule_no_overlap.sql`](drizzle/0009_doctor_schedule_no_overlap.sql)                                       |
| Assinatura e verificação de documentos   | [`src/modules/document-signing`](src/modules/document-signing), [`src/modules/clinical-documents`](src/modules/clinical-documents) |
| Integração com o laboratório             | [`src/modules/lab-integration`](src/modules/lab-integration)                                                                       |
| Consentimentos, exportação e exclusão    | [`src/modules/privacy`](src/modules/privacy)                                                                                       |
| Log de auditoria                         | [`src/modules/admin-audit`](src/modules/admin-audit)                                                                               |
| Proteção do servidor                     | [`deploy/setup.sh`](deploy/setup.sh), [`deploy/system`](deploy/system)                                                             |

</details>

## Qualidade

<img alt="Verificada a cada push, em Node 22, 24 e 26, contra o app Express real: lint com ESLint, tipos com tsc, 1.674 testes em PGlite, 151 testes em PostgreSQL 18 com corridas e uma imagem Docker que sobe e responde. Depois, npm audit nas dependências de produção, análise do CodeQL, OpenSSF Scorecard semanal e a imagem ARM publicada no GHCR" src="./.github/assets/quality-pt.webp" width="100%">

<details>
<summary>Como cada verificação funciona</summary>

- [`ci.yml`](.github/workflows/ci.yml) roda o lint, a checagem de tipos, os testes, o build e o `npm audit` em Node 22, 24 e 26.
- Os testes em `test/` usam [Vitest](https://vitest.dev/) e [Supertest](https://github.com/ladjs/supertest) contra o app Express real, com um PostgreSQL em memória ([PGlite](https://pglite.dev/)), relógio fixo e e-mail em memória. Os testes por propriedades usam [fast-check](https://fast-check.dev/).
- A suíte em `test-pg/` (`npm run test:pg`) roda em PostgreSQL 18 real e cobre exclusion constraints, pedidos simultâneos e travas. Ela apaga o banco apontado por `TEST_DATABASE_URL` (padrão `postgres://postgres:postgres@localhost:5432/saudemais_test`), então use um banco descartável.
- O job do Docker gera a imagem, roda contra o PostgreSQL e para com segurança. Depois que o CI passa na `main`, o job `publish` envia a imagem ARM para `ghcr.io/plovatto/api-saudemais`.
- O [CodeQL](https://github.com/Plovatto/API-SaudeMais/security/code-scanning) analisa o código, o [OpenSSF Scorecard](https://scorecard.dev/viewer/?uri=github.com/Plovatto/API-SaudeMais) roda toda semana e o Dependabot agrupa as atualizações de dependências.

</details>

## Como executar

Requer [Node.js](https://nodejs.org/) 22.22.2+, 24.15+ ou 26+, npm e [PostgreSQL](https://www.postgresql.org/) 18+ com as extensões `citext`, `btree_gist` e `unaccent`, ou [Docker](https://www.docker.com/).

1. Clone o repositório e instale as dependências:

   ```bash
   git clone https://github.com/Plovatto/API-SaudeMais.git
   cd API-SaudeMais
   npm install
   ```

2. Copie o arquivo de ambiente e suba um banco local, se ainda não tiver um:

   ```bash
   cp .env.example .env
   docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=saudemais postgres:18-alpine
   ```

3. Inicie o servidor. As migrations rodam ao iniciar, e a API fica em <http://localhost:3001>, com a documentação em <http://localhost:3001/docs>:

   ```bash
   npm run dev
   ```

4. Se quiser, crie dados de exemplo (especialidades, unidades, exames, médicos e pacientes):

   ```bash
   npm run db:seed
   ```

> [!NOTE]
> O seed cria só o que falta, inclusive as contas de exemplo `paciente@saudemais.test` (senha `paciente-demo-123`) e `medico@saudemais.test` (senha `medico-demo-123`), e uma clínica de demonstração montada pelos próprios serviços da API. Ele recusa `NODE_ENV=production` sem `SEED_ALLOW_PRODUCTION=1` e, fora de produção, recusa um banco remoto sem `SEED_ALLOW_REMOTE=1`, para não gravar as contas de senha pública num banco da nuvem por engano.

<details>
<summary>O que o seed cria</summary>

Junto com a paciente de exemplo, o seed monta uma clínica de demonstração pelos mesmos serviços da API: médicos com duas especialidades e RQE, pacientes com alergias (graves, relatadas e ainda não confirmadas, negadas ou não informadas), problemas com CID-10 (hipóteses, confirmados e resolvidos), medicamentos em uso e suspensos, a agenda do dia do médico de exemplo com paciente que chegou, atendimento em andamento, consulta concluída e atendimento passado sem registro, evoluções clínicas e documentos de cada tipo de receita e atestado. Os documentos ficam com a assinatura pendente para o simulador; para já sair com parte deles assinada, rode o seed com `SIGN_CA_PRIVATE_KEY` no terminal (a mesma AC de `SIGNATURE_CA_PUBLIC_KEYS`). São contas comuns: nunca são restauradas e seguem as mesmas regras de qualquer conta.

</details>

## Configuração

As variáveis são lidas do arquivo `.env`, que não deve ser versionado, e validadas com Zod. Use o [`.env.example`](.env.example) como referência.

| Variável                                                                            | Descrição                                                                   |
| :---------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                      | URL de conexão com o PostgreSQL                                             |
| `CORS_ORIGIN`                                                                       | Origem do cliente web, a única liberada no CORS                             |
| `APP_PUBLIC_URL`                                                                    | Endereço do cliente web, usado nos links dos e-mails                        |
| `PORT`, `NODE_ENV`, `LOG_LEVEL`                                                     | Porta (`3001`), ambiente e nível de log do Pino                             |
| `TRUST_PROXY_HOPS`                                                                  | Quantidade de proxies reversos na frente da API                             |
| `SESSION_TTL_HOURS`, `SESSION_REMEMBER_DAYS`                                        | Duração da sessão sem e com "Lembrar de mim" (12 horas e 7 dias)            |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`                                                     | Criam o primeiro administrador ao iniciar (senha com 12 ou mais caracteres) |
| `MAIL_DRIVER`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`                                | `console` escreve os e-mails no log; em produção, use `smtp`                |
| `LAB_API_URL`, `LAB_API_KEY`                                                        | Usadas só pelo simulador do laboratório                                     |
| `SIGNATURE_CA_PUBLIC_KEYS`                                                          | Chaves públicas Ed25519 da AC de demonstração                               |
| `SIGN_API_URL`, `SIGN_API_KEY`                                                      | Usadas só pelo simulador do provedor de assinatura                          |
| `TRANSLATION_PROVIDER`, `TRANSLATION_MODELS_DIR`, `TRANSLATION_IDLE_UNLOAD_MINUTES` | Configurações do motor de tradução                                          |
| `ASSISTANT_ENABLED`, `GEMINI_API_KEY`                                               | Ligam o assistente (desligado por padrão)                                   |
| `OBJECT_STORAGE_*`                                                                  | Bucket privado compatível com S3 para as imagens dos exames                 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                            | Notificações Web Push, definidas juntas                                     |

<details>
<summary>E-mail</summary>

`MAIL_DRIVER=console` escreve os e-mails no log; em produção, use `smtp` com `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM`. A porta 465 usa TLS implícito; as demais exigem STARTTLS (TLS 1.2 ou superior) e a conexão falha se o servidor não oferecer. O driver `console` só registra destinatário e corpo com `NODE_ENV=development`. O job de manutenção usa o mesmo driver configurado. `SMTP_HOST` e `SMTP_PORT` têm padrão `smtp.gmail.com` e `465`.

</details>

<details>
<summary>Simuladores de laboratório e de assinatura</summary>

`LAB_API_URL` e `LAB_API_KEY` são usadas só pelo simulador do laboratório. A chave é criada em Configurações → Integrações, na área do administrador, e aparece uma única vez.

`SIGNATURE_CA_PUBLIC_KEYS` fixa na API as chaves públicas Ed25519 (base64, separadas por vírgula, até 5 para trocar a AC sem invalidar assinaturas antigas) da AC Demonstração Saúde+. Sem ela, receitas e atestados ficam com a assinatura pendente e a verificação responde que não dá para conferir. `SIGN_API_URL`, `SIGN_API_KEY` (chave de escopo assinatura, `ssig_`, criada em Configurações → Integrações) e `SIGN_CA_PRIVATE_KEY` são usadas só pelo simulador do provedor de assinatura. Gere um par de demonstração com `npm run sign:simulate -- --new-ca`: a chave privada fica só no ambiente do simulador (no terminal ou nas variáveis do job, nunca no `.env` da API) e nunca vai para o repositório.

</details>

<details>
<summary>Assistente, push e armazenamento de imagens</summary>

- **Assistente.** `ASSISTANT_ENABLED` (padrão `false`) liga o Assistente Saúde+; desligado, as rotas do assistente respondem `ASSISTANT_DISABLED` e o estado informa `enabled: false`. Ligado, exige `GEMINI_API_KEY` (chave da API Gemini do Google AI Studio), usada com o modelo `gemini-3.5-flash-lite` e, se ele falhar, `gemini-3.1-flash-lite`.
- **Web Push.** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT` (`mailto:` ou `https:`) ligam as notificações push da PWA e vêm juntas; falta uma, a API não sobe. Gere o par com `npx web-push generate-vapid-keys`. Sem elas, `GET /api/notifications/push/config` responde `publicKey: null` e nenhum push é enviado. Os avisos continuam chegando pelo app e por e-mail.
- **Armazenamento de imagens.** `OBJECT_STORAGE_*` ligam o armazenamento das imagens dos exames de imagem num bucket privado compatível com S3 (Cloudflare R2, AWS S3, Oracle Object Storage). `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY_ID` e `OBJECT_STORAGE_SECRET_ACCESS_KEY` vêm juntos; `OBJECT_STORAGE_ENDPOINT` é o endereço S3 do provedor (deixe vazio na AWS) e `OBJECT_STORAGE_REGION` vale `auto` por padrão (no R2) ou o nome da região (na AWS). Use uma chave com acesso só a esse bucket. Sem elas, os resultados saem só com o laudo, e o simulador do laboratório publica sem imagem. A API entrega as imagens por URLs de leitura que valem 5 minutos, e o laboratório envia o arquivo direto ao bucket por uma URL de envio de 10 minutos.

</details>

<details>
<summary>Restauração da conta de administrador de exemplo</summary>

`EXAMPLE_ACCOUNT_RESET` (padrão `false`; use `true` só num ambiente de exemplo, sem dados reais, porque cria pelo seed e mantém uma conta de administrador com senha pública) restaura uma vez por dia a conta de exemplo `admin@saudemais.com`: nome, e-mail, telefone, data de nascimento, senha, perfis (paciente, médico e administrador), dados de médico e preferências de e-mail voltam ao original, a conta é reativada e a unidade e a especialidade do perfil médico voltam a ficar ativas. Os agendamentos feitos pelos visitantes e o que eles alteram em outras contas ou nas configurações não são desfeitos. Por isso, essa conta não dá nem tira os perfis de médico e de administrador, não cadastra usuários, não reativa nem desativa médicos e administradores, não altera perfis médicos, não altera os próprios dados nem a senha, não encerra as próprias sessões, não se exclui, não reduz os dias de retenção de auditoria e de notificações, não renomeia nem desativa a unidade e a especialidade do próprio perfil médico e não cria nem revoga integrações de laboratório. A conta nunca recebe e-mails.

</details>

## Tradução de conteúdo

A API tem um motor de tradução próprio em `src/translation/`, que roda no servidor e sem serviço externo. Ele é usado pela sugestão de tradução das rotas administrativas, pela tradução de textos livres e pelo preenchimento das traduções automáticas.

<details>
<summary>Como o motor de tradução funciona</summary>

- **Provedor** (`TRANSLATION_PROVIDER`): `auto` (padrão) usa o Bergamot quando todos os modelos fixados no manifesto estão em `TRANSLATION_MODELS_DIR` com o tamanho esperado e, se faltar algum, desliga a tradução; `bergamot` força o [Bergamot](https://browser.mt/) (WebAssembly, `@mkljczk/bergamot-translator`, modelos do Firefox Translations, num `worker_thread` separado); `none` devolve sempre o texto original (padrão dos testes). O SHA-256 de cada arquivo é conferido ao carregar o modelo; se não bater, o texto fica no original.
- **Pares:** pt→en e en→pt, os dois idiomas do sistema. Cada direção é carregada no primeiro uso e liberada depois de `TRANSLATION_IDLE_UNLOAD_MINUTES` minutos sem uso (padrão 15); sem nenhuma em uso, o worker é encerrado e a memória volta ao sistema. Textos longos vão em lotes de frases (até 400 caracteres por chamada) e textos acima de 5.000 caracteres não são traduzidos. Erros e demoras (10 s por chamada, com o worker reiniciado depois, e 15 s no total por pedido) vão para o log e o texto inteiro fica no idioma original, nunca meio traduzido.
- **Memória:** a imagem Docker já traz os modelos e, com `auto`, traduz desde o primeiro deploy. A detecção de idioma, o worker e o primeiro modelo somam cerca de 420 MB ao processo; a segunda direção soma de 140 a 210 MB (medido com `npm run translation:evaluate`). Reserve pelo menos 1,5 GB para o serviço ou use `TRANSLATION_PROVIDER=none`.
- **Pipeline:** detecta o idioma por frase (votação entre o idioma do autor, [eld](https://github.com/nitotm/efficient-language-detector-js), fastText `lid.176.ftz`, listas de palavras de saúde e pares de palavras comuns em `src/translation/lexicon/`); normaliza abreviações e acentos; protege só o que não muda entre idiomas (medidas com unidade, datas e horários, códigos, e-mails, URLs, nomes e marcas de remédio); traduz e só então usa o glossário como correção (a lista médica curada de `src/translation/glossary/` mais os termos gerados pelo próprio sistema, como nomes de analitos e nomes revisados do catálogo). O glossário é interno, ninguém o vê nem edita, e é refeito ao subir o servidor e quando o catálogo muda. O motor remove frases repetidas e guarda o resultado num cache em memória.

Os modelos (cerca de 37 MB por direção, 74 MB no total) não ficam no repositório. Para baixá-los e conferir o SHA-256 de cada arquivo contra `src/translation/bergamot/translation-models.manifest.json`:

```bash
npm run translation:models
npm run translation:evaluate
```

O primeiro comando grava em `TRANSLATION_MODELS_DIR` (padrão `translation-models/`, ignorada pelo git); o segundo mede a detecção e a tradução (chrF contra referências e termos obrigatórios) nos corpora de `test/translation-corpus/` (o de desenvolvimento e o `heldout.json`, escrito à parte e nunca usado para ajustar regras) e sai com erro se o pipeline ficar abaixo do motor puro em alguma direção ou faltar algum termo. A imagem Docker baixa os modelos no estágio `models` (use `--build-arg TRANSLATION_MODELS=false` para uma imagem sem eles, que com `auto` fica sem tradução).

</details>

## Scripts

| Comando                                 | Descrição                                                                                          |
| :-------------------------------------- | :------------------------------------------------------------------------------------------------- |
| `npm run dev`                           | Inicia o servidor em modo de desenvolvimento                                                       |
| `npm run build`                         | Compila o TypeScript para a pasta `dist`                                                           |
| `npm start`                             | Executa a versão compilada da API                                                                  |
| `npm run typecheck`                     | Executa a checagem de tipos sem gerar arquivos                                                     |
| `npm run lint`                          | Executa a análise do código com ESLint                                                             |
| `npm run lint:fix`                      | Corrige problemas de lint automaticamente                                                          |
| `npm test`                              | Executa a suíte de testes em PGlite                                                                |
| `npm run test:watch`                    | Executa os testes em modo de observação                                                            |
| `npm run test:coverage`                 | Executa os testes com relatório de cobertura                                                       |
| `npm run test:pg`                       | Executa a suíte em PostgreSQL real                                                                 |
| `npm run db:generate`                   | Gera uma migration a partir do schema                                                              |
| `npm run db:seed`                       | Cria o catálogo e as contas de exemplo que faltam                                                  |
| `npm run jobs:run maintenance`          | Executa a manutenção uma vez (usa `dist`)                                                          |
| `npm run jobs:run source-locales`       | Preenche o idioma dos textos livres antigos (usa `dist`)                                           |
| `npm run jobs:run machine-translations` | Gera as traduções automáticas que faltam no catálogo e nos avisos (usa `dist`)                     |
| `npm run lab:simulate`                  | Publica resultados simulados do laboratório (usa `dist`)                                           |
| `npm run sign:simulate`                 | Assina os documentos pendentes como provedor simulado (usa `dist`; `-- --new-ca` gera o par da AC) |
| `npm run translation:models`            | Baixa e confere os modelos de tradução                                                             |
| `npm run translation:evaluate`          | Mede detecção e tradução no corpus (precisa dos modelos)                                           |

## Estrutura do projeto

<details>
<summary>Ver a árvore de pastas</summary>

```text
src/
├── app.ts             # Monta o Express app (usado em produção e nos testes)
├── config/            # Variáveis de ambiente e logger
├── database/          # Pool do pg, migrations, seed e schema do Drizzle
├── docs/              # Registro OpenAPI e schemas comuns
├── jobs/              # Manutenção e agendador interno
├── lab-simulator/     # Lógica do simulador do laboratório
├── sign-simulator/    # Lógica do simulador do provedor de assinatura
├── lib/               # Erros, relógio, vagas, fuso, paginação e cache
├── mail/              # Interface Mailer, drivers console e SMTP
├── middleware/        # Sessão, perfil, chave de API, limites e tratamento de erros
├── modules/           # Um módulo por domínio (users, appointments, exam-bookings, admin-users e outros)
├── routes/            # /health e /docs
├── scripts/           # Entrada dos simuladores
├── translation/       # Detecção de idioma, glossário médico e motor de tradução
└── server.ts          # Ponto de entrada: migrations, contas iniciais e servidor

deploy/                # Preparação da VM, Docker Compose, Caddy e publicação
drizzle/               # Migrations SQL versionadas
scripts/               # Download dos modelos de tradução e avaliação
test/                  # Testes em PGlite
test-pg/               # Testes em PostgreSQL real
```

</details>

## Deploy

A API roda em Docker numa VM Ubuntu 24.04 (ARM), atrás do [Caddy](https://caddyserver.com/) com HTTPS automático, com o banco no [Neon](https://neon.tech/) (PostgreSQL 18, conexão direta). A API publicada fica em `saudemais-api.plovatto.dev`.

<details>
<summary>Imagem e variáveis obrigatórias</summary>

O `Dockerfile` tem três estágios (build, modelos de tradução e runtime) e usuário sem privilégios. A imagem já define `NODE_ENV=production` e escuta na porta `8080`. Em produção, `TRUST_PROXY_HOPS`, `CORS_ORIGIN` (só a origem do front, ex.: `https://saudemais.plovatto.dev`), `APP_PUBLIC_URL`, `DATABASE_URL` e `MAIL_DRIVER=smtp` com `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` são obrigatórias.

A manutenção (pedidos expirados, conclusões automáticas, lembretes e limpeza, inclusive dos pedidos de cadastro vencidos) roda dentro da própria API. Para rodá-la como job, defina `MAINTENANCE_SCHEDULER=false` e use `sudo saudemais job maintenance`.

</details>

<details>
<summary>Publicação</summary>

Depois que o CI passa na `main`, o job `publish` envia a imagem ARM para `ghcr.io/plovatto/api-saudemais`. A VM procura uma imagem nova a cada poucos minutos e a publica; se o healthcheck falhar, volta para a anterior. As migrations rodam antes do healthcheck e não são desfeitas, então cada uma precisa continuar compatível com a versão anterior. Nenhuma porta é aberta para o GitHub e nenhum segredo fica nele. O pacote precisa estar público no GHCR.

</details>

<details>
<summary>Preparar uma VM</summary>

Libere no firewall do provedor a porta 22 só para o seu IP e as portas 80 e 443 para todos. Com acesso por chave SSH:

```bash
git clone https://github.com/Plovatto/API-SaudeMais.git
sudo bash API-SaudeMais/deploy/setup.sh
```

O script atualiza o sistema, liga as atualizações automáticas (com reinício às 07:00 UTC quando necessário), restringe o SSH a chaves e ao seu usuário, configura `ufw`, `fail2ban`, 2 GB de swap e histórico de uso (`sar -r`), instala o Docker e o comando `saudemais`. Pode ser rodado de novo. Depois do primeiro `setup.sh`, mudanças no comando `saudemais`, no `compose.yaml`, no `Caddyfile` e nas unidades do `systemd` chegam sozinhas: a imagem leva esses arquivos e o `update` automático os copia (só se o script novo passar em `bash -n`) antes de subir a imagem. Só mudanças em `deploy/system/` (SSH, `fail2ban`, `sysctl`, `apt`), nas variáveis de ambiente de exemplo ou unidades `systemd` novas pedem `git pull` e `sudo bash deploy/setup.sh`.

Na Oracle Cloud, as imagens Ubuntu já trazem regras de `iptables`; revise o passo do `ufw` antes de rodar o script.

</details>

<details>
<summary>Configuração e operação</summary>

Os segredos ficam só na VM, em `/etc/saudemais/`, legíveis apenas pelo root. Os valores são lidos literalmente, sem aspas:

| Arquivo    | Conteúdo                                                                      |
| :--------- | :---------------------------------------------------------------------------- |
| `site.env` | `API_DOMAIN`, o domínio que o Caddy atende (o DNS precisa apontar para a VM)  |
| `api.env`  | Variáveis da API; `NODE_ENV`, `PORT` e `TRUST_PROXY_HOPS` já vêm do Compose   |
| `jobs.env` | Variáveis dos simuladores; sem a chave correspondente, o simulador é ignorado |

Com um proxy na frente do Caddy (como o do Cloudflare), `TRUST_PROXY_HOPS` e os proxies confiáveis do Caddy precisam ser revistos. As atualizações começam pausadas. Depois de preencher os arquivos:

```bash
sudo saudemais resume
sudo saudemais job source-locales
```

| Comando                         | Descrição                                                                      |
| :------------------------------ | :----------------------------------------------------------------------------- |
| `sudo saudemais status`         | Containers, memória, swap, disco e imagem em uso                               |
| `sudo saudemais logs api`       | Acompanha os logs                                                              |
| `sudo saudemais up`             | Aplica mudanças de configuração                                                |
| `sudo saudemais rollback`       | Volta para a imagem anterior e pausa as atualizações                           |
| `sudo saudemais resume`         | Retoma as atualizações, ignorando a imagem desfeita pelo rollback              |
| `sudo saudemais deploy <image>` | Publica uma imagem específica e pausa as atualizações                          |
| `sudo saudemais job <nome>`     | Roda `source-locales`, `machine-translations`, `result-images` ou um simulador |

O job `machine-translations` sobe um segundo processo com os modelos de tradução; rode-o fora do horário de uso. O simulador do laboratório roda a cada 2h30 (publica cada resultado de 1 a 4 horas depois do exame) e o de assinatura, de hora em hora. O job `result-images` gera e anexa imagens de demonstração aos resultados de exames de imagem já publicados que não têm imagem (precisa do armazenamento configurado); como as versões do resultado são imutáveis, as imagens ficam em `exam_result_images`, e rodar de novo não repete o que já foi anexado.

</details>

## Como contribuir

Issues e pull requests são bem-vindos. Leia o [guia de contribuição](CONTRIBUTING.md) para conhecer as convenções de branch, commit, testes e pull request, e siga o [código de conduta](CODE_OF_CONDUCT.md).

## Como relatar vulnerabilidades

Não abra issues públicas para vulnerabilidades. Relate de forma privada, como descrito na [política de segurança](SECURITY.md).

## Changelog

As mudanças relevantes ficam no [changelog](CHANGELOG.md), e cada versão é publicada na [página de releases](https://github.com/Plovatto/API-SaudeMais/releases).

## Autora

**Pandora Becker Lovatto** · [@Plovatto](https://github.com/Plovatto) · [plovatto.dev](https://plovatto.dev/)

## Licença

Distribuído sob a [Licença MIT](LICENSE).

<br>

<p align="center"><img alt="" src="./.github/assets/profile-stripe.svg" width="100%" height="8"></p>

<p align="center"><a href="#readme"><img alt="Voltar ao topo" src="./.github/assets/logo-mark.svg" width="44"></a></p>
