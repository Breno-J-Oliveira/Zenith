const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium } = require('playwright');

const web = 'http://localhost:3101';
const auth = 'http://localhost:3100';
const api = 'http://localhost:3102';

async function request(url, { body, token, expected = 200 } = {}, retryLogin = true) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  // A jornada completa pode atingir a janela de cinco logins por IP do NexusAuth.
  // O filtro da API omite o TTL. Espere uma janela inteira e tente uma única vez.
  if (retryLogin && url === auth + '/auth/login' && response.status === 429 && expected !== 429) {
    const limit = await response.json();
    assert.equal(limit.code, 'RATE_LIMITED');
    await new Promise(resolve => setTimeout(resolve, 61_000));
    return request(url, { body, token, expected }, false);
  }
  assert.equal(response.status, expected, `${new URL(url).pathname} retornou HTTP ${response.status}`);
  return response.json();
}

function fixtureCredentials() {
  const suffix = randomUUID();
  return {
    email: `zenith-${suffix}@example.com`,
    password: `Fixture!9A${suffix.replace(/abcd|1234|(.)\1{3,}/gi, '-q-')}`,
  };
}

async function mailLink(email, kind, previousMessageId) {
  const expectedPath = kind === 'reset' ? '/reset-password/' : '/verify-email/';
  const subject = kind === 'reset' ? 'Redefina sua senha no Zenith' : 'Confirme seu e-mail no Zenith';
  const mailbox = 'http://127.0.0.1:8025/api/v1';
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const { messages } = await request(mailbox + '/messages');
    const match = messages.find(message => message.ID !== previousMessageId &&
      message.Subject === subject && message.To.some(to => to.Address === email));
    if (match) {
      const message = await request(mailbox + '/message/' + match.ID);
      const link = message.Text.match(/https?:\/\/[^\s]+/)?.[0];
      assert.ok(link, 'A mensagem deve conter um link');
      const url = new URL(link);
      assert.equal(url.origin, web);
      assert.equal(url.pathname, expectedPath);
      assert.match(url.hash, /^#[a-f0-9-]{36}$/i);
      return { url, id: match.ID };
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`O e-mail de ${kind} não chegou à caixa de teste`);
}

async function confirmedFixture(name) {
  const credentials = fixtureCredentials();
  await request(auth + '/auth/register', { body: { ...credentials, name }, expected: 201 });
  const verification = await mailLink(credentials.email, 'verification');
  const chosenPassword = credentials.password + '!Dono8';
  const mismatch = await request(auth + '/auth/verify-email', {
    body: { token: verification.url.hash.slice(1), password: chosenPassword },
    expected: 400,
  });
  assert.equal(mismatch.code, 'VERIFICATION_PASSWORD_MISMATCH');
  await request(auth + '/auth/forgot-password', { body: { email: credentials.email }, expected: 201 });
  const { url } = await mailLink(credentials.email, 'reset');
  await request(auth + '/auth/reset-password', {
    body: { token: url.hash.slice(1), newPassword: chosenPassword },
    expected: 201,
  });
  await request(auth + '/auth/verify-email', {
    body: { token: verification.url.hash.slice(1), password: credentials.password },
    expected: 400,
  });
  return { ...credentials, password: chosenPassword };
}

async function registerFromBrowser(page, credentials) {
  await page.route(url => url.origin === 'https://challenges.cloudflare.com' &&
    url.pathname === '/turnstile/v0/api.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      window.turnstile = {
        render(container, options) {
          if (options.action !== 'zenith_register') throw new Error('Ação inesperada');
          window.zenithTestChallenge = options;
          return 'fixture';
        },
        reset() { window.zenithTestChallenge.callback('zenith-ci-captcha-token'); },
        remove() {},
      };
    `,
  }));
  await page.goto(web + '/register/');
  await page.getByLabel('Nome', { exact: true }).fill('Zenith Fixture A');
  await page.getByLabel('E-mail', { exact: true }).fill(credentials.email);
  await page.getByLabel('Senha', { exact: true }).fill(credentials.password);
  await page.getByLabel('Confirmar senha', { exact: true }).fill(credentials.password);
  const create = page.getByRole('button', { name: 'Criar conta', exact: true });
  await page.waitForFunction(() => Boolean(window.zenithTestChallenge));
  assert.equal(await create.isEnabled(), false);
  await page.evaluate(() => window.zenithTestChallenge['expired-callback']());
  await page.getByText('A verificação expirou. Tente novamente.').waitFor();
  await page.getByRole('button', { name: 'Refazer verificação', exact: true }).click();
  const [registration] = await Promise.all([
    page.waitForResponse(response => response.url() === auth + '/auth/register' && response.request().method() === 'POST'),
    create.click(),
  ]);
  assert.equal(registration.status(), 201);
  assert.equal(registration.request().postDataJSON().captchaToken, 'zenith-ci-captcha-token');
  await page.getByRole('heading', { name: 'Confira seu e-mail' }).waitFor();

  const first = await mailLink(credentials.email, 'verification');
  await page.getByRole('link', { name: 'Reenviar confirmação', exact: true }).click();
  await page.getByLabel('E-mail', { exact: true }).fill(credentials.email);
  await page.getByRole('button', { name: 'Solicitar link', exact: true }).click();
  await page.getByText('Se o endereço estiver elegível', { exact: false }).waitFor();
  const resent = await mailLink(credentials.email, 'verification', first.id);
  assert.equal(first.url.hash === resent.url.hash, false);

  let clickedVerificationRequests = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === auth + '/auth/verify-email') clickedVerificationRequests++;
  });
  await page.goto(resent.url.href);
  const confirmation = page.getByRole('button', { name: 'Confirmar e-mail', exact: true });
  await confirmation.waitFor();
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(clickedVerificationRequests, 0, 'Abrir o link não deve confirmar o e-mail');
  await page.getByLabel('Senha do cadastro').fill(credentials.password);
  await confirmation.click();
  await page.getByText('E-mail confirmado. Sua conta está pronta para entrar.').waitFor();
  assert.equal(clickedVerificationRequests, 1);
  await request(auth + '/auth/verify-email', { body: { token: first.url.hash.slice(1), password: credentials.password }, expected: 400 });
  const generic = await request(auth + '/auth/resend-verification', { body: { email: 'missing@example.com' }, expected: 202 });
  const verified = await request(auth + '/auth/resend-verification', { body: { email: credentials.email }, expected: 202 });
  assert.deepEqual(verified, generic);
}

async function verifyPasswordRecovery(page, owner, previousSession) {
  await page.goto(web + '/forgot-password/');
  await page.getByLabel('E-mail', { exact: true }).fill(owner.email);
  await page.getByRole('button', { name: 'Solicitar link', exact: true }).click();
  await page.getByText('Se o endereço estiver elegível', { exact: false }).waitFor();
  const { url } = await mailLink(owner.email, 'reset');
  await page.goto(url.href);
  const password = page.getByLabel('Nova senha', { exact: true });
  const confirmation = page.getByLabel('Confirmar nova senha', { exact: true });
  const save = page.getByRole('button', { name: 'Salvar nova senha', exact: true });
  await password.fill(owner.password);
  await confirmation.fill(owner.password);
  await save.click();
  await page.getByText('Escolha uma senha diferente das últimas que você usou.').waitFor();
  const newPassword = owner.password + '!Nova8';
  await password.fill(newPassword);
  await confirmation.fill(newPassword);
  await save.click();
  await page.getByText('Senha alterada. Entre com sua nova senha.').waitFor();
  await request(auth + '/auth/refresh', { body: { refreshToken: previousSession.refreshToken }, expected: 401 });
  await request(api + '/auth/me', { token: previousSession.accessToken, expected: 401 });
  await request(auth + '/auth/reset-password', { body: { token: url.hash.slice(1), newPassword }, expected: 400 });
  await request(auth + '/auth/login', { body: owner, expected: 401 });
  await page.getByRole('link', { name: 'Entrar no Zenith', exact: true }).click();
  await signIn(page, { ...owner, password: newPassword });
  await page.waitForURL(url => url.pathname === '/dashboard/');
}

async function signIn(page, credentials) {
  const email = page.locator('#login-email');
  const password = page.locator('#login-password');
  await email.waitFor();
  await email.fill(credentials.email);
  await password.fill(credentials.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

async function verify() {
  const owner = fixtureCredentials();
  const visitor = await confirmedFixture('Zenith Fixture B');
  const { accessToken: visitorToken } = await request(auth + '/auth/login', { body: visitor });
  assert.ok(visitorToken, 'A segunda conta deve receber um access token');

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);

    await registerFromBrowser(page, owner);
    const today = '/hoje/?new=true';
    await page.goto(web + today);
    await page.waitForURL(url => url.pathname === '/login/');
    assert.equal(new URL(page.url()).searchParams.get('next'), today);
    await signIn(page, owner);
    await page.waitForURL(url => url.pathname === '/hoje/' && url.searchParams.get('new') === 'true');

    const captureUrl = api + '/tasks/capture';
    const title = 'Revisar a rotina de teste';
    let firstAttempt;
    await page.route(captureUrl, async route => {
      if (route.request().method() !== 'POST' || firstAttempt) return route.continue();
      // A API recebe e grava. Somente a resposta é perdida pelo navegador.
      const response = await route.fetch();
      firstAttempt = {
        status: response.status(),
        task: await response.json(),
        requestId: route.request().postDataJSON().requestId,
      };
      await route.abort();
    });

    const capture = page.getByLabel('Captura rápida', { exact: true });
    await capture.fill(title);
    const captureSave = page.getByRole('button', { name: 'Salvar na caixa', exact: true });
    await page.keyboard.press('Tab');
    assert.ok(await captureSave.evaluate(element => element === document.activeElement), 'Tab deve levar da captura ao botão de salvar.');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await capture.evaluate(element => element === document.activeElement));
    await capture.press('Enter');
    await page.getByText('Não foi possível confirmar a captura. Seu texto foi mantido. Tente novamente.').waitFor();
    assert.equal(await capture.inputValue(), title);
    assert.equal(firstAttempt?.status, 201);
    assert.ok(firstAttempt?.requestId);

    const [retry] = await Promise.all([
      page.waitForResponse(response => response.url() === captureUrl && response.request().method() === 'POST'),
      capture.press('Enter'),
    ]);
    assert.equal(retry.status(), 201);
    assert.equal(retry.request().postDataJSON().requestId, firstAttempt.requestId);
    const task = await retry.json();
    assert.equal(task.id, firstAttempt.task.id);

    const taskButton = name => page.getByRole('button', { name: `${name}: ${title}`, exact: true });
    const civilToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const tomorrow = new Date(civilToday + 'T00:00:00Z');
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowDate = tomorrow.toISOString().slice(0, 10);
    const planToday = taskButton('Planejar para hoje');
    const planTomorrow = taskButton('Planejar para amanhã');
    await planToday.waitFor();
    await capture.focus();
    await page.keyboard.press('Tab');
    assert.ok(await captureSave.evaluate(element => element === document.activeElement));
    await page.keyboard.press('Tab');
    assert.ok(await planToday.evaluate(element => element === document.activeElement), 'A primeira ação de planejamento deve ser Hoje.');
    await page.keyboard.press('Tab');
    assert.ok(await planTomorrow.evaluate(element => element === document.activeElement), 'A seguir, Tab deve alcançar Amanhã.');
    const [planned] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/tasks/personal/' + task.id && response.request().method() === 'PATCH'),
      page.keyboard.press('Enter'),
    ]);
    assert.equal(planned.status(), 200);
    assert.equal((await planned.json()).date, tomorrowDate);
    await page.reload();
    const upcoming = page.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });
    await upcoming.locator(`time[datetime="${tomorrowDate}"]`).waitFor();
    assert.equal(await taskButton('Planejar para amanhã').count(), 0);
    await taskButton('Planejar para hoje').click();
    await taskButton('Concluir').click();
    await taskButton('Desfazer').waitFor();
    await taskButton('Desfazer').press('Enter');
    await taskButton('Concluir').waitFor();
    await page.reload();
    await taskButton('Concluir').waitFor();
    assert.equal(await taskButton('Desfazer').count(), 0);
    await taskButton('Concluir').press('Enter');
    await taskButton('Desfazer').waitFor();

    const navigation = page.getByRole('navigation', { name: 'Navegação móvel' });
    await navigation.getByRole('button', { name: 'Capturar', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.id === 'capture-title');
    await navigation.getByText('Mais', { exact: true }).click();
    await navigation.getByRole('link', { name: 'Relatório', exact: true }).click();
    await page.getByRole('heading', { name: 'Revisão semanal' }).waitFor();
    await page.getByText(title, { exact: true }).waitFor();
    assert.equal(await page.getByText(title, { exact: true }).count(), 1);

    await page.reload();
    await page.getByText(title, { exact: true }).waitFor();
    const refresh = (await context.cookies()).find(cookie => cookie.name === 'zenith_refresh');
    assert.equal(refresh?.httpOnly, true);
    const rejected = await context.request.post(web + '/api/session/', {
      headers: { Origin: 'http://example.invalid' },
      data: { action: 'logout' },
    });
    assert.equal(rejected.status(), 403);

    await context.clearCookies({ name: 'zenith_access' });
    await page.reload();
    await page.getByText(title, { exact: true }).waitFor();
    const rotated = (await context.cookies()).find(cookie => cookie.name === 'zenith_refresh');
    assert.ok(rotated?.value && rotated.value !== refresh.value, 'O NexusAuth deve rotacionar o refresh');

    await request(`${api}/tasks/${task.id}`, { token: visitorToken, expected: 404 });
    const ownerToken = (await context.cookies()).find(cookie => cookie.name === 'zenith_access')?.value;
    assert.ok(ownerToken, 'A conta proprietária deve receber um access token');
    const yesterday = new Date(civilToday + 'T00:00:00Z');
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayDate = yesterday.toISOString().slice(0, 10);
    const overdueTitles = ['Replanejar tarefa atrasada', 'Concluir tarefa atrasada', 'Devolver tarefa atrasada'];
    const overdueTasks = [];
    for (const title of overdueTitles) {
      const captured = await request(api + '/tasks/capture', {
        body: { title, requestId: randomUUID() }, token: ownerToken, expected: 201,
      });
      const response = await fetch(api + '/tasks/personal/' + captured.id, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: yesterdayDate }),
        signal: AbortSignal.timeout(15_000),
      });
      assert.equal(response.status, 200);
      overdueTasks.push(captured);
    }
    const visitorDaily = await request(api + '/tasks/personal?from=' + civilToday, { token: visitorToken });
    assert.ok(overdueTasks.every(record => !visitorDaily.overdue.some(visible => visible.id === record.id)));
    await page.goto(web + '/hoje/');
    const overdue = page.getByRole('region', { name: 'Atrasadas', exact: true });
    await overdue.getByText(overdueTitles[0], { exact: true }).waitFor();
    assert.equal(await page.getByText(overdueTitles[0], { exact: true }).count(), 1);
    await overdue.locator('time[datetime="' + yesterdayDate + '"]').first().waitFor();

    const replanPast = overdue.getByRole('button', { name: 'Planejar para amanhã: ' + overdueTitles[0], exact: true });
    let rejectOverdueChange = true;
    await page.route(api + '/tasks/personal/' + overdueTasks[0].id, async route => {
      if (rejectOverdueChange && route.request().method() === 'PATCH') {
        rejectOverdueChange = false;
        await route.fulfill({ status: 503 });
        return;
      }
      await route.continue();
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await replanPast.focus();
    await page.keyboard.press('Enter');
    await overdue.getByRole('alert').waitFor();
    await overdue.getByText(overdueTitles[0], { exact: true }).waitFor();
    await overdue.getByRole('button', { name: 'Tentar novamente: ' + overdueTitles[0], exact: true }).press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'upcoming-heading');
    await page.reload();
    const replanned = page.getByRole('listitem').filter({ has: page.getByText(overdueTitles[0], { exact: true }) });
    await replanned.locator('time[datetime="' + tomorrowDate + '"]').waitFor();

    await overdue.getByRole('button', { name: 'Concluir: ' + overdueTitles[1], exact: true }).press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'today-agenda-heading');
    await overdue.getByRole('button', { name: 'Devolver à caixa: ' + overdueTitles[2], exact: true }).press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'inbox-heading');
    await page.reload();
    await page.getByText(overdueTitles[2], { exact: true }).waitFor();
    assert.equal(await overdue.count(), 0);
    const closedPast = await request(api + '/tasks/' + overdueTasks[1].id, { token: ownerToken });
    assert.equal(closedPast.completed, true);
    const returnedToInbox = await request(api + '/tasks/' + overdueTasks[2].id, { token: ownerToken });
    assert.ok(returnedToInbox.date == null);
    // Planejar o dia persiste prioridades e disponibilidade sem misturar contas.
    const priorityTasks = [];
    for (let index = 1; index <= 3; index++) {
      const priority = await request(api + '/tasks/capture', {
        body: { title: 'Prioridade diária fictícia ' + index, requestId: randomUUID() },
        token: ownerToken, expected: 201,
      });
      const scheduled = await fetch(api + '/tasks/personal/' + priority.id, {
        method: 'PATCH', headers: { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: civilToday }), signal: AbortSignal.timeout(15_000),
      });
      assert.equal(scheduled.status, 200);
      priorityTasks.push(priority);
    }
    await page.reload();
    const dayPlanner = page.getByRole('region', { name: 'Planejar meu dia', exact: true });
    const availableMinutes = dayPlanner.getByLabel('Tempo disponível hoje (minutos)', { exact: true });
    await availableMinutes.fill('60');
    for (const priority of priorityTasks) {
      await dayPlanner.getByRole('checkbox', { name: priority.title, exact: true }).check();
    }
    await dayPlanner.getByText('Prioridades de hoje (3/3)', { exact: true }).waitFor();
    assert.ok(await dayPlanner.locator('input[type="checkbox"]:not(:checked)').first().isDisabled(),
      'Uma quarta prioridade não deve ser selecionável.');
    const firstChoice = priorityTasks[2];
    const position = dayPlanner.getByRole('combobox', { name: 'Posição de ' + firstChoice.title, exact: true });
    await position.selectOption('0');
    const ordered = [firstChoice, priorityTasks[0], priorityTasks[1]];
    const dayPlanUrl = api + '/day-plan?date=' + civilToday;
    const [savedDayPlan] = await Promise.all([
      page.waitForResponse(response => response.url() === dayPlanUrl && response.request().method() === 'PUT'),
      dayPlanner.getByRole('button', { name: 'Salvar plano do dia', exact: true }).press('Enter'),
    ]);
    assert.equal(savedDayPlan.status(), 200);
    const savedPlan = await savedDayPlan.json();
    assert.equal(savedPlan.capacityMinutes, 60);
    assert.deepEqual(savedPlan.priorities, ordered.map(priority => priority.id));
    assert.equal(savedPlan.revision, 1);
    await dayPlanner.getByText('Plano do dia salvo.', { exact: true }).waitFor();
    await page.reload();
    await availableMinutes.waitFor();
    assert.equal(await availableMinutes.inputValue(), '60');
    for (const priority of priorityTasks) {
      assert.ok(await dayPlanner.getByRole('checkbox', { name: priority.title, exact: true }).isChecked());
    }
    assert.equal(await position.inputValue(), '0');
    assert.deepEqual(await dayPlanner.getByRole('list', { name: 'Ordem das prioridades' }).locator('li span').allTextContents(), ordered.map(task => task.title));
    assert.deepEqual(await request(dayPlanUrl, { token: ownerToken }), savedPlan);
    assert.deepEqual(await request(dayPlanUrl, { token: visitorToken }), {
      date: civilToday, capacityMinutes: 480, priorities: [], revision: 0,
    });

    const estimatedRow = page.getByRole('listitem').filter({
      has: page.getByLabel('Minutos para ' + firstChoice.title, { exact: true }),
    }).last();
    await estimatedRow.locator('summary').filter({ hasText: 'Estimar tempo' }).click();
    await estimatedRow.getByLabel('Minutos para ' + firstChoice.title, { exact: true }).fill('37');
    await estimatedRow.getByRole('button', { name: 'Salvar estimativa' }).click();
    await dayPlanner.getByText(/37 min estimados em tarefas pessoais/).waitFor();
    await page.reload();
    await dayPlanner.getByText(/37 min estimados em tarefas pessoais/).waitFor();

    const focusSession = page.getByRole('region', { name: 'Sessão de foco' });
    await focusSession.getByRole('combobox').selectOption(firstChoice.id);
    await focusSession.getByRole('button', { name: 'Iniciar foco' }).click();
    await focusSession.getByRole('button', { name: 'Pausar foco' }).click();
    const pausedTime = await focusSession.getByRole('timer').innerText();
    await page.reload();
    assert.equal(await focusSession.getByRole('timer').innerText(), pausedTime);
    await focusSession.getByRole('button', { name: 'Retomar foco' }).click();
    await focusSession.getByRole('button', { name: 'Encerrar foco' }).click();
    assert.equal((await request(api + '/tasks/' + firstChoice.id, { token: ownerToken })).completed, false);

    await focusSession.getByRole('combobox').selectOption(firstChoice.id);
    await focusSession.getByRole('button', { name: 'Iniciar foco' }).click();
    await focusSession.getByRole('button', { name: 'Salvar sessão e encerrar' }).click();
    await focusSession.getByText('Sessão salva no histórico. A tarefa continua pendente.').waitFor();
    await focusSession.locator('summary').filter({ hasText: 'Histórico de foco' }).click();
    await focusSession.locator('ol strong').filter({ hasText: firstChoice.title }).first().waitFor();
    await focusSession.getByLabel('Filtrar sessões por dia').fill('2001-01-01');
    await focusSession.getByText('Nenhuma das últimas 30 sessões nesta data.').waitFor();
    await focusSession.getByRole('button', { name: 'Limpar data' }).click();
    await focusSession.getByText(/Tempo nas sessões exibidas/).waitFor();
    const stepHeader = page.locator('summary').filter({ hasText: 'Subtarefas' });
    const stepsForTask = page.getByLabel('Subtarefas: ' + firstChoice.title, { exact: true });
    await stepHeader.first().waitFor();
    await stepsForTask.click();
    await page.getByLabel('Uma subtarefa por linha').fill('Preparar material\nSeparar exercícios');
    await page.getByRole('button', { name: 'Adicionar subtarefas' }).click();
    const stepBox = page.getByRole('checkbox', { name: 'Preparar material' });
    await stepBox.click();
    await page.getByText('1 de 2 concluídas', { exact: true }).waitFor();
    assert.equal(await stepBox.isChecked(), true);
    await page.getByText('Fechar o dia', { exact: true }).click();
    const reviewNote = page.getByLabel('Nota de fechamento (opcional)');
    await reviewNote.fill('Retomar os exercícios amanhã.');
    await page.getByRole('button', { name: 'Salvar fechamento' }).click();
    await page.getByText('Fechamento salvo.', { exact: true }).waitFor();
    await page.reload();
    await stepsForTask.click();
    await page.getByText('1 de 2 concluídas', { exact: true }).waitFor();
    await page.getByText('Fechar o dia', { exact: true }).click();
    await page.getByText('Fechamento salvo.', { exact: true }).waitFor();
    assert.equal(await stepBox.isChecked(), true);
    assert.equal(await reviewNote.inputValue(), 'Retomar os exercícios amanhã.');
    await request(api + '/execution/checklists/' + firstChoice.id, { token: visitorToken, expected: 404 });
    assert.equal((await request(api + '/execution/reviews/' + civilToday, { token: visitorToken })).note, '');
    await page.getByText('Fechar o dia', { exact: true }).click();

    const generatedRoutineTitle = 'Rotina criada automaticamente';
    const dailyRoutine = await request(api + '/routines', {
      body: { title: generatedRoutineTitle, frequency: 'daily', time: '09:30', duration: 20 },
      token: ownerToken,
      expected: 201,
    });
    for (const days of ['0', '1000', 'abc']) {
      await request(api + '/routines/' + dailyRoutine.id + '/generate-tasks?days=' + days, {
        body: {}, token: ownerToken, expected: 400,
      });
    }
    const occurrenceId = 'routine-occurrence-' + dailyRoutine.id + '-' + civilToday;
    const taskWindow = '/tasks?from=' + civilToday + '&to=' + civilToday;
    const readRoutineTasks = token => request(api + taskWindow, { token });
    assert.ok(!(await readRoutineTasks(ownerToken)).some(record => record.id === occurrenceId));

    const parallelPage = await context.newPage();
    try {
      await Promise.all([page.reload(), parallelPage.goto(web + '/hoje/')]);
      for (const current of [page, parallelPage]) {
        const agenda = current.locator('section[aria-labelledby="today-agenda-heading"]');
        const occurrence = agenda.getByText(generatedRoutineTitle, { exact: true });
        await occurrence.waitFor();
        assert.equal(await occurrence.count(), 1);
      }
    } finally {
      await parallelPage.close();
    }
    const ownerRoutineTasks = (await readRoutineTasks(ownerToken)).filter(record => record.id === occurrenceId);
    assert.equal(ownerRoutineTasks.length, 1);
    assert.ok(!(await readRoutineTasks(visitorToken)).some(record => record.id === occurrenceId));
    const ensureRoutineUrl = api + '/routines/ensure-upcoming';
    await page.route(ensureRoutineUrl, async route => {
      if (route.request().method() === 'POST') return route.fulfill({ status: 503 });
      return route.continue();
    });
    await page.reload();
    await page.getByText('Não foi possível gerar novas ocorrências. As já planejadas continuam na agenda.', { exact: true }).waitFor();
    await page.locator('section[aria-labelledby="today-agenda-heading"]')
      .getByText(generatedRoutineTitle, { exact: true }).waitFor();
    await page.unroute(ensureRoutineUrl);
    const notifyRoutines = token => request(api + '/notifications/auto-check', {
      body: {}, token, expected: 201,
    });
    const checks = await Promise.all([notifyRoutines(ownerToken), notifyRoutines(ownerToken)]);
    assert.equal(checks.reduce((total, check) => total + check.count, 0), 1);
    const reminders = token => request(api + '/notifications?type=reminder', { token });
    const ownerReminders = await reminders(ownerToken);
    assert.equal(ownerReminders.filter(item => item.relatedId === dailyRoutine.id).length, 1);
    assert.ok(!(await reminders(visitorToken)).some(item => item.relatedId === dailyRoutine.id));
    await page.getByRole('button', { name: 'Notificações', exact: true }).click();
    const notificationCenter = page.getByRole('dialog', { name: 'Notificações' });
    await notificationCenter.getByRole('button', { name: 'Não lidas', exact: true }).click();
    await notificationCenter.getByRole('button', { name: 'Abrir rotina' }).click();
    await notificationCenter.locator('strong').filter({ hasText: generatedRoutineTitle }).first().waitFor();
    await notificationCenter.getByRole('button', { name: 'Marcar como lida', exact: true }).click();
    await notificationCenter.getByText('Notificação lida.', { exact: true }).waitFor();
    await notificationCenter.getByRole('button', { name: 'Lidas', exact: true }).click();
    await notificationCenter.getByRole('button', { name: 'Abrir rotina' }).waitFor();
    await page.keyboard.press('Escape');
    await notificationCenter.waitFor({ state: 'hidden' });
    const beforeValidation = await request(api + '/export/json', { token: ownerToken });
    const invalidWrites = [
      ['POST', '/tasks', { title: 'Tarefa fictícia', date: '2026-02-30' }, 'date'],
      ['PUT', '/tasks/' + task.id, { status: 'INVALIDO' }, 'status'],
      ['POST', '/routines', { title: 'Rotina fictícia', frequency: 'invalid', time: '25:00', duration: 30 }, 'frequency'],
      ['POST', '/appointments/manual', { title: 'Compromisso fictício', date: '2026-02-30', startTime: '09:00', endTime: '10:00' }, 'date'],
      ['POST', '/goals', { title: 'Meta fictícia', deadline: '2026-02-30' }, 'deadline'],
    ];
    for (const [method, path, body, field] of invalidWrites) {
      const response = await fetch(api + path, {
        method,
        headers: { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      assert.equal(response.status, 400, method + ' ' + path);
      const rejectedWrite = await response.json();
      assert.ok(rejectedWrite.errors.some(error => error.field === field && error.messages.length));
    }
    const afterValidation = await request(api + '/export/json', { token: ownerToken });
    for (const kind of ['tasks', 'routines', 'appointments', 'goals']) {
      assert.equal(afterValidation.data[kind].length, beforeValidation.data[kind].length);
    }
    assert.equal(afterValidation.data.tasks.find(record => record.id === task.id).status,
      beforeValidation.data.tasks.find(record => record.id === task.id).status);
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH3sAAAAASUVORK5CYII=',
      'base64',
    );
    const fileUpload = new FormData();
    fileUpload.append('file', new Blob([image], { type: 'image/png' }), 'fixture-zenith.png');
    const storedUpload = await fetch(api + '/uploads', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + ownerToken },
      body: fileUpload,
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(storedUpload.status, 201);
    const { url: uploadPath, filename, size } = await storedUpload.json();
    assert.match(uploadPath, /^\/uploads\/\d+-[a-f0-9]{16}\.png$/);
    assert.equal(size, image.length);
    const downloadOptions = token => ({
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(15_000),
    });
    const privateUpload = await fetch(api + uploadPath, downloadOptions(ownerToken));
    assert.equal(privateUpload.status, 200);
    assert.equal(privateUpload.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await privateUpload.arrayBuffer()), image);
    const otherUpload = await fetch(api + uploadPath, downloadOptions(visitorToken));
    assert.equal(otherUpload.status, 404);
    if (process.env.RUNNER_TEMP) {
      const { id: ownerId } = await request(api + '/auth/me', { token: ownerToken });
      const sha256 = value => createHash('sha256').update(value).digest('hex');
      await writeFile(join(process.env.RUNNER_TEMP, 'zenith-upload-fixture.json'), JSON.stringify({
        owner: sha256(ownerId), filename, sha256: sha256(image),
      }), { mode: 0o600 });
    }
    const savedTask = await request(`${api}/tasks/${task.id}`, { token: ownerToken });
    assert.equal(savedTask.completed, true);

    await navigation.getByRole('link', { name: 'Calendário', exact: true }).click();
    await page.getByRole('heading', { name: 'Calendário', exact: true }).waitFor();
    await page.getByRole('region', { name: 'Agenda do dia' }).getByText(title, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Grade', exact: true }).click();
    await page.getByText('✓ ' + title, { exact: true }).waitFor();
    const editSchedule = name => page.getByRole('button', { name: 'Editar data e hora de ' + name, exact: true });
    const scheduleEditor = page.getByRole('dialog', { name: 'Editar data e hora', exact: true });
    const taskScheduleButton = editSchedule(title);
    // Parte da grade e alcança o evento usando a ordem real do teclado.
    let foundTask = false;
    for (let step = 0; step < 60; step++) {
      await page.keyboard.press('Tab');
      if (await taskScheduleButton.evaluate(element => element === document.activeElement)) {
        foundTask = true;
        break;
      }
    }
    assert.ok(foundTask, 'O evento da tarefa deve ser alcançável por Tab.');
    await page.keyboard.press('Enter');
    await scheduleEditor.waitFor();
    await page.keyboard.press('Escape');
    await scheduleEditor.waitFor({ state: 'hidden' });
    await page.waitForFunction(name => document.activeElement?.getAttribute('aria-label') === name,
      'Editar data e hora de ' + title);
    await page.keyboard.press('Enter');
    await scheduleEditor.getByLabel('Data', { exact: true }).fill(tomorrowDate);
    const [personalMove] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/tasks/personal/' + task.id && response.request().method() === 'PATCH'),
      scheduleEditor.getByRole('button', { name: 'Salvar', exact: true }).press('Enter'),
    ]);
    assert.equal(personalMove.status(), 200);
    await scheduleEditor.waitFor({ state: 'hidden' });

    await page.reload();
    assert.equal((await request(api + '/tasks/' + task.id, { token: ownerToken })).date, tomorrowDate);
    const weekButton = page.getByRole('button', { name: 'Próximos 7 dias', exact: true });
    await weekButton.click();
    const week = page.locator('#upcoming-week');
    await week.locator('h3 time').nth(6).waitFor();
    const dates = await week.locator('h3 time').evaluateAll(nodes => nodes.map(node => node.dateTime));
    assert.deepEqual(dates, Array.from({ length: 7 }, (_, index) =>
      new Date(Date.parse(civilToday + 'T12:00:00Z') + index * 86400000).toISOString().slice(0, 10)));
    await week.getByText(title, { exact: true }).first().waitFor();
    await weekButton.click();
    assert.equal(await weekButton.getAttribute('aria-expanded'), 'false');
    await page.getByRole('button', { name: 'Grade', exact: true }).click();
    // O mês pode ocultar a ocorrência de hoje atrás de +mais quando há várias prioridades.
    // A visão diária seleciona a ocorrência pela data, sem depender da ordem dos nós do mês.
    await page.locator('.fc-timeGridDay-button').click();
    const routineSchedule = editSchedule(generatedRoutineTitle);
    await routineSchedule.press('Enter');
    assert.equal(await scheduleEditor.getByLabel('Data', { exact: true }).inputValue(), civilToday);
    await scheduleEditor.getByLabel('Hora', { exact: true }).fill('11:10');
    const eventsBeforePreview = await request(api + '/calendar?from=' + civilToday + '&to=' + civilToday, { token: ownerToken });
    const [routinePreview] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/calendar/reschedule/preview' && response.request().method() === 'POST'),
      scheduleEditor.getByRole('button', { name: 'Salvar', exact: true }).press('Enter'),
    ]);
    assert.equal(routinePreview.status(), 201);
    await scheduleEditor.getByRole('heading', { name: 'Confira antes de confirmar', exact: true }).waitFor();
    await scheduleEditor.getByText('Nada foi salvo ainda', { exact: false }).waitFor();
    const eventsDuringPreview = await request(api + '/calendar?from=' + civilToday + '&to=' + civilToday, { token: ownerToken });
    assert.deepEqual(eventsDuringPreview, eventsBeforePreview, 'A prévia não pode gravar os deslocamentos.');
    const [routineMove] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/calendar/reschedule/confirm' && response.request().method() === 'POST'),
      scheduleEditor.getByRole('button', { name: 'Confirmar reagendamento', exact: true }).press('Enter'),
    ]);
    assert.equal(routineMove.status(), 201);
    await scheduleEditor.waitFor({ state: 'hidden' });
    await page.reload();
    const eventsAfterMove = await request(api + '/calendar?from=' + civilToday + '&to=' + civilToday, { token: ownerToken });
    assert.equal(eventsAfterMove.find(event => event.sourceId === occurrenceId).start.slice(11, 16), '11:10');


    await navigation.getByText('Mais', { exact: true }).click();
    await navigation.getByRole('link', { name: 'Páginas', exact: true }).click();
    const newPage = api + '/pages';
    const [created] = await Promise.all([
      page.waitForResponse(response => response.url() === newPage && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Nova Página', exact: true }).click(),
    ]);
    assert.equal(created.status(), 201);
    const { id: pageId } = await created.json();
    await page.waitForURL(url => url.pathname === `/paginas/${pageId}/`);
    const pageTitle = page.getByPlaceholder('Sem título', { exact: true });
    await pageTitle.waitFor();
    assert.equal(await pageTitle.inputValue(), 'Nova Página');
    const savedPage = await request(`${api}/pages/${pageId}`, { token: ownerToken });
    assert.equal(savedPage.title, 'Nova Página');
    await request(`${api}/pages/${pageId}`, { token: visitorToken, expected: 404 });
    await request(api + '/pages', {
      token: visitorToken,
      body: { title: 'Página fictícia em outra conta', parentId: pageId },
      expected: 404,
    });
    const child = await request(api + '/pages', {
      token: ownerToken,
      body: { title: 'Página filha fictícia', parentId: pageId },
      expected: 201,
    });
    const hierarchy = await request(`${api}/pages/${pageId}`, { token: ownerToken });
    assert.deepEqual(hierarchy.children, [child.id]);

    await page.getByRole('button', { name: /adicionar bloco/i }).click();
    await page.getByRole('button', { name: 'Texto', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Texto do bloco' });
    const draft = 'Resumo fictício\nSegunda linha';
    await editor.fill(draft);
    let dropNextSave = true;
    await page.route('**/pages/blocks/*', async route => {
      if (dropNextSave && route.request().method() === 'PATCH') {
        dropNextSave = false;
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await page.getByRole('button', { name: 'Salvar bloco' }).click();
    await page.getByText('Falha ao salvar. Seu texto foi mantido nesta página.').waitFor();
    assert.equal(await editor.inputValue(), draft);
    await page.getByRole('button', { name: 'Tentar salvar novamente' }).click();
    await page.getByText('Bloco salvo.').waitFor();
    await page.reload();
    await editor.waitFor();
    assert.equal(await editor.inputValue(), draft);

    let failPageList = true;
    await page.route(api + '/pages', async route => {
      if (failPageList && route.request().method() === 'GET') {
        failPageList = false;
        await route.fulfill({ status: 503 });
      } else {
        await route.continue();
      }
    });
    await page.goto(web + '/paginas/');
    await page.getByRole('alert').getByText('Não foi possível carregar suas páginas.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Nenhuma página', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    const openMove = title => page.getByRole('button', { name: 'Mover página: ' + title, exact: true }).click();
    const moveDialog = page.getByRole('dialog', { name: 'Mover página' });
    const destination = moveDialog.getByLabel('Destino');
    const move = moveDialog.getByRole('button', { name: 'Mover', exact: true });
    const moved = page.getByText('Página movida.', { exact: true });

    await openMove('Nova Página');
    await destination.waitFor();
    assert.equal(await destination.locator('option').filter({ hasText: child.title }).count(), 0);
    await moveDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Expandir subpáginas de Nova Página', exact: true }).click();
    await openMove(child.title);
    await destination.selectOption({ label: 'Raiz' });
    let failMove = true;
    await page.route('**/pages/' + child.id, async route => {
      if (failMove && route.request().method() === 'PATCH') {
        failMove = false;
        await route.fulfill({ status: 503 });
      } else {
        await route.continue();
      }
    });
    await move.click();
    await moveDialog.getByText('Não foi possível mover a página. Tente novamente.').waitFor();
    assert.equal(await destination.inputValue(), '');
    await move.click();
    await moved.waitFor();
    const movedChild = await request(api + '/pages/' + child.id, { token: ownerToken });
    assert.equal(movedChild.parentId, null);

    await openMove(child.title);
    await destination.selectOption(pageId);
    await move.click();
    await moved.waitFor();
    const returnedChild = await request(api + '/pages/' + child.id, { token: ownerToken });
    assert.equal(returnedChild.parentId, pageId);
    await request(api + '/pages/' + child.id, { token: visitorToken, expected: 404 });
    await page.goto(web + '/settings/');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Exportar como JSON/ }).click(),
    ]);
    assert.match(download.suggestedFilename(), /^zenith-export-\d{4}-\d{2}-\d{2}\.json$/);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.ok(exported.data.tasks.some(record => record.id === task.id));
    assert.equal(exported.version, '1.1.0');
    const pageArchive = { version: exported.version, data: { pages: exported.data.pages } };
    async function importPages(path) {
      const body = new FormData();
      body.append('file', new Blob([JSON.stringify(pageArchive)], { type: 'application/json' }), 'paginas-fixture.json');
      const response = await fetch(api + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + visitorToken },
        body,
        signal: AbortSignal.timeout(15_000),
      });
      assert.equal(response.status, 200);
      return response.json();
    }
    const pagePreview = await importPages('/export/import/preview');
    assert.equal(pagePreview.counts.pages, 2);
    assert.equal(pagePreview.counts.blocks, 1);
    assert.deepEqual(pagePreview.errors, []);
    const pagesBefore = await request(api + '/pages', { token: visitorToken });
    assert.equal(pagesBefore.length, 0);
    const restored = await importPages('/export/import');
    assert.equal(restored.success, true);
    const repeated = await importPages('/export/import');
    assert.equal(repeated.success, true);
    const visitorPages = await request(api + '/pages', { token: visitorToken });
    const visitorParent = visitorPages.find(candidate => candidate.title === 'Nova Página');
    const visitorChild = visitorPages.find(candidate => candidate.title === child.title);
    assert.equal(visitorPages.length, 2);
    assert.notEqual(visitorParent.id, pageId);
    assert.equal(visitorChild.parentId, visitorParent.id);
    const restoredParent = await request(api + '/pages/' + visitorParent.id, { token: visitorToken });
    assert.equal(restoredParent.blocks[0].content.text, draft);
    await request(api + '/pages/' + visitorParent.id, { token: ownerToken, expected: 404 });


    const malformed = {
      name: 'zenith-invalid.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{'),
    };
    const confirmImport = page.getByRole('button', { name: 'Confirmar importação', exact: true });
    async function previewImport(file) {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url() === api + '/export/import/preview'),
        page.locator('input[type=file]').setInputFiles(file),
      ]);
      assert.equal(response.status(), 200);
      return response.json();
    }
    const rejectedPreview = await previewImport(malformed);
    assert.ok(rejectedPreview.errors.length > 0);
    await page.getByText(rejectedPreview.errors[0], { exact: true }).waitFor();
    assert.equal(await confirmImport.isVisible() && await confirmImport.isEnabled(), false);
    await page.locator('input[type=file]').setInputFiles({
      ...malformed,
      buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
    });
    await page.getByText('Escolha um arquivo de até 20 MiB.').waitFor();
    const csvTitle = '=Base fictícia, com vírgula';
    const csvValue = 'Linha com "aspas", e vírgula\nsegundo trecho';
    const csvTextHeader = '@Rótulo';
    const csvTextValue = '+texto';
    const csvRow = randomUUID();
    const csvFixture = {
      name: 'base-ficticia.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('# Zenith export\r\n## ' + csvTitle +
        '\r\nid,order,Descrição,' + csvTextHeader + '\r\n' + csvRow +
        ',0,"' + csvValue.replaceAll('"', '""') + '",' + csvTextValue + '\r\n'),
    };
    const csvPreview = await previewImport(csvFixture);
    assert.equal(csvPreview.counts.rows, 1);
    assert.deepEqual(csvPreview.errors, []);
    await confirmImport.waitFor();
    const beforeConfirm = await request(api + '/export/json', { token: ownerToken });
    assert.ok(!beforeConfirm.data.databases.some(database => database.title === csvTitle));
    await page.getByRole('button', { name: 'Cancelar importação', exact: true }).click();
    await confirmImport.waitFor({ state: 'hidden' });

    async function importCsvFixture(file) {
      const preview = await previewImport(file);
      assert.equal(preview.counts.rows, 1);
      assert.deepEqual(preview.errors, []);
      const [importResponse] = await Promise.all([
        page.waitForResponse(response => response.url() === api + '/export/import'),
        confirmImport.click(),
      ]);
      assert.equal(importResponse.status(), 200);
      const result = await importResponse.json();
      assert.equal(result.success, true);
      assert.equal(result.counts.rows, 1);
      await page.getByText('Registros importados: 2.', { exact: true }).waitFor();
    }
    await importCsvFixture(csvFixture);
    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Exportar como CSV/ }).click(),
    ]);
    const csvStream = await csvDownload.createReadStream();
    const csvChunks = [];
    for await (const chunk of csvStream) csvChunks.push(chunk);
    const exportedCsv = Buffer.concat(csvChunks);
    assert.ok(exportedCsv.includes(Buffer.from(`##,"'${csvTitle}"`)));
    assert.ok(exportedCsv.includes(Buffer.from(`,'${csvTextHeader}`)));
    assert.ok(exportedCsv.includes(Buffer.from(`,'${csvTextValue}`)));
    await importCsvFixture({ ...csvFixture, buffer: exportedCsv });
    const { data: checkedData } = await request(api + '/export/json', { token: ownerToken });
    const csvBase = checkedData.databases.find(database => database.title === csvTitle);
    assert.equal(csvBase.rows.length, 1, 'Importar o CSV novamente deve manter uma linha');
    const description = csvBase.properties.find(property => property.name === 'Descrição');
    assert.equal(JSON.parse(csvBase.rows[0].values)[description.id], csvValue);
    const textProperty = csvBase.properties.find(property => property.name === csvTextHeader);
    assert.equal(JSON.parse(csvBase.rows[0].values)[textProperty.id], csvTextValue);
    const importedRoutineId = randomUUID();
    const importedOccurrenceId = randomUUID();
    let portableRoutine = {
      name: 'rotina-ficticia.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: '1.1.0',
        data: {
          routines: [{ id: importedRoutineId, title: 'Rotina importada', frequency: 'daily', time: '07:30', duration: 25, active: false,
            adaptable: false, createdAt: '2026-01-05T12:00:00.000Z' }],
          tasks: [{ id: importedOccurrenceId, title: 'Ocorrência importada', date: civilToday, status: 'ACTIVE',
            routineId: importedRoutineId, time: '07:30', duration: 25 }],
        },
      })),
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const importPreview = await previewImport(portableRoutine);
      assert.deepEqual(importPreview.errors, []);
      assert.equal(importPreview.counts.routines, 1);
      assert.equal(importPreview.counts.tasks, 1);
      assert.deepEqual(importPreview.ignored, []);
      const [importResponse] = await Promise.all([
        page.waitForResponse(response => response.url() === api + '/export/import' && response.request().method() === 'POST'),
        confirmImport.click(),
      ]);
      assert.equal(importResponse.status(), 200);
      assert.equal((await importResponse.json()).success, true);
      if (attempt === 0) {
        const automaticExport = await request(api + '/export/json', { token: ownerToken });
        const routines = automaticExport.data.routines.filter(record => record.id === importedRoutineId);
        const tasks = automaticExport.data.tasks.filter(record => record.id === importedOccurrenceId);
        assert.equal(routines.length, 1);
        assert.equal(routines[0].createdAt, '2026-01-05T12:00:00.000Z');
        assert.equal(routines[0].adaptable, false);
        portableRoutine = {
          ...portableRoutine,
          buffer: Buffer.from(JSON.stringify({ version: automaticExport.version, data: { routines, tasks } })),
        };
      }
    }
    const importedData = await request(api + '/export/json', { token: ownerToken });
    const importedOccurrences = importedData.data.tasks.filter(record => record.id === importedOccurrenceId);
    assert.equal(importedOccurrences.length, 1);
    assert.equal(importedOccurrences[0].routineId, importedRoutineId);
    assert.equal(importedOccurrences[0].time, '07:30');
    assert.equal(importedOccurrences[0].duration, 25);

    await page.goto(web + '/dashboard/');
    const proposalTitle = 'tarefa fictícia aguardando minha confirmação';
    const quickInput = page.getByLabel('Entrada rápida da IA', { exact: true });
    await quickInput.fill(proposalTitle);
    const [preparedResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/ai/parse'),
      page.getByRole('button', { name: 'Propor', exact: true }).click(),
    ]);
    assert.ok(preparedResponse.ok());
    const prepared = await preparedResponse.json();
    assert.equal(prepared.source, 'mock');
    assert.equal(prepared.proposal.status, 'PENDING');
    const beforeProposal = await request(api + '/export/json', { token: ownerToken });
    assert.ok(!beforeProposal.data.tasks.some(record => record.title === proposalTitle));
    const confirmationPath = '/chat/proposals/' + prepared.proposal.id + '/confirm';
    await request(api + confirmationPath, { body: {}, token: visitorToken, expected: 404 });
    const proposalCard = page.getByRole('article').filter({ hasText: prepared.proposal.summary });
    await proposalCard.getByRole('button', { name: 'Confirmar', exact: true }).focus();
    const [confirmedResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === api + confirmationPath),
      page.keyboard.press('Enter'),
    ]);
    assert.ok(confirmedResponse.ok());
    const confirmedProposal = await confirmedResponse.json();
    await proposalCard.getByText('Confirmada', { exact: true }).waitFor();
    assert.equal((await request(api + '/tasks/' + confirmedProposal.result.id, { token: ownerToken })).title, proposalTitle);
    const replay = await request(api + confirmationPath, { body: {}, token: ownerToken, expected: 201 });
    assert.deepEqual(replay.result, confirmedProposal.result);

    const rejectedTitle = 'tarefa fictícia que será rejeitada';
    await quickInput.fill(rejectedTitle);
    const [otherPrepared] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/ai/parse'),
      page.getByRole('button', { name: 'Propor', exact: true }).click(),
    ]);
    const rejectedDraft = (await otherPrepared.json()).proposal;
    const rejectedCard = page.getByRole('article').filter({ hasText: rejectedDraft.summary });
    await rejectedCard.getByRole('button', { name: 'Rejeitar', exact: true }).focus();
    await page.keyboard.press('Enter');
    await rejectedCard.getByText('Rejeitada', { exact: true }).waitFor();
    const afterProposals = await request(api + '/export/json', { token: ownerToken });
    assert.equal(afterProposals.data.tasks.filter(record => record.title === proposalTitle).length, 1);
    assert.ok(!afterProposals.data.tasks.some(record => record.title === rejectedTitle));

    await page.goto(web + '/hoje/');
    const skip = page.getByRole('button', { name: 'Pular ocorrência: ' + generatedRoutineTitle });
    await skip.focus();
    const [skipResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/routines/occurrences/' + occurrenceId + '/skip'),
      page.keyboard.press('Enter'),
    ]);
    assert.ok(skipResponse.ok());
    await page.getByText('Ocorrência pulada.', { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Hoje', exact: true }).waitFor();
    const skipped = await request(api + '/tasks/' + occurrenceId, { token: ownerToken });
    assert.equal(skipped.status, 'CANCELLED');
    await request(ensureRoutineUrl, { body: {}, token: ownerToken });
    const calendarAfterSkip = await request(api + '/calendar?from=' + civilToday + '&to=' + civilToday, { token: ownerToken });
    assert.ok(!calendarAfterSkip.some(event => event.sourceId === occurrenceId));
    assert.equal(await skip.count(), 0);

    const futureOccurrences = importedData.data.tasks.filter(record =>
      record.routineId === dailyRoutine.id && record.date > civilToday);
    assert.ok(futureOccurrences.length >= 2);
    const [toComplete, toRemove] = futureOccurrences;
    const completed = await fetch(api + '/tasks/' + toComplete.id + '/toggle', {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + ownerToken },
      signal: AbortSignal.timeout(15_000),
    });
    assert.ok(completed.ok);
    assert.equal((await completed.json()).completed, true);
    await page.goto(web + '/rotinas/');
    const routineCard = page.getByRole('listitem').filter({
      has: page.getByRole('heading', { name: generatedRoutineTitle, exact: true }),
    });
    page.once('dialog', async dialog => {
      assert.match(dialog.message(), /concluídas e as de datas anteriores ficam no histórico/);
      await dialog.accept();
    });
    const [removeResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/routines/' + dailyRoutine.id &&
        response.request().method() === 'DELETE'),
      routineCard.getByRole('button', { name: 'Excluir', exact: true }).click(),
    ]);
    assert.equal(removeResponse.status(), 204);
    await routineCard.waitFor({ state: 'hidden' });
    assert.equal((await request(api + '/tasks/' + toComplete.id, { token: ownerToken })).completed, true);
    await request(api + '/tasks/' + toRemove.id, { token: ownerToken, expected: 404 });

    // Novas rotinas de segunda a sexta: entrada normal, recarga e geração persistente.
    const weekdayTitle = 'Planejamento de segunda a sexta';
    await page.getByRole('button', { name: 'Nova rotina', exact: true }).click();
    await page.getByLabel('Nome', { exact: true }).fill(weekdayTitle);
    await page.getByRole('combobox', { name: 'Frequência', exact: true }).selectOption('weekdays');
    await page.getByLabel('Horário', { exact: true }).fill('08:15');
    await page.getByLabel('Duração em minutos', { exact: true }).fill('15');
    const [weekdayCreation] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/routines' && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Criar rotina', exact: true }).press('Enter'),
    ]);
    assert.equal(weekdayCreation.status(), 201);
    const weekdayRoutine = await weekdayCreation.json();
    assert.equal(weekdayRoutine.frequency, 'weekdays');
    const weekdayCard = page.getByRole('listitem').filter({
      has: page.getByRole('heading', { name: weekdayTitle, exact: true }),
    });
    await page.reload();
    await weekdayCard.getByText('De segunda a sexta, inclusive feriados', { exact: true }).waitFor();
    await weekdayCard.getByRole('button', { name: 'Editar', exact: true }).click();
    assert.equal(await weekdayCard.getByRole('combobox', { name: 'Frequência', exact: true }).inputValue(), 'weekdays');
    await weekdayCard.getByRole('button', { name: 'Cancelar', exact: true }).click();
    const [weekdayGenerated] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/routines/' + weekdayRoutine.id + '/generate-tasks?days=7'),
      weekdayCard.getByRole('button', { name: 'Gerar agora', exact: true }).press('Enter'),
    ]);
    assert.equal(weekdayGenerated.status(), 201);
    assert.equal((await weekdayGenerated.json()).length, 5);
    const generateWeekdays = () => request(api + '/routines/' + weekdayRoutine.id + '/generate-tasks?days=14', {
      body: {}, token: ownerToken, expected: 201,
    });
    await generateWeekdays();
    const weekdayExport = await request(api + '/export/json', { token: ownerToken });
    const weekdayOccurrences = weekdayExport.data.tasks.filter(record => record.routineId === weekdayRoutine.id);
    assert.equal(weekdayOccurrences.length, 10);
    assert.ok(weekdayOccurrences.every(record => {
      const day = new Date(record.date + 'T12:00:00Z').getUTCDay();
      return day >= 1 && day <= 5;
    }));
    assert.equal((await generateWeekdays()).length, 0, 'Repetir a geração não deve duplicar ocorrências.');
    assert.ok(!(await request(api + '/routines', { token: visitorToken })).some(record => record.id === weekdayRoutine.id));

    // Revisão semanal acionável: perder a resposta não deve inverter a conclusão.
    await weekdayCard.getByText('Pausar com retomada automática', { exact: true }).click();
    await weekdayCard.getByLabel('Retomar em').fill(tomorrowDate);
    await weekdayCard.getByRole('button', { name: /^Pausar até/ }).click();
    await weekdayCard.getByText(/^Retomada automática em/).waitFor();
    assert.ok(await weekdayCard.getByRole('button', { name: 'Gerar agora' }).isDisabled());
    await request(api + '/routines/' + weekdayRoutine.id + '/generate-tasks?days=7', {
      token: ownerToken, body: {}, expected: 409,
    });
    await page.reload();
    await weekdayCard.getByText(/^Retomada automática em/).waitFor();

    const reviewTitle = 'Decidir destino na revisão semanal';
    const reviewTask = await request(api + '/tasks/capture', {
      body: { title: reviewTitle, requestId: randomUUID() }, token: ownerToken, expected: 201,
    });
    const reviewUrl = api + '/tasks/' + reviewTask.id;
    const reviewWriteUrl = api + '/tasks/personal/' + reviewTask.id;
    const scheduleReview = await fetch(reviewWriteUrl, {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: yesterdayDate }), signal: AbortSignal.timeout(15_000),
    });
    assert.equal(scheduleReview.status, 200);
    await page.goto(web + '/relatorio/');
    const reviewRow = page.getByRole('listitem').filter({ has: page.getByText(reviewTitle, { exact: true }) });
    await reviewRow.getByRole('button', { name: 'Concluir ' + reviewTitle, exact: true }).waitFor();
    let loseReviewResponse = true;
    await page.route(reviewWriteUrl, async route => {
      if (loseReviewResponse && route.request().method() === 'PATCH' && route.request().postDataJSON().completed === true) {
        loseReviewResponse = false;
        const saved = await route.fetch();
        assert.equal(saved.status(), 200);
        return route.abort();
      }
      return route.continue();
    });
    await reviewRow.getByRole('button', { name: 'Concluir ' + reviewTitle, exact: true }).press('Enter');
    await reviewRow.getByRole('alert').waitFor();
    assert.equal((await request(reviewUrl, { token: ownerToken })).completed, true);
    await reviewRow.getByRole('button', { name: 'Tentar novamente', exact: true }).press('Enter');
    await reviewRow.getByRole('button', { name: 'Reabrir ' + reviewTitle, exact: true }).waitFor();
    assert.equal((await request(reviewUrl, { token: ownerToken })).completed, true);
    await page.unroute(reviewWriteUrl);
    await page.reload();
    await reviewRow.getByRole('button', { name: 'Reabrir ' + reviewTitle, exact: true }).press('Enter');
    await reviewRow.getByRole('button', { name: 'Concluir ' + reviewTitle, exact: true }).waitFor();
    const [reviewToday] = await Promise.all([
      page.waitForResponse(response => response.url() === reviewWriteUrl && response.request().method() === 'PATCH'),
      reviewRow.getByRole('button', { name: 'Hoje', exact: true }).press('Enter'),
    ]);
    assert.equal((await reviewToday.json()).date, civilToday);
    const [reviewTomorrow] = await Promise.all([
      page.waitForResponse(response => response.url() === reviewWriteUrl && response.request().method() === 'PATCH'),
      reviewRow.getByRole('button', { name: 'Amanhã', exact: true }).press('Enter'),
    ]);
    assert.equal((await reviewTomorrow.json()).date, tomorrowDate);
    await reviewRow.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Resumo da revisão');
    await page.getByRole('button', { name: 'Próximos 7 dias', exact: true }).click();
    await reviewRow.getByRole('button', { name: 'Caixa de entrada', exact: true }).waitFor();
    const [reviewInbox] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/tasks/personal/' + reviewTask.id && response.request().method() === 'PATCH'),
      reviewRow.getByRole('button', { name: 'Caixa de entrada', exact: true }).press('Enter'),
    ]);
    assert.equal(reviewInbox.status(), 200);
    await reviewRow.waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByRole('heading', { name: 'Revisão semanal', exact: true }).waitFor();
    assert.ok((await request(reviewUrl, { token: ownerToken })).date == null);
    const reviewInboxContents = await request(api + '/tasks/personal?from=' + civilToday, { token: ownerToken });
    assert.ok(reviewInboxContents.inbox.some(record => record.id === reviewTask.id));
    await request(reviewUrl, { token: visitorToken, expected: 404 });
    const activityUrl = api + '/tasks/personal/' + reviewTask.id + '/history';
    const activities = await request(activityUrl, { token: ownerToken });
    assert.equal(activities.filter(event => event.kind === 'completed').length, 1, 'Retry não duplica conclusão no histórico');
    assert.equal(activities.filter(event => event.kind === 'reopened').length, 1);
    assert.ok(activities.some(event => event.kind === 'rescheduled' && event.toDate === null));
    await request(activityUrl, { token: visitorToken, expected: 404 });
    await page.goto(web + '/hoje/');
    await page.getByRole('button', { name: 'Ver histórico: ' + reviewTitle, exact: true }).click();
    const historyPanel = page.getByRole('region', { name: 'Histórico da tarefa', exact: true });
    await historyPanel.getByText('Devolvida à caixa de entrada.', { exact: true }).waitFor();
    await historyPanel.getByText('Concluída.', { exact: true }).waitFor();
    await historyPanel.getByRole('button', { name: 'Fechar histórico', exact: true }).press('Escape');
    assert.equal(await historyPanel.count(), 0);
    assert.ok(await page.getByRole('button', { name: 'Ver histórico: ' + reviewTitle, exact: true }).evaluate(element => element === document.activeElement));


    await capture.fill('Comprar material amanhã');
    await page.getByRole('button', { name: /^Usar data sugerida/ }).click();
    assert.equal(await capture.inputValue(), 'Comprar material');
    const captureDate = page.getByLabel('Data planejada', { exact: true });
    assert.equal(await captureDate.inputValue(), tomorrowDate);
    await captureDate.fill(civilToday);
    const [datedResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === captureUrl && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Salvar com data', exact: true }).click(),
    ]);
    const capturedWithDate = await datedResponse.json();
    assert.equal(capturedWithDate.date, civilToday);
    assert.equal(capturedWithDate.description, 'Comprar material amanhã');
    await page.locator('summary[aria-label="Nota: Comprar material"]').click();
    await page.getByText('Comprar material amanhã', { exact: true }).waitFor();
    const batchTitle = 'Conferir orçamento hoje';
    await capture.fill(batchTitle);
    const [inboxResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === captureUrl && response.request().method() === 'POST'),
      captureSave.click(),
    ]);
    const unplanned = await inboxResponse.json();
    assert.equal(unplanned.title, batchTitle);
    assert.ok(!unplanned.date);
    await page.getByRole('button', { name: 'Selecionar tarefas', exact: true }).click();
    for (const name of [batchTitle, reviewTitle]) {
      await page.getByRole('checkbox', { name: 'Selecionar: ' + name, exact: true }).check();
    }
    const batchUrl = api + '/tasks/personal/' + unplanned.id;
    let attempts = 0;
    await page.route(batchUrl, route => {
      if (route.request().method() === 'PATCH' && ++attempts === 1) return route.abort();
      return route.continue();
    });
    await page.getByRole('button', { name: 'Planejar para amanhã', exact: true }).click();
    await page.getByText(/Sem confirmação: 1/).waitFor();
    await page.getByRole('button', { name: 'Tentar novamente só as falhas' }).click();
    await page.getByText(/1 de 1 tarefa planejada/).waitFor();
    assert.equal(attempts, 2);
    await page.unroute(batchUrl);
    for (const id of [unplanned.id, reviewTask.id]) {
      assert.equal((await request(api + '/tasks/' + id, { token: ownerToken })).date, tomorrowDate);
    }

    const shelfTasks = [];
    for (const name of ['Conferir recibos', 'Estudar desenho']) {
      shelfTasks.push(await request(captureUrl, { token: ownerToken, body: { title: name, requestId: randomUUID() }, expected: 201 }));
    }
    await page.reload();
    const shelfTitle = shelfTasks[0].title;
    await page.locator('summary[aria-label="Prazo: Conferir recibos"]').click();
    await page.getByLabel('Prazo de entrega: ' + shelfTitle, { exact: true }).fill(tomorrowDate);
    await page.getByRole('button', { name: 'Salvar prazo', exact: true }).click();
    await page.getByText('Prazo salvo.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Mover para Algum dia: ' + shelfTitle }).click();
    await page.locator('summary').filter({ hasText: /^Algum dia / }).click();
    await page.getByRole('button', { name: 'Restaurar na caixa: ' + shelfTitle }).click();
    await page.getByRole('button', { name: 'Selecionar tarefas', exact: true }).click();
    for (const record of shelfTasks) await page.getByRole('checkbox', { name: 'Selecionar: ' + record.title, exact: true }).check();
    await page.getByRole('button', { name: 'Arquivar seleção' }).click();
    await page.getByText('Arquivadas: 2 de 2.', { exact: true }).waitFor();
    await page.reload();
    await page.locator('summary').filter({ hasText: /^Arquivadas / }).click();
    await page.getByRole('button', { name: 'Restaurar na caixa: ' + shelfTitle }).click();
    await page.getByText('Tarefa restaurada na caixa de entrada.', { exact: true }).waitFor();
    const restoredTaskFromArchive = await request(api + '/tasks/' + shelfTasks[0].id, { token: ownerToken });
    assert.equal(restoredTaskFromArchive.deadline, tomorrowDate);
    assert.equal(restoredTaskFromArchive.bucket, 'inbox');
    assert.ok(!restoredTaskFromArchive.date);
    const project = await request(api + '/goals', { token: ownerToken, body: { title: 'Projeto de estudo' }, expected: 201 });
    const projectTask = await request(api + '/tasks', { token: ownerToken, body: { title: 'Preparar roteiro', goalId: project.id }, expected: 201 });
    await page.goto(web + '/metas/');
    await page.getByRole('button', { name: 'Abrir detalhes de ' + project.title }).click();
    const projectFilter = page.getByLabel('Filtrar tarefas de ' + project.title);
    await projectFilter.selectOption('unscheduled');
    const [plannedProject] = await Promise.all([
      page.waitForResponse(response => response.url() === api + '/tasks/' + projectTask.id && response.request().method() === 'PUT'),
      page.getByRole('button', { name: 'Planejar para hoje: ' + projectTask.title }).click(),
    ]);
    assert.equal((await plannedProject.json()).date, civilToday);
    await projectFilter.selectOption('pending');
    await page.getByRole('button', { name: 'Planejar para hoje: ' + projectTask.title }).waitFor();
    const closure = api + '/auth/close-account';
    await request(closure, { token: visitorToken, body: { confirmation: 'incompleta', password: visitor.password }, expected: 400 });
    await request(api + '/auth/me', { token: visitorToken });
    const closed = await request(closure, {
      token: visitorToken, body: { confirmation: 'EXCLUIR ZENITH', password: visitor.password }, expected: 201,
    });
    assert.deepEqual(closed, { closed: true, cleanupPending: false });
    await request(api + '/auth/me', { token: visitorToken, expected: 401 });
    const renewedVisitor = await request(auth + '/auth/login', { body: visitor });
    await request(api + '/auth/me', { token: renewedVisitor.accessToken, expected: 403 });
    const signedOutToken = (await context.cookies()).find(cookie => cookie.name === 'zenith_access')?.value;
    assert.ok(signedOutToken, 'O logout deve ser verificado com a sessão que estava ativa');
    // A rotação durante a jornada pode ter revogado o token inicial do proprietário.
    await request(api + '/auth/me', { token: signedOutToken });
    await page.getByRole('button', { name: 'Menu da conta' }).click();
    await page.getByText('Sair encerra as sessões desta conta em todos os dispositivos.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Sair', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/login/');
    assert.equal((await context.cookies()).some(cookie => cookie.name === 'zenith_refresh'), false);
    await request(api + '/auth/me', { token: signedOutToken, expected: 401 });
    await page.goto(web + '/hoje/');
    await page.waitForURL(url => url.pathname === '/login/');
    const ownerSession = await request(auth + '/auth/login', { body: owner });
    await request(api + '/auth/me', { token: ownerSession.accessToken });
    await verifyPasswordRecovery(page, owner, ownerSession);
    console.log('Cadastro com confirmação, reenvio e recuperação de senha validados pelo SMTP de teste.');
    console.log('Jornada móvel validada: recarga com sessão, rotação, logout e rotina com isolamento.');
  } finally {
    await browser.close();
  }
}

verify().catch(error => {
  console.error(String(error.stack || error).replace(/#[a-f0-9-]{36}/gi, '#[token omitido]'));
  process.exitCode = 1;
});
