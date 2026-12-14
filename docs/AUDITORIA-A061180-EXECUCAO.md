# Execução da auditoria a061180

Branch local `fix/auditoria-a061180`, criada a partir de `a061180`.
Todas as verificações desta auditoria usaram dados fictícios em cópias isoladas.
O banco do piloto ficou fora da execução. A publicação aguarda autorização.

| Entrega | Commit local | Estado | Evidência |
| --- | --- | --- | --- |
| 1 — Atrasadas em Hoje | 110c3c4 | Concluída | 41 regressões e jornada Chromium |
| 2 — Geração automática de rotinas | 39def97 | Concluída | 45 regressões e jornada com duas abas |
| 3 — Frequência dos lembretes | 9dd954d | Concluída | 48 regressões e deduplicação concorrente |
| 4 — Validação de dados | 0bfee8c | Concluída | 53 regressões, migração em cópia SQLite e jornada |
| 5 — Calendário por teclado | 09c2368 | Concluída | 57 regressões, lint, build e Chromium móvel |
| 6 — Jornada por teclado | ea32d4e | Concluída | Captura, planejamento, desfazer e recarregar |
| 7 — Importação JSON atômica | 4aca59b | Concluída | 62 regressões, rollback SQLite e jornada de 44 s |
| 8 — CSV seguro | f8665c8 | Concluída | 64 regressões e jornada de reimportação de 38 s |
| 9 — Exclusão e pular ocorrência | 970364a | Concluída | 67 regressões, lint/build e jornada completa de exclusão |
| 10 — Uploads e limites | 914434e | Concluída no escopo local | 74 regressões, HTTP 429, cotas, assinaturas e acesso por conta |
| 11 — Proposta e confirmação da IA | e9d877c | Concluída em fixture | Dez ferramentas, transações, replay, rejeição, rollback e Chromium |
| 12 — Schema e documentação | a757c4f e correções posteriores registradas no histórico | Concluída em fixture | Migração verificada e auditorias completas zeradas |
| 13 — Operação e beta | 39bc95b | Preparação concluída | Ensaio descartável anterior → candidato → rollback aprovado |

## Correção posterior das dependências de produção

Os 13 alertas restantes foram corrigidos nos manifests e nos dois lockfiles.
`npm audit --omit=dev` retornou zero alertas no monorepositório e no
NexusAuth isolado. A atualização usa Nest 11.1.18, Zod 4.6.7 e transitivas
corrigidas, com as decisões em [Dependências](AUDITORIA-DEPENDENCIAS.md).

A instalação limpa pelo lockfile passou. Após o alinhamento dos peers HTTP,
o npm validou novamente o lockfile com `npm ci --dry-run --ignore-scripts`.
As gerações de Prisma Client 6.19.3 e 5.22.0 passaram. As migrações foram
verificadas em SQLite e PostgreSQL descartáveis.

Na árvore corrigida passaram os 80 testes do backend e os 31 testes da
autenticação. O segundo conjunto cobre cadastro, login, refresh, logout,
2FA e estado de sessão OAuth. O lint web teve zero erros e 28 avisos,
e o build web e a imagem Docker da autenticação passaram.

A jornada completa em Chromium passou em 83,7 s com os dois backends
atualizados, incluindo e-mail, recuperação, sessão, propostas da IA, arquivos,
importação/exportação e isolamento. O comando normal de testes do NexusAuth
também identificou corretamente as quatro suítes na configuração CommonJS.

A varredura completa identificou 42 alertas adicionais nas ferramentas de
desenvolvimento. Esses alertas foram corrigidos na etapa seguinte.

## Ferramentas de desenvolvimento em 14/12/2026

Os dois críticos foram corrigidos primeiro no commit `2d2be6f`.
A modernização de Jest, TypeScript ESLint, Turbo e suas transitivas eliminou
os demais alertas. As auditorias completas da raiz e do NexusAuth retornaram
zero, incluindo dependências de desenvolvimento. A árvore instalada ficou
sem conflitos e o lockfile passou na validação do npm.

Passaram o lint integrado dos quatro pacotes, os três builds, 80 testes do
backend, 32 testes da autenticação com cobertura, cópia de assets comuns e
ocultos, watch com recompilação e a imagem Docker. A jornada completa passou
em 92,8 s. O lint registra cinco avisos no backend e 28 na web.

A cobertura da autenticação foi de 55,55% das instruções instrumentadas.
O caso de TOTP expirado foi acrescentado à suíte com relógio controlado.
As decisões de compatibilidade e os comandos estão no
[relatório de dependências](AUDITORIA-DEPENDENCIAS.md).

As verificações desta etapa usaram dados fictícios e serviços isolados.
Todos os commits permanecem locais e os dados do piloto foram preservados.

## Verificações da implementação original

- A compilação TypeScript do backend passou, seguida de 80 testes com zero falhas. A correção posterior da data civil de gastos passou na recompilação e nos seis testes direcionados de chat/IA.
- O comando de compilação foi `node ../../node_modules/typescript/bin/tsc -p tsconfig.json --incremental false --outDir dist/zenith-final-audit`, em `apps/backend`. Os specs emitidos foram executados por `node --test --test-concurrency=1`.
- `npm run lint --workspace=apps/web -- --no-cache` passou com zero erros e 28 avisos preexistentes. `npm run build --workspace=apps/web` passou.
- A instalação inicial limpa pelo lock passou na preparação. Nesta retomada, `npm install` gerou o lock das novas dependências. Após a atualização conservadora das transitivas, `npm install --ignore-scripts --prefer-offline --no-audit --no-fund` passou. A instalação limpa completa não foi repetida após essa última atualização.
- `node apps/backend/node_modules/prisma/build/index.js generate --schema apps/backend/prisma/schema.prisma` passou com Prisma 6.19.3.
- `migrate deploy` da mesma CLI passou na cópia `final-candidate.sqlite`. As oito migrações ficaram aplicadas. As duas novas foram aplicadas sobre cópia com seis migrações anteriores.
- `node scripts/verify-zenith-browser.cjs` passou no candidato final em 36,2 s. Exercitou cadastro, confirmação de e-mail, recuperação, sessão, captura, planejamento, tarefas atrasadas, rotinas, teclado no calendário, JSON/CSV, upload e isolamento entre contas.
- A jornada final incluiu proposta pela entrada rápida da IA com analisador local, ausência de tarefa antes da confirmação, confirmação e rejeição por teclado, acesso negado para outra conta e replay sem duplicação.
- `git diff --check` passou nas alterações entregues.

O CI hospedado no GitHub não foi acionado nesta auditoria local.
O provedor Gemini real, celular físico e leitor de tela permanecem fora das verificações executadas.

## Aceite e arquivos das entregas recentes

**Entrega 9.** Os arquivos de `src/routines`, Hoje e Rotinas preservam ocorrências passadas e concluídas na exclusão, cancelam uma ocorrência sem recriá-la e serializam geração concorrente. A jornada completa validou a confirmação da UI, a permanência da concluída e a remoção da futura.

**Entrega 10.** `uploads.service.ts`, `api-security.ts`, bootstrap, manifests e testes verificam conteúdo, MIME, caminho absoluto, quotas e famílias de rotas. Os seis testes de upload e o teste HTTP de limitação passaram, incluindo acesso por outra conta e 429. O gancho de limpeza está preparado. A exclusão completa de conta continua no backlog. A quota atual exige uma instância gravadora por diretório.

**Entrega 11.** Os arquivos de chat, IA, serviços de domínio e os componentes `ProposalCard`, `ChatPanel` e `QuickInput` usam propostas com dono, validade e resultado persistido. As dez escritas passam pelo mesmo contexto transacional. A confirmação concorrente retorna o resultado já registrado. O modelo não grava os efeitos diretamente e a resposta usa operações registradas. O histórico enviado foi limitado e os prompts deixaram de ser gravados em AILog. Logs antigos continuam sujeitos à política de retenção do produto.

**Entrega 12.** Schema, migração de dono de tarefa, PrismaService, README, plano e backlog atualizados. O helper sem consumidores foi removido e o seed de desenvolvimento é ignorado em produção e na fixture de teste. Três testes de bootstrap passaram. A atualização inicial das transitivas reduziu um alerta. As correções posteriores zeraram as duas auditorias completas, incluindo desenvolvimento. O histórico e as verificações estão em [Dependências](AUDITORIA-DEPENDENCIAS.md).

**Entrega 13.** [Roteiro de operação](AUDITORIA-OPERACAO-BETA.md) e `scripts/rehearse-release.cjs` preparados. A troca real de processos, staging e deploy exigem autorização e validação no ambiente escolhido.

## Inventário e migração de vínculos

A cópia descartável `audit-schema-copy.sqlite` continha 98 tarefas e três órfãs,
com os IDs técnicos `fixture-completed`, `fixture-status` e `fixture-cancel`,
todos com `userId = conta-ficticia`. Foram registros criados por nossos testes da
entrega 4. O inventário omitiu o conteúdo das tarefas.

O teste negativo comprovou que a migração recusa esses vínculos e preserva as
98 tarefas. No teste positivo, somente em outra cópia, foi criado o usuário
fictício correspondente. A migração preservou as 98 tarefas e todas as referências.
A exclusão desse usuário removeu suas três tarefas e preservou as outras 95.
Essa preparação da fixture não define como tratar órfãos do piloto.

Antes de migrar qualquer ambiente real, copie o banco e execute com Node 24+
`node scripts/audit-task-owners.cjs <cópia.sqlite>`. O script abre o arquivo em
modo somente leitura e informa contagem e IDs técnicos. Órfãos reais precisam
da decisão do responsável sobre associação, isolamento ou exclusão.

## Recuperação e rollback medidos

O ensaio final comparou `970364adae2ea6bfd9e38f8fe786de6a66cd901d` com
`9fdde9b373a40bcd9b474b5a8477b499d00fe9ca`. O candidato passou de seis para
oito migrações. Foram preservadas duas contas, duas tarefas, duas rotinas e
o hash do PNG. As durações observadas foram 210 ms para backup, 208 ms para
restauração do candidato e 386 ms para restauração do rollback.

São medições da fixture SQLite/uploads desta máquina. O ensaio de troca dos
serviços, backup/restauração de PostgreSQL do NexusAuth e verificações de
staging permanecem no roteiro operacional.

## Decisões de compatibilidade

O JSON inválido é recusado atomicamente, inclusive horários legados fora de
`HH:mm`. A prévia informa vínculos omitidos e a confirmação os verifica novamente.
O marcador do CSV preserva apóstrofos literais dos arquivos legados e permite
desfazer a proteção das células. Números válidos como `-2` são preservados.

O Docker foi recuperado após reinício dos seus processos e da distribuição
docker-desktop. Todos os serviços da fixture ficaram saudáveis antes da jornada final.
