# Dependências da auditoria a061180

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

Antes do lançamento, concluir as atualizações do stack HTTP e de Zod com os
testes do NexusAuth e reexecutar o audit. O relatório mantém a pendência
das oito altas explícita.
