/// <reference path="../pb_data/types.d.ts" />

/**
 * Validação server-side de CPF e cobranças (rodada D5 da auditoria de
 * segurança do PortalCursos.NG).
 *
 * REGRAS DE PRODUTO (validação SOMENTE na escrita — registros já existentes
 * no banco continuam carregando normalmente; nada é tocado na leitura):
 *  - students.cpf e charges.studentCpf: quando presentes e não vazios, os
 *    dígitos verificadores são conferidos pelo algoritmo padrão de CPF;
 *    inválido => 400 com mensagem clara em português. Valores contendo '*'
 *    (payload mascarado) NÃO são validados aqui: o hook cpf_mask.pb.js já
 *    restaura/zera esse valor antes da gravação.
 *  - charges.amount: obrigatoriamente número > 0 e <= 1.000.000
 *    (teto anti-absurdo; valores acima disso são rejeitados).
 *  - charges.dueDate: data real válida (AAAA-MM-DD); na CRIAÇÃO não pode
 *    estar no passado. Em ATUALIZAÇÃO a checagem de passado é pulada de
 *    propósito (cobranças antigas em atraso legítimas continuam sendo
 *    editáveis) — a data só é validada se estiver sendo alterada.
 *
 * ESCOPO: apenas as collections `students` e `charges`. Nenhuma migração
 * cria registros nessas collections, então o replay do histórico em cópias
 * novas do projeto nunca é bloqueado por este hook.
 *
 * REGRAS JSVM (memória do projeto — TODAS respeitadas):
 *  - o global `app` não existe: usar `const app = $app` dentro de cada callback;
 *  - callbacks (onRecordCreate/onRecordUpdate) rodam em pool de VMs separado:
 *    TODA a lógica é INLINE no corpo de cada callback — nenhuma função ou
 *    constante compartilhada no escopo de topo do arquivo;
 *  - countRecordsByFilter NÃO existe (não é necessário aqui);
 *  - BadRequestError é global válido no JSVM (padrão de library_return.pb.js).
 */

// ---------------------------------------------------------------------------
// CREATE: students + charges
// ---------------------------------------------------------------------------
onRecordCreate(
  (e) => {
    const colName = String(e.collection.name || '')

    // --- CPF: students.cpf e charges.studentCpf ------------------------------
    const cpfFields = []
    if (colName === 'students') cpfFields.push('cpf')
    if (colName === 'charges') cpfFields.push('studentCpf')

    for (let i = 0; i < cpfFields.length; i++) {
      const fieldName = cpfFields[i]
      let value = ''
      try {
        value = String(e.record.get(fieldName) || '')
      } catch (_) {
        value = ''
      }
      value = value.trim()
      if (value === '') continue // campo opcional: ausente/vazio passa
      if (value.indexOf('*') !== -1) continue // payload mascarado: cpf_mask.pb.js resolve

      const digits = value.replace(/[^0-9]/g, '')
      let valid = false
      if (digits.length === 11 && !/^(\d)\1{10}$/.test(digits)) {
        // dígitos verificadores (algoritmo padrão de CPF)
        let sum = 0
        for (let d = 0; d < 9; d++) sum += parseInt(digits.charAt(d), 10) * (10 - d)
        let rest = (sum * 10) % 11
        const dv1 = rest === 10 ? 0 : rest
        if (dv1 === parseInt(digits.charAt(9), 10)) {
          sum = 0
          for (let d = 0; d < 10; d++) sum += parseInt(digits.charAt(d), 10) * (11 - d)
          rest = (sum * 10) % 11
          const dv2 = rest === 10 ? 0 : rest
          valid = dv2 === parseInt(digits.charAt(10), 10)
        }
      }
      if (!valid) {
        console.log(
          '[Validation] CREATE ' + colName + ' rejeitado: CPF inválido no campo ' + fieldName,
        )
        throw new BadRequestError(
          400,
          'CPF inválido: os dígitos verificadores não conferem. Corrija o CPF informado e tente novamente.',
        )
      }
    }

    // --- charges.amount: número > 0 e <= 1.000.000 ---------------------------
    if (colName === 'charges') {
      let amount = 0
      let hasAmount = false
      try {
        amount = Number(e.record.get('amount'))
        hasAmount = true
      } catch (_) {
        hasAmount = false
      }
      if (!hasAmount || isNaN(amount) || amount <= 0) {
        console.log('[Validation] CREATE charges rejeitado: amount <= 0 ou não numérico')
        throw new BadRequestError(
          400,
          'Valor da cobrança inválido: informe um número maior que zero (ex.: 350,00).',
        )
      }
      if (amount > 1000000) {
        console.log('[Validation] CREATE charges rejeitado: amount acima do teto permitido')
        throw new BadRequestError(
          400,
          'Valor da cobrança acima do limite permitido (R$ 1.000.000,00). Revise o valor informado.',
        )
      }

      // --- charges.dueDate: data real; na criação, não pode estar no passado ---
      let dueDate = ''
      try {
        dueDate = String(e.record.get('dueDate') || '').trim()
      } catch (_) {
        dueDate = ''
      }
      if (dueDate !== '') {
        const dateOnly = dueDate.split('T')[0].split(' ')[0]
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
          console.log('[Validation] CREATE charges rejeitado: dueDate em formato inválido')
          throw new BadRequestError(
            400,
            'Data de vencimento inválida: use o formato AAAA-MM-DD (ex.: 2026-12-31).',
          )
        }
        const parts = dateOnly.split('-')
        const asDate = new Date(
          parseInt(parts[0], 10),
          parseInt(parts[1], 10) - 1,
          parseInt(parts[2], 10),
        )
        if (
          isNaN(asDate.getTime()) ||
          asDate.getFullYear() !== parseInt(parts[0], 10) ||
          asDate.getMonth() !== parseInt(parts[1], 10) - 1 ||
          asDate.getDate() !== parseInt(parts[2], 10)
        ) {
          console.log('[Validation] CREATE charges rejeitado: dueDate é data inexistente')
          throw new BadRequestError(
            400,
            'Data de vencimento inválida: a data informada não existe no calendário.',
          )
        }
        // Fuso: o portal opera em BRT (UTC-3), que nunca está atrás do dia UTC —
        // comparar com a data UTC não rejeita "hoje" de quem está no Brasil.
        const todayUtc = new Date().toISOString().substring(0, 10)
        if (dateOnly < todayUtc) {
          console.log(
            '[Validation] CREATE charges rejeitado: dueDate no passado (' + dateOnly + ')',
          )
          throw new BadRequestError(
            400,
            'Data de vencimento não pode estar no passado. Informe uma data de hoje em diante.',
          )
        }
      }
    }

    return e.next()
  },
  'students',
  'charges',
)

// ---------------------------------------------------------------------------
// UPDATE: students + charges — valida SOMENTE campos efetivamente alterados
// (registros legados nunca param de salvar; cobrança antiga em atraso segue
// editável: a checagem de dueDate no passado não se aplica em atualização)
// ---------------------------------------------------------------------------
onRecordUpdate(
  (e) => {
    const colName = String(e.collection.name || '')

    // --- CPF: valida apenas se o campo está sendo alterado --------------------
    const cpfFields = []
    if (colName === 'students') cpfFields.push('cpf')
    if (colName === 'charges') cpfFields.push('studentCpf')

    for (let i = 0; i < cpfFields.length; i++) {
      const fieldName = cpfFields[i]
      let value = ''
      let original = ''
      try {
        value = String(e.record.get(fieldName) || '')
      } catch (_) {
        value = ''
      }
      try {
        original = String(e.record.original().get(fieldName) || '')
      } catch (_) {
        original = ''
      }
      if (value.trim() === '' || value === original) continue
      if (value.indexOf('*') !== -1) continue // cpf_mask.pb.js restaura/zera este valor

      const digits = value.replace(/[^0-9]/g, '')
      let valid = false
      if (digits.length === 11 && !/^(\d)\1{10}$/.test(digits)) {
        let sum = 0
        for (let d = 0; d < 9; d++) sum += parseInt(digits.charAt(d), 10) * (10 - d)
        let rest = (sum * 10) % 11
        const dv1 = rest === 10 ? 0 : rest
        if (dv1 === parseInt(digits.charAt(9), 10)) {
          sum = 0
          for (let d = 0; d < 10; d++) sum += parseInt(digits.charAt(d), 10) * (11 - d)
          rest = (sum * 10) % 11
          const dv2 = rest === 10 ? 0 : rest
          valid = dv2 === parseInt(digits.charAt(10), 10)
        }
      }
      if (!valid) {
        console.log(
          '[Validation] UPDATE ' + colName + ' rejeitado: CPF inválido no campo ' + fieldName,
        )
        throw new BadRequestError(
          400,
          'CPF inválido: os dígitos verificadores não conferem. Corrija o CPF informado e tente novamente.',
        )
      }
    }

    // --- charges.amount: valida apenas se está sendo alterado ------------------
    if (colName === 'charges') {
      let amount = 0
      let originalAmount = 0
      try {
        amount = Number(e.record.get('amount'))
      } catch (_) {
        amount = NaN
      }
      try {
        originalAmount = Number(e.record.original().get('amount'))
      } catch (_) {
        originalAmount = NaN
      }
      const amountChanged = !(amount === originalAmount)
      if (amountChanged) {
        if (isNaN(amount) || amount <= 0) {
          console.log('[Validation] UPDATE charges rejeitado: amount <= 0 ou não numérico')
          throw new BadRequestError(
            400,
            'Valor da cobrança inválido: informe um número maior que zero (ex.: 350,00).',
          )
        }
        if (amount > 1000000) {
          console.log('[Validation] UPDATE charges rejeitado: amount acima do teto permitido')
          throw new BadRequestError(
            400,
            'Valor da cobrança acima do limite permitido (R$ 1.000.000,00). Revise o valor informado.',
          )
        }
      }

      // --- charges.dueDate: formato/data válida se alterada; passado NÃO bloqueia
      //     em atualização (cobranças antigas em atraso legítimas continuam
      //     editáveis — regra de produto da rodada D5) -------------------------
      let dueDate = ''
      let originalDueDate = ''
      try {
        dueDate = String(e.record.get('dueDate') || '').trim()
      } catch (_) {
        dueDate = ''
      }
      try {
        originalDueDate = String(e.record.original().get('dueDate') || '').trim()
      } catch (_) {
        originalDueDate = ''
      }
      if (dueDate !== '' && dueDate !== originalDueDate) {
        const dateOnly = dueDate.split('T')[0].split(' ')[0]
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
          console.log('[Validation] UPDATE charges rejeitado: dueDate em formato inválido')
          throw new BadRequestError(
            400,
            'Data de vencimento inválida: use o formato AAAA-MM-DD (ex.: 2026-12-31).',
          )
        }
        const parts = dateOnly.split('-')
        const asDate = new Date(
          parseInt(parts[0], 10),
          parseInt(parts[1], 10) - 1,
          parseInt(parts[2], 10),
        )
        if (
          isNaN(asDate.getTime()) ||
          asDate.getFullYear() !== parseInt(parts[0], 10) ||
          asDate.getMonth() !== parseInt(parts[1], 10) - 1 ||
          asDate.getDate() !== parseInt(parts[2], 10)
        ) {
          console.log('[Validation] UPDATE charges rejeitado: dueDate é data inexistente')
          throw new BadRequestError(
            400,
            'Data de vencimento inválida: a data informada não existe no calendário.',
          )
        }
        // intencional: SEM checagem de passado no update
      }
    }

    return e.next()
  },
  'students',
  'charges',
)

console.log('[Validation] hooks D5 registrados (students/charges: CPF, amount, dueDate)')
