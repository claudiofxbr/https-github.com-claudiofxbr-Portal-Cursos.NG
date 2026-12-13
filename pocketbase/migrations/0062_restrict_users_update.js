/// <reference path="../pb_data/types.d.ts" />

/**
 * 0062 — Restringe a regra de atualização da collection `users`.
 *
 * Problema: a updateRule era `@request.auth.id != ''`, ou seja, qualquer usuário
 * autenticado (inclusive aluno) podia alterar QUALQUER registro pela API de
 * registros — incluindo papel (role), status e vínculo (studentId).
 *
 * Correção: cada usuário altera apenas o próprio cadastro; o perfil root altera
 * qualquer cadastro. A guarda pocketbase/hooks/users_avatar_guard.pb.js reforça
 * que somente root altera role, status e studentId.
 *
 * Reversão: restaura a regra anterior.
 */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('users')
    col.updateRule = "id = @request.auth.id || @request.auth.role = 'root'"
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('users')
    col.updateRule = "@request.auth.id != ''"
    app.save(col)
  },
)
