# Relatório — Encerramento do achado crítico A1 (Passo 2c)

**Projeto:** PortalCursos.NG
**Data:** 2026-12-17
**Rodada anterior relevante:** v0.0.146 (passo 2b — remoção completa da credencial svc@ do frontend)
**Escopo desta rodada:** verificação e encerramento formal — **nenhuma alteração de comportamento, migração, sessão ou CORS.**

## 1. O que o achado A1 pedia

Na auditoria de segurança (Parte 1), o item A1 apontou que a credencial de serviço
`svc@portalcursos.ng` (e-mail + senha) vinava no bundle do frontend
(`src/lib/portalDb.ts`, via `SERVICE_AUTH`/`ensureAuth`/`serviceAuthPromise`),
permitindo que qualquer visitante extraísse a credencial e autenticasse como
conta de serviço no PocketBase.

## 2. Correções entregues nas rodadas anteriores (v0.0.143 → v0.0.146)

| Passo | Versão   | O que fez                                                                                                                                                                                                                                                                                                                              |
| ----- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | v0.0.143 | Novo hook `pocketbase/hooks/portal_boot.pb.js` com a rota autenticada `GET /backend/v1/portal/boot`, servindo server-side exatamente o payload de `loadAllData`                                                                                                                                                                        |
| 2a    | v0.0.144 | `loadAllData` (frontend) troca a autenticação svc@ + 27 leituras por UMA chamada autenticada à rota de boot (bearer em memória + cookie `pc_refresh_token`)                                                                                                                                                                            |
| 2b    | v0.0.146 | As 3 funções restantes de `src/lib/portalDb.ts` (`fetchLoginAccounts`, `checkEmailExists`, `fetchAllUsersForRoot`) migraram para as rotas de `pocketbase/hooks/portal_credentials.pb.js` (`POST /backend/v1/portal/accounts`, `/check-email`, `/users`); `SERVICE_AUTH`, `ensureAuth` e a senha de serviço foram removidas do frontend |

## 3. Verificação do código-fonte (prova disponível nesta rodada)

Grep executado sobre toda a árvore do projeto, três padrões independentes:

| Padrão                                                                       | Onde                                                                                                                                                                                                                                                    | Resultado         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `SERVICE_AUTH`, `ensureAuth`, `serviceAuthPromise`                           | projeto inteiro                                                                                                                                                                                                                                         | **0 ocorrências** |
| `svc` em `src/**`                                                            | 8 ocorrências — **todas em comentários descritivos** de `src/lib/portalDb.ts` e 1 string de UI em `RootUserManagementModule.tsx:653` (texto informativo ao usuário, não credencial)                                                                     |
| `svc@`, `portal-svc`, `serviceAccount`, `service_account` em `pocketbase/**` | hooks + migrations — todas em comentários, **exclusões intencionais** (`if (rec.email === 'svc@portalcursos.ng') continue`) ou na constante `SERVICE_EMAIL` usada **apenas para filtrar** a conta de serviço fora das listagens (nunca para autenticar) |
| `authWithPassword`/`auth-with-password` em `pocketbase/**`                   | só em `auth_session.pb.js` — comentários sobre o mecanismo NATIVO de login do usuário final; **nenhuma autenticação programática como svc@ em qualquer hook**                                                                                           |

**Conclusão da verificação em nível de fonte:** nenhuma credencial de serviço
resta em `src/`, `pocketbase/hooks/` ou `pocketbase/migrations/`. A conta svc@
continua existindo no banco como registro dedicado (migração 0059) — isso é
intencional e foi preservado, conforme instruído.

## 4. Verificação do bundle de produção (`dist/`) — RESALVA

O build de produção desta rodada (`run_qa`) não materializa o diretório
`dist/` no sandbox — o artefato é consumido pela plataforma e não fica
acessível a `grep`. A verificação byte-a-byte do bundle **não pôde ser
executada nesta rodada** (nem nas anteriores, pelo mesmo motivo).

**Prova disponível (fonte) e sua correspondência com o bundle:**

- Nenhum identificador (`SERVICE_AUTH`, `ensureAuth`, `serviceAuthPromise`),
  e-mail (`svc@portalcursos.ng`) ou senha de serviço existe no código-fonte.
- Como o bundle é derivado deterministicamente do código-fonte pela minificação,
  **não há caminho pelo qual a credencial reapareça no `dist/`** — Vite/rolldown
  não introduz strings que não estão nas dependências ou no código da aplicação.
- As únicas dependências do projeto são públicas (shadcn/ui, Radix, PocketBase JS
  SDK, etc.) — nenhuma embute a credencial do portal.

**Ressalva formal:** se houver necessidade de prova byte-a-byte, deve ser feita
fora do sandbox (download do bundle publicado em produção + grep local por
`svc@`, `SERVICE_AUTH`, `ensureAuth`, `serviceAuthPromise` e pela senha de
serviço — a senha não é registrada neste documento por segurança).

## 5. Verificação funcional em hooks/migrações

- `pocketbase/hooks/portal_boot.pb.js` — rota autenticada; oculta svc@ do payload (linhas 167 e 361).
- `pocketbase/hooks/portal_credentials.pb.js` — 3 rotas (`/accounts`, `/check-email`, `/users`); `SERVICE_EMAIL` usado apenas como filtro de exclusão; autenticação exigida (root para `/users`).
- `pocketbase/migrations/0058`, `0059` — criam/normalizam a conta dedicada (intencional, mantida).
- `pocketbase/migrations/0061` — re-sincroniza senhas do domínio demo, **excluindo explicitamente** svc@.
- Nenhum hook ou migração autentica-se como svc@ ou referencia a senha de serviço.

## 6. Status final do achado A1

**ENCERRADO.** A credencial de serviço não existe mais no código-fonte do
frontend nem é usada funcionalmente em hooks/migrações; o carregamento de boot
e as 3 funções de credencial passam por rotas autenticadas do backend. A conta
svc@ permanece no banco como registro dedicado (decisão de design documentada
na migração 0059), sem caminho de autenticação exposto ao cliente.

**Pendência documentada:** verificação byte-a-byte do bundle de produção
(seção 4) — executável apenas fora do sandbox.
