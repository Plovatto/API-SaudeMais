export const apiDescription = `
API do **Saúde+**, sistema de agendamento de consultas e exames com três perfis: paciente, médico e administrador.

As rotas de negócio ficam sob \`/api\`. Nesta versão existem o cadastro, o login, o logout, a redefinição de senha, o perfil da própria conta, o catálogo com a administração dele, a administração de usuários, a agenda semanal do médico, a lista de médicos com as vagas livres de cada um, o pedido de consulta com o detalhe, a confirmação, o cancelamento, a conclusão e o registro de falta dela, o início e os agendamentos do paciente, o início e a agenda do médico, as notificações e a integração com o laboratório, além de \`/health\` e desta documentação. Cada rota lista o que realmente pode devolver.

## Idioma

A API fala português (\`pt\`) e inglês (\`en\`). O idioma de cada requisição vem do cabeçalho \`Accept-Language\`: vale o primeiro idioma suportado pela ordem de preferência e, sem nenhum, o português. Mensagens de sucesso e de erro, inclusive as de validação, saem nesse idioma, e toda resposta traz \`Content-Language\` com o idioma usado e \`Vary: Accept-Language\`. O cadastro guarda o idioma da requisição para a conta criada, e cada pessoa pode escolher o seu em \`PATCH /api/me\` (campo \`locale\`); esse é o idioma dos e-mails e das tarefas feitas fora de uma requisição. Sem escolha gravada, o e-mail que a própria pessoa pediu (confirmação de cadastro, redefinição de senha) sai no idioma da requisição, e os enviados a outras pessoas (avisos, lembretes, conta criada pela administração) saem em português.

Arquivos gerados (PDF e planilha) seguem o idioma da requisição, com datas e números no formato desse idioma.

## Erros

Toda resposta de erro tem o mesmo formato:

\`\`\`json
{
  "message": "Dados inválidos.",
  "code": "VALIDATION_ERROR",
  "fields": { "email": "E-mail inválido." }
}
\`\`\`

- \`message\` é um texto no idioma da requisição (\`Accept-Language\`), pronto para exibir.
- \`code\` é estável e serve para o cliente decidir o que fazer ou escolher o próprio texto.
- \`fields\` aparece em erros de validação e nos de regra ligados a um campo, com uma mensagem por campo, também no idioma da requisição.

| Status | Quando acontece |
|---|---|
| \`400\` | Corpo, parâmetros ou JSON inválidos |
| \`401\` | Sem sessão, sessão expirada, credenciais incorretas ou chave de API inválida |
| \`403\` | Conta desativada ou sem o perfil exigido |
| \`404\` | Rota, método ou registro inexistente |
| \`409\` | Conflito com o estado atual, como e-mail já cadastrado |
| \`422\` | Regra de negócio não atendida, como senha atual incorreta |
| \`413\` | Corpo maior que 100 KB |
| \`415\` | Charset ou codificação do corpo não suportados |
| \`429\` | Limite de tentativas atingido; o cabeçalho \`RateLimit\` diz quando tentar de novo |
| \`500\` | Erro interno; os detalhes ficam só nos logs |
| \`503\` | Servidor ocupado conferindo senhas; tente de novo em instantes |

Um agendamento de outra pessoa responde \`404\`, como se não existisse, e um horário já ocupado responde \`409\`.

## Códigos de erro

Códigos comuns a todas as rotas. Cada rota lista também os códigos específicos dela.

| Código | Status | Significado |
|---|---|---|
| \`VALIDATION_ERROR\` | 400 | Algum campo não passou na validação; veja \`fields\` |
| \`INVALID_JSON\` | 400 | O corpo não é um JSON válido ou não é um objeto ou array |
| \`BAD_REQUEST\` | 400 ou 415 | Requisição malformada, como parâmetro de URL inválido, charset ou codificação não suportados |
| \`UNAUTHENTICATED\` | 401 | Rota exige login e o token falta, é inválido ou expirou |
| \`FORBIDDEN\` | 403 | A conta não tem o perfil exigido pela rota |
| \`EXAMPLE_ACCOUNT_RESTRICTED\` | 403 | A conta de exemplo tentou uma alteração que a restauração diária não desfaz; veja Contas de exemplo |
| \`INVALID_API_KEY\` | 401 | Rota do laboratório sem a chave \`X-Api-Key\` ou com chave inválida ou revogada |
| \`INVALID_RESET_TOKEN\` | 400 | Link de redefinição de senha inválido, usado ou vencido |
| \`INVALID_VERIFICATION_TOKEN\` | 400 | Link de confirmação de e-mail inválido, usado ou vencido |
| \`INVALID_CURRENT_PASSWORD\` | 422 | A senha atual informada na troca de senha está errada |
| \`NOT_FOUND\` | 404 | O registro pedido não existe |
| \`EMAIL_TAKEN\` | 409 | O e-mail já pertence a outra conta, sem distinguir maiúsculas |
| \`NAME_TAKEN\` | 409 | Já existe um cadastro com esse nome, sem distinguir maiúsculas |
| \`CODE_TAKEN\` | 409 | Já existe um tipo de exame com esse código |
| \`EXAM_TYPE_INACTIVE\` | 409 | O tipo de exame está inativo e não pode ter oferta ativa |
| \`IN_USE\` | 409 | Há agendamento futuro ativo ligado ao cadastro; ele não pode ser desativado, nem a oferta pode ter a capacidade reduzida abaixo de um lugar ocupado |
| \`COUNCIL_IN_USE\` | 409 | A especialidade tem médicos; o conselho não pode mudar |
| \`SELF_OR_LAST_ADMIN\` | 409 | O administrador não pode desativar nem rebaixar a si mesmo nem deixar o sistema sem administradores |
| \`USER_INACTIVE\` | 403 ou 409 | Conta desativada: login recusado (403) ou ação que exige conta ativa (409) |
| \`REGISTRY_TAKEN\` | 409 | O registro profissional já pertence a outro médico |
| \`DOCTOR_PROFILE_EXISTS\` | 409 | A conta já tem perfil médico |
| \`HAS_FUTURE_APPOINTMENTS\` | 409 | O médico tem consultas futuras que impedem a mudança |
| \`RESET_NOT_SENT\` | 409 | Um link de redefinição foi enviado há pouco ou o limite de links foi atingido |
| \`TIME_OFF_EXISTS\` | 409 | O médico já bloqueou esse dia |
| \`SLOT_TAKEN\` | 409 | O horário escolhido acabou de ser ocupado na agenda do médico |
| \`NO_CAPACITY\` | 409 | Não há mais lugares na vaga de exame escolhida |
| \`PATIENT_CONFLICT\` | 409 | O paciente já tem um agendamento ativo que coincide com o horário |
| \`RESCHEDULE_WINDOW_CLOSED\` | 409 | O agendamento confirmado está dentro da janela da política e só pode ser cancelado, não reagendado |
| \`RESCHEDULE_LIMIT\` | 409 | O agendamento já foi reagendado o máximo de vezes da política |
| \`INVALID_STATE\` | 409 | O agendamento mudou, já foi confirmado, já começou ou já foi encerrado desde que foi exibido; atualize e tente de novo |
| \`NOT_STARTED\` | 409 | A consulta confirmada ainda não começou; conclusão e falta só valem a partir do horário de início |
| \`RESULT_FINAL\` | 409 | O exame já tem resultado com outro conteúdo; a correção precisa vir com \`status\` \`amended\` |
| \`RESULT_EXISTS\` | 409 | O exame já tem resultado com outro \`externalId\` |
| \`EXTERNAL_ID_TAKEN\` | 409 | O \`externalId\` já foi usado no resultado de outro exame |
| \`SPECIALTY_UNAVAILABLE\`, \`UNIT_UNAVAILABLE\` | 422 | A especialidade ou a unidade escolhida está inativa ou não existe |
| \`OVERLAP\` | 422 | Faixas de horário do mesmo dia se sobrepõem; veja \`fields\` |
| \`OUTSIDE_UNIT_HOURS\` | 422 | A faixa de horário fica fora do horário da unidade; veja \`fields\` |
| \`OUTSIDE_AVAILABILITY\` | 422 | O horário não é uma vaga gerada pela agenda do médico, cai num dia bloqueado por ele ou, no exame, não é uma vaga do horário da unidade |
| \`PAST_DATE\` | 422 | O dia escolhido para bloquear ou desbloquear já passou |
| \`DATE_TOO_FAR\` | 422 | O dia escolhido para bloquear fica a mais de 365 dias |
| \`SAME_SLOT\` | 422 | O novo horário pedido no reagendamento é o horário atual |
| \`ACTIVE_LIMIT\` | 422 | O paciente chegou a um limite de agendamentos ativos futuros da política (\`maxActiveBookings\`, \`maxActiveAppointments\` ou \`maxActiveExams\`) |
| \`CATALOG_LIMIT_REACHED\` | 422 | Especialidades, unidades e tipos de exame aceitam 200 itens ativos cada; criar ou reativar além disso é recusado |
| \`SPECIALTY_MISMATCH\` | 422 | O médico escolhido não atende a especialidade escolhida |
| \`SELF_BOOKING\` | 422 | O médico tentou marcar consulta consigo mesmo |
| \`REASON_REQUIRED\` | 422 | O médico precisa informar o motivo ao cancelar uma consulta |
| \`NOT_ELIGIBLE\` | 422 | O exame foi cancelado ou ainda não começou, então não recebe resultado |
| \`ISSUED_IN_FUTURE\` | 422 | A data de emissão do resultado passa de 5 minutos à frente do relógio da API |
| \`WRONG_RESULT_FORMAT\` | 422 | Exame laboratorial recebe \`items\`; exame de imagem, \`report\` |
| \`INVALID_CERTIFICATE\` | 422 | O certificado da assinatura não foi emitido pela AC fixada, está malformado ou vale por mais de 1 dia |
| \`SIGNER_MISMATCH\` | 422 | O titular do certificado não é o médico que emitiu o documento |
| \`SIGNED_AT_OUT_OF_RANGE\` | 422 | O horário da assinatura está fora da validade do certificado, antes do pedido ou no futuro |
| \`INVALID_SIGNATURE\` | 422 | A assinatura não confere com o resumo do documento |
| \`ALREADY_SIGNED\` | 409 | O documento já foi assinado com outra assinatura |
| \`CERTIFICATE_REUSED\` | 409 | O certificado já foi usado em outra assinatura |
| \`DOCUMENT_REVOKED\` | 409 | O documento foi revogado e não pode mais ser assinado |
| \`DOCUMENT_ALTERED\` | 409 | O conteúdo do documento não confere com o resumo pedido para assinatura |
| \`SIGNATURE_PENDING\` | 409 | A receita de controle especial só pode ser baixada pelo paciente depois de assinada |
| \`SIGNING_NOT_CONFIGURED\` | 503 | A API não tem a chave pública da AC de assinatura configurada |
| \`ROUTE_NOT_FOUND\` | 404 | A rota ou o método não existe |
| \`PAYLOAD_TOO_LARGE\` | 413 | O corpo passou de 100 KB |
| \`TOO_MANY_REQUESTS\` | 429 | Muitas requisições do mesmo IP (300 por minuto) ou limite próprio da rota |
| \`INTERNAL_ERROR\` | 500 | Erro inesperado no servidor |
| \`SERVER_BUSY\` | 503 | Muitas senhas sendo conferidas ao mesmo tempo |

## Autenticação

Peça a conta em \`POST /api/users/register\`; ela é criada quando a pessoa confirma o link recebido por e-mail em \`POST /api/users/verify-email\`, que já devolve o token da sessão, sem precisar de login à parte. Depois, entre em \`POST /api/users/login\` para receber um novo token. As rotas que exigem login mostram um cadeado e recebem o token no cabeçalho:

\`\`\`http
Authorization: Bearer <token>
\`\`\`

Sem "Lembrar de mim", a sessão expira após 12 horas sem uso; com ele, dura 7 dias. Nenhuma sessão passa de 7 dias, e \`POST /api/users/logout\` encerra a sessão na hora. Quando a sessão não vale mais, a rota responde \`401\` com \`UNAUTHENTICATED\`.

O botão **Authorize** desta página envia o token em todas as chamadas de teste. Fora de produção, o token fica salvo neste navegador até você clicar em **Logout**.

## Integração com o laboratório

O laboratório parceiro usa uma chave de API criada pelo administrador em \`POST /api/admin/integration-clients\`. A chave aparece uma única vez, a API guarda só o hash, e o administrador pode revogá-la a qualquer momento. As rotas do laboratório recebem a chave no cabeçalho, sem sessão:

\`\`\`http
X-Api-Key: slab_<prefixo>_<segredo>
\`\`\`

\`GET /api/integrations/lab/worklist\` lista, só pelo código público, os exames do dia que aguardam resultado, e \`POST /api/integrations/lab/results\` publica o resultado de um deles. Reenviar o mesmo conteúdo não muda nada, e uma correção (\`amended\`) cria uma nova versão. Cada chave tem um limite próprio de 60 requisições por minuto.

## Assinatura digital

Receitas e atestados nascem com um pedido de assinatura. Um provedor de nuvem, simulado em demonstração pela AC Demonstração Saúde+ (\`npm run sign:simulate\`), usa uma chave de escopo \`signature\` (\`ssig_<prefixo>_<segredo>\`) para ler a fila em \`GET /api/integrations/signature/requests\` e enviar cada assinatura Ed25519 com o certificado em \`POST /api/integrations/signature/signatures\`. A API só aceita certificados assinados por uma das chaves públicas de \`SIGNATURE_CA_PUBLIC_KEYS\`; a chave privada da AC fica só com o provedor. A verificação pública recalcula o resumo SHA-256 do documento e confere a assinatura a cada consulta, então qualquer alteração no conteúdo aparece como assinatura inválida.

## Contas de exemplo

O seed (\`npm run db:seed\`) cria uma vez, quando ainda não existem, as contas de exemplo de paciente e de médico. A conta com os três perfis só é criada quando \`EXAMPLE_ACCOUNT_RESET=true\`:

- Paciente: \`paciente@saudemais.test\`, senha \`paciente-demo-123\`.
- Médico, que também é paciente e passa pela escolha de perfil: \`medico@saudemais.test\`, senha \`medico-demo-123\`.
- Paciente, médico e administrador na mesma conta, para testar os três perfis: \`admin@saudemais.com\`, senha \`completo-demo-123\`.

As contas de paciente e de médico são comuns: seguem as mesmas regras e limites de qualquer conta, nunca são restauradas e o administrador pode editá-las, promovê-las ou desativá-las. A conta com os três perfis aceita qualquer alteração, exceto dar ou tirar os perfis de médico e de administrador, cadastrar usuários, reativar médicos ou administradores, alterar perfis médicos, desativar médicos ou administradores, trocar a própria senha, renomear ou desativar a unidade e a especialidade do próprio perfil médico e criar ou revogar integrações de laboratório e criar ou apagar fechamentos de unidades (\`EXAMPLE_ACCOUNT_RESTRICTED\`), porque isso não seria desfeito pela restauração. Ela volta ao original uma vez por dia quando \`EXAMPLE_ACCOUNT_RESET=true\` e nunca recebe e-mails.

## Rotinas automáticas

Uma rotina de manutenção grava o que o tempo já decidiu. Ela aproveita quando o banco já está ativo, no máximo de hora em hora, e roda no mínimo uma vez por dia; por isso, uma mudança abaixo pode levar até um dia para aparecer:

- Pedido de consulta \`pending\` cujo horário chegou passa a \`expired\`, e o paciente recebe a notificação \`appointment_expired\`. Antes disso, as listas já o mostram como \`expired\`.
- Exame \`confirmed\` cujo horário terminou passa a \`completed\`.
- Consulta \`confirmed\` que começou há 72 horas sem registro do médico passa a \`completed\`, com o sistema como autor no histórico.
- Sessões vencidas são apagadas, assim como links de redefinição de senha vencidos há mais de 48 horas, notificações com mais de 90 dias e registros de auditoria com mais de 180 dias.

## Datas

- Data e hora, como o início de uma vaga, em ISO 8601 e UTC: \`2026-11-20T13:30:00.000Z\`.
- Datas sem horário, como \`from\` e \`to\` das vagas, em \`YYYY-MM-DD\`, no fuso de São Paulo (\`America/Sao_Paulo\`).
- Para agendar, envie de volta o \`startsAt\` recebido na lista de vagas, sem montar o horário no cliente.

## Paginação

As listas paginadas recebem \`page\` (a partir de 1) e \`pageSize\` (até 50) e respondem:

\`\`\`json
{ "items": [], "page": 1, "pageSize": 20, "total": 0 }
\`\`\`
`.trim();
