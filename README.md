<div align="center">
  <img src="https://raw.githubusercontent.com/Breno-J-Oliveira/Zenith/main/assets/svg/logo%2016x9.svg" width="112" alt="Símbolo do Zenith" />
  <h1>Zenith</h1>
  <p><strong>Um workspace para transformar ideias em uma rotina organizada.</strong></p>
  <p>Capture tarefas, planeje seu dia, acompanhe rotinas e organize informações em um só lugar.</p>
  <p>
    <a href="https://github.com/Breno-J-Oliveira/Zenith/actions/workflows/verify.yml"><img src="https://github.com/Breno-J-Oliveira/Zenith/actions/workflows/verify.yml/badge.svg" alt="Verificações do Zenith" /></a>
    <img src="https://img.shields.io/badge/Node.js-24-339933?style=flat&logo=nodedotjs&logoColor=white" alt="Node.js 24" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat&logo=typescript&logoColor=white" alt="TypeScript 5" />
    <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/NestJS-11-E0234E?style=flat&logo=nestjs&logoColor=white" alt="NestJS 11" />
  </p>
</div>

---

## Sobre o projeto

O **Zenith** é um workspace pessoal de organização e produtividade. A proposta é reduzir a distância entre registrar algo que precisa ser feito e transformar esse registro em um plano claro de execução.

A experiência é estruturada em torno de uma jornada simples: capturar uma tarefa na **Caixa de Entrada**, decidir quando ela será realizada, acompanhar o que precisa ser feito em **Hoje** e revisar o progresso ao longo da semana. Quando necessário, o workspace também permite organizar informações em páginas, metas e bases personalizadas.

O projeto reúne uma aplicação web, uma API própria e um serviço centralizado de autenticação em uma arquitetura monorepo.

## Funcionalidades

| Área | Recursos |
| --- | --- |
| **Caixa de Entrada e Hoje** | Captura rápida, triagem por data, tarefas atrasadas, conclusão e reabertura de tarefas. |
| **Revisão e relatórios** | Visão dos últimos sete dias e dos próximos compromissos, considerando as datas planejadas e o estado atual das tarefas. |
| **Rotinas e calendário** | Recorrências diárias, semanais e mensais; geração de ocorrências; pausa, reagendamento e opção de pular uma ocorrência. O calendário reúne tarefas, rotinas e compromissos. |
| **Metas e organização** | Metas com marcos, páginas hierárquicas com blocos e bases personalizadas com propriedades, registros e visualizações configuráveis. |
| **Busca e assistência** | Busca global, notificações, briefing e chat opcional com integração ao Gemini. |
| **Conta e dados** | Sessões integradas ao NexusAuth, importação e exportação autenticadas em JSON e CSV, prévia de importação e uploads privados. |

## Arquitetura

O Zenith utiliza uma arquitetura separada por responsabilidades. A aplicação web concentra a experiência do usuário; a API gerencia as funcionalidades e os dados do workspace; e o NexusAuth centraliza a autenticação.

```mermaid
flowchart TD
    U[Usuário] --> WEB[Web App<br/>Next.js + React]
    WEB --> API[API Zenith<br/>NestJS + Prisma]
    WEB --> AUTH[NexusAuth<br/>NestJS]
    API --> AUTH
    API --> DB[(SQLite<br/>Dados do workspace)]
    AUTH --> PG[(PostgreSQL)]
    AUTH --> REDIS[(Redis)]
    API -. Integração opcional .-> AI[Google Gemini]
    API --> FILES[Uploads privados]
```

### Stack tecnológica

| Camada | Tecnologias |
| --- | --- |
| **Frontend** | Next.js 16, React 19, TypeScript, Tailwind CSS 3, FullCalendar |
| **API principal** | NestJS 11, TypeScript, Prisma 6, SQLite |
| **Autenticação** | NexusAuth, NestJS 11, Prisma 5, PostgreSQL, Redis, JWT e JWKS |
| **Monorepo** | npm Workspaces, Turborepo e pacote compartilhado |
| **Qualidade** | GitHub Actions, ESLint, testes automatizados e verificações em navegador |
| **Aplicação desktop** | Configuração Tauri 2 em desenvolvimento |

## Plataformas e estágio atual

| Plataforma | Situação |
| --- | --- |
| **Web** | Cliente funcional e responsivo, utilizado como base para o piloto. |
| **Desktop** | Estrutura Tauri presente no projeto; empacotamento, instalação e distribuição ainda precisam de validação. |
| **Mobile nativo** | Planejado. No momento, o acesso pelo celular é feito pelo navegador. |

O Zenith ainda não é apresentado como um produto público pronto para distribuição. A evolução está documentada em marcos, com validações técnicas e critérios de avanço antes de cada etapa de liberação.

## Executar localmente

O ambiente de desenvolvimento utiliza **Node.js 24**, npm, **PowerShell 7** e Docker com Docker Compose. O roteiro de configuração prepara serviços de teste independentes, com PostgreSQL e Redis para o NexusAuth e SQLite para a API do Zenith.

Consulte o guia completo antes de iniciar:

**[Guia de ambiente local — M1](docs/M1-AMBIENTE-LOCAL.md)**

O roteiro configura os serviços e explica como iniciar a autenticação, a API e a aplicação web em terminais separados. Os endereços locais utilizados são:

| Serviço | Endereço |
| --- | --- |
| Web | http://localhost:3101/hoje/ |
| API Zenith | http://localhost:3102/health |
| NexusAuth | http://localhost:3100/health |

Use exclusivamente contas e dados fictícios no ambiente de verificação descrito no guia.

## Validação e qualidade

O repositório inclui um workflow de integração contínua no GitHub Actions para instalar dependências pelo lockfile, validar migrações, executar testes, verificar o lint e o build web e realizar jornadas automatizadas em navegador.

Também há relatórios técnicos que registram as verificações realizadas em ambientes isolados e com dados fictícios. Esses registros ajudam a acompanhar o que foi testado, as limitações conhecidas e os pontos que ainda dependem de validação em ambiente de destino.

- [Execução da auditoria técnica](docs/AUDITORIA-A061180-EXECUCAO.md)
- [Auditoria de dependências](docs/AUDITORIA-DEPENDENCIAS.md)
- [Auditoria de operação da beta](docs/AUDITORIA-OPERACAO-BETA.md)

As verificações documentadas não equivalem a uma liberação em produção. A integração com o provedor Gemini real, testes em dispositivos físicos e validação de staging permanecem etapas separadas.

## Armazenamento de arquivos

Os uploads utilizam um diretório configurável por `UPLOADS_DIR`. Para ambientes que precisem preservar arquivos entre reinicializações, configure um caminho absoluto e persistente.

Os limites podem ser ajustados por:

- `UPLOADS_MAX_BYTES`: limite total em bytes por conta (padrão de 100 MiB).
- `UPLOADS_MAX_FILES`: quantidade máxima de arquivos por conta (padrão de 200).

Consulte o [guia de operação da beta](docs/M3-BETA.md) para detalhes de configuração e recuperação.

## Documentação

O desenvolvimento do Zenith é acompanhado por documentação de produto, engenharia e validação.

| Documento | Conteúdo |
| --- | --- |
| [Plano de produto](docs/PLANO-DE-PRODUTO-ZENITH.md) | Problema, proposta, jornada, pesquisa e decisões de produto. |
| [Backlog](docs/BACKLOG-ZENITH.md) | Prioridades, estado das entregas e critérios de aceite. |
| [Ambiente local — M1](docs/M1-AMBIENTE-LOCAL.md) | Dependências e configuração para executar o projeto. |
| [Piloto — M2](docs/M2-PILOTO.md) | Roteiro de avaliação da experiência e registro de uso. |
| [Beta — M3](docs/M3-BETA.md) | Preparação, verificações e recuperação do candidato. |
| [Sistema de design](docs/design-system.md) | Diretrizes visuais e componentes da interface. |

## Contato

**Breno J. Oliveira**

[GitHub](https://github.com/Breno-J-Oliveira) · [LinkedIn](https://www.linkedin.com/in/breno-j-oliveira-672619352/) · [Instagram](https://www.instagram.com/brenoov) · [X](https://x.com/BrenoJOliveira_)
