# Saúde+ API

[![CI](https://github.com/Plovatto/API-SaudeMais/actions/workflows/ci.yml/badge.svg)](https://github.com/Plovatto/API-SaudeMais/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Plovatto/API-SaudeMais/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/Plovatto/API-SaudeMais/security/code-scanning)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Plovatto/API-SaudeMais/badge)](https://scorecard.dev/viewer/?uri=github.com/Plovatto/API-SaudeMais)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)

API do Saúde+, um sistema de agendamento de consultas e exames para pacientes, médicos e administradores, desenvolvida com Node.js, TypeScript, Express e PostgreSQL.

**Documentação interativa no ar:** https://saudemais-api.plovatto.dev/docs/ · **App:** https://saudemais.plovatto.dev/

## Funcionalidades

- Cadastro só depois da confirmação do e-mail por link, sem revelar quais e-mails já têm conta; os pedidos não confirmados vencem em 24 horas e são apagados
- Login com token opaco guardado como hash, sessões revogáveis e redefinição de senha por e-mail
- Perfis de paciente, médico e administrador, concedidos só pelo administrador
- Vagas geradas pela agenda do médico, pelo horário da unidade e pela política, no fuso de São Paulo
- Reserva dupla impedida no próprio banco por exclusion constraints, mesmo com pedidos simultâneos
- Exames com capacidade por vaga e código público para apresentar na unidade
- Reagendamento e cancelamento conforme a política, com cancelamento tardio dentro da janela
- Política de agendamento editável pelo administrador: janelas, reagendamentos, horizonte, antecedência e limites de agendamentos ativos por paciente (total, consultas e exames); os limites de segurança, como login e redefinição de senha, ficam fixos no código
- Confirmação, conclusão com pressão e peso e registro de falta pelo médico
- Resultados de exame recebidos de um laboratório por chave de API, em versões imutáveis, com um simulador que publica os resultados a cada 2h30
- Notificações por perfil e relatórios do administrador
- Manutenção automática que deixa o banco do Neon desligar quando não há uso
- Documentação interativa (Swagger UI) gerada a partir dos schemas Zod

## Tecnologias

- [Node.js](https://nodejs.org/) 22+
- [TypeScript](https://www.typescriptlang.org/)
- [Express](https://expressjs.com/) 5
- [PostgreSQL](https://www.postgresql.org/) 18 e [Drizzle ORM](https://orm.drizzle.team/)
- [Zod](https://zod.dev/) - validação de requisições e variáveis de ambiente
- [zod-to-openapi](https://github.com/asteasolutions/zod-to-openapi) + [Swagger UI](https://github.com/scottie1984/swagger-ui-express) - documentação da API
- [Nodemailer](https://nodemailer.com/) - envio de e-mails
- [Pino](https://getpino.io/) - logging estruturado
- [Vitest](https://vitest.dev/), [Supertest](https://github.com/ladjs/supertest) e [PGlite](https://pglite.dev/) - testes automatizados
- [fast-check](https://fast-check.dev/) - testes baseados em propriedades
- ESLint - análise e padronização do código

## Como Executar

### Pré-requisitos

Antes de começar, tenha instalado:

- [Node.js](https://nodejs.org/) 22.22.2+, 24.15+ ou 26+
- npm
- [PostgreSQL](https://www.postgresql.org/) 18+ com as extensões `citext`, `btree_gist` e `unaccent`, ou [Docker](https://www.docker.com/)

### Instalação

Clone o repositório:

```bash
git clone https://github.com/Plovatto/API-SaudeMais.git
```

Acesse a pasta do projeto:

```bash
cd API-SaudeMais
```

Instale as dependências:

```bash
npm install
```

Crie o arquivo de variáveis de ambiente:

```bash
cp .env.example .env
```

Suba um banco local, se ainda não tiver um:

```bash
docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=saudemais postgres:18-alpine
```

Execute em modo de desenvolvimento:

```bash
npm run dev
```

A API estará disponível em:

```text
http://localhost:3001
```

As migrations rodam ao iniciar. Para criar dados de exemplo (especialidades, unidades, exames, médicos e pacientes), rode `npm run db:seed`. Ele cria só o que falta, inclusive as contas de exemplo `paciente@saudemais.test` (senha `paciente-demo-123`) e `medico@saudemais.test` (senha `medico-demo-123`) com alguns agendamentos. Junto com a paciente de exemplo, o seed monta uma clínica de demonstração pelos mesmos serviços da API: médicos com duas especialidades e RQE, pacientes com alergias (graves, relatadas e ainda não confirmadas, negadas ou não informadas), problemas com CID-10 (hipóteses, confirmados e resolvidos), medicamentos em uso e suspensos, a agenda do dia do médico de exemplo com paciente que chegou, atendimento em andamento, consulta concluída e atendimento passado sem registro, evoluções clínicas e documentos de cada tipo de receita e atestado. Os documentos ficam com a assinatura pendente para o simulador; para já sair com parte deles assinada, rode o seed com `SIGN_CA_PRIVATE_KEY` no terminal (a mesma AC de `SIGNATURE_CA_PUBLIC_KEYS`). São contas comuns: nunca são restauradas e seguem as mesmas regras de qualquer conta. O seed recusa `NODE_ENV=production` sem `SEED_ALLOW_PRODUCTION=1` e, fora de produção, recusa um banco remoto (que não seja `localhost`, IP privado ou nome interno) sem `SEED_ALLOW_REMOTE=1`, para não gravar as contas de senha pública num banco da nuvem por engano.

## Variáveis de Ambiente

As variáveis são definidas no arquivo `.env`, que não deve ser versionado.

Utilize `.env.example` como referência:

```env
NODE_ENV=development
PORT=3001
LOG_LEVEL=info
TRUST_PROXY_HOPS=0
CORS_ORIGIN=http://localhost:5173
DATABASE_URL=postgres://postgres:postgres@localhost:5432/saudemais
SESSION_TTL_HOURS=12
SESSION_REMEMBER_DAYS=7
ADMIN_EMAIL=
ADMIN_PASSWORD=
MAIL_DRIVER=console
SMTP_USER=
SMTP_PASS=
MAIL_FROM=
APP_PUBLIC_URL=http://localhost:5173
LAB_API_URL=http://localhost:3001
LAB_API_KEY=
SIGNATURE_CA_PUBLIC_KEYS=
SIGN_API_URL=http://localhost:3001
SIGN_API_KEY=
TRANSLATION_PROVIDER=auto
TRANSLATION_MODELS_DIR=translation-models
TRANSLATION_IDLE_UNLOAD_MINUTES=15
ASSISTANT_ENABLED=false
GEMINI_API_KEY=
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=
```

`ADMIN_EMAIL` e `ADMIN_PASSWORD` criam o primeiro administrador ao iniciar (senha com 12 ou mais caracteres).

`EXAMPLE_ACCOUNT_RESET` (padrão `false`; use `true` só em um ambiente de exemplo, sem dados reais, porque cria pelo seed e mantém uma conta de administrador com senha pública) restaura uma vez por dia a conta de exemplo `admin@saudemais.com`: nome, e-mail, telefone, data de nascimento, senha, perfis (paciente, médico e administrador), dados de médico e preferências de e-mail voltam ao original, a conta é reativada e a unidade e a especialidade do perfil médico voltam a ficar ativas. Se outro médico tiver ficado com o registro reservado da conta, ela mantém o registro atual e o restante é restaurado mesmo assim. As sessões só são encerradas quando algo havia mudado. Os agendamentos feitos pelos visitantes e o que eles alteram em outras contas ou nas configurações não são desfeitos, nem a agenda e as folgas do médico de exemplo, os horários das unidades e os exames oferecidos, que qualquer pessoa com a senha pública pode mudar. Por isso, essa conta não dá nem tira os perfis de médico e de administrador, não cadastra usuários, não reativa médicos nem administradores, não altera perfis médicos, não desativa médicos nem administradores, não troca a própria senha, não renomeia nem desativa a unidade e a especialidade do próprio perfil médico e não cria nem revoga integrações de laboratório. A conta nunca recebe e-mails.

`MAIL_DRIVER=console` escreve os e-mails no log; em produção, use `smtp` com `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM`. A porta 465 usa TLS implícito; as demais exigem STARTTLS (TLS 1.2 ou superior) e a conexão falha se o servidor não oferecer. O driver `console` só registra destinatário e corpo com `NODE_ENV=development`. O job de manutenção usa o mesmo driver configurado.

`LAB_API_URL` e `LAB_API_KEY` são usadas só pelo simulador do laboratório. A chave é criada em Configurações → Integrações, na área do administrador, e aparece uma única vez.

`SIGNATURE_CA_PUBLIC_KEYS` fixa na API as chaves públicas Ed25519 (base64, separadas por vírgula, até 5 para trocar a AC sem invalidar assinaturas antigas) da AC Demonstração Saúde+. Sem ela, receitas e atestados ficam com a assinatura pendente e a verificação responde que não dá para conferir. `SIGN_API_URL`, `SIGN_API_KEY` (chave de escopo assinatura, `ssig_`, criada em Configurações → Integrações) e `SIGN_CA_PRIVATE_KEY` são usadas só pelo simulador do provedor de assinatura. Gere um par de demonstração com `npm run sign:simulate -- --new-ca`: a chave privada fica só no ambiente do simulador (no terminal ou nas variáveis do job, nunca no `.env` da API) e nunca vai para o repositório.

`ASSISTANT_ENABLED` (padrão `false`) liga o Assistente Saúde+; desligado, as rotas do assistente respondem `ASSISTANT_DISABLED` e o estado informa `enabled: false`. Ligado, exige `GEMINI_API_KEY` (chave da API Gemini do Google AI Studio), usada com o modelo `gemini-3.5-flash-lite` e, se ele falhar, `gemini-3.1-flash-lite`.

`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT` (`mailto:` ou `https:`) ligam as notificações push da PWA e vêm juntas; falta uma, a API não sobe. Gere o par com `npx web-push generate-vapid-keys`. Sem elas, `GET /api/notifications/push/config` responde `publicKey: null` e nenhum push é enviado. Os avisos continuam chegando pelo app e por e-mail.

`OBJECT_STORAGE_*` ligam o armazenamento das imagens dos exames de imagem em um bucket privado compatível com S3 (Cloudflare R2, AWS S3, Oracle Object Storage). `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY_ID` e `OBJECT_STORAGE_SECRET_ACCESS_KEY` vêm juntos; `OBJECT_STORAGE_ENDPOINT` é o endereço S3 do provedor (deixe vazio na AWS) e `OBJECT_STORAGE_REGION` vale `auto` por padrão (no R2) ou o nome da região (na AWS). Use uma chave com acesso só a esse bucket. Sem elas, os resultados saem só com o laudo, e o simulador do laboratório publica sem imagem. A API entrega as imagens por URLs de leitura que valem 5 minutos, e o laboratório envia o arquivo direto ao bucket por uma URL de envio de 10 minutos.

## Tradução de Conteúdo

A API tem um motor de tradução próprio em `src/translation/`, que roda no servidor e sem serviço externo. Ele é usado pela sugestão de tradução das rotas administrativas, pela tradução de textos livres e pelo preenchimento das traduções automáticas.

- **Provedor** (`TRANSLATION_PROVIDER`): `auto` (padrão) usa o Bergamot quando todos os modelos fixados no manifesto estão em `TRANSLATION_MODELS_DIR` com o tamanho esperado e, se faltar algum, desliga a tradução; `bergamot` força o [Bergamot](https://browser.mt/) (WebAssembly, `@mkljczk/bergamot-translator`, modelos do Firefox Translations, num `worker_thread` separado); `none` devolve sempre o texto original (padrão dos testes). O SHA-256 de cada arquivo é conferido ao carregar o modelo; se não bater, o texto fica no original.
- **Pares**: pt→en e en→pt, os dois idiomas do sistema. Cada direção é carregada no primeiro uso e liberada depois de `TRANSLATION_IDLE_UNLOAD_MINUTES` minutos sem uso (padrão 15); sem nenhuma em uso, o worker é encerrado e a memória volta ao sistema. Textos longos vão em lotes de frases (até 400 caracteres por chamada) e textos acima de 5.000 caracteres não são traduzidos. Erros e demoras (10 s por chamada, com o worker reiniciado depois, e 15 s no total por pedido) vão para o log e o texto inteiro fica no idioma original, nunca meio traduzido.
- **Memória**: a imagem Docker já traz os modelos e, com `auto`, traduz desde o primeiro deploy. A detecção de idioma, o worker e o primeiro modelo somam cerca de 420 MB ao processo; a segunda direção soma de 140 a 210 MB (medido com `npm run translation:evaluate`). Reserve pelo menos 1,5 GB para o serviço ou use `TRANSLATION_PROVIDER=none`.
- **Pipeline**: detecta o idioma por frase (votação entre o idioma do autor, [eld](https://github.com/nitotm/efficient-language-detector-js), fastText `lid.176.ftz`, listas de palavras de saúde e pares de palavras comuns em `src/translation/lexicon/`); normaliza abreviações e acentos (`vc`, `tô`, `pq`, `nao`, `HAS`...); protege só o que não muda entre idiomas (medidas com unidade, datas e horários, com a preposição do horário já no idioma de destino, códigos, e-mails, URLs, nomes passados pelo chamador junto com o título e marcas de remédio); traduz e só então usa o glossário como correção (a lista médica curada de `src/translation/glossary/` mais os termos gerados pelo próprio sistema: os nomes dos analitos dos resultados de exame e os nomes das especialidades, unidades e tipos de exame ativos que têm tradução revisada; traduções automáticas nunca entram, e a lista curada vence em caso de conflito. O glossário é interno, ninguém o vê nem edita, e é refeito ao subir o servidor e quando o catálogo muda): se nenhuma tradução aceita de um termo aparece, troca o termo copiado sem tradução ou traduz de novo com ele protegido, ajustando o artigo; remove frase repetida pelo motor e guarda o resultado num cache em memória.

Os modelos (cerca de 37 MB por direção, 74 MB no total) não ficam no repositório. Para baixá-los e conferir o SHA-256 de cada arquivo contra `src/translation/bergamot/translation-models.manifest.json`:

```bash
npm run translation:models
npm run translation:evaluate
```

O primeiro comando grava em `TRANSLATION_MODELS_DIR` (padrão `translation-models/`, ignorada pelo git); o segundo mede a detecção e a tradução (chrF contra referências e termos obrigatórios) nos corpora de `test/translation-corpus/` (o de desenvolvimento e o `heldout.json`, escrito à parte e nunca usado para ajustar regras) e sai com erro se o pipeline ficar abaixo do motor puro em alguma direção ou faltar algum termo. A imagem Docker baixa os modelos no estágio `models` (use `--build-arg TRANSLATION_MODELS=false` para uma imagem sem eles, que com `auto` fica sem tradução).

## Documentação da API

As rotas, os formatos de erro e o contrato da integração com o laboratório são gerados a partir do código e servidos em:

```text
http://localhost:3001/docs (Swagger UI)
http://localhost:3001/docs/openapi.json (OpenAPI 3.1)
```

## Deploy

A API roda em Docker numa VM Ubuntu 24.04 (ARM), atrás do [Caddy](https://caddyserver.com/) com HTTPS automático, com o banco no [Neon](https://neon.tech/) (PostgreSQL 18, conexão direta).

O `Dockerfile` tem três estágios (build, modelos de tradução e runtime) e usuário sem privilégios. A imagem já define `NODE_ENV=production` e escuta na porta `8080`. Em produção, `TRUST_PROXY_HOPS`, `CORS_ORIGIN` (só a origem do front, ex.: `https://saudemais.plovatto.dev`), `APP_PUBLIC_URL` (endereço do front usado nos links dos e-mails), `DATABASE_URL` e `MAIL_DRIVER=smtp` com `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` são obrigatórias. `SMTP_HOST` e `SMTP_PORT` têm padrão `smtp.gmail.com` e `465`.

A manutenção (pedidos expirados, conclusões automáticas, lembretes e limpeza, inclusive dos pedidos de cadastro vencidos) roda dentro da própria API. Para rodá-la como job, defina `MAINTENANCE_SCHEDULER=false` e use `sudo saudemais job maintenance`.

### Publicação

Depois que o CI passa na `main`, o job `publish` envia a imagem ARM para `ghcr.io/plovatto/api-saudemais`. A VM procura uma imagem nova a cada poucos minutos e a publica; se o healthcheck falhar, volta para a anterior. As migrations rodam antes do healthcheck e não são desfeitas, então cada uma precisa continuar compatível com a versão anterior. Nenhuma porta é aberta para o GitHub e nenhum segredo fica nele. O pacote precisa estar público no GHCR.

### Preparar uma VM

Libere no firewall do provedor a porta 22 só para o seu IP e as portas 80 e 443 para todos. Com acesso por chave SSH:

```bash
git clone https://github.com/Plovatto/API-SaudeMais.git
sudo bash API-SaudeMais/deploy/setup.sh
```

O script atualiza o sistema, liga as atualizações automáticas (com reinício às 07:00 UTC quando necessário), restringe o SSH a chaves e ao seu usuário, configura `ufw`, `fail2ban`, 2 GB de swap e histórico de uso (`sar -r`), instala o Docker e o comando `saudemais`. Pode ser rodado de novo. Depois do primeiro `setup.sh`, mudanças no comando `saudemais`, no `compose.yaml`, no `Caddyfile` e nas unidades do `systemd` chegam sozinhas: a imagem leva esses arquivos e o `update` automático os copia (só se o script novo passar em `bash -n`) antes de subir a imagem. Só mudanças em `deploy/system/` (SSH, `fail2ban`, `sysctl`, `apt`), nas variáveis de ambiente de exemplo ou unidades `systemd` novas pedem `git pull` e `sudo bash deploy/setup.sh`.

Na Oracle Cloud, as imagens Ubuntu já trazem regras de `iptables`; revise o passo do `ufw` antes de rodar o script.

### Configuração

Os segredos ficam só na VM, em `/etc/saudemais/`, legíveis apenas pelo root. Os valores são lidos literalmente, sem aspas:

| Arquivo    | Conteúdo                                                                            |
| ---------- | ----------------------------------------------------------------------------------- |
| `site.env` | `API_DOMAIN`, o domínio que o Caddy atende (o DNS precisa apontar para a VM)        |
| `api.env`  | Variáveis da API; `NODE_ENV`, `PORT` e `TRUST_PROXY_HOPS` já vêm do Compose         |
| `jobs.env` | Variáveis dos simuladores; sem a chave correspondente, o simulador é ignorado       |

Com um proxy na frente do Caddy (como o do Cloudflare), `TRUST_PROXY_HOPS` e os proxies confiáveis do Caddy precisam ser revistos.

As atualizações começam pausadas. Depois de preencher os arquivos:

```bash
sudo saudemais resume
sudo saudemais job source-locales
```

### Operação

| Comando                         | Descrição                                                         |
| ------------------------------- | ----------------------------------------------------------------- |
| `sudo saudemais status`         | Containers, memória, swap, disco e imagem em uso                  |
| `sudo saudemais logs api`       | Acompanha os logs                                                 |
| `sudo saudemais up`             | Aplica mudanças de configuração                                   |
| `sudo saudemais rollback`       | Volta para a imagem anterior e pausa as atualizações              |
| `sudo saudemais resume`         | Retoma as atualizações, ignorando a imagem desfeita pelo rollback |
| `sudo saudemais deploy <image>` | Publica uma imagem específica e pausa as atualizações             |
| `sudo saudemais job <nome>`     | Roda `source-locales`, `machine-translations`, `result-images` ou um simulador |

O job `machine-translations` sobe um segundo processo com os modelos de tradução; rode-o fora do horário de uso. O simulador do laboratório roda a cada 2h30 (publica cada resultado de 1 a 4 horas depois do exame) e o de assinatura, de hora em hora. O job `result-images` gera e anexa imagens de demonstração aos resultados de exames de imagem já publicados que não têm imagem (precisa do armazenamento configurado); como as versões do resultado são imutáveis, as imagens ficam em `exam_result_images`, e rodar de novo não repete o que já foi anexado.

## Testes

Os testes ficam em `test/`, usando **Vitest** + **Supertest** contra o app Express real, com um PostgreSQL em memória ([PGlite](https://pglite.dev/)), relógio fixo e e-mail em memória.

A suíte em `test-pg/` (`npm run test:pg`) roda em PostgreSQL real e cobre exclusion constraints, pedidos simultâneos e travas. Ela apaga o banco apontado por `TEST_DATABASE_URL` (padrão `postgres://postgres:postgres@localhost:5432/saudemais_test`), então use um banco descartável.

## Scripts

| Comando                        | Descrição                                                |
| ------------------------------ | -------------------------------------------------------- |
| `npm run dev`                  | Inicia o servidor em modo de desenvolvimento             |
| `npm run build`                | Compila o TypeScript para a pasta `dist`                 |
| `npm start`                    | Executa a versão compilada da API                        |
| `npm run typecheck`            | Executa a checagem de tipos sem gerar arquivos           |
| `npm run lint`                 | Executa a análise do código com ESLint                   |
| `npm run lint:fix`             | Corrige problemas de lint automaticamente                |
| `npm test`                     | Executa a suíte de testes em PGlite                      |
| `npm run test:watch`           | Executa os testes em modo de observação                  |
| `npm run test:coverage`        | Executa os testes com relatório de cobertura             |
| `npm run test:pg`              | Executa a suíte em PostgreSQL real                       |
| `npm run db:generate`          | Gera uma migration a partir do schema                    |
| `npm run db:seed`              | Cria o catálogo e as contas de exemplo que faltam        |
| `npm run jobs:run maintenance` | Executa a manutenção uma vez (usa `dist`)                |
| `npm run jobs:run source-locales` | Preenche o idioma dos textos livres antigos (usa `dist`) |
| `npm run jobs:run machine-translations` | Gera as traduções automáticas que faltam no catálogo e nos avisos (usa `dist`) |
| `npm run lab:simulate`         | Publica resultados simulados do laboratório (usa `dist`) |
| `npm run sign:simulate`        | Assina os documentos pendentes como provedor simulado (usa `dist`; `-- --new-ca` gera o par da AC) |
| `npm run translation:models`   | Baixa e confere os modelos de tradução                   |
| `npm run translation:evaluate` | Mede detecção e tradução no corpus (precisa dos modelos) |

## Estrutura do Projeto

```text
src/
├── app.ts             # Monta o Express app (usado em produção e nos testes)
├── config/            # Variáveis de ambiente e logger
├── database/          # Pool do pg, migrations, seed e schema do Drizzle
├── docs/              # Registro OpenAPI e schemas comuns
├── jobs/              # Manutenção e agendador interno
├── lab-simulator/     # Lógica do simulador do laboratório
├── lib/               # Erros, relógio, vagas, fuso, paginação e cache
├── mail/              # Interface Mailer, drivers console e SMTP
├── middleware/        # Sessão, perfil, chave de API, limites e tratamento de erros
├── modules/           # Um módulo por domínio (users, appointments, exam-bookings, admin-users...)
├── routes/            # /health e /docs
├── scripts/           # Entrada do simulador do laboratório
├── translation/       # Detecção de idioma, glossário médico e motor de tradução
└── server.ts          # Ponto de entrada: migrations, contas iniciais e servidor

deploy/                # Preparação da VM, Docker Compose, Caddy e publicação
drizzle/               # Migrations SQL versionadas
scripts/               # Download dos modelos de tradução e avaliação
test/                  # Testes em PGlite
test-pg/               # Testes em PostgreSQL real
```

## Licença

Distribuído sob a licença MIT. Veja [LICENSE](LICENSE).
