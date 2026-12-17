/// <reference path="../pb_data/types.d.ts" />

/**
 * 0065 — Restringe a edição do espelho de usuários `app_users` (achado D3
 * da auditoria de segurança).
 *
 * Problema: a updateRule de `app_users` era
 *   @request.auth.id != '' && @request.auth.role != 'aluno'
 * ou seja, QUALQUER membro da equipe (secretaria, financeiro, professor,
 * bibliotecário etc.) podia editar os registros do espelho de usuários,
 * incluindo o campo `role` — uma escalada de privilégio horizontal.
 *
 * Correção: o UPDATE passa a ser permitido somente a root/admin:
 *   @request.auth.role = 'root' || @request.auth.role = 'admin'
 *
 * listRule/viewRule/createRule/deleteRule NÃO mudam. O down restaura o
 * updateRule anterior exatamente como estava (mesmo padrão da 0063).
 */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('app_users')
    col.updateRule = "@request.auth.role = 'root' || @request.auth.role = 'admin'"
    app.save(col)
  },
  (app) => {
    // Down: restaura o updateRule anterior de app_users, exatamente como
    // estava antes desta migração.
    const col = app.findCollectionByNameOrId('app_users')
    col.updateRule = "@request.auth.id != '' && @request.auth.role != 'aluno'"
    app.save(col)
  },
)
