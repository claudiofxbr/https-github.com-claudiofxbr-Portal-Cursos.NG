/// <reference path="../pb_data/types.d.ts" />
/**
 * 0052 — Adiciona o papel "bibliotecario" ao campo select `role` da collection
 * `users`. Sem isso, a rota de alterar papel (users_update.pb.js) e qualquer
 * atualização direta via SDK falham com 400 ao gravar role = 'bibliotecario'.
 * Idempotente: se o valor já existir na lista, não faz nada.
 */
migrate(
  (app) => {
    const usersCol = app.findCollectionByNameOrId('users')
    const roleField = usersCol.fields.getByName('role')
    const values = roleField.values || []
    if (values.indexOf('bibliotecario') === -1) {
      roleField.values = values.concat(['bibliotecario'])
      app.save(usersCol)
    }
  },
  (app) => {
    const usersCol = app.findCollectionByNameOrId('users')
    const roleField = usersCol.fields.getByName('role')
    const values = roleField.values || []
    const idx = values.indexOf('bibliotecario')
    if (idx !== -1) {
      roleField.values = values.filter((v) => v !== 'bibliotecario')
      app.save(usersCol)
    }
  },
)
