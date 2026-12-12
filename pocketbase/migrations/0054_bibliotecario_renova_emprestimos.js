/// <reference path="../pb_data/types.d.ts" />

/**
 * 0054 — Habilita o papel "bibliotecario" a RENOVAR empréstimos da Biblioteca.
 *
 * A renovação é update direto na coleção library_loans (portalDb.renewLibraryLoan
 * → pb.collection("library_loans").update), sem rota custom — ao contrário da
 * devolução, que passa por /backend/v1/library/loans/return.
 *
 *  - update: passa a incluir "bibliotecario" (mantém os demais papéis de staff).
 *  - delete: continua SEM o bibliotecario (regra inalterada, apenas explícita
 *    por lista de papéis, espelhando a 0053).
 * Idempotente: só grava quando a regra realmente muda.
 */

const ROLE_STAFF = [
  'root',
  'admin',
  'secretaria',
  'financeiro',
  'academico',
  'matricula',
  'coordenador',
  'professor',
]
const ROLES_UPDATE = ROLE_STAFF.concat(['bibliotecario'])

const rolesRule = (roles) =>
  '(' + roles.map((r) => "@request.auth.role = '" + r + "'").join(' || ') + ')'

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('library_loans')

    // update COM bibliotecario (renovação); delete segue SEM ele.
    const updateRule = '@request.auth.id != "" && ' + rolesRule(ROLES_UPDATE)
    if (col.updateRule !== updateRule) {
      col.updateRule = updateRule
      app.save(col)
    }

    const deleteRule = '@request.auth.id != "" && ' + rolesRule(ROLE_STAFF)
    if (col.deleteRule !== deleteRule) {
      col.deleteRule = deleteRule
      app.save(col)
    }
  },
  (app) => {
    // Reverte para as regras da 0053 (bibliotecario fora de update e delete).
    const col = app.findCollectionByNameOrId('library_loans')
    const writeRule = '@request.auth.id != "" && ' + rolesRule(ROLE_STAFF)
    if (col.updateRule !== writeRule) {
      col.updateRule = writeRule
      app.save(col)
    }
    if (col.deleteRule !== writeRule) {
      col.deleteRule = writeRule
      app.save(col)
    }
  },
)
