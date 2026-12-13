import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePortal } from '@/context/PortalContext'
import {
  RootUserRow,
  fetchAllUsersForRoot,
  updateAppUser,
  updateUserStudentIdByRoot,
} from '@/lib/portalDb'
import { UserRole } from '@/types/portal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  ShieldCheck,
  Search,
  RefreshCw,
  Save,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Users,
  GraduationCap,
  Crown,
} from 'lucide-react'

const ROLE_LABELS: Record<UserRole, string> = {
  root: 'Super Administrador (Root)',
  admin: 'Administrador(a) Geral',
  secretaria: 'Chefe de Secretaria',
  financeiro: 'Gestor(a) Financeiro',
  academico: 'Pró-Reitor(a) Acadêmico',
  matricula: 'Analista de Matrícula',
  coordenador: 'Coordenador(a) de Curso',
  professor: 'Docente Permanente',
  bibliotecario: 'Bibliotecário(a) Responsável',
  aluno: 'Aluno(a) Regular',
}

const ROLE_OPTIONS = (Object.keys(ROLE_LABELS) as UserRole[]).sort()

const STATUS_OPTIONS: Array<{ value: 'ativo' | 'inativo' | 'bloqueado'; label: string }> = [
  { value: 'ativo', label: 'Ativo' },
  { value: 'inativo', label: 'Inativo' },
  { value: 'bloqueado', label: 'Bloqueado (suspenso)' },
]

const roleColors: Record<string, string> = {
  root: 'bg-red-500/10 text-red-400 border-red-500/30',
  admin: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
  secretaria: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
  financeiro: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30',
  academico: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  matricula: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
  coordenador: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30',
  professor: 'bg-teal-500/10 text-teal-400 border-teal-500/30',
  bibliotecario: 'bg-orange-500/10 text-orange-400 border-orange-500/30',
  aluno: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
}

const statusColors: Record<string, string> = {
  ativo: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  inativo: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
  bloqueado: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
}

function formatDate(value?: string): string {
  if (!value) return '—'
  const iso = String(value).split('T')[0]
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return '—'
  return `${d}/${m}/${y}`
}

interface PendingChange {
  row: RootUserRow
  role: UserRole
  status: 'ativo' | 'inativo' | 'bloqueado'
  studentId: string
  roleChanged: boolean
  statusChanged: boolean
  studentIdChanged: boolean
}

export function RootUserManagementModule() {
  const { students } = usePortal()
  const [rows, setRows] = useState<RootUserRow[]>([])
  const [totalItems, setTotalItems] = useState(0)
  const [page, setPage] = useState(1)
  const perPage = 15
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [savingId, setSavingId] = useState('')
  const [pending, setPending] = useState<PendingChange | null>(null)

  // Estado de edição local por usuário (papel/status/studentId escolhidos).
  const [edits, setEdits] = useState<
    Record<string, { role: UserRole; status: RootUserRow['status']; studentId: string }>
  >({})
  const [errorByUser, setErrorByUser] = useState<Record<string, string>>({})
  const [successByUser, setSuccessByUser] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const resp = await fetchAllUsersForRoot({
        page,
        perPage,
        search,
        role: roleFilter,
        status: statusFilter,
      })
      setRows(resp.items)
      setTotalItems(resp.totalItems)
    } catch (err) {
      setRows([])
      setTotalItems(0)
      setLoadError(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível carregar a lista de usuários do banco.',
      )
    } finally {
      setLoading(false)
    }
  }, [page, perPage, search, roleFilter, statusFilter])

  useEffect(() => {
    load()
  }, [load])

  const totalPages = Math.max(1, Math.ceil(totalItems / perPage))

  const handleSearchSubmit = () => {
    setPage(1)
    setSearch(searchInput.trim())
  }

  const editFor = (row: RootUserRow) =>
    edits[row.id] || { role: row.role, status: row.status, studentId: row.studentId || '' }

  const setEdit = (
    row: RootUserRow,
    patch: Partial<{ role: UserRole; status: RootUserRow['status']; studentId: string }>,
  ) => {
    const base = editFor(row)
    setEdits((prev) => ({ ...prev, [row.id]: { ...base, ...patch } }))
    setErrorByUser((prev) => ({ ...prev, [row.id]: '' }))
    setSuccessByUser((prev) => ({ ...prev, [row.id]: '' }))
  }

  const hasChanges = (row: RootUserRow) => {
    const e = editFor(row)
    return (
      e.role !== row.role ||
      e.status !== row.status ||
      (e.studentId || '') !== (row.studentId || '')
    )
  }

  const openConfirm = (row: RootUserRow) => {
    const e = editFor(row)
    setPending({
      row,
      role: e.role,
      status: e.status,
      studentId: e.studentId,
      roleChanged: e.role !== row.role,
      statusChanged: e.status !== row.status,
      studentIdChanged: (e.studentId || '') !== (row.studentId || ''),
    })
  }

  // Salva com a SESSÃO DO ROOT LOGADO: papel/status vão pela camada existente
  // (portalDb.updateAppUser → rota /backend/v1/users/update) e o vínculo de
  // aluno pela API de registros (root é autorizado pela guarda). Nunca usa a
  // conta de serviço. Erro do servidor (ex.: 403) é exibido no painel.
  const confirmSave = async () => {
    if (!pending) return
    const { row, role, status, studentId, roleChanged, statusChanged, studentIdChanged } = pending
    setSavingId(row.id)
    setErrorByUser((prev) => ({ ...prev, [row.id]: '' }))
    setSuccessByUser((prev) => ({ ...prev, [row.id]: '' }))
    try {
      let saved: RootUserRow | null = null
      if (studentIdChanged) {
        saved = await updateUserStudentIdByRoot(row.id, studentId.trim())
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id ? { ...r, studentId: studentId.trim() || undefined } : r,
          ),
        )
      }
      if (roleChanged || statusChanged) {
        const resp = await updateAppUser({
          targetUserId: row.id,
          name: row.name,
          email: row.email,
          role: roleChanged ? role : '',
          status: statusChanged ? status : '',
          roleTitle: roleChanged ? ROLE_LABELS[role] : '',
        })
        if (!resp?.success) {
          throw new Error(resp?.message || 'O servidor não confirmou a alteração.')
        }
        const serverUser = resp.user
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id
              ? {
                  ...r,
                  role: (serverUser?.role as UserRole) || (roleChanged ? role : r.role),
                  status:
                    (serverUser?.status as RootUserRow['status']) ||
                    (statusChanged ? status : r.status),
                  roleTitle:
                    serverUser?.roleTitle || (roleChanged ? ROLE_LABELS[role] : r.roleTitle),
                }
              : r,
          ),
        )
      }
      setEdits((prev) => {
        const next = { ...prev }
        delete next[row.id]
        return next
      })
      setSuccessByUser((prev) => ({
        ...prev,
        [row.id]:
          'Alteração salva no banco com a sessão do root. A lista foi atualizada com o retorno do servidor.',
      }))
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Falha ao salvar no servidor. Verifique e tente novamente.'
      setErrorByUser((prev) => ({ ...prev, [row.id]: msg }))
      load().catch(() => {})
    } finally {
      setSavingId('')
      setPending(null)
    }
  }

  const studentOptions = useMemo(
    () => students.map((s) => ({ id: s.id, label: `${s.fullName} (${s.id})` })),
    [students],
  )

  const filtersDirty = Boolean(search || roleFilter || statusFilter)

  return (
    <div className="space-y-4">
      {/* Cabeçalho */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-red-500/10 border border-red-500/30 flex items-center justify-center shrink-0">
              <Crown className="w-5 h-5 text-red-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                Gestão de Usuários — Root
                <Badge
                  variant="outline"
                  className="text-[10px] uppercase font-mono border-red-500/40 text-red-400"
                >
                  Exclusivo do root
                </Badge>
              </h2>
              <p className="text-xs text-slate-400 mt-1 max-w-2xl">
                Área do super administrador: alteração de papel, status e vínculo de aluno em
                qualquer conta. As gravações usam a sessão real do root e ficam registradas na
                auditoria.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => load()}
            disabled={loading}
            className="border-slate-700 text-slate-300 hover:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Recarregar
          </Button>
        </div>
      </div>

      {/* Filtros */}
      <Card className="bg-slate-900/60 border-slate-800">
        <CardContent className="p-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(ev) => {
              ev.preventDefault()
              handleSearchSubmit()
            }}
          >
            <div className="flex-1 min-w-[220px] space-y-1.5">
              <Label htmlFor="root-user-search" className="text-xs text-slate-300">
                Buscar por nome ou e-mail
              </Label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  id="root-user-search"
                  value={searchInput}
                  onChange={(ev) => setSearchInput(ev.target.value)}
                  placeholder="Ex.: Maria ou maria@portalcursos.ng"
                  className="pl-9 bg-slate-950 border-slate-700 text-slate-100"
                />
              </div>
            </div>
            <div className="w-[190px] space-y-1.5">
              <Label htmlFor="root-user-role-filter" className="text-xs text-slate-300">
                Papel
              </Label>
              <Select
                value={roleFilter}
                onValueChange={(v) => {
                  setRoleFilter(v === 'all' ? '' : v)
                  setPage(1)
                }}
              >
                <SelectTrigger
                  id="root-user-role-filter"
                  className="bg-slate-950 border-slate-700 text-slate-100"
                >
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent className="bg-slate-900 border-slate-700">
                  <SelectItem value="all">Todos os papéis</SelectItem>
                  {ROLE_OPTIONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r} — {ROLE_LABELS[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-[170px] space-y-1.5">
              <Label htmlFor="root-user-status-filter" className="text-xs text-slate-300">
                Status
              </Label>
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v === 'all' ? '' : v)
                  setPage(1)
                }}
              >
                <SelectTrigger
                  id="root-user-status-filter"
                  className="bg-slate-950 border-slate-700 text-slate-100"
                >
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent className="bg-slate-900 border-slate-700">
                  <SelectItem value="all">Todos os status</SelectItem>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" size="sm" className="bg-blue-600 hover:bg-blue-500 text-white">
              <Search className="w-3.5 h-3.5 mr-1.5" />
              Filtrar
            </Button>
            {filtersDirty && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-slate-400 hover:text-white"
                onClick={() => {
                  setSearchInput('')
                  setSearch('')
                  setRoleFilter('')
                  setStatusFilter('')
                  setPage(1)
                }}
              >
                Limpar
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Erro de carregamento */}
      {loadError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-300"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            <p className="font-medium">Erro ao carregar usuários</p>
            <p className="text-xs mt-0.5 text-rose-300/90">{loadError}</p>
          </div>
        </div>
      )}

      {/* Tabela */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Users className="w-4 h-4 text-blue-400" />
            {loading
              ? 'Carregando…'
              : `${totalItems} usuário(s) no banco (conta de serviço oculta)`}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-7 px-2 border-slate-700 text-slate-300 hover:text-white"
              aria-label="Página anterior"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </Button>
            <span className="text-xs text-slate-400 font-mono">
              Página {page} de {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-7 px-2 border-slate-700 text-slate-300 hover:text-white"
              aria-label="Próxima página"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead className="text-slate-400 text-xs">Usuário</TableHead>
                <TableHead className="text-slate-400 text-xs">E-mail</TableHead>
                <TableHead className="text-slate-400 text-xs">Papel</TableHead>
                <TableHead className="text-slate-400 text-xs">Status</TableHead>
                <TableHead className="text-slate-400 text-xs">Vínculo de aluno</TableHead>
                <TableHead className="text-slate-400 text-xs">Criado em</TableHead>
                <TableHead className="text-slate-400 text-xs">Última atualização</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-slate-500 text-xs py-8">
                    Carregando usuários do banco…
                  </TableCell>
                </TableRow>
              )}
              {!loading && rows.length === 0 && !loadError && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-slate-500 text-xs py-8">
                    Nenhum usuário encontrado com os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((row) => {
                const edit = editFor(row)
                const dirty = hasChanges(row)
                const saveDisabled = !dirty || savingId === row.id
                const rowError = errorByUser[row.id]
                const rowSuccess = successByUser[row.id]
                return (
                  <TableRow key={row.id} className="border-slate-800/70 align-top">
                    <TableCell className="py-4">
                      <p className="text-sm font-medium text-white leading-tight">{row.name}</p>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">{row.id}</p>
                    </TableCell>
                    <TableCell className="py-4">
                      {row.email ? (
                        <span className="text-xs text-slate-300">{row.email}</span>
                      ) : (
                        <span className="text-xs text-slate-600 italic">
                          Oculto pelo servidor (emailVisibility)
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="py-4">
                      <Select
                        value={edit.role}
                        onValueChange={(v) => setEdit(row, { role: v as UserRole })}
                      >
                        <SelectTrigger
                          size="sm"
                          className="w-[190px] bg-slate-950 border-slate-700 text-slate-100 text-xs"
                          aria-label={`Alterar papel de ${row.name}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-slate-900 border-slate-700 max-h-72">
                          {ROLE_OPTIONS.map((r) => (
                            <SelectItem key={r} value={r}>
                              {r} — {ROLE_LABELS[r]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="py-4">
                      <Select
                        value={edit.status}
                        onValueChange={(v) => setEdit(row, { status: v as RootUserRow['status'] })}
                      >
                        <SelectTrigger
                          size="sm"
                          className="w-[150px] bg-slate-950 border-slate-700 text-slate-100 text-xs"
                          aria-label={`Alterar status de ${row.name}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-slate-900 border-slate-700">
                          {STATUS_OPTIONS.map((s) => (
                            <SelectItem key={s.value} value={s.value}>
                              {s.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="py-4">
                      <Select
                        value={edit.studentId || '__none__'}
                        onValueChange={(v) =>
                          setEdit(row, { studentId: v === '__none__' ? '' : v })
                        }
                      >
                        <SelectTrigger
                          size="sm"
                          className="w-[220px] bg-slate-950 border-slate-700 text-slate-100 text-xs"
                          aria-label={`Alterar vínculo de aluno de ${row.name}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-slate-900 border-slate-700 max-h-72">
                          <SelectItem value="__none__">Sem vínculo</SelectItem>
                          {studentOptions.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="py-4">
                      <span className="text-xs text-slate-400 font-mono">
                        {formatDate(row.createdAt)}
                      </span>
                    </TableCell>
                    <TableCell className="py-4">
                      <span className="text-xs text-slate-400 font-mono">
                        {formatDate(row.updated)}
                      </span>
                    </TableCell>
                    <TableCell className="py-4 w-[150px]">
                      <Button
                        size="sm"
                        onClick={() => openConfirm(row)}
                        disabled={saveDisabled}
                        className={`w-full ${dirty ? 'bg-blue-600 hover:bg-blue-500 text-white' : 'bg-slate-800 text-slate-500'}`}
                      >
                        {savingId === row.id ? (
                          <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5 mr-1.5" />
                        )}
                        {savingId === row.id ? 'Salvando…' : 'Salvar'}
                      </Button>
                      {rowError && (
                        <div
                          role="alert"
                          className="mt-2 rounded-md border border-rose-500/40 bg-rose-950/40 px-2.5 py-2"
                        >
                          <p className="text-[11px] font-medium text-rose-300 flex items-start gap-1">
                            <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                            Erro do servidor
                          </p>
                          <p className="text-[11px] text-rose-300/90 mt-0.5 break-words">
                            {rowError}
                          </p>
                        </div>
                      )}
                      {!rowError && rowSuccess && (
                        <div
                          role="status"
                          className="mt-2 rounded-md border border-emerald-500/40 bg-emerald-950/30 px-2.5 py-2"
                        >
                          <p className="text-[11px] text-emerald-300 flex items-start gap-1">
                            <ShieldCheck className="w-3 h-3 mt-0.5 shrink-0" />
                            {rowSuccess}
                          </p>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">
        Papéis e status seguem o enum da collection <span className="font-mono">users</span> do
        PocketBase (papel:
        root/admin/secretaria/financeiro/academico/matricula/coordenador/professor/aluno/bibliotecário
        — status: ativo/inativo/bloqueado). Alterações gravadas com a sessão do root logado — a
        conta de serviço (svc@) nunca é usada.
      </p>

      {/* Confirmação antes de gravar */}
      <AlertDialog open={Boolean(pending)} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent className="bg-slate-900 border-slate-800 text-slate-100">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white flex items-center gap-2">
              <Crown className="w-4 h-4 text-red-400" />
              Confirmar alterações de {pending?.row.name}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="text-sm text-slate-400 space-y-2">
                {pending?.roleChanged && (
                  <p>
                    Papel: <span className="font-mono text-slate-200">{pending.row.role}</span> →{' '}
                    <span className="font-mono text-blue-300">{pending.role}</span>
                  </p>
                )}
                {pending?.statusChanged && (
                  <p>
                    Status: <span className="font-mono text-slate-200">{pending.row.status}</span> →{' '}
                    <span className="font-mono text-blue-300">{pending.status}</span>
                  </p>
                )}
                {pending?.studentIdChanged && (
                  <p>
                    Vínculo de aluno:{' '}
                    <span className="font-mono text-slate-200">
                      {pending.row.studentId || 'sem vínculo'}
                    </span>{' '}
                    →{' '}
                    <span className="font-mono text-blue-300">
                      {pending.studentId.trim() || 'sem vínculo'}
                    </span>
                  </p>
                )}
                <p className="text-xs">
                  A gravação usa a sua sessão root e fica registrada na auditoria do aplicativo.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-slate-800 border-slate-700 text-slate-200 hover:text-white">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(ev) => {
                ev.preventDefault()
                confirmSave()
              }}
              className="bg-blue-600 hover:bg-blue-500 text-white"
            >
              Confirmar e salvar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** Portão visual da área root: aviso "Acesso restrito ao administrador root". */
export function RootAreaAccessDenied() {
  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-8 text-center">
      <ShieldCheck className="w-10 h-10 text-rose-400 mx-auto" />
      <h2 className="mt-3 text-lg font-semibold text-white">
        Acesso restrito ao administrador root
      </h2>
      <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
        Esta área de administração de usuários é exclusiva do papel root. Se você acredita que
        deveria ter acesso, procure o super administrador da instituição.
      </p>
    </div>
  )
}
