# Dependências da auditoria a061180

**Correção dos alertas de produção** Os 13 alertas restantes foram eliminados.
`npm audit --omit=dev` retornou zero alertas no monorepositório e no lockfile
isolado do NexusAuth. A varredura que inclui ferramentas de desenvolvimento
identificou 42 alertas adicionais, detalhados ao fim deste documento.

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

## Atualização conservadora executada

`npm update qs file-type baseline-browser-mapping --package-lock-only --ignore-scripts`
gerou o lockfile pelo npm. As mudanças efetivas foram
`qs 6.14.2 → 6.14.4` e `baseline-browser-mapping 2.10.42 → 2.11.44`.
O range de file-type permaneceu sem alteração.
Depois, `npm install --ignore-scripts --prefer-offline --no-audit --no-fund`
concluiu com código zero.

O novo audit retornou oito alertas altos e cinco moderados.
O processo retorna código diferente de zero enquanto esses alertas persistirem.
As atualizações de major e o downgrade de Prisma sugeridos pelo automatismo
ficam pendentes de uma revisão de compatibilidade.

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

## Alertas nas ferramentas de desenvolvimento

`npm audit` com dependências de desenvolvimento retornou 42 alertas,
sendo dois críticos, 11 altos, 28 moderados e um baixo. Essa contagem é
separada dos 13 alertas de produção corrigidos nesta etapa.
Entre os caminhos identificados estão Jest/ts-jest, Nest CLI, ESLint,
TypeScript ESLint, Webpack e Turbo. Os críticos incluem cross-spawn e
Handlebars. A lista completa foi registrada no JSON local da verificação.

Os ranges corrigidos de Glob e Minimatch exigem versões principais novas em
vários consumidores antigos. A modernização dessas ferramentas permanece
pendente, com validação dos respectivos comandos de teste, lint e build.
O estado do projeto mantém essa pendência explícita.

## Verificação da correção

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
