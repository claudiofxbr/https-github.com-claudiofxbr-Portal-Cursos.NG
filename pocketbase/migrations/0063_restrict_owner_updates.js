/// <reference path="../pb_data/types.d.ts" />

/**
 * 0063 — Endurece as regras de UPDATE (achado D1 da auditoria de segurança).
 *
 * Problema: as collections charges, grades, attendance, certificates,
 * library_loans, students, lesson_progress e student_notifications tinham
 * updateRule permitindo update ao DONO do registro (via vínculo
 * @request.auth.studentId = studentId). Isso deixava o aluno marcar a própria
 * mensalidade como paga, editar as próprias notas e revogar o próprio
 * certificado, entre outros.
 *
 * Correção: o UPDATE passa a ser permitido somente
 *  - à equipe (@request.auth.role != 'aluno'), em todas as collections;
 *  - ao próprio aluno APENAS onde o update do dono é legítimo e não confere
 *    autoridade: lesson_progress e student_notifications (progresso de aula e
 *    marcar notificação como lida).
 *
 * listRule/viewRule/createRule/deleteRule NÃO mudam. O down restaura o
 * updateRule anterior de cada collection exatamente como estava.
 */
migrate(
  (app) => {
    const TEAM_ONLY = "@request.auth.id != '' && @request.auth.role != 'aluno'"

    // Coleções cujo update passa a ser exclusivo da equipe.
    const teamOnlyCollections = [
      'students',
      'charges',
      'grades',
      'attendance',
      'certificates',
      'library_loans',
    ]

    // Coleções onde o dono do registro continua podendo atualizar (legítimo):
    // progresso de aula e marcar notificação como lida.
    const ownerPlusTeamCollections = ['lesson_progress', 'student_notifications']

    for (const name of teamOnlyCollections) {
      const col = app.findCollectionByNameOrId(name)
      col.updateRule = TEAM_ONLY
      app.save(col)
    }

    for (const name of ownerPlusTeamCollections) {
      const col = app.findCollectionByNameOrId(name)
      col.updateRule =
        '( ' +
        TEAM_ONLY +
        " ) || @request.auth.studentId != '' && @request.auth.studentId = studentId"
      app.save(col)
    }
  },
  (app) => {
    // Down: restaura o updateRule anterior de cada collection, exatamente
    // como estava antes desta migração (o mesmo padrão de ownerRules da 0037).
    const previousOwnerRule = {
      students:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = id",
      charges:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = studentId",
      grades:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = studentId",
      attendance:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = studentId",
      certificates:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = studentId",
      library_loans:
        "@request.auth.id != \"\" && (@request.auth.role = 'root' || @request.auth.role = 'admin' || @request.auth.role = 'secretaria' || @request.auth.role = 'financeiro' || @request.auth.role = 'academico' || @request.auth.role = 'matricula' || @request.auth.role = 'coordenador' || @request.auth.role = 'professor' || @request.auth.role = 'bibliotecario')",
      lesson_progress:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = studentId",
      student_notifications:
        "( @request.auth.id != '' && @request.auth.role != 'aluno' ) || @request.auth.studentId != '' && @request.auth.studentId = studentId",
    }

    for (const [name, rule] of Object.entries(previousOwnerRule)) {
      const col = app.findCollectionByNameOrId(name)
      col.updateRule = rule
      app.save(col)
    }
  },
)
