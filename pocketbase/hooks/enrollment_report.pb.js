/// <reference path="../pb_data/types.d.ts" />

/**
 * Relatório de Matrículas por Curso do PortalCursos.NG
 *
 * GET /backend/v1/reports/enrollments-by-course — agregação servidor-side:
 * para cada curso (courses + ead_courses) devolve o total de matrículas
 * vinculadas e a quebra por status, reagindo aos filtros ?level= e ?status=.
 *
 * Fontes de matrícula:
 *  - students (vínculo por courseId; fallback por courseName único — mesma
 *    estratégia da migração 0016/0039: ID primeiro, nome só sem homônimo);
 *    status do aluno: ativo | inativo | trancado | matriculado |
 *    pre_matricula | concluido;
 *  - course_enrollments (inscrições da Biblioteca de Cursos): status
 *    inscrita | em_analise | confirmada | cancelada;
 *  - ead_courses.enrolledStudentIds (cursos EAD; o status de cada aluno é
 *    resolvido na coleção students).
 *
 * Desempenho: students e course_enrollments são lidos em LOTES paginados
 * (findRecordsByFilter com offset incremental, até o lote voltar vazio) e
 * agregados na mesma passada; nunca se carrega a coleção inteira de uma vez.
 *
 * Autorização: apenas os perfis root, admin, secretaria, academico,
 * matricula e coordenador (token nativo obrigatório; 403 "Acesso negado"
 * para os demais — financeiro, professor e aluno).
 *
 * NOTAS JSVM: não existe global `app` (usar $app); callbacks de routerAdd
 * rodam em pool de VMs separado — TODA a lógica fica INLINE no callback.
 */

routerAdd('GET', '/backend/v1/reports/enrollments-by-course', (e) => {
  const app = $app

  const reqInfo = e.requestInfo()
  const headers = reqInfo.headers || {}
  const q = reqInfo.query || {}

  // --- autenticação: token nativo (mesmo mecanismo das rotas /auth/* e /data/*) ---
  const authHeader = String(headers['authorization'] || headers['Authorization'] || '')
  const nativeToken = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!nativeToken) {
    return e.json(401, { error: 'Não autenticado.' })
  }

  let viewer
  try {
    viewer = app.findAuthRecordByToken(nativeToken, 'auth')
  } catch (tokenErr) {
    return e.json(401, { error: 'Sessão inválida ou expirada.' })
  }
  if (!viewer || viewer.collection().name !== 'users') {
    return e.json(401, { error: 'Sessão inválida ou expirada.' })
  }

  // --- autorização: perfis autorizados a ver o relatório ---
  const viewerRole = String(viewer.getString('role') || '').toLowerCase()
  const ALLOWED = {
    root: true,
    admin: true,
    secretaria: true,
    academico: true,
    matricula: true,
    coordenador: true,
  }
  if (!ALLOWED[viewerRole]) {
    return e.json(403, { error: 'Acesso negado.' })
  }

  // --- filtros ---
  const level = String(q.level || '')
    .trim()
    .toLowerCase() // '' | graduacao | pos_graduacao
  const statusFilter = String(q.status || '')
    .trim()
    .toLowerCase()

  const BATCH_SIZE = 500

  function normName(s) {
    return String(s || '')
      .trim()
      .toLowerCase()
  }

  // --- 1) cursos presenciais/semipresenciais (courses) ---
  let courseRows = []
  try {
    courseRows = app.findRecordsByFilter('courses', '', '-created', 1000, 0)
  } catch (courseErr) {
    console.log('[EnrollReport] Erro ao listar cursos:', courseErr)
    return e.json(500, { error: 'Falha ao consultar os cursos.' })
  }

  // courseById: id -> agregado do curso; courseNameCount: nome normalizado -> quantidade
  // courseIdByName: nome normalizado -> id do curso (usado só quando não há homônimo)
  const courseById = new Map()
  const courseNameCount = new Map()
  const courseIdByName = new Map()
  for (let i = 0; i < courseRows.length; i++) {
    const c = courseRows[i]
    courseById.set(c.id, {
      id: c.id,
      kind: 'presencial',
      name: c.getString('name'),
      code: c.getString('code'),
      level: c.getString('level'),
      total: 0,
      byStatus: new Map(),
    })
    const nm = normName(c.getString('name'))
    if (nm) {
      courseNameCount.set(nm, (courseNameCount.get(nm) || 0) + 1)
      courseIdByName.set(nm, c.id)
    }
  }

  // resolve o curso de um registro (courseId primeiro; fallback por nome sem homônimo)
  function resolveCourse(rec) {
    const cid = String(rec.getString('courseId') || '')
    if (cid && courseById.has(cid)) {
      return courseById.get(cid)
    }
    const nm = normName(rec.getString('courseName'))
    if (nm && courseNameCount.get(nm) === 1 && courseIdByName.has(nm)) {
      return courseById.get(courseIdByName.get(nm))
    }
    return null
  }

  // --- 2) alunos (lotes): fonte principal de matrícula por curso ---
  const studentStatusById = new Map()
  let studentOffset = 0
  while (true) {
    let studentBatch = []
    try {
      studentBatch = app.findRecordsByFilter('students', '', '+id', BATCH_SIZE, studentOffset)
    } catch (studentErr) {
      console.log('[EnrollReport] Erro ao listar alunos:', studentErr)
      return e.json(500, { error: 'Falha ao consultar as matrículas.' })
    }
    if (!studentBatch || studentBatch.length === 0) break

    for (let i = 0; i < studentBatch.length; i++) {
      const s = studentBatch[i]
      const stAluno = String(s.getString('status') || '').toLowerCase()
      studentStatusById.set(s.id, stAluno)

      const target = resolveCourse(s)
      if (!target) continue

      const st = stAluno
      if (level && target.level !== level) continue
      if (statusFilter && st !== statusFilter) continue

      target.total++
      target.byStatus.set(st, (target.byStatus.get(st) || 0) + 1)
    }
    studentOffset += studentBatch.length
  }

  // --- 3) inscrições da Biblioteca de Cursos (lotes) ---
  let enrollOffset = 0
  while (true) {
    let enrollBatch = []
    try {
      enrollBatch = app.findRecordsByFilter(
        'course_enrollments',
        '',
        '+id',
        BATCH_SIZE,
        enrollOffset,
      )
    } catch (enrollErr) {
      console.log('[EnrollReport] Erro ao listar inscrições:', enrollErr)
      return e.json(500, { error: 'Falha ao consultar as inscrições.' })
    }
    if (!enrollBatch || enrollBatch.length === 0) break

    for (let i = 0; i < enrollBatch.length; i++) {
      const r = enrollBatch[i]
      const target = resolveCourse(r)
      if (!target) continue

      const st = String(r.getString('status') || '').toLowerCase()
      if (level && target.level !== level) continue
      if (statusFilter && st !== statusFilter) continue

      target.total++
      target.byStatus.set(st, (target.byStatus.get(st) || 0) + 1)
    }
    enrollOffset += enrollBatch.length
  }

  // --- 4) cursos EAD (ead_courses) — contagem por enrolledStudentIds ---
  let eadRows = []
  try {
    eadRows = app.findRecordsByFilter('ead_courses', '', '', 1000, 0)
  } catch (eadErr) {
    console.log('[EnrollReport] Erro ao listar cursos EAD:', eadErr)
    return e.json(500, { error: 'Falha ao consultar os cursos EAD.' })
  }

  const items = []
  for (let i = 0; i < courseRows.length; i++) {
    const item = courseById.get(courseRows[i].id)
    // curso sem matrícula continua na lista, com zero (vaga ociosa)
    if (!level || item.level === level) {
      items.push(item)
    }
  }

  for (let i = 0; i < eadRows.length; i++) {
    const ec = eadRows[i]
    if (level) continue // cursos EAD não têm nível graduação/pós

    let ids = []
    try {
      const raw = ec.get('enrolledStudentIds')
      ids = typeof raw === 'string' ? JSON.parse(raw) : raw || []
    } catch (_) {
      ids = []
    }
    if (!ids || typeof ids.length !== 'number') ids = []

    const item = {
      id: ec.id,
      kind: 'ead',
      name: ec.getString('title'),
      code: '',
      level: 'ead',
      total: 0,
      byStatus: new Map(),
    }
    for (let j = 0; j < ids.length; j++) {
      const st = studentStatusById.get(String(ids[j])) || 'matriculado'
      if (statusFilter && st !== statusFilter) continue
      item.total++
      item.byStatus.set(st, (item.byStatus.get(st) || 0) + 1)
    }
    items.push(item)
  }

  // --- saída: byStatus volta ao formato de objeto simples ---
  const outItems = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    const byStatusOut = Object.create(null)
    it.byStatus.forEach(function (count, status) {
      byStatusOut[status] = count
    })
    outItems.push({
      id: it.id,
      kind: it.kind,
      name: it.name,
      code: it.code,
      level: it.level,
      total: it.total,
      byStatus: byStatusOut,
    })
  }

  // --- resumo (reage aos filtros) ---
  let totalMatriculas = 0
  let topCursoName = ''
  let topCursoTotal = 0
  for (let i = 0; i < outItems.length; i++) {
    totalMatriculas += outItems[i].total
    if (outItems[i].total > topCursoTotal) {
      topCursoTotal = outItems[i].total
      topCursoName = outItems[i].name
    }
  }
  const totalCursos = outItems.length
  const mediaPorCurso = totalCursos > 0 ? Math.round((totalMatriculas / totalCursos) * 10) / 10 : 0

  return e.json(200, {
    items: outItems,
    statuses: [
      'matriculado',
      'ativo',
      'pre_matricula',
      'trancado',
      'concluido',
      'inativo',
      'inscrita',
      'em_analise',
      'confirmada',
      'cancelada',
    ],
    summary: {
      totalMatriculas: totalMatriculas,
      totalCursos: totalCursos,
      topCursoName: topCursoName,
      topCursoTotal: topCursoTotal,
      mediaPorCurso: mediaPorCurso,
    },
    generatedAt: new Date().toISOString().replace('T', ' '),
  })
})
