# Preparação da beta do Zenith

## Armazenamento dos uploads

Defina `UPLOADS_DIR` como caminho absoluto e persistente antes de iniciar a API
em produção. A inicialização exige essa variável. No desenvolvimento, o padrão
é `apps/backend/uploads` na raiz do repositório, independente do diretório de execução.
Inclua essa pasta no backup, junto do banco, e ensaie a restauração em fixture.
O limite por conta é configurado por `UPLOADS_MAX_BYTES` (104857600) e
`UPLOADS_MAX_FILES` (200). O limite por arquivo é 10 MiB.
A cota usa serialização por conta no processo da API. Execute uma instância
gravadora por diretório até existir coordenação compartilhada de cotas.
PNG, JPEG, GIF, WebP e PDF são identificados pelo conteúdo. Arquivos antigos
compatíveis continuam acessíveis com o nome anterior.

## Limites HTTP da API

A API aplica um orçamento por conta e família de rotas. As janelas padrão
duram 60000 ms. Cada limite e janela pode ser configurado com um inteiro
positivo nas variáveis abaixo.

| Rotas | Configuração de requisições | Valor padrão | Configuração da janela em ms |
| --- | --- | --- | --- |
| `/uploads` e arquivos | `RATE_LIMIT_UPLOADS_REQUESTS` | 120 | `RATE_LIMIT_UPLOADS_WINDOW_MS` |
| `/ai/*` | `RATE_LIMIT_AI_REQUESTS` | 20 | `RATE_LIMIT_AI_WINDOW_MS` |
| `/chat/*` | `RATE_LIMIT_CHAT_REQUESTS` | 120 | `RATE_LIMIT_CHAT_WINDOW_MS` |
| `/routines/:id/generate-tasks` | `RATE_LIMIT_ROUTINE_GENERATION_REQUESTS` | 30 | `RATE_LIMIT_ROUTINE_GENERATION_WINDOW_MS` |

Ao ultrapassar o limite, a API responde com HTTP 429 e informa o tempo de
espera no cabeçalho `Retry-After-<grupo>`. Os contadores ficam em memória por
instância da API e reiniciam com o processo.


## Verificação de um candidato

O workflow [Verificar Zenith](../.github/workflows/verify.yml) valida instalação
pelo lockfile no Linux, migrações em SQLite descartável, regressões da API,
lint e build web. A jornada autenticada usa Chromium, banco descartável e duas
contas fictícias no NexusAuth. Cobre login, perda de resposta na captura, nova
tentativa sem duplicar, planejamento, conclusão, revisão, calendário,
criação de página sem perder a sessão e isolamento entre
contas. A revisão `df46ee9` também passou nas regressões de CSV com
Prisma e SQLite e na reimportação em navegador. O teste cobre arquivos legados
e preservação de linhas com vírgulas, aspas e quebras. A reimportação recusa
arquivos com títulos de base duplicados. [Execução do candidato](https://github.com/Breno-J-Oliveira/Zenith/actions/runs/48802746256)

| Etapa | Evidência para avançar |
| --- | --- |
| Piloto local | Diário de 14 dias, retorno espontâneo, esforço e abandonos comparados com a linha de base do M2. |
| Candidato técnico | SHA identificado, CI aprovado e recuperação repetível em fixture descartável. |
| Beta por convite | Piloto avaliado, staging autorizado e validado, recuperação medida, privacidade, contato e convites controlados. |

A aprovação do CI registra a etapa técnica. Os resultados do piloto e o aceite
de staging dependem dos ensaios próprios.

## Antes do primeiro convite

1. Fechar o piloto de 14 dias com o [registro do M2](M2-PILOTO.md). Reproduzir as
   falhas relevantes e decidir quais impedem o uso contínuo.
2. Escolher e autorizar um ambiente de staging separado, com URLs TLS e
   segredos próprios. Identificar o responsável por liberar versões e reverter.
   Configurar web, API, NexusAuth, armazenamento, origem autorizada e e-mail
   com valores exclusivos do ambiente.
3. Validar duas contas fictícias no domínio de staging. Cada uma deve ver
   apenas suas tarefas, rotinas, dados e arquivos. Testar cadastros, login,
   falhas de prontidão e a jornada de captura e conclusão no celular.
4. Confirmar backup e restauração em base descartável, incluindo auth,
   banco do produto e arquivos usados. Registrar versão restaurada, tempo
   medido e decisões de rollback.
5. Definir aviso de privacidade, retenção e canal de contato. Começar com
   convite revogável e acesso limitado à coorte do plano de produto.

## Configuração e recuperação

- Configure `ZENITH_WEB_ORIGIN` com a origem pública HTTPS exata da web,
  sem barra final. O endpoint de sessão usa essa origem para autorizar
  requisições e marcar os cookies como `Secure`. Defina `NEXUS_AUTH_URL` e
  `ZENITH_API_URL` se a web precisar usar endereços internos para alcançar as
  APIs. Valide login, recarga, rotação e logout atrás do proxy de staging.
- Defina `NODE_ENV=production` na API Zenith. Se a web e a API tiverem
  origens distintas, configure `CORS_ORIGINS` nas duas APIs com a origem
  completa da web, por exemplo `https://beta.zenith.example`. Confirme o
  preflight da origem autorizada e a ausência de autorização para outra
  origem. As requisições privadas continuam exigindo sessão.
- Verifique `/health` e `/ready` na API Zenith, `/health/ready` no NexusAuth e um
  login de ponta a ponta. Registre o commit e a versão da migração no
  registro de passagem de versão.
- Antes de liberar, preserve um backup cifrado do PostgreSQL do auth, um
  snapshot consistente do SQLite e os arquivos de upload. Mantenha chaves
  de assinatura do NexusAuth e chaves de criptografia sob controle de acesso.
  Documente se a recuperação exige novo login por perda de estado do Redis
  ou rotação de chaves. Ensaie em um ambiente separado e compare identidade,
  tarefas, acesso entre contas e integridade dos arquivos.
- Suspenda os convites diante de erro recorrente no login ou na captura, ou
  de qualquer perda, duplicação ou exposição de dados. O responsável pelo
  ambiente deve restaurar a versão anterior do código quando compatível com
  o schema atual. Se houver dano nos dados, preserve o estado para diagnóstico
  e ensaie o retorno a um backup isolado antes de trocar a base em uso.

## Transferência de páginas

O JSON 1.1.0 leva a hierarquia interna e os blocos de texto, títulos,
tarefas marcáveis e divisores. Ao importar, a prévia indica os blocos
incompatíveis e os vínculos omitidos. A confirmação cria cópias na conta
de destino e reimportar o mesmo arquivo preserva as cópias já existentes.
Arquivos 1.0.0 ainda aceitam os metadados de página do formato anterior.
## Ensaio de atualização e recuperação

1. Em ambiente descartável, fixe o SHA anterior e crie uma fixture com duas
   contas fictícias, tarefas de ambas e um arquivo privado. Registre IDs
   técnicos, contagens por conta, migrações aplicadas e SHA-256 do arquivo.
2. Gere o dump do PostgreSQL do NexusAuth com `pg_dump -Fc`, o snapshot online
   do SQLite com a função de backup do SQLite e uma cópia dos uploads.
   Restaure com `pg_restore` e os artefatos locais em instâncias isoladas.
   Registre a referência segura das chaves de teste usadas pelo NexusAuth.
3. Suba o candidato exato sobre a cópia restaurada. Confirme a prontidão,
   execute `PRAGMA integrity_check` no SQLite, confira os registros com os
   IDs de referência e repita login, leitura e captura com ambas as contas.
   Compare o SHA-256 do upload e confirme que só a conta proprietária consegue
   lê-lo. Se o Redis não foi restaurado, cheque o novo login das duas contas.
4. Volte ao build anterior na cópia de ensaio, depois de confirmar que o
   schema é compatível. Se a migração exigir restaurar os dados, ensaie com
   outra cópia do snapshot e registre a janela de escritas a reconciliar.
   Repita as verificações do passo anterior.
5. Guarde o SHA anterior e o do candidato, migrações, resultados por etapa,
   tempo do backup, duração da recuperação e idade do backup usado.
   Aceite a recuperação quando os dados de referência estiverem íntegros,
   não houver acesso cruzado e os tempos medidos respeitarem os limites
   acordados para a beta.

O CI usa as duas contas fictícias da jornada autenticada. Restaura o PostgreSQL
do NexusAuth em outro banco descartável e compara as contagens de contas e
sessões. No SQLite, cria uma cópia consistente, verifica integridade e vínculos
e compara as contagens de contas, tarefas e páginas. A jornada verifica que
só a conta proprietária lê o PNG privado. O ensaio restaura uma cópia do PNG
no caminho da conta e compara o SHA-256 com o original.

Para conferir um candidato, abra o run de **Verificar Zenith** no GitHub
Actions e confirme o SHA. No passo **Validar rotina móvel com NexusAuth e API
reais**, procure pelas confirmações de restauração do PostgreSQL e do SQLite,
pela mensagem **Upload privado fictício restaurado com SHA-256 idêntico** e
pelo tempo do ensaio. Registre o link do run, o SHA, os resultados e a duração.
Mantenha dumps, manifestos, credenciais, tokens e chaves fora do registro.

Ainda falta ensaiar a atualização sobre dados da versão anterior e o rollback
com o build anterior (Z-014, Z-015 e Z-089). Antes dos convites, repita o ensaio
no staging autorizado com TLS, SMTP e CAPTCHA configurados para o ambiente.

## Entrega de links de conta

- Configure `ACCOUNT_LINK_ORIGIN` com a origem HTTPS exata da web, sem barra
  final. No NexusAuth, defina `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` e, quando
  exigidos pelo servidor, `SMTP_USER` e `SMTP_PASS`. Use TLS direto na porta 465
  ou servidor com STARTTLS. Confirme que `REQUIRE_EMAIL_VERIFIED=true`.
- O cadastro web aguarda a confirmação do endereço com a senha do cadastro.
  Se a pessoa não reconhece essa senha, a recuperação pelo e-mail permite
  escolher outra e confirmar a posse do endereço. A pessoa pode solicitar
  outro link no login, inclusive após falha de entrega. O transporte registra
  a categoria da falha sem incluir destinatário ou token. A fila em memória
  é limitada e pode perder envios se o processo parar. Reenvio e recuperação
  são as rotas para pedir um novo link nessas condições.
- A redefinição revoga as sessões e os refresh tokens no NexusAuth. Nas rotas
  privadas, a API Zenith também consulta a sessão no NexusAuth. Se o serviço
  estiver indisponível, a API responde com HTTP 503. Valide a revogação e
  meça o tempo de resposta da jornada no staging.
- O CI usa um coletor SMTP descartável. A entrega em caixas reais, as
  configurações de remetente e as chaves reais de CAPTCHA exigem validação
  no staging. O perfil de produção usa e-mail e senha. Google e GitHub
  ficam indisponíveis nesse perfil enquanto o retorno social depender
  de tokens na URL. Em desenvolvimento, o formulário mostra somente
  os provedores configurados no NexusAuth.
- Para o cadastro, configure `NEXT_PUBLIC_TURNSTILE_SITE_KEY` no build web,
  `TURNSTILE_SECRET_KEY` no NexusAuth e `TURNSTILE_EXPECTED_HOSTNAME` com o
  hostname da web sem protocolo ou porta. O NexusAuth confere a ação
  `zenith_register` quando o hostname esperado está configurado. Teste
  sucesso, expiração e nova tentativa. Use chaves exclusivas do ambiente.

## Evidência local

- A checagem de CORS passou via HTTP. A origem permitida recebeu o cabeçalho
  de autorização no preflight. A origem externa ficou sem o cabeçalho.
  A API respondeu HTTP 200 em `/ready`.
- Em ambiente descartável, o PostgreSQL foi restaurado com pg_restore e o
  Prisma confirmou as quatro migrações. O SQLite manteve as tarefas e passou
  nas checagens de integridade. O upload recuperado manteve o SHA-256, com
  acesso restrito à conta proprietária.
- O NexusAuth demorou a ficar pronto nas duas primeiras tentativas. Após
  verificar as migrações e inicializar a aplicação diretamente com novas
  chaves de teste, duas contas fizeram login e a API preservou identidades,
  tarefas e isolamento. O backup levou cerca de 120 s e a recuperação
  bem-sucedida, 118 s. Repita a recuperação no staging antes dos convites.
- A atualização de `proxy-addr` para 2.0.8 e do bcrypt para 6.0.0 removeu
  dois alertas críticos. O bcrypt 6 validou um hash gerado pela versão 5 em
  contêiner Linux.
- No candidato com Next.js 16, a auditoria da árvore de produção caiu
  de 25 para 12 alertas altos e de 39 para 5 moderados, com zero críticos.
  O CLI do shadcn e pacotes do Tiptap saíram da árvore por falta de uso.
  Os lockfiles passaram a usar `ip-address` 10.7.6 e `source-map-js` 1.2.4
  onde aplicável. Na mesma auditoria, a instalação isolada do NexusAuth
  registrou zero críticos, 9 altos e 4 moderados. Esses números antecedem
  a integração do Nodemailer 10.6.1 para os e-mails de conta.
- Rode `npm audit --omit=dev` no workspace e na raiz isolada do NexusAuth
  antes de liberar uma versão. Avalie os alertas restantes conforme os
  caminhos usados em produção. Antes dos convites, faça os mesmos fluxos
  de e-mail com o domínio, remetente e CAPTCHA do staging.

## Primeira sessão da beta

Oriente cada participante a capturar uma tarefa fictícia, encontrá-la na Caixa
de Entrada, trazê-la para Hoje, concluir e consultar a revisão. Peça que volte
no dispositivo habitual para planejar um dia real. Registre bloqueios,
alternativas usadas e dúvidas espontâneas. A contagem de retorno usa uma ação
na segunda semana, conforme o plano de produto.

## Evidência da coorte

Registrar, sem conteúdo das tarefas, o número de pessoas convidadas, ativadas
e que retornaram com uma ação na segunda semana. Anotar bloqueios de acesso,
abandono, problemas de privacidade e custo de suporte. A decisão de ampliar
acesso exige o resultado real desse período e o aceite de segurança e recuperação.
