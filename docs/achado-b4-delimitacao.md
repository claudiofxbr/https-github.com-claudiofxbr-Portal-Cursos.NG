# Achado B4 — Delimitação

**PortalCursos.NG — Auditoria de segurança interna, Parte 1, item B4 (severidade ALTA).**

- **Título:** entradas de hooks/rotas backend (`/backend/v1/*`) sem validação de formato, tamanho, tipo e limites — com pontos de injeção em filtro de consulta e em HTML de e-mail.
- **Status:** delimitação apenas. Nenhuma correção nesta rodada.
- **Relação com outros achados:** distinto do D5 (validação de escrita em students/charges via `pocketbase/hooks/validation.pb.js`, v0.0.153) e do B2 (fluxo de sessão, fechado em v0.0.155–157). B4 cobre o **resto** da superfície de entrada server-side: corpos de requisição, query params e valores interpolados em filtros e templates.

---

## 1. Descrição da falha

As rotas customizadas sob `/backend/v1/*` fazem leitura do corpo (`requestInfo().body`) e da query (`reqInfo.query`) e os consomem com normalização mínima. O padrão de sanitização **não é uniforme**: algumas rotas cortam campos e validam formato (ex.: `userAgent` cortado em 250 em `auth_session.pb.js`), outras persistem entrada crua sem tamanho máximo, e pelo menos dois pontos interpolam valores diretamente em expressões de filtro e em HTML de e-mail sem bind param nem escape.

### 1.1 Campos persistidos em auditoria sem limite de tamanho

Em `pocketbase/hooks/auth_session.pb.js`, a rota `POST /backend/v1/auth/login` (callback a partir da linha 52):

- linha 64–66: `const email = String(body.email || '').trim().toLowerCase()` — sem corte de comprimento;
- linha 77: `auditRec.set('email', email)` e gravação em `auth_audit` (linhas 74–82, e repetido nas linhas 93–101, 108–116, 123–132).

Os campos `ip` (linha 68, `.slice(0, 50)`) e `userAgent` (linha 69, `.slice(0, 250)`) **são** cortados; o campo `email` **não é cortado nem validado quanto a formato**. A rota é acessível **sem autenticação** (é o próprio login), então este é o único campo de auditoria gravável por anônimos, com tamanho arbitrário.

O mesmo corpo pode ainda conter `refreshToken` sem limite de tamanho nas rotas `/auth/refresh` (linha 251) e `/auth/logout` (linha 458) — o valor é hasheado e consultado por bind param (sem injeção), mas nenhum teto impede payloads de megabytes por requisição.

### 1.2 Validação de data só de formato, sem validade de calendário

Em `pocketbase/hooks/library_return.pb.js`, rota `POST /backend/v1/library/loans/return`:

- linha 45: `const loanId = (body && body.loanId ? body.loanId : '') + ''` — sem limite de tamanho (vai direto para `findRecordById`, linha 58 — sem injeção, mas sem teto);
- linhas 51–53: `returnDate` é validado apenas pelo regex `/^\d{4}-\d{2}-\d{2}$/`. Datas impossíveis (`2025-99-99`) e datas absurdas (`0001-01-01`, `9999-12-31`) passam e são gravadas em `library_loans.returnedAt` (linha 84–85), distorcendo relatórios de atraso (`library_overdue.pb.js` calcula dias de atraso a partir desse campo, linhas 116–118).

### 1.3 Interpolação de valores em expressão de filtro (sem bind param)

Em `pocketbase/hooks/library_overdue.pb.js`, o valor de `library_loans.studentId` é interpolado diretamente no string de filtro em **três pontos**:

- linha 91: `` `studentId = "${studentId}" || email = "aluno@portalcursos.ng"` `` (cron `library_overdue_check`);
- linha 274: mesmo padrão no hook `onRecordAfterUpdateSuccess`;
- linha 477: mesmo padrão na rota `POST /backend/v1/library/notify-overdue`.

Hoje o valor vem do registro (`loan.getString('studentId')`), não do corpo da requisição — mas é um filtro montado por concatenação, enquanto o próprio projeto já demonstra o padrão seguro com bind param (`auth_session.pb.js` linhas 266–273: `'refreshTokenHash = {:hash}'` + `{ hash: tokenHash }`; `pagbank_orders.pb.js` linhas 79 e 333: `'id = {:id}'`). Qualquer caminho presente ou futuro que grave um `studentId` hostil (as coleções do domínio acadêmico têm updateRule equipe-only desde a migração 0063, mas a escrita por equipe é legítima e não validada) vira injeção de expressão de filtro.

### 1.4 HTML injetado no corpo dos e-mails

No mesmo arquivo `library_overdue.pb.js`, os campos `studentName`, `bookTitle`, `bookAuthor` e `libraryEmail` são interpolados **sem escape** no HTML do e-mail — nos três blocos de template:

- cron: linhas 154, 160–161, 163, 174;
- hook de update: linhas 334, 340–341, 343, 354;
- rota `notify-overdue`: linhas 539, 545–546, 548, 559.

Exemplo (linha 160): `<div ...>${bookTitle}</div>`. Esses campos são texto livre digitado pela equipe da Biblioteca (empréstimos e acervo, escrita de equipe). Um valor como `<img src=x onerror=...>` ou um link `<a href="http://malicioso">` é entregue **como HTML ativo no cliente de e-mail do aluno** — phishing interno com a marca do portal.

### 1.5 Autorização mínima e sem rastro nas rotas PagBank

Em `pocketbase/hooks/pagbank_orders.pb.js`:

- rota `POST /backend/v1/pagbank/orders` (linha 35) e rota `GET` (linha 298): a autorização é apenas **"não-aluno"** (linhas 57–61 e 321–324). Qualquer perfil da equipe, incluindo os de menor privilégio, cria pedidos no sandbox e consulta/liquida cobranças;
- a rota GET grava `status = 'pago'`, `method` e `paidAt` na cobrança (linhas 452–466) **sem registro em data_audit** — a liquidação de uma cobrança fica sem trilha;
- nenhuma das duas rotas tem rate limit; ambas disparam chamada HTTP externa (`$http.send`, linhas 166 e 377), então requisições repetidas viram tráfego de saída e risco de bloqueio do token do sandbox.

### 1.6 Ausência de rate limiting nas rotas custom

Nenhuma rota `/backend/v1/*` (login, refresh, logout, biblioteca, PagBank, notificações) aplica throttling. Em particular `/auth/refresh` executa SHA-256 + busca em `auth_sessions` por requisição (linhas 262–273), e as rotas de biblioteca disparam envio de e-mail em massa sob demanda (`notify-overdue` varre até 200 empréstimos, linhas 430–436 e 445–596) — qualquer membro da equipe pode repetir o disparo quantas vezes quiser (o anti-spam de 1/dia por empréstimo mitiga, mas não há teto por chamada além dos 200).

---

## 2. Cenário de abuso

1. **Poluição/DoS do log de auditoria:** um anônimo envia `POST /backend/v1/auth/login` com um `email` de vários MB. Falha de autenticação, mas o valor é gravado cru em `auth_audit.email` (seção 1.1). Repetido, infla a coleção de auditoria — que é justamente a base do módulo de auditoria do portal — e pode tornar a listagem lenta/caro de varrer.
2. **Distorção de relatórios:** um bibliotecário (ou chamada forjada) registra devolução com `returnDate = 2025-99-99`; o cálculo de dias de atraso em `library_overdue.pb.js` gera números inconsistentes e os e-mails de atraso passam a usar datas absurdas.
3. **Injeção via filtro:** se um `studentId` contendo aspas/expressão de filtro for gravado por qualquer caminho de escrita de equipe, os três filtros concatenados de `library_overdue.pb.js` executam a expressão injetada (leitura cruzada fora do escopo pretendido).
4. **Phishing interno:** um valor de `bookTitle` com HTML é devolvido como e-mail formatado ao aluno, com a marca e o remetente oficiais do portal (seção 1.4).
5. **Abuso financeiro:** equipe de menor privilégio cria pedidos PagBank em loop (sem rate limit, sem auditoria) e liquida cobranças via GET sem trilha — impossível reconstruir depois quem pagou o quê (seção 1.5).

---

## 3. Impacto

- **Integridade dos dados de auditoria e financeiros** (gravação de valores inválidos e sem trilha).
- **Phishing interno** via HTML em e-mail com remetente oficial.
- **Superfície de injeção latent** (filtro de consulta) e **ausência de teto de payload** em rotas anônimas.
- **Abuso de recurso externo** (chamadas ao sandbox PagBank, envio de e-mail em massa) por qualquer perfil da equipe.

Não há evidência de comprometimento de credenciais ou de leitura cruzada explorada hoje — B4 é um achado de **higiene/defesa em profundidade**, mas de classe distinta do D5 porque atinge rotas de backend inteiras, não a validação de coleção.

---

## 4. Padrão de referência interno (o que "correto" já parece no projeto)

- Bind param em filtro: `auth_session.pb.js` linhas 266–273 e `pagbank_orders.pb.js` linhas 79, 333.
- Corte de campo persistido: `auth_session.pb.js` linhas 68–69 (`ip`, `userAgent`).
- Whitelist de valor de query: `auth_session.pb.js` linhas 560–574 (`VALID_EVENTS`) e 582–588 (`days`).
- Auditoria de escrita: `library_return.pb.js` linhas 92–117 (gravação em `data_audit` à prova de falhas).

Toda correção deve replicar um desses padrões — não inventar mecanismo novo.

---

## 5. Escopo de correção

Regra do plano: **uma rodada = um arquivo**, commit imediato após cada uma. Ordem sugerida da mais alta severidade para a menor. Fora do escopo de todas as partes: mudanças de coleção/migração, reescritas de fluxo (B2 já fechado), e alteração de frontend.

**Parte 1 — `pocketbase/hooks/auth_session.pb.js` (validação de entrada nas rotas de autenticação)**
Nas 4 rotas do arquivo: cortar `email` a 255 caracteres e validar formato com regex antes de gravar em `auth_audit`; impor teto (ex. 512) ao `refreshToken` lido do corpo/cookie antes de hashear; garantir que nenhum outro campo do corpo seja persistido sem corte. Nada muda na lógica de sessão (B2 já fechado) — apenas sanitização de entrada.

**Parte 2 — `pocketbase/hooks/library_overdue.pb.js` (injeção de filtro + HTML nos e-mails)**
Trocar as três interpolações de `studentId` (linhas 91, 274, 477) por bind param (`studentId = {:sid}`); escapar HTML de `studentName`, `bookTitle`, `bookAuthor` e `libraryEmail` nos três blocos de template (helper local de escape inline, sem dependência nova); aplicar a mesma troca aos destinos de e-mail (validar formato antes de empurrar em `recipients`).

**Parte 3 — `pocketbase/hooks/library_return.pb.js` (validação de data de devolução)**
Validar `returnDate` com checagem de calendário real (rejeitar `2025-99-99` e datas fora de uma janela plausível, ex. ano 2000 até hoje+7d, erro 400); cortar `loanId` a 15–30 caracteres (formato de id do PocketBase) antes de `findRecordById`.

**Parte 4 — `pocketbase/hooks/pagbank_orders.pb.js` (autorização e trilha nas rotas do PagBank)**
Restringir as duas rotas a perfis operacionais de financeiro (whitelist explícita `root`, `admin`, `financeiro` — mesmo padrão do gate de `library_return.pb.js` linhas 32–36) em vez de "não-aluno"; registrar em `data_audit` a liquidação feita pela rota GET (mesmo padrão de `library_return.pb.js` linhas 92–117); cortar `chargeId` a tamanho de id.

**Parte 5 — rate limit global das rotas `/backend/v1/*` (um arquivo novo, ex. `pocketbase/hooks/rate_limit.pb.js`)**
Middleware `routerUse` global (mesmo padrão do `cors.pb.js` v0.0.89) com contador simples por IP+rota em memória, com janela fixa e resposta 429; excluir nada do que existe. Se o contador em memória do JSVM não sobreviver ao pool de VMs, registrar a limitação no hook e escalar para o rate limiter nativo do PocketBase (documentação do runtime) em rodada própria.

---

**Critérios de aceite (para as rodadas de correção):**

1. Nenhum campo do corpo de `/backend/v1/auth/login` é gravado em `auth_audit` sem corte de tamanho e validação de formato.
2. Nenhum filtro de consulta é montado por concatenação de valor de registro/corpo — todos por bind param.
3. Nenhum campo de texto livre da equipe é interpolado em HTML de e-mail sem escape.
4. `returnDate` inválida por calendário responde 400 e não é gravada.
5. Rotas PagBank só aceitam perfis da whitelist e toda liquidação fica em `data_audit`.
