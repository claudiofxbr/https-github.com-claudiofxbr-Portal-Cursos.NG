// v0.0.160 — Devolução de empréstimos da Biblioteca.
//
// Rota dedicada POST /backend/v1/library/loans/return com gate de papel
// [root, admin, secretaria, bibliotecario]. O papel bibliotecario NÃO tem
// permissão de update direto na coleção library_loans: esta ação é a única
// porta de escrita dele. Root/admin/secretaria continuam com o comportamento
// de antes (o front chama esta mesma rota).
//
// B4-parte 2 (auditoria de segurança): returnDate passou a ser validado como
// data de calendário REAL (mesmo padrão da D5 em validation.pb.js) e em janela
// plausível (>= 2000-01-01 e <= hoje + 1 ano), rejeitando com 400 em português.
//
// Padrões do JSVM do Skip Cloud respeitados: `const app = $app` (não há global
// app), toda a lógica INLINE no callback do routerAdd, contagem apenas via
// findRecordsByFilter + contagem em memória, gravação na auditoria de dados.

routerAdd(
  'POST',
  '/backend/v1/library/loans/return',
  (e) => {
    const app = $app
    const info = e
    const auth = e.auth

    const fail = (status, message) => {
      // Erro global válido no JSVM para responder com status customizado.
      throw new BadRequestError(status, message)
    }

    try {
      if (!auth) {
        fail(401, 'Autenticação necessária.')
      }

      // ---- Gate de papel: só a equipe autorizada registra devoluções ----
      const allowed = ['root', 'admin', 'secretaria', 'bibliotecario']
      const role = auth.get('role') + ''
      if (!allowed.includes(role)) {
        fail(403, 'Acesso negado: seu perfil não tem permissão para registrar devoluções.')
      }

      // ---- Payload ----
      let body
      try {
        body = info.requestInfo().body
      } catch (err) {
        body = {}
      }
      const loanId = (body && body.loanId ? body.loanId : '') + ''
      let returnDate = (body && body.returnDate ? body.returnDate : '') + ''
      if (!loanId) {
        fail(400, 'loanId é obrigatório.')
      }
      // Formato esperado: AAAA-MM-DD (o front usa <input type="date">).
      if (returnDate && !/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) {
        fail(400, 'returnDate inválido (esperado AAAA-MM-DD).')
      }

      // ---- Empréstimo existe? ----
      let loan
      try {
        loan = app.findRecordById('library_loans', loanId)
      } catch (err) {
        fail(404, 'Empréstimo não encontrado.')
      }

      // A collection NÃO tem campo status: "devolvido" = returnedAt preenchido
      // (o status é computado no front a partir de returnedAt/dueDate).
      const wasReturned = (loan.get('returnedAt') || '') + ''
      if (wasReturned) {
        fail(409, 'Este empréstimo já foi devolvido.')
      }

      // ---- B4-parte 2: returnDate = data de calendário real, em faixa plausível ----
      // Mesmo padrão da D5 (validation.pb.js, charges.dueDate): além do formato,
      // exige existência no calendário (2025-02-31 é rejeitado) e janela
      // plausível (>= 2000-01-01 e <= hoje + 1 ano). Só bloqueia quando
      // returnDate está sendo alterada na escrita: o 409 acima já garante que
      // o empréstimo ainda não tem returnedAt, então qualquer returnDate
      // informada aqui é uma mudança — registros antigos nunca são revalidados.
      if (returnDate && returnDate !== wasReturned) {
        const parts = returnDate.split('-')
        const ano = parseInt(parts[0], 10)
        const mes = parseInt(parts[1], 10)
        const dia = parseInt(parts[2], 10)
        const asDate = new Date(ano, mes - 1, dia)
        if (
          isNaN(asDate.getTime()) ||
          asDate.getFullYear() !== ano ||
          asDate.getMonth() !== mes - 1 ||
          asDate.getDate() !== dia
        ) {
          console.log(
            '[LibraryReturn] rejeitado: returnDate é data inexistente (' + returnDate + ')',
          )
          fail(
            400,
            'Data de devolução inválida: a data informada não existe no calendário (ex.: 2025-02-31 não existe).',
          )
        }
        if (returnDate < '2000-01-01') {
          console.log(
            '[LibraryReturn] rejeitado: returnDate antes de 2000-01-01 (' + returnDate + ')',
          )
          fail(400, 'Data de devolução implausível: deve ser a partir de 2000-01-01.')
        }
        const maxDate = new Date()
        maxDate.setFullYear(maxDate.getFullYear() + 1)
        const maxIso = maxDate.toISOString().substring(0, 10)
        if (returnDate > maxIso) {
          console.log(
            '[LibraryReturn] rejeitado: returnDate mais de 1 ano no futuro (' + returnDate + ')',
          )
          fail(400, 'Data de devolução implausível: não pode ser mais de 1 ano no futuro.')
        }
      }

      // ---- Data de devolução (padrão AAAA-MM-DD, fuso de São Paulo) ----
      let returnedAt = returnDate
      if (!returnedAt) {
        const spDate = new Date(
          new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }),
        )
        const pad = (n) => (n < 10 ? '0' + n : '' + n)
        returnedAt =
          spDate.getFullYear() + '-' + pad(spDate.getMonth() + 1) + '-' + pad(spDate.getDate())
      }

      // ---- Persistência: update real do registro ----
      // (collection: returnedAt = data da devolução; sem campos "returnedBy*"
      // porque a collection não os tem — o quem/quando fica na data_audit.)
      loan.set('returnedAt', returnedAt)
      app.save(loan)

      // ---- Devolve o exemplar ao acervo ----
      // library_books NÃO tem availableCopies: a disponibilidade é derivada
      // (totalCopies menos empréstimos ativos), então nada a incrementar aqui.
      // A devolução fica registrada em library_loans.returnedAt.

      // ---- Auditoria de dados (mesmo padrão de data_audit.pb.js) ----
      try {
        const auditCol = app.findCollectionByNameOrId('data_audit')
        const auditRec = new Record(auditCol)
        auditRec.set('action', 'update')
        auditRec.set('recordRef', loan.get('id') + '')
        auditRec.set(
          'recordLabel',
          String(loan.get('bookTitle') || loan.get('id') || '').substring(0, 150),
        )
        auditRec.set('actorId', auth.get('id') + '')
        try {
          auditRec.set('actorEmail', String(auth.email() || ''))
        } catch (_) {}
        try {
          auditRec.set('actorName', String(auth.getString('name') || auth.email() || ''))
        } catch (_) {}
        auditRec.set('collName', 'library_loans')
        auditRec.set('src', 'app')
        try {
          auditRec.set('changesJson', [{ field: 'returnedAt', from: wasReturned, to: returnedAt }])
        } catch (_) {}
        app.save(auditRec)
      } catch (err) {
        // auditoria à prova de falhas: nunca interrompe a devolução
      }

      return e.json(200, {
        success: true,
        loan: {
          id: loan.get('id') + '',
          status: 'devolvido',
          returnDate: returnedAt,
        },
      })
    } catch (err) {
      // BadRequestError já tem status próprio — repassa sem envelopar.
      if (err instanceof BadRequestError) {
        throw err
      }
      throw new BadRequestError(500, 'Erro ao registrar devolução: ' + (err.message || err))
    }
  },
  $apis.requireAuth(),
)
