# Dependências da auditoria a061180

**Correção dos alertas de produção** Os 13 alertas restantes foram eliminados.
`npm audit --omit=dev` retornou zero alertas no monorepositório e no lockfile
isolado do NexusAuth.

**Correção das ferramentas em 14/12/2026** Os 42 alertas de desenvolvimento
também foram eliminados. A auditoria completa retornou zero alertas nos dois
lockfiles. A árvore instalada passou em `npm ls --all` sem dependências inválidas.

## Inventário anterior à correção

`npm audit --omit=dev --json` encontrou inicialmente oito alertas altos
e seis moderados no lockfile do monorepositório. A contagem agrega pacotes
afetados e dependentes. A classificação abaixo registra o caminho identificado
no código e os alertas do registro npm. A exploração das condições específicas
de cada advisory ainda precisa de validação própria.

| Pacote | Severidade inicial npm | Caminho identificado | Encaminhamento |
| --- | --- | --- | --- |
| @nestjs/common | Moderada | API Zenith e NexusAuth, dependência de file-type | Atualizar cadeia compatível e testar upload |
| @nestjs/core | Moderada | Bootstrap HTTP dos dois backends | Planejar atualização compatível dos pacotes Nest em conjunto |
| @nestjs/platform-express | Alta | Express, body-parser e Multer em requisições HTTP | Prioridade de atualização do stack HTTP |
| @nestjs/swagger | Moderada | Documentação NexusAuth habilitada fora de produção | Atualizar junto do Nest, conferir bootstrap em produção |
| body-parser | Alta | Processamento HTTP do Express | Avaliar advisories e limites efetivamente configurados |
| multer | Alta | Multipart em uploads e importação | Atualizar cadeia Nest e repetir rejeição, tamanho, abortos e isolamento |
| file-type | Moderada | Dependência transitiva Nest | Conferir chamadas de parsing e atualização aceita pelo pai |
| qs | Moderada | Parsing Express | Atualização dentro do range aplicada, há alerta remanescente no audit agregado |
| zod | Alta | DTOs e validação de configuração do NexusAuth | Migração de versão exige regressões de login, recuperação e 2FA |
| prisma | Alta | CLI do backend, migrações e geração | Revisar dependências da CLI, preservar compatibilidade com @prisma/client |
| @prisma/config | Alta | Configuração da CLI Prisma | Atualizar junto da CLI |
| deepmerge-ts | Alta | Cadeia @prisma/config | Validar entradas e versão da CLI em build/migração |
| effect | Alta | Cadeia @prisma/config | Validar versão da CLI e caminho de configuração |
| baseline-browser-mapping | Moderada | Ferramentas da construção web | Atualizada, alerta removido da contagem |

As referências consultadas descrevem condições específicas. O advisory de
body-parser sobre tamanho envolve uma configuração inválida do limite.
O advisory de Zod descreve consumo excessivo ao validar coleções.
Essas condições precisam ser confrontadas com os DTOs e limites do produto.
[body-parser](https://github.com/advisories/GHSA-v422-hmwv-36x6),
[Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).

## Primeira atualização conservadora

`npm update qs file-type baseline-browser-mapping --package-lock-only --ignore-scripts`
gerou o lockfile pelo npm. As mudanças efetivas foram
`qs 6.14.2 → 6.14.4` e `baseline-browser-mapping 2.10.42 → 2.11.44`.
O range de file-type permaneceu sem alteração.
Depois, `npm install --ignore-scripts --prefer-offline --no-audit --no-fund`
concluiu com código zero.

Naquela etapa, o audit retornou oito alertas altos e cinco moderados,
com código de saída diferente de zero. As versões principais sugeridas
pelo automatismo exigiram a revisão de compatibilidade descrita nas
correções posteriores.

## Verificações

A suíte integrada de 80 testes do backend passou nesta árvore, incluindo
propostas da IA, autenticação por dono, uploads e rotinas.
O lint web passou com zero erros e 28 avisos preexistentes.
O build web e a jornada com o candidato final estão registrados no
[relatório da execução](AUDITORIA-A061180-EXECUCAO.md).

## Correção dos 13 alertas de produção

As versões foram conferidas no registro npm e nos guias dos projetos.
Os manifests dos dois backends e ambos os lockfiles foram atualizados.

| Componente | Versão aplicada |
| --- | --- |
| Nest common, core e platform-express | 11.1.18 |
| Nest config / passport / swagger | 4.0.4 / 11.0.5 / 11.2.6 |
| Zod | 4.6.7 |
| RxJS | 7.8.2 |
| Multer | 2.5.0 |
| qs | 6.16.1 |
| path-to-regexp de Swagger | 8.4.2 |
| deepmerge-ts / Effect na cadeia Prisma | 8.0.0 / 3.22.1 |

Os overrides fixam transitivas corrigidas que os pacotes pais ainda solicitam
em versões anteriores. A configuração central ancora common, core e o adaptador
Express para a resolução dos peers usados pelo agendador e pelo limitador de
requisições. Os dois backends usam o mesmo RxJS para manter a compatibilidade
dos interceptores.

A CLI Prisma 6.19.3 do Zenith e a 5.22.0 do NexusAuth foram exercitadas com
geração dos clientes e migrações em fixtures. Os schemas e os dados do piloto
foram preservados.

O callback CORS recebeu tipos explícitos. A estratégia GitHub mantém o estado
de sessão com uma adaptação localizada à tipagem do provider. Um teste exerce
o redirecionamento com estado e a rejeição do callback com estado incorreto.
O Jest passou a usar configuração CommonJS para funcionar na instalação limpa
do monorepositório. As fixtures geram chave efêmera para 2FA e conferem a
resposta genérica de cadastro, incluindo igualdade para e-mail duplicado.

Referências consultadas incluem os guias de migração de Nest e Zod e o fluxo
OAuth do Passport.
[Nest](https://docs.nestjs.com/migration-guide),
[Zod](https://zod.dev/v4/changelog),
[Passport](https://www.passportjs.org/concepts/oauth2/authorization/).

## Inventário inicial das ferramentas de desenvolvimento

`npm audit` com dependências de desenvolvimento retornou 42 alertas,
sendo dois críticos, 11 altos, 28 moderados e um baixo. Essa contagem é
separada dos 13 alertas de produção corrigidos nesta etapa.
Entre os caminhos identificados estão Jest/ts-jest, Nest CLI, ESLint,
TypeScript ESLint, Webpack e Turbo. Os críticos incluem cross-spawn e
Handlebars. A lista completa foi registrada no JSON local da verificação.

Os ranges corrigidos de Glob e Minimatch exigiram a modernização dos pais
que usavam APIs anteriores. As correções e suas verificações estão abaixo.

## Verificação da correção de produção em `ff747d0`

- `npm ci --prefer-offline --no-audit --no-fund` passou em instalação limpa.
- Após o ajuste dos peers do adaptador HTTP, `npm install` e
  `npm ci --dry-run --ignore-scripts` validaram a árvore e o lockfile.
- Os dois clientes Prisma foram gerados, e as migrações SQLite e PostgreSQL
  foram exercitadas em cópias e serviços descartáveis.
- Os 80 testes do backend e os 31 testes de autenticação passaram.
- O lint web passou com zero erros e 28 avisos preexistentes. O build web passou.
- A imagem Docker de produção do NexusAuth foi construída a partir de seu
  lockfile próprio e iniciou saudável no projeto Compose de teste.
- Os dois audits de produção passaram com código zero.
- A jornada completa em Chromium passou em 83,7 s, incluindo confirmação de
  e-mail, recuperação de senha, sessão, tarefas, rotinas, calendário, propostas
  da IA, importação/exportação, uploads e isolamento entre contas.

O piloto ficou fora das instalações, migrações e limpezas de fixtures desta
rodada. Todos os commits permanecem locais.

## Correção das ferramentas de desenvolvimento

Os críticos foram tratados primeiro em `2d2be6f`, atualizando cross-spawn
para 7.1.1 e Handlebars para 4.7.10. Passaram a execução de argumentos com
espaços e aspas no Windows, a renderização escapada de template e a geração
simulada pelo Nest CLI.
[cross-spawn](https://github.com/advisories/GHSA-w3gc-668g-rf8f),
[Handlebars](https://github.com/advisories/GHSA-p8wg-vrv2-v86f).

| Ferramenta | Versão e decisão |
| --- | --- |
| Jest / ts-jest / tipos Jest | 30.5.2 / 29.4.15 / 30.0.0 |
| ESLint / configuração JS | 9.39.5 / 9.39.5, compatíveis com o plugin React usado pelo Next |
| TypeScript ESLint | 8.75.0, compartilhado pelos linters |
| Turbo | 2.11.14, com `pipeline` migrado para `tasks` |
| Glob | 15.0.3 nos consumidores modernos verificados |
| Minimatch | 11.0.13 nos consumidores modernos, API legada preservada na linha 3 |

Os demais patches foram aplicados nas faixas compatíveis de Ajv, fast-uri,
brace-expansion, browserslist, js-yaml 3, postcss-selector-parser, Terser e
Webpack. Os dois lockfiles foram gerados pelo npm. A resolução manteve as
verificações padrão de peers e terminou sem conflitos na árvore instalada.

Os overrides de Glob foram limitados aos consumidores cujas APIs utilizadas
foram conferidas. O Nest CLI usa `sync`, os consumidores Jest usam
`glob.sync`, e test-exclude usa a API assíncrona e a síncrona. Os testes
de assets, watch e cobertura exercitaram esses caminhos. Os overrides devem
ser revisados quando os pais publicarem dependências corrigidas.
[API Glob 15](https://github.com/isaacs/node-glob/blob/v15.0.3/src/index.ts),
[Migração Jest 30](https://jestjs.io/docs/upgrading-to-jest30).

O Turbo usa explicitamente o modo de ambiente loose para preservar a passagem
de variáveis que existia na versão 1. O lint do backend passou a usar flat config
e leitura sem autofix. O reparo automático permanece disponível em `lint:fix`.
As três ocorrências de lint corrigidas no agente mantêm os valores de fallback
para JSON inválido e usam `const` na referência `rows`.
[Migração Turbo](https://turborepo.dev/docs/crafting-your-repository/upgrading).

## Verificação final das ferramentas em 14/12/2026

| Verificação executada | Resultado |
| --- | --- |
| `npm audit --json` na raiz | Zero alertas, incluindo desenvolvimento |
| `npm audit --workspaces=false --json` no NexusAuth | Zero alertas, incluindo desenvolvimento |
| `npm ls --all --json` | Sem dependências inválidas |
| `npm ci --dry-run --ignore-scripts` | Lockfile validado |
| `npm run lint -- --concurrency=1 --force` | Quatro tarefas aprovadas, zero erros, cinco avisos backend e 28 web |
| `npm run build -- --concurrency=1 --force` | Três builds aprovados, cache ignorado |
| Testes Node do backend | 80 aprovados |
| `npm run test:e2e -- --runInBand --coverage` no NexusAuth | Quatro suítes, 32 testes aprovados |
| Nest CLI em fixture | Compilação, assets comuns/ocultos e watch com recompilação aprovados |
| Imagem Docker do NexusAuth | Instalação pelo lockfile próprio, build e saúde aprovados |
| Jornada Chromium | Aprovada em 92,8 s |

A cobertura coletada na autenticação foi de 55,55% das instruções,
1446 de 2603. O teste de TOTP usa relógio controlado por caso para evitar
expiração durante a requisição e cobre explicitamente a rejeição de código
expirado com desafio ainda válido.

A jornada autenticada cobre e-mail, recuperação, sessão, captura, planejamento,
rotinas, calendário, propostas, importação/exportação, upload e isolamento.
As verificações usaram exclusivamente as fixtures da auditoria. O banco do
piloto permaneceu preservado e a publicação continua dependente de autorização.
