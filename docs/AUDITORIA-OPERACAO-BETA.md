# Ensaio de atualização e recuperação da beta

A Entrega 13 prepara o ensaio com dados fictícios. O roteiro de staging depende
de autorização específica e de um ambiente separado. Use versões fixadas pelo
SHA completo em todas as verificações.

## Ensaio local de SQLite e uploads

Execute a partir da raiz do repositório, com Git e Node.js 24 disponíveis.
Escolha como anterior o último SHA aprovado. O candidato deve descender dele
e ambos devem estar no repositório local.

```bash
previous="$(git rev-parse HEAD~1)"
candidate="$(git rev-parse HEAD)"
node scripts/rehearse-release.cjs "$previous" "$candidate"
```

O script lê as migrações SQLite dos dois SHAs. Cria em TEMP duas contas, uma
rotina e uma tarefa vinculada para cada conta e um PNG privado da primeira.
Cria o snapshot online e copia o arquivo. Restaura os dois artefatos para o
candidato, aplica só as migrações novas e verifica IDs, vínculos, contagens,
integridade e SHA-256. Restaura o mesmo snapshot em outra pasta para verificar
a volta ao schema anterior. Falha se uma migração já registrada mudar ou se
houver divergência de dados.

Registre os dois SHAs, a lista ou contagem de migrações, as contagens e o hash.
O resultado inclui duração em milissegundos do backup, da restauração no candidato
e da restauração para rollback. Essas durações usam uma amostra pequena.
O diretório indicado ao fim contém somente artefatos fictícios para inspeção.

O ensaio executado em 13/12/2026 comparou `970364a` com `9fdde9b`,
aplicando as duas migrações novas sobre as seis anteriores.
As duas contas, duas tarefas, duas rotinas e o hash do PNG foram preservados.
O backup levou 210 ms, a restauração do candidato 208 ms e a restauração
do rollback 386 ms. Os SHAs completos e as limitações estão no
[relatório de execução](AUDITORIA-A061180-EXECUCAO.md).

## Ensaio completo em ambiente descartável

O script local verifica os artefatos SQLite e uploads. O passo de recuperação
do [GitHub Actions](../.github/workflows/verify.yml) também testa dump e restore
do PostgreSQL do NexusAuth com Mailpit e contas fictícias. A troca das versões
dos serviços e a prontidão de staging precisam das verificações abaixo.

1. Separe builds do SHA anterior e do candidato. Em cada checkout limpo, rode
   `npm ci`, gere o Prisma Client e compile com os comandos da [CI](../.github/workflows/verify.yml).
   Use novas pastas de banco e uploads, novas chaves de teste e um projeto
   Compose isolado equivalente ao de teste da CI. Configure `DATABASE_URL` e
   `UPLOADS_DIR` com caminhos absolutos no ambiente descartável. Valide a
   identidade do ambiente e dos caminhos antes de iniciar qualquer serviço.
2. Inicie o SHA anterior. Cadastre duas contas fictícias pelo NexusAuth,
   crie uma tarefa e uma rotina por conta, gere uma ocorrência e faça um
   upload PNG na conta A. Registre os IDs técnicos por conta, as contagens
   de tarefas e rotinas e o SHA-256 obtido no download. Confirme que B
   recebe HTTP 404 para a URL do arquivo de A e que os itens de A e B não
   aparecem na listagem da outra conta.
3. Suspenda as escritas do ensaio e cronometre o backup. Faça dump do
   PostgreSQL de teste com `pg_dump -Fc --no-owner`, backup do SQLite pela API
   de snapshot e cópia dos uploads. Guarde as chaves de teste ou a referência
   segura para recuperá-las. Cronometre a restauração em instâncias separadas
   com `pg_restore --exit-on-error --no-owner`, SQLite e uploads. Compare
   contagens de usuários e sessões no PostgreSQL, integridade no SQLite e o
   hash do arquivo. Registre a idade do backup no momento da restauração.
4. Aplique as migrações do candidato na cópia restaurada. Inicie os serviços
   do candidato e cronometre até `/ready` e novo login funcionarem. Repita as
   verificações das duas contas, compare as contagens e teste uma nova captura
   em cada conta. Se o Redis não tiver sido restaurado, entre novamente.
5. Ensaie o rollback. Use o build anterior com o estado atual somente se
   houver compatibilidade comprovada de schema e comportamento. Para migração
   incompatível, use uma segunda cópia do backup anterior e registre quais
   escritas posteriores precisam ser reconciliadas. Repita login, isolamento,
   recuperação do upload e contagens. Cronometre desde a decisão de rollback
   até a prontidão e a primeira captura validada.
6. Decida com o responsável do ambiente os limites de tempo de recuperação
   e de perda aceitável antes de convidar a coorte. Dados íntegros,
   isolamento preservado, duas contas funcionais e os tempos medidos dentro
   dos limites acordados são as condições para avançar.

## Checklist de staging

- **TLS e sessão.** Confirme a cadeia TLS, o redirecionamento HTTP → HTTPS e
  `ZENITH_WEB_ORIGIN` como origem HTTPS exata, sem barra final. Teste login,
  recarga e logout. Confirme cookies de sessão `Secure` e `HttpOnly`.
- **CORS.** Configure `CORS_ORIGINS` das duas APIs com a origem exata da web.
  Teste preflight com a origem autorizada e com uma origem descartável.
  Confirme o cabeçalho da origem autorizada e sua ausência para a outra.
- **SMTP.** Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`,
  `ACCOUNT_LINK_ORIGIN` e as credenciais pelo armazenamento de segredos do
  ambiente. Com `REQUIRE_EMAIL_VERIFIED=true`, confirme cadastro, reenvio
  e recuperação em caixas de teste. Os links devem abrir na origem HTTPS
  aprovada. Registre a entrega sem copiar tokens.
- **Turnstile.** Use `NEXT_PUBLIC_TURNSTILE_SITE_KEY` no build web e configure
  `TURNSTILE_SECRET_KEY` e `TURNSTILE_EXPECTED_HOSTNAME` no NexusAuth.
  Teste ação real com token válido e rejeição de token ausente ou inválido.
- **Prontidão.** Exija HTTP 200 em `/health` e `/ready` do Zenith e em
  `/health/ready` do NexusAuth. Registre SHA, versão de migrações, estado
  dos serviços, resultado das duas contas e duração do ensaio.

## Decisão proposta para o banco da aplicação

| Opção | Vantagem | Custo operacional |
| --- | --- | --- |
| SQLite | Backup online simples e operação local com poucos componentes | Uma instância de escrita, volume persistente e ensaio de recuperação no mesmo formato |
| PostgreSQL | Concorrência de escrita e operação compartilhada por múltiplas instâncias | Novo ciclo de migrações, serviço persistente, credenciais, backups e monitoração |

Mantenha o SQLite para um piloto de instância única. Reavalie antes de
adicionar réplicas ou se a beta apresentar contenção frequente de escrita,
necessidade de alta disponibilidade ou recuperação incompatível com os
limites acordados. O PostgreSQL do NexusAuth tem seu próprio ciclo de backup
e permanece separado do banco da aplicação.

Se a migração for aprovada, crie um schema PostgreSQL versionado a partir
do Prisma. Ensaie em cópia, congelando escritas durante a transferência.
Valide órfãos antes da carga. Preserve IDs e relações, importe usuários
antes das entidades dependentes e confira contagens por tabela e conta.
Compare também datas civis, referências de rotina, metas e marcos,
isolamento e SHA-256 dos uploads. Publique a matriz de contagens e ensaie
o retorno ao SQLite com reconciliação explícita das escritas posteriores.
Troque o banco somente após a aprovação do responsável e a validação da
restauração em ambiente separado.
