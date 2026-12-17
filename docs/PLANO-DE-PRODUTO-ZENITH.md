# Plano de produto do Zenith

**Plano iniciado em 20/11/2026 · estado técnico atualizado em 13/12/2026 na branch `fix/auditoria-a061180`**

[Backlog priorizado e critérios de aceite](BACKLOG-ZENITH.md)

## 1. Problema e proposta

**Problema.** Quando surge uma tarefa no meio do estudo, trabalho ou deslocamento, é preciso conseguir registrá-la sem interromper o que se está fazendo. Mais tarde, ela precisa aparecer em um lugar confiável para decidir quando agir. Se registrar exige organizar tudo na hora, ou se o que foi registrado some entre páginas, agenda e chat, a pessoa volta às ferramentas que já usa.

**Público inicial.** Breno é o primeiro usuário. O segmento para investigar depois são adultos que conciliam estudo e trabalho, organizam a própria agenda em português e alternam entre computador e celular. A frequência, o volume de tarefas e as ferramentas usadas hoje serão medidos na linha de base. A existência de demanda no segmento segue em aberto.

**Promessa.** Anote em segundos, decida quando fazer e veja o que cabe no dia. O Zenith oferece uma Caixa de Entrada e um painel Hoje prontos para uso. Páginas e bases personalizadas dão contexto quando houver necessidade. A IA pode sugerir estrutura ou mudanças, com decisão explícita do usuário para ações com consequências.

**Jornada diária.** Capturar “Revisar slides de redes” no celular → guardar sem data → triar para Hoje ou outro dia → abrir Hoje e ver a tarefa ao lado de rotinas e compromissos → concluir ou reagendar → revisar o que ficou pendente. A revisão semanal ajuda a decidir o que carregar, arquivar ou transformar em rotina.

**Por que agora.** A base técnica já tem tarefas, calendário e páginas. A próxima decisão de investimento depende de observar uso repetido e ganho de tempo antes de ampliar plataformas, integrações ou serviços pagos. Retenção, preço e receita continuam hipóteses.

**Restrições.** Começar pela web responsiva, reaproveitar a stack, validar com dados fictícios no diagnóstico e preservar os dados locais. Agenda, notas e chat podem conter informações pessoais. A captura e o planejamento da primeira fatia devem funcionar mesmo com o provedor de IA indisponível.

**Perguntas para validar.** Em quais situações o celular ganha do computador? Quantas anotações exigem data na captura? O que leva a voltar espontaneamente? O que vale revisar toda semana? Em que ponto lidar com conflito manualmente passa a custar mais que revisar uma sugestão de IA?

## 2. Diagnóstico do checkout

**Execução** indica teste ou comportamento observado. **Código** indica capacidade identificada por leitura. A aprovação técnica em fixture antecede a medição de uso, o ensaio no ambiente de destino e a liberação. Veja os [estados detalhados por ID](BACKLOG-ZENITH.md#estado-por-id) e a [execução da auditoria](AUDITORIA-A061180-EXECUCAO.md).

| Área | Estado atual e evidência | Consequência para o plano |
| --- | --- | --- |
| Setup, sessão e identidade | **Execução.** O roteiro M1 verificou prontidão, login e isolamento com duas contas fictícias. O checkout atual tem sessão web com cookies HttpOnly e retomada após recarga verificada na versão `0b763a1`. [Ambiente M1](M1-AMBIENTE-LOCAL.md) · [Piloto M2](M2-PILOTO.md) | Repetir a verificação no candidato de staging. A alternativa Linux para o engine Prisma está documentada. |
| Captura, tarefas e Hoje | **Execução.** Captura por Enter, retry após perda da resposta, triagem, conclusão e reabertura após recarga passaram com duas contas e viewport estreito. Hoje continua útil se o briefing falhar. O checkout auditado inclui atrasadas e navegação da jornada por teclado. [Piloto M2](M2-PILOTO.md) · [Entregas 1 e 6](AUDITORIA-A061180-EXECUCAO.md) | A primeira fatia está demonstrada tecnicamente. Medir esforço e retorno no piloto com critérios explícitos. |
| Calendário e recorrência | **Execução.** Geração automática, deduplicação concorrente, frequência de lembretes, validação de datas e reagendamento por formulário passaram nas entregas 2–5. A entrega 9 preserva histórico e grava a ocorrência pulada como cancelada. O skip passou no navegador, com verificação focada de exclusão no backend. [Entregas 2–5 e 9](AUDITORIA-A061180-EXECUCAO.md) | Repetir a jornada que inclui excluir pela interface. Confirmação de reagendamento de série e fuso por conta continuam no backlog. |
| Metas, páginas, bases e revisão | **Código e execução parcial.** Há metas com marcos, hierarquia e blocos de páginas, registros em bases tipadas e revisão de sete dias. A jornada cobre revisão e fluxos representativos de páginas e bases. [Piloto M2](M2-PILOTO.md) · [Preparação de beta](M3-BETA.md) | A revisão usa a data planejada e o estado atual da tarefa. Histórico de adiamentos e sinais de uso permanecem hipóteses de produto. |
| Transferência e arquivos | **Execução em fixture.** JSON atômico, CSV protegido, assinaturas de upload, cotas e limites HTTP passaram nos testes e na jornada autenticada. [Auditoria](AUDITORIA-A061180-EXECUCAO.md) | A cota atual exige uma instância gravadora por diretório. O ambiente de publicação precisa de volume persistente e recuperação validada. |
| Chat e IA | **Execução em fixture.** As dez ferramentas de escrita geram propostas. Confirmação, rejeição, idempotência, rollback e isolamento passaram com SQLite, provedor simulado e teclado no Chromium. [Auditoria](AUDITORIA-A061180-EXECUCAO.md) | Validar o provedor Gemini real em ambiente autorizado e acompanhar compreensão das propostas no piloto. |
| Operação, CI e plataformas | **Código e execução parcial.** Web Next.js 16/React 19, API NestJS 11 com Prisma 6/SQLite e NexusAuth com PostgreSQL/Redis. O workflow raiz prevê instalação limpa, migração, testes, build e jornada Chromium. O Docker foi recuperado e as jornadas integradas de E9–E11 passaram. [README](../README.md) · [CI](../.github/workflows/verify.yml) · [Auditoria](AUDITORIA-A061180-EXECUCAO.md) | A web é o cliente do piloto. Desktop e mobile nativo seguem pendentes. Staging, recuperação operacional e lançamento dependem de gate próprio. |

## 3. Pesquisa de produto

A coluna de fatos descreve capacidades documentadas pelos fornecedores, consultadas em 20/11/2026. As adaptações são propostas do Zenith. O custo é uma estimativa relativa de engenharia e verificação, incluindo UI, persistência e casos de erro quando aplicáveis. A pesquisa documental não mede velocidade, facilidade real ou preferência.

| Fluxo | Fato observado e problema que resolve | Adaptação e custo no Zenith |
| --- | --- | --- |
| Captura rápida | **Todoist** oferece Quick Add, interpreta datas no texto e usa Inbox como destino padrão quando o projeto ainda não foi escolhido. **TickTick** tem adição rápida e permite cancelar o reconhecimento de uma data. Resolve a interrupção por excesso de campos. [Quick Add](https://www.todoist.com/help/todoist/features/use-task-quick-add-in-todoist-va4Lhpzz) · [Inbox](https://www.todoist.com/help/todoist/get-started/get-started-with-todoist-OgNNJR) · [TickTick Add Tasks](https://help.ticktick.com/articles/7055782422935240704) | **Médio.** Campo único, tarefa sem data e confirmação baseada no ID persistido. Interpretação em pt-BR entra depois como sugestão editável, com testes de datas ambíguas, fuso e custo de provedor se aplicável. |
| Configuração e contexto | **Notion** mostra os mesmos registros em layouts diferentes e aceita links para bases com filtros e ordenação próprios. Resolve a necessidade de rever um conjunto sob várias perspectivas. [Views e filtros](https://www.notion.com/help/views-filters-and-sorts) | **Médio para vistas prontas**, alto para relações e filtros arbitrários. Adotar Caixa de Entrada, Hoje e Semana como recortes dos mesmos dados. Uma base personalizada continua disponível quando o usuário precisa estruturar algo além de tarefas. |
| Planejamento do dia | **Todoist** agrega tarefas datadas em Today e permite planejar dias futuros em Upcoming. O layout de calendário e o time blocking têm condições de plano na documentação. Resolve a visão dispersa do que já foi assumido. [Today](https://www.todoist.com/help/todoist/get-started/plan-your-day-with-the-today-view-UVUXaiSs) · [Upcoming](https://www.todoist.com/help/todoist/get-started/plan-your-week-with-the-upcoming-view-OKOg1mR8) | **Médio.** Mostrar compromissos com hora, tarefas do dia e poucas prioridades escolhidas. Separar data de trabalho de prazo real só depois de observar confusão no piloto. |
| Recorrência | **Notion** gera novas entradas com templates recorrentes. **Todoist** avança uma tarefa recorrente para a próxima data após conclusão e documenta diferenças entre ciclos. Resolvem a repetição manual, com modelos diferentes. [Templates recorrentes](https://www.notion.com/help/guides/automate-work-repeating-database-templates) · [Recorrência Todoist](https://www.todoist.com/help/todoist/features/introduction-to-recurring-dates-YUYVJJAV) | **Alto.** Aproveitar a separação rotina/ocorrência para preservar histórico. Começar com frequência simples e pular uma ocorrência, com chave única, fuso e política de edição de série. |
| Calendário | **Notion** exibe registros de base por data. **TickTick** permite exibir ciclos, hábitos e registros de foco na agenda. **Todoist** documenta limites ao sincronizar recorrência com Google/Outlook. Resolvem a leitura da capacidade, e as diferenças de sincronização mostram custo do escopo externo. [Notion Calendar view](https://www.notion.com/help/calendars) · [TickTick Calendar View Options](https://help.ticktick.com/articles/7055782085826445312) · [Integração Todoist](https://www.todoist.com/help/todoist/integrations/use-the-calendar-integration-rCqwLCt3G) | **Médio** para agenda interna com troca de data e alternativa ao arrastar. **Alto** para sync bidirecional, que exige OAuth, reconciliação e políticas para recorrência. Validar conflito interno primeiro. |
| Hábitos | **TickTick** permite check-in, ajuste de frequência e exibição opcional na lista Hoje. Resolve o registro de práticas repetidas com histórico. [TickTick FAQ](https://help.ticktick.com/articles/7055792921664028672) | **Médio.** Se o piloto mostrar necessidade, testar check-in como ação sobre uma ocorrência. Só separar hábito de rotina quando frequência, histórico ou unidade de progresso exigirem outro modelo. |
| Foco | **TickTick** oferece Pomodoro, cronômetro e distribuição de tempo de foco. Resolve iniciar uma sessão e reconhecer quanto tempo foi dedicado. [TickTick Widgets](https://help.ticktick.com/articles/7055780404896202752) · [TickTick Help](https://help.ticktick.com/) | **Médio** para temporizador vinculado à tarefa, retomável após recarregar, com política de pausa. Distribuição avançada e execução em segundo plano precisam de validação adicional. |
| Revisão | **TickTick** mostra tarefas concluídas no calendário e widgets de distribuição semanal. **Notion** permite salvar uma vista com filtros e ordenação. Resolvem recuperar contexto e organizar o próximo período. [TickTick Calendar View Options](https://help.ticktick.com/articles/7055782085826445312) · [Views e filtros](https://www.notion.com/help/views-filters-and-sorts) | **Médio.** Revisão semanal com concluídas, adiadas e itens da Caixa de Entrada envelhecidos. Depende de histórico consistente e deve terminar com uma decisão sobre o que segue. |
| Celular | **Notion** recebe páginas compartilhadas pela folha nativa de iOS/Android. **TickTick** documenta atalhos e widgets para adicionar e acompanhar ações. Resolvem a distância entre lembrar e registrar, inclusive fora do app. [Notion Web Clipper](https://www.notion.com/en-gb/help/web-clipper) · [TickTick Widgets](https://help.ticktick.com/articles/7055780404896202752) | **Médio** na web responsiva, incluindo teclado virtual e conexão instável. **Alto** para share targets, widgets nativos e sincronização offline. Priorizar quando as perdas de captura no celular forem observadas. |

### Hipóteses e decisão

| Hipótese | Como tentar refutar | Decisão prevista |
| --- | --- | --- |
| Capturar primeiro e organizar depois reduz esforço no celular. | Comparar tempo e abandonos com o método atual, segmentados por dispositivo. Checar se a Caixa de Entrada fica esquecida. | Se a captura for rápida e a triagem acumular, testar lembrete contextual ou data opcional visível antes de adicionar campos. |
| Hoje vira ponto de retorno quando combina agenda e tarefas com clareza. | Medir dias com abertura espontânea e ação, e registrar quando o usuário consulta outra agenda para decidir. | Se a ausência de compromissos externos dominar, testar uma fonte de calendário somente leitura antes de sincronização completa. |
| Reutilizar vistas preserva a flexibilidade do Notion com menos configuração inicial. | Observar pedidos de personalização. Ver se categorias simples e links para páginas já bastam. | Adicionar apenas a configuração que desbloquear casos repetidos. |
| IA agrega valor quando a proposta é verificável. | Em sessão posterior, comparar tarefa manual e sugestão confirmável pelo tempo, correções e confiança. | Manter IA opcional. Só liberar escrita assistida após isolamento, validação e confirmação idempotente. |

## 4. Roadmap com quatro marcos

As fases são gates de evidência. M1 passou em ambiente local isolado. A jornada técnica de M2 passou em fixture, e a avaliação de uso diário continua sob os critérios do piloto. M3 tem roteiro, CI e ensaios anteriores em fixture, com aceite do candidato e do ambiente de staging ainda pendentes. M4 depende da beta. Consulte [o estado por ID](BACKLOG-ZENITH.md#estado-por-id).

| Marco | Entregas | Dependências e riscos | Verificações e critério de avanço |
| --- | --- | --- | --- |
| **M1 · Estabilizar o que existe** | Setup de web/API/auth reproduzível, banco descartável com duas contas fictícias, contrato de identidade e verificação de base. Inventariar registros de demonstração antes de decidir destino. | Docker/WSL ou alternativa isolada acordada, Prisma separado por serviço, JWKS e configuração local. Riscos de dependências da máquina, fixtures sobre dados existentes e identidade fixa. | Repetir em ambiente limpo, ver saúde de API e auth, login e retorno a Hoje, reload/expiração e recusa de acesso cruzado. Checagens de código sem modificar fontes. Avançar com demo reproduzível e fluxo da primeira fatia usando identidade real da conta. |
| **M2 · Tornar útil para a rotina** | Captura → Caixa de Entrada → triagem → Hoje → conclusão/desfazer. Data/fuso comum, rotinas previsíveis e revisão semanal mínima. Web por toque e teclado, registro de piloto. | M1, linha de base, escolha do dispositivo e regra de calendário local. Riscos de perda/duplicação, recarga, uso só por obrigação e excesso de planejamento. | Jornada de navegador com persistência, falhas e viewport móvel. Ensaiar virada do dia, repetição e indisponibilidade da IA. Rodar piloto de 14 dias. Avançar se os critérios abaixo forem cumpridos ou repetir após corrigir as causas identificadas. |
| **M3 · Testar com usuários externos** | Beta por convite, onboarding curto, staging com dados isolados, privacidade/feedback e atendimento definidos. Proposta inicial de 5 a 8 adultos do público em teste por duas semanas. | M2, autorização para ambiente/custos e tratamento de dados. Riscos de viés da amostra, suporte manual e regressão entre contas. | Cada pessoa testa captura, triagem e execução em seu dispositivo. Meta exploratória de pelo menos 60% da coorte completando a jornada no primeiro dia e 50% retornando com ação na segunda semana. Informar contagens, desistências e limitações. Avançar com aceites de segurança e recuperação, sem incidentes graves abertos e com evidência repetida de valor. |
| **M4 · Lançar publicamente** | Web candidata com versão rastreável, deploy aprovado, alertas, restauração, rollback, política e canal de suporte. Publicação gradual com possibilidade de pausar cadastros. | M3, domínio, TLS, capacidade de operação, armazenamento persistente, orçamento e autorização de publicação. Riscos de migração incompatível, indisponibilidade no login e custo do provedor de IA. | Testar candidato exato em staging, ensaiar recuperação, passar gate de privacidade e executar smoke com conta fictícia no domínio final. Expandir só após janela inicial de monitoramento acordada e responsável disponível. |

### Piloto de 14 dias com Breno

**Antes do dia 1.** Registrar o método atual por três dias sem mudar o hábito. Medir tempo entre decidir capturar e confirmar o registro, minutos gastos com triagem/planejamento e tentativas abandonadas. Marcar dispositivo e tipo de atividade, sem copiar conteúdo. Se houver menos de dez capturas comparáveis, estender a linha de base ou tratar o ganho como inconclusivo.

**Dias 1–7.** Usar o Zenith para tarefas pessoais de estudo e trabalho com dados escolhidos por Breno. Abrir quando houver necessidade real. Manter compromissos críticos na fonte habitual até o fluxo ser comprovado. Revisar no dia 7 o que ficou sem destino e anotar causas sem alterar a jornada medida.

**Dias 8–14.** Repetir a jornada com a mesma versão sempre que possível. Registrar eventuais correções críticas e suas datas para interpretar a amostra. Revisar no dia 14, com exemplos de economia, abandono e motivos para abrir ou trocar de ferramenta.

| Métrica | Registro e cálculo | Meta provisória |
| --- | --- | --- |
| Esforço de captura | Tempo entre abrir a captura e confirmação real. Comparar medianas por dispositivo com a linha de base e informar tamanho da amostra. | Pelo menos 10 capturas comparáveis e mediana 30% menor ou até 10 s. |
| Esforço de planejamento | Minutos de triagem e revisão por dia, contando correção de registros e consultas à ferramenta habitual. | Mediana igual ou inferior à linha de base, com menos troca de tela ou de ferramenta observada. |
| Retorno espontâneo | Dia conta quando houver pelo menos uma ação após abrir por vontade própria. Acesso após lembrete, teste guiado ou por obrigação é marcado em separado. | Pelo menos 8 de 14 dias e ao menos 4 na segunda semana. |
| Abandono | Tentativa iniciada sem resultado salvo ou seguida de troca de ferramenta. Registrar etapa, motivo e se retomou no mesmo dia. Usar tentativas como denominador, excluindo cancelamentos intencionais. | Até 15% de abandonos evitáveis e nenhum bloqueio recorrente sem explicação. |
| Confiabilidade | Conferir itens salvos, perdidos, em duplicidade, com data errada ou com UI diferente do estado após reload. | Zero perda ou duplicação observada e zero alteração inesperada. |

**Registro diário de até um minuto.** Data local, dispositivo, gatilho espontâneo/guiado, etapa, tempo aproximado, resultado, motivo quando abandonado e alternativa usada. Eventos técnicos, se disponíveis no próximo marco, registram duração em faixas, resultado e versão com identificador de participante pseudônimo. Títulos, textos de chat e tokens ficam fora. Usar planilha/manual se a instrumentação atrasar. Revisar métricas em conjunto. Se a segurança passar e a amostra for insuficiente, estender o teste. Se a confiabilidade falhar, corrigir e repetir a jornada afetada. Se o retorno não ocorrer, investigar a fricção antes da beta.

### Gate operacional de lançamento

- **Deploy.** Fixar revisão, build e configuração por ambiente. Definir destino web, API, auth e banco, TLS, origens permitidas e gestão de segredos. Manter Gemini desligável. Ensaiar migrações e compatibilidade com a versão anterior em staging. Se houver migração de SQLite para PostgreSQL, verificar contagens e vínculos por conta com fixtures representativas. Publicar só com autorização de ambiente e ação.
- **Saúde e monitoramento.** Usar liveness independente e readiness com dependências críticas. Validar web, API, auth/JWKS, banco e uma jornada sintética de login → captura → leitura → conclusão. Acompanhar erros, latência, falhas de login e duplicações, com alertas atribuídos a um responsável. Tratar o provedor de IA como degradável para a rotina básica.
- **Backup e restauração.** Backups criptografados e com retenção definida para banco do produto, banco do auth e arquivos usados pelo lançamento. Documentar Redis, chaves, sessões e demais dependências de recuperação conforme a configuração real. Ensaiar restauração descartável, incluindo login e consistência dos registros, e medir tempos. Alvos iniciais para discutir antes do go-live: perda máxima de 24 h e retorno em até 4 h, sujeitos ao ensaio.
- **Rollback.** Preservar artefato e configuração anteriores. Em falha, pausar cadastro ou escrita afetada, registrar a janela, reverter a versão quando o schema permitir e repetir o smoke. Se houve migração incompatível, escolher correção adiante ou restauração conforme o impacto e os dados mais recentes. Ensaiar em staging antes de público real.
- **Privacidade.** Inventariar dados, finalidades e fornecedores. Definir base de tratamento, retenção e canal de direitos antes da beta. Validar acesso, exportação e exclusão com contas fictícias e política de backups. Minimizar envio ao Gemini e logs, documentar a participação dos provedores e revisar o aviso conforme a operação efetiva. A avaliação de conformidade depende do escopo final. [LGPD, arts. 18 e 46](https://planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm) · [Guia de segurança ANPD](https://www.gov.br/anpd/pt-br/assuntos/noticias/anpd-publica-guia-de-seguranca-para-agentes-de-tratamento-de-pequeno-porte)
- **Suporte e incidentes.** Expor contato e janelas de atendimento. Dar ao mantenedor roteiro de triagem para falha de login, item perdido e erro de sincronização, com status para o usuário e sem pedir senhas ou conteúdo privado. Definir quem pode interromper a liberação e como comunicar incidentes conforme o impacto e obrigações aplicáveis.

**Para depois.** App nativo, distribuição desktop, widgets, offline completo, colaboração, sincronização bidirecional, gamificação e automações amplas da IA. Condicionar cada um a uma dificuldade recorrente observada, capacidade de suporte e demanda no público inicial.

## 5. Primeira fatia e próximos passos

**Fatia entregue tecnicamente (Z-003 a Z-005).** Em conta fictícia, a captura em Hoje cria uma tarefa sem data. A triagem mantém o ID ao mover a tarefa para Hoje ou outra data. Conclusão e reabertura persistem após recarga. A verificação em navegador cobriu uma resposta perdida seguida de retry sem duplicação e um erro no briefing sem perder a jornada. Uma segunda conta não acessou a tarefa. [Evidência do M2](M2-PILOTO.md)

**Resultados a medir no uso diário.** Tempo entre abrir a captura e salvar, abandono por etapa, retorno espontâneo e divergências entre listas e registros após recarga. O diário pode ser manual, sem registrar conteúdo de tarefas.

**Próximos três passos**

1. Completar a auditoria da revisão candidata. Repetir a exclusão na jornada de navegador, verificar a limitação HTTP e fechar os trabalhos pendentes de IA e integridade dos dados em suas entregas.
2. Selecionar a versão do piloto e avaliar os 14 dias com o roteiro e a linha de base. Tratar a medição como inconclusiva se a amostra de capturas comparáveis ficar abaixo do definido.
3. Decidir sobre uma beta por convite com base nos resultados do piloto. Antes de convidar, verificar o ambiente autorizado, a restauração, o rollback, a privacidade e o suporte.


## Retomada de desenvolvimento — 14/12/2026

A estabilização técnica da M1 avançou na cópia isolada: as entregas da auditoria, correções de dependências e verificações estão registradas em AUDITORIA-A061180-EXECUCAO.md e AUDITORIA-DEPENDENCIAS.md. Isso não equivale a concluir o piloto M2, validar a coorte M3 ou lançar M4. Uso diário real, celular físico e operação no ambiente de publicação continuam pendentes. Não alterar dados do piloto nem publicar esta branch nesta rodada.

Ordem de execução ao cruzar o backlog com as propostas de evolução:

1. **Z-056: rotinas de segunda a sexta.** Primeira fatia: criar, editar, persistir, gerar ocorrências sem finais de semana e aceitar transferência JSON. Preservar as frequências antigas e a identidade das ocorrências. Não requer migração de banco. Seleção livre de dias e alterações de uma ocorrência ou de toda a série seguem para outra fatia.
2. **Planejamento do dia:** confirmar no piloto o que falta entre a triagem existente e escolher prioridades que caibam no tempo disponível; aproveitar duração e compromissos existentes antes de criar outra superfície.
3. **Z-012/Z-072: revisão semanal acionável:** permitir dar destino às pendências na própria revisão e medir o abandono desse fluxo.
4. **Z-011: prévia de reorganização da agenda:** mostrar os deslocamentos propostos e exigir confirmação antes de gravar; preservar isolamento e atomicidade.
5. **Histórico e proteção dos dados:** registrar adiamentos que sustentem uma revisão confiável e concluir Z-093 antes de ampliar a coorte externa.

A ordem prioriza reduzir repetição manual e fechar o ciclo capturar → planejar → executar → revisar. Celular real e coleta dos 14 dias devem ocorrer em paralelo ao desenvolvimento. Novas integrações, cliente nativo e expansão comercial ficam para depois desses sinais.

**Aceite da primeira fatia:** segunda a sexta aparece no formulário; a API persiste a frequência; em 14 dias consecutivos são geradas dez ocorrências; sábado e domingo ficam de fora; repetir a geração não duplica tarefas; JSON preserva a frequência; diário, semanal e mensal mantêm seus contratos. Segunda a sexta inclui feriados, sem calendário de feriados implícito. Alterar frequência não apaga nem rearranja ocorrências já geradas.

**Próximos três passos:** validar a fatia com dados fictícios; observar a rotina diária para delimitar o planejamento do dia; implementar as ações da revisão semanal com os critérios de aceite definidos a partir dessa observação.


**Verificação técnica desta fatia:** compilação TypeScript do backend e checagem `tsc --noEmit --incremental false` da web concluídas sem erros. A suíte compilada do backend passou com 83 testes, zero falhas, incluindo persistência de `weekdays`, dez ocorrências em 14 dias sem duplicação e aceitação no JSON. Os testes usam bases descartáveis. A nova opção visual ainda precisa de verificação no navegador; o piloto não foi atualizado. O provedor Gemini real não foi chamado.

Lint direcionado dos arquivos backend e da tela de Rotinas concluído com zero erros; a tela mantém dois avisos em efeitos React de carregamento/abertura do formulário, em trechos não alterados nesta fatia. `git diff --check` também passou.


## Entrega seguinte — prioridades, revisão e prévia de agenda

A autorização de 14/12/2026 permite publicar novamente os commits no GitHub. A preservação do piloto continua obrigatória. A branch de auditoria incorpora o merge já existente na main, sem reescrever o histórico remoto.

**Planejamento do dia (Z-049/Z-051):** até três tarefas ou ocorrências como prioridades, disponibilidade em minutos, persistência por conta/data e revisão para impedir sobrescrita silenciosa entre abas. Blocos sobrepostos contam uma vez; atravessar meia-noite contabiliza somente a parte dentro do dia. O cálculo inclui rotinas e compromissos pendentes; tarefas sem estimativas não são tratadas como duração zero conhecida. Planos entram na exportação/importação JSON e prioridades inválidas por reagendamento/exclusão são filtradas no snapshot de exportação.

**Revisão semanal (Z-012/Z-072):** concluir/reabrir com estado explícito para retry seguro, replanejar para Hoje/Amanhã e devolver somente tarefas pessoais à caixa. A interface preserva erro, repetição, anúncio e foco quando uma linha sai do período.

**Agenda (Z-011):** visualizar uma proposta não grava. Confirmar revalida o snapshot e aplica todos os deslocamentos em transação; mudanças concorrentes exigem nova prévia. Conflitos com compromissos, ocorrências fixas/concluídas ou falta de espaço são recusados, incluindo rotinas da noite anterior. A heurística é local, antes/depois do conflito; não é otimização global. Esta entrega não modifica o scheduler de criação de compromissos.

**Verificação do lote:** 93 testes backend e 32 de autenticação passaram, assim como build dos três aplicativos e lint do monorepo sem erros. O lint geral ainda apresenta avisos anteriores; o componente novo DayPlanner passou no lint direcionado sem avisos após remover atualização síncrona no efeito. Auditorias npm da raiz e NexusAuth retornaram zero vulnerabilidades. Nove migrações aplicadas em base SQLite fictícia nova. A jornada de navegador deste lote será registrada após execução; uso em celular físico e validação do piloto seguem pendentes.


## Retomada de 17/12/2026 — histórico pessoal e verificação

O painel de histórico está integrado nas tarefas pessoais de Hoje, Caixa de Entrada, atrasadas e próximos dias. Mudança de data, conclusão e reabertura passam pela escrita pessoal transacional, também na revisão semanal. Eventos são criados somente quando o estado muda; nenhum evento retroativo é fabricado. A consulta é restrita ao proprietário e limitada aos 50 eventos mais recentes. O histórico exportado permanece consultável no JSON, mas não é restaurado como se fosse atividade observada. O resumo da importação informa essa omissão.

Outros caminhos de alteração ainda precisam ser instrumentados antes de anunciar histórico global. A exclusão de conta permanece um fluxo próprio: remover dados do Zenith e encerrar a identidade compartilhada NexusAuth são decisões de escopo distintas.

A cópia isolada e os dados do piloto foram preservados. A base fictícia recebeu a décima migração. Um snapshot SQLite com registros fictícios foi restaurado com as mesmas contagens em User, Task, Page, DayPlan e TaskActivity, com `integrity_check=ok` e sem erros de FK. O ensaio de CI foi ampliado para conferir as duas tabelas novas.

Build web, compilação backend, lint direcionado, 32 testes de autenticação e auditorias npm foram executados nesta retomada. A primeira regressão backend teve 98/100 aprovados; a fixture de propostas foi atualizada para a migração nova e os quatro testes dessa área passaram na repetição. A regressão final passou nos 100 testes do backend e na jornada Chromium em tela móvel simulada, incluindo planejamento, revisão, histórico, recorrência e confirmação de agenda com dados fictícios.
