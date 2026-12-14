# Zenith · Organização pessoal

O Zenith reúne tarefas, rotinas, calendário, páginas e bases personalizadas em
uma aplicação web. A jornada principal começa na Caixa de Entrada e passa pelo
painel Hoje e pela revisão semanal. O briefing e o chat com Gemini apoiam a
organização quando configurados.

## Funcionalidades

| Área | O que existe |
| --- | --- |
| Hoje e Caixa de Entrada | Captura com título, triagem para Hoje, amanhã ou outra data, lista de atrasadas, conclusão e reabertura. |
| Relatório | Revisão dos últimos sete dias e lista dos próximos. O relatório usa as datas planejadas e o estado atual das tarefas. |
| Rotinas e calendário | Rotinas diárias, semanais e mensais, geração automática de ocorrências, pausa, reagendamento e ação para pular ocorrências em Hoje. O calendário agrega tarefas, rotinas e compromissos e oferece formulário de data e hora acessível por teclado. |
| Metas, páginas e bases | Metas com marcos, páginas hierárquicas com blocos e bases com propriedades, registros e visualizações configuráveis. |
| Dados e conta | Exportação e importação autenticadas em JSON e CSV conforme o tipo de dado, prévia de importação, uploads privados e sessão via NexusAuth. |
| Apoio | Busca global, notificações, briefing e chat opcional com Gemini. |

O fluxo autenticado de captura e planejamento tem verificação em navegador com
contas fictícias. A [execução da auditoria](docs/AUDITORIA-A061180-EXECUCAO.md)
registra a evidência e as pendências por entrega.

## Plataformas

| Plataforma | Estado |
| --- | --- |
| Web | Cliente funcional com build e jornadas verificadas em navegador desktop e em viewport móvel. É o cliente do piloto. |
| Desktop | Código e configuração Tauri em `apps/web/src-tauri`. Empacotamento, instalação e distribuição ainda precisam de validação. |
| Mobile nativo | Planejado. O uso no celular hoje é pelo navegador. |

## Arquitetura e stack

| Componente | Tecnologia |
| --- | --- |
| Web · `apps/web` | Next.js 16.4.6 com App Router e Webpack, React 19.3.1, Tailwind CSS 3 e FullCalendar 6. |
| API Zenith · `apps/backend` | NestJS 10, TypeScript 5, Prisma 6 e SQLite. Abrange tarefas, calendário, rotinas, páginas, bases, arquivos, importação e exportação. |
| NexusAuth · `apps/auth-service` | NestJS 10, Prisma 5, PostgreSQL e Redis. O NexusAuth autentica o usuário, e a API Zenith valida JWT com JWKS. |
| Workspace · `packages/shared` | npm workspaces, Turborepo, tipos e código compartilhados. CI em Node.js 24. |

## Ambiente local

Siga o [roteiro M1](docs/M1-AMBIENTE-LOCAL.md) em PowerShell 7, com Node.js 24,
npm, Docker e Compose. O roteiro instala pelo lockfile com `npm ci`, sobe um
NexusAuth de teste com PostgreSQL e Redis, prepara a base SQLite descartável e
inicia API e web em terminais separados. Há uma alternativa com Prisma no Linux
para falhas do engine no Windows.

| Serviço de teste | Porta |
| --- | --- |
| Web | [3101](http://localhost:3101/hoje/) |
| API Zenith | [3102](http://localhost:3102/health) |
| NexusAuth | [3100](http://localhost:3100/health) |

Use as contas fictícias do roteiro. Na API, `/health` verifica o processo,
`/ready` verifica SQLite e NexusAuth, e `/auth/health` permite diagnosticar a
autenticação separadamente.

## Uploads

Em produção, configure `UPLOADS_DIR` com um caminho absoluto persistente.
Em desenvolvimento, o padrão é `apps/backend/uploads` na raiz do repositório.
As cotas por conta usam `UPLOADS_MAX_BYTES` (100 MiB) e
`UPLOADS_MAX_FILES` (200). Consulte [a operação da beta](docs/M3-BETA.md).

PNG, JPEG, GIF, WebP e PDF são identificados pela assinatura do arquivo. Ao
escolher um novo volume, preserve os nomes dos arquivos e os diretórios das
contas conforme a configuração documentada para a beta.

## Roadmap

- [Plano de produto](docs/PLANO-DE-PRODUTO-ZENITH.md) · próximos marcos e critérios de avanço.
- [Backlog](docs/BACKLOG-ZENITH.md) · prioridades, estado e evidência por ID.
- [Roteiro do piloto](docs/M2-PILOTO.md) · avaliação da rotina e registro do uso.
- [Preparação da beta](docs/M3-BETA.md) · verificação, configuração e recuperação do candidato.

## Contato

[GitHub](https://github.com/Breno-J-Oliveira) ·
[LinkedIn](https://www.linkedin.com/in/breno-j-oliveira-672619352/) ·
[Instagram](https://www.instagram.com/brenoov) ·
[X](https://x.com/BrenoJOliveira_)
