/// <reference path="../pb_data/types.d.ts" />

/**
 * 0053 — Habilita o papel "bibliotecario" a CRIAR empréstimos na Biblioteca.
 *
 * Criação segue o mesmo padrão do gate de devolução (v0.0.120):
 *  - create: root/admin/secretaria/coordenador/professor/matricula/academico/financeiro/bibliotecario
 *    (qualquer papel autenticado exceto "aluno" e "bloqueado", como já era no
 *    schema.json — a regra antiga estava como "role != 'aluno'" na mira, mas o
 *    bibliotecário não chegava a ser aceito por ser bloqueado no client do front;
 *    aqui a regra fica explícita por lista de papéis).
 *  - update: continua SEM o bibliotecario (devolução/renovação dele passam pela
 *    rota dedicada /library/loans/return, que faz o gate próprio) — mantém
 *    root/admin/secretaria/coordenador/professor/matricula/academico/financeiro.
 *  - delete: continua SEM o bibliotecario (mantém a regra de exclusão atual,
 *    que não incluía bibliotecario).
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
const ROLES_CREATE = ROLE_STAFF.concat(['bibliotecario'])

const rolesRule = (roles) =>
  '(' + roles.map((r) => "@request.auth.role = '" + r + "'").join(' || ') + ')'

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('library_loans')

    const createRule = '@request.auth.id != "" && ' + rolesRule(ROLES_CREATE)
    if (col.createRule !== createRule) {
      col.createRule = createRule
      app.save(col)
    }

    // update/delete seguem sem bibliotecario (regra explícita por papel,
    // alinhada ao comportamento atual — staff, sem aluno e sem bibliotecario).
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
  (app) => {
    const col = app.findCollectionByNameOrId('library_loans')
    // Reverte para as regras anteriores a esta migração.
    const legacyCreate = '@request.auth.id != "" && @request.auth.role != "aluno"'
    const legacyWrite =
      '( @request.auth.id != "" && @request.auth.role != "aluno" ) || @request.auth.studentId != "" && @request.auth.studentId = studentId'
    if (col.createRule !== legacyCreate) {
      col.createRule = legacyCreate
      app.save(col)
    }
    if (col.updateRule !== legacyWrite) {
      col.updateRule = legacyWrite
      app.save(col)
    }
    if (col.deleteRule !== legacyWrite) {
      col.deleteRule = legacyWrite
      app.save(col)
    }
  },
)
