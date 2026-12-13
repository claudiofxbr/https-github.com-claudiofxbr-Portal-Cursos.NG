/// <reference path="../pb_data/types.d.ts" />

/**
 * Restringe a regra de atualização da collection `users`.
 *
 * Problema: a updateRule `@request.auth.id != ''` permitia a qualquer usuário
 * logado editar QUALQUER cadastro pela API de registros, inclusive o próprio
 * papel (role) para root.
 *
 * Correção: cada usuário altera apenas o próprio cadastro; o perfil root altera
 * qualquer cadastro. Os campos role, status e studentId são restritos a root
 * pela guarda pocketbase/hooks/users_avatar_guard.pb.js.
 *
 * Idempotente: a regra já foi aplicada pela migração 0062; esta reafirma o
 * mesmo estado para garantir a regra no banco.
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
