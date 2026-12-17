# Achado B2 — Delimitação (Rodada B2 da auditoria de segurança do PortalCursos.NG)

**Data:** 2026-12-17 · **Severidade:** ALTA · **Área:** Fluxo de sessão (Parte 1 da auditoria)
**Status da rodada:** DELIMITAÇÃO APENAS — nenhuma correção foi implementada. Nenhum arquivo de produção foi alterado.
**Rodada de correção prevista:** rodada futura dedicada, com escopo descrito na seção 6.

---

## 1. Descrição da vulnerabilidade (o que é)

O PortalCursos.NG usa sessão em duas camadas: access token nativo de 8h (G1, migração 0064)
mantido só em memória, e refresh token opaco de 7 dias entregue em cookie `HttpOnly; Secure;
SameSite=None`, com hash SHA-256 na collection `auth_sessions`. O objetivo declarado do design
(footer de `auth_session.pb.js`, SPEC-INIT-001) é que o refresh token seja **inacessível ao
JavaScript do navegador** — é exatamente isso que o torna mais duradouro que o access token sem
virar passivo de XSS.

O achado B2 é que esse segredo **não é, de fato, um segredo**, e a sessão que ele sustenta **não
tem limite absoluto de vida nem detecção de reuso**. Três falhas combinadas, todas no fluxo de
refresh:

1. **O refresh token é devolvido no CORPO da resposta JSON** — tanto no login
   (`POST /backend/v1/auth/login` responde `{ token, refreshToken, record }`) quanto em cada
   refresh (`POST /backend/v1/auth/refresh` responde `{ token, refreshToken, record }`). O cookie
   HttpOnly é contornado por design: qualquer código JS rodando na origem do portal (XSS, dependência
   npm comprometida, extensão) lê `data.refreshToken` interceptando `window.fetch` e obtém a
   credencial de 7 dias. O restante da aplicação nunca usa esse valor (`portalDb.ts` lê só
   `data.token` e `data.record`), então ele é exposto no corpo sem necessidade funcional nenhuma no
   cliente atual.

2. **A rotação não tem detecção de reuso (replay detection).** A rota de refresh localiza a sessão
   pelo hash **atual** (`refreshTokenHash = {:hash} && revoked = false`) e o sobrescreve. Se um
   token antigo/roubado é apresentado, a rota apenas devolve 401 e limpa o cookie — **não revoga a
   sessão**. Não existe histórico de hashes anteriores nem campo de marcação de rotação em
   `auth_sessions` (schema confirmado: só `userId, userEmail, userRole, refreshTokenHash, expiresAt,
revoked, userAgent, ipAddress, created, updated`).

3. **A expiração é puramente deslizante (sliding).** A cada refresh, `expiresAt` vira
   `agora + 7 dias` (auth_session.pb.js, callback do refresh). Não existe campo de nascimento
   absoluto da sessão nem contagem de rotações: uma sessão pode ser mantida viva **indefinidamente**,
   para sempre, enquanto alguém chamar o refresh a cada <7 dias.

**Formulação em uma frase:** um invasor que capturar um refresh token uma única vez consegue
assumir a sessão da vítima de forma permanente e independente de navegador, e nenhuma das três
camadas que deveriam conter isso (segredo HttpOnly, detecção de reuso, teto de vida absoluto)
está realmente implementada.

## 2. Arquivos e funções exatas envolvidos

**Backend — `pocketbase/hooks/auth_session.pb.js`:**

- `routerAdd('POST', '/backend/v1/auth/login', ...)` — linhas 34–209. Emite o refresh token
  (`$security.randomString(64)`, linha 136), grava o hash em `auth_sessions` (linhas 145–179) e o
  **devolve no corpo** em `return e.json(200, { token, refreshToken, record })` (linha 191).
  Cookie `SameSite=None` montado nas linhas 182–187.
- `routerAdd('POST', '/backend/v1/auth/refresh', ...)` — linhas 211–417. Aceita o token do cookie
  **ou do corpo** ("flexibilidade cross-domain", linhas 219–234); busca por hash atual
  (`findRecordsByFilter`, linhas 246–258); rotação sobrescrevendo o hash único e deslizando
  `expiresAt` em +7 dias (linhas 355–368); devolve o **novo** refresh token no corpo (linha 399);
  cookie renovado nas linhas 390–395. **Nenhuma verificação de reuso** no caminho do 401
  (linhas 263–278).
- `routerAdd('POST', '/backend/v1/auth/logout', ...)` — linhas 419–484. Revoga só a linha cujo
  hash **atual** casa (linhas 447–476) — o invasor que já rotacionou o hash sobrevive ao logout da
  vítima.

**Backend — rotas que também autenticam pelo mesmo cookie/refresh** (ampliam o impacto, usam o
mesmo padrão de validação por hash em `auth_sessions`):

- `pocketbase/hooks/portal_boot.pb.js` — `GET /backend/v1/portal/boot`, linhas 103–143: com o
  refresh token, devolve **todas** as tables do portal (students, charges, grades, users…).
- `pocketbase/hooks/portal_credentials.pb.js` — `GET /backend/v1/portal/accounts` e
  `POST /backend/v1/portal/check-email` (validação por hash, linha ~213).
- `pocketbase/hooks/cpf_mask.pb.js` — middleware de saída que também valida sessão pelo hash
  (linha ~224).

**Frontend:**

- `src/lib/portalDb.ts` — `loginWithPassword` (linhas 531–585, consome o corpo do login),
  `refreshSessionSilently` (linhas 589–619, consome o corpo do refresh), `logoutAuth`
  (linhas 651–663). **Observação:** o frontend ignora `data.refreshToken` — usa só `data.token` e
  `data.record` — ou seja, a exposição no corpo não tem uso legítimo no cliente atual.
- `src/context/PortalContext.tsx` — `bootFromDatabase` (linhas 573–655; chama
  `refreshSessionSilently` a cada F5) e o intervalo de renovação silenciosa de 12 min
  (linhas 662–690, `sessionRenewalRef`). Cada aba aberta roda seu próprio intervalo contra a mesma
  linha de sessão (ver item secundário 7.3).

**Infra de sessão (contexto, sem alteração nesta rodada):**

- Collection `auth_sessions` — schema em `src/lib/pocketbase/schema.json` (linhas 3278–3360);
  API rules todas `null` (superuser/hooks only) e índices
  `idx_auth_sessions_hash (refreshTokenHash)` e `idx_auth_sessions_user (userId, revoked)`.
- Migração `pocketbase/migrations/0064_users_auth_token_duration.js` — TTL do access token 8h (G1);
  **não** limita a sessão de refresh.
- Rate limit do login: `pocketbase/hooks/auth_rate_limit.pb.js` (5 falhas/15 min por e-mail+IP) —
  protege a entrada, não a sessão já estabelecida.

## 3. Como reproduzir / vetor de ataque

Reprodução técnica (só exige acesso de JS na origem do portal — XSS — ou a captura de UMA resposta
de login/refresh por MITM/proxy/devtools compartilhado/log de gateway que registre corpos):

1. **Captura (uma única vez).** Um script malicioso na origem instala um wrapper de
   `window.fetch` antes da renovação silenciosa dos 12 min. O próprio portal entrega a credencial:
   a resposta de `POST /backend/v1/auth/refresh` traz `refreshToken` no corpo. Alternativa sem
   XSS: qualquer ponto que observe o corpo HTTP (proxy corporativo, extensão, log de gateway,
   máquina comprometida) captura o mesmo valor.
2. **Uso sem navegador.** De qualquer host, sem cookie e sem CORS que o impeça (requisição
   server-side/curl):
   `curl -X POST https://<backend>/backend/v1/auth/refresh -H 'Content-Type: application/json' -d '{"refreshToken":"<token capturado>"}'`
   — a rota aceita o token **do corpo** (auth_session.pb.js, linhas 233–234). Resposta: access
   token nativo de 8h + **novo** refresh token no corpo.
3. **Tomada de posse permanente.** A partir de agora o hash em `auth_sessions` é do ATACANTE. O
   refresh legítimo da vítima (cookie) passa a devolver 401 e o servidor **apaga o cookie dela**
   (`Max-Age=0`, linha 267) — a vítima é deslogada silenciosamente e o atacante assume sozinho a
   sessão. A cada refresh, `expiresAt` desliza +7 dias (linha 360): a sessão não expira nunca.
   O logout da vítima não ajuda: o logout procura a linha pelo hash atual, que é do atacante
   (linhas 447–476), e o logout "bem-sucedido" do atacante seria a única forma de encerrá-la.
4. **Impacto pleno via /boot.** Com o refresh token válido, o atacante chama
   `GET /backend/v1/portal/boot` enviando o cookie ou o body (portal_boot.pb.js linhas 103–143) e
   recebe um dump de todas as tables institucionais; com o access token de 8h, chama qualquer API
   do PocketBase com a identidade da vítima (root/admin/financeiro incluídos).

Nenhuma etapa depende de adivinhar o token (64 chars aleatórios): depende apenas de capturá-lo uma
vez — e o design o entrega no corpo da resposta que o próprio portal gera a cada 12 minutos.

## 4. Impacto estimado

- **Sequestro de conta persistente e indetectável:** a sessão sobrevive a logout da vítima, a
  bloqueio de status é checado no refresh (mitiga contas desativadas, mas não o sequestro), e não
  há sinal de alarme — as entradas em `auth_audit` de refresh bem-sucedido são indistinguíveis das
  legítimas (mesmo `eventType: 'refresh'`).
- **Acesso completo com a identidade da vítima:** dump de todos os dados pessoais via `/boot`
  (CPFs de alunos, notas, cobranças — agravado pelo fato de o `/boot` autenticar também por refresh
  token), leitura e escrita em qualquer collection pelas regras de papel da vítima, incluindo
  root/admin.
- **Anula as mitigações existentes:** o G1 (access token de 8h) limita só o token em memória — o
  refresh perpetua o acesso; o rate limit do login protege a entrada, não a sessão; o cookie
  HttpOnly, racional do design, é contornado pela exposição no corpo.
- **Perfil mais exposto:** root/admin (via `UsersPassword`/`sessions/revoke` e dados sensíveis) e
  contas com papel financeiro.
- **Severidade ALTA** se confirma: exploração em uma etapa após captura, persistência indefinida,
  sem detecção nativa e com dados pessoais em escala (LGPD).

## 5. O que NÃO é o achado (delimitação negativa)

- **Não** é brute force do token: 64 chars aleatórios o tornam impraticável.
- **Não** é falta de hash em repouso: o SHA-256 em `auth_sessions` está correto.
- **Não** é a rota nativa de login: a senha tem rate limit server-side (auth_rate_limit.pb.js) e a
  rota customizada não valida senha.
- **Não** é o TTL do access token: G1 já o reduziu a 8h (0064). O problema é o que se segue
  **depois** da expiração.
- **Não** há evidência de exploração: nenhum evento anômalo foi procurado nesta rodada (a rodada é
  documental); recomenda-se, na correção, varrer `auth_audit` por padrões de refresh anômalos
  (mesma sessão de IPs distintos).

## 6. Escopo proposto da correção (rodada futura — NÃO implementado)

1. **`pocketbase/hooks/auth_session.pb.js`** (arquivo central):
   a. **Remover `refreshToken` do corpo** das respostas de login (linha 191) e refresh (linha 399).
   O cookie HttpOnly passa a ser o único canal — o frontend atual nem lê esse campo, então a
   mudança é compatível.
   b. **Detecção de reuso:** guardar o hash imediatamente anterior (ex.: campo
   `previousTokenHash`) ou uma pequena janela de hashes usados; se um token que casa com um hash
   já rotacionado for apresentado, **revogar a sessão inteira** (`revoked = true`), gravar
   evento próprio em `auth_audit` (ex. `refresh_reuse_detected`) e limpar o cookie.
   c. **Teto absoluto de vida da sessão:** gravar `sessionCreatedAt` no login; no refresh, recusar
   (401 + revogação) quando `agora - sessionCreatedAt > MAX` (ex.: 24h ou 7 dias fixos — decisão
   de produto). Opcionalmente teto de rotações (`refreshCount`).
   d. Opcional (decisão de produto): vinculação fraca a fingerprint (UA + prefixo de IP) com
   reautenticação em divergência.
2. **Migração nova em `pocketbase/migrations/`** (próximo número livre após a 0066): adicionar os
   campos novos a `auth_sessions` (`previousTokenHash`, `sessionCreatedAt`, e opcionais
   `refreshCount`), com backfill `sessionCreatedAt = created` para as sessões existentes. Regra do
   projeto: migração idempotente, replay seguro em banco vazio, sem criar registros.
3. **`src/context/PortalContext.tsx`** — tratar o novo contrato: no 401 de refresh com motivo
   "reuso detectado"/"sessão expirada absoluta", deslogar de verdade (hoje o intervalo de 12 min
   apenas ignora a falha e mantém o token velho até ele morrer em 8h, linhas 671–682); coordenar a
   renovação entre abas (BroadcastChannel/Web Locks) para uma única rotação por ciclo.
4. **`src/lib/portalDb.ts`** — propagar o motivo da falha do refresh (`refreshSessionSilently`) ao
   chamador para o deslogar correto; `logoutAuth` permanece.
5. **Verificação:** E2E com curl (refresh com token rotacionado deve revogar a sessão e devolver
   401; sessão com mais de MAX dias deve recusar), inspeção de `auth_audit`, e conferência de que
   o F5 continua hidratando a sessão via cookie.

## 7. Itens secundários observados na mesma área (fora do escopo de B2, para rodadas futuras)

1. **Logout CSRF (baixa):** o cookie é `SameSite=None` e `/backend/v1/auth/logout` não valida
   `Origin`/`Sec-Fetch-Site` nem exige corpo autenticado — um site externo pode forçar o logout do
   usuário (irritação, sem vazamento).
2. **Access token não revogável (média, já documentada no próprio código):** logout e
   `POST /backend/v1/users/sessions/revoke` (users_password.pb.js) só revogam o refresh; o access
   token nativo segue válido até 8h. Aceito hoje; vale reavaliar junto à correção de B2.
3. **Corrida de rotação entre abas (disponibilidade):** cada aba renova a cada 12 min contra a
   MESMA linha de `auth_sessions`; a segunda rotação invalida o cookie da primeira e o servidor
   responde apagando o cookie (`Max-Age=0`), derrubando a sessão de ambas — usuários com 2+ abas
   podem ser deslogados aleatoriamente. Tratável junto ao item 3 do escopo (coordenação entre
   abas).

---

_Documento gerado pela rodada B2 (delimitação). Único arquivo alterado nesta rodada. Nenhuma
correção foi implementada — o escopo da seção 6 é proposta para a rodada de correção._
