# Rotina de segurança de build — PortalCursos.NG

Rodada G3+G5+G6 da auditoria de segurança. Este documento é a rotina
operacional; os detalhes de cada achado estão em `AUDITORIA_SEGURANCA.md`.

## G3 — Guard de segredos encadeado ao build

O script `scripts/check-secrets.mjs` varre `src/`, `scripts/`, `docs/`,
`pocketbase/hooks/` e `pocketbase/migrations/` procurando:

- a senha demo `Portal#2025` (achado B3 — deliberada, decisão de produto
  pendente; pontos legítimos estão na allowlist do próprio script);
- e-mail de serviço `svc@` com senha adjacente (achado A1 — a referência ao
  e-mail como filtro é legítima, credencial junto não);
- senhas literais (`password: "..."`, `senha = "..."`) em código-fonte,
  migrações e hooks;
- chaves/tokens de API genéricos com valor literal.

Lockfiles (`pnpm-lock.yaml`, `bun.lockb`, `package-lock.json`) são
propositalmente fora do escopo — não são código-fonte.

### Como rodar

```bash
npm run check:secrets   # manual
npm run build           # roda o guard antes do vite build (via prebuild)
```

O build **falha** se encontrar um segredo fora da allowlist, imprimindo
arquivo e linha. Se o ponto for legítimo, adicione-o explicitamente à
`ALLOWLIST` em `scripts/check-secrets.mjs`, com comentário do porquê — nunca
espalhe a exceção pelo código.

### Allowlist atual (por quê)

| Arquivo                                                                            | Motivo                                                                       |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/lib/portalDb.ts` (`DEMO_USER_PASSWORD`)                                       | senha demo usada no fluxo de login demo do frontend — deliberada (achado B3) |
| `src/components/auth/LoginModalScreen.tsx`                                         | exibe/usuária a senha demo na tela de login demo                             |
| `src/components/usuarios/UsuariosEquipeModule.tsx`                                 | aviso de que a conta nova nasce com a senha demo                             |
| `pocketbase/migrations/0008, 0056, 0057, 0058, 0059, 0061`                         | criam/sincronizam as contas demo e a conta de serviço com a senha oficial    |
| `pocketbase/hooks/cpf_mask.pb.js`, `portal_boot.pb.js`, `portal_credentials.pb.js` | referem-se a `svc@portalcursos.ng` apenas como FILTRO (nunca autenticam)     |
| `docs/relatorio-testes-login-2026-11-14.md`                                        | evidência do achado B3                                                       |
| `docs/relatorio-encerramento-a1-2026-12-17.md`                                     | evidência do fechamento do A1                                                |

Qualquer NOVA ocorrência desses padrões fora da tabela acima quebra o build —
é o comportamento esperado do guard.

## G5 — Lockfile único

A plataforma (Skip Cloud) instala dependências com **pnpm**: `pnpm-lock.yaml`
é o lockfile efetivo, junto de `pnpm-workspace.yaml` (política de builds e
overrides). O repositório tinha também um `bun.lockb` legado do template —
**removido nesta rodada**. Mantenha apenas o pnpm; se um segundo lockfile
aparecer de novo, remova-o no mesmo commit que o gerou.

## G6 — Auditoria de dependências

```bash
pnpm audit --prod --audit-level=high
# ou, via npm script:
pnpm run audit:deps
```

**Rotina de release:** rode `pnpm run audit:deps` antes de cada publicação.
O build NÃO bloqueia por audit nesta fase (podem existir CVEs aceitáveis em
dependências de demo) — mas falhas `high`/`critical` devem ser triadas e
registradas em `AUDITORIA_SEGURANCA.md` na mesma rodada que as introduz.
Resultado da primeira execução: ver relatório da rodada G3+G5+G6.
