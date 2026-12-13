import React, { useState } from 'react'
import { usePortal } from '@/context/PortalContext'
import { ModuleKey } from '@/types/portal'
import { Button } from '@/components/ui/button'
import { Eye, LayoutDashboard } from 'lucide-react'
import { LoginModalScreen } from '@/components/auth/LoginModalScreen'
import { PortalShell } from '@/components/layout/PortalShell'
import { DashboardOverview } from '@/components/dashboard/DashboardOverview'
import { MatriculaModule } from '@/components/matricula/MatriculaModule'
import { CursosModule } from '@/components/cursos/CursosModule'
import { FinanceiroModule } from '@/components/financeiro/FinanceiroModule'
import { UsuariosEquipeModule } from '@/components/usuarios/UsuariosEquipeModule'
import { ManutencaoModule } from '@/components/manutencao/ManutencaoModule'
import { LgpdModule } from '@/components/lgpd/LgpdModule'
import { DiagnosticoModule } from '@/components/diagnostico/DiagnosticoModule'
import { AgentesModule } from '@/components/agentes/AgentesModule'
import { AuthAuditModule } from '@/components/auditoria/AuthAuditModule'
import { DataAuditModule } from '@/components/auditoria/DataAuditModule'
import { AppAuditModule } from '@/components/auditoria/AppAuditModule'
import { EnrollmentsByCourseModule } from '@/components/relatorios/EnrollmentsByCourseModule'
import { RelatoriosModule } from '@/components/relatorios/RelatoriosModule'
import { AlunosModule } from '@/components/alunos/AlunosModule'
import { AlunoMinhasNotasModule } from '@/components/alunos/AlunoMinhasNotasModule'
import { AlunoPortalMaster } from '@/components/aluno-portal/AlunoPortalMaster'
import { InstitutionalErrorBoundary } from '@/components/common/InstitutionalErrorBoundary'
import { EADModule } from '@/components/ead/EADModule'
import { ProfessorAreaModule } from '@/components/professor/ProfessorAreaModule'
import { BibliotecaModule } from '@/components/biblioteca/BibliotecaModule'
import { CourseLibraryModule } from '@/components/cursos/CourseLibraryModule'
import { DiplomasCertificadosModule } from '@/components/diplomas/DiplomasCertificadosModule'
import { TurmasModule } from '@/components/turmas/TurmasModule'
import { GestaoInscricoesModule } from '@/components/matriculas/GestaoInscricoesModule'
import { PagBankIntegrationModule } from '@/components/pagbank/PagBankIntegrationModule'
import {
  RootUserManagementModule,
  RootAreaAccessDenied,
} from '@/components/root/RootUserManagementModule'

export default function Index() {
  const { currentUser, canAccessModule } = usePortal()
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard')
  // Parâmetros de navegação cruzada entre módulos
  const [targetStudentId, setTargetStudentId] = useState<string | null>(null)
  const [targetChargeId, setTargetChargeId] = useState<string | null>(null)
  const [targetStudentCpf, setTargetStudentCpf] = useState<string | null>(null)

  const handleNavigateToAlunos = (studentId: string) => {
    setTargetStudentId(studentId)
    if (canAccessModule('alunos')) {
      setActiveModule('alunos')
    }
  }

  const handleNavigateToFinanceiro = (options?: { chargeId?: string; studentCpf?: string }) => {
    if (options?.chargeId) setTargetChargeId(options.chargeId)
    if (options?.studentCpf) setTargetStudentCpf(options.studentCpf)
    if (canAccessModule('financeiro')) {
      setActiveModule('financeiro')
    }
  }

  // Se não houver usuário logado, renderiza diretamente a LoginModalScreen
  // (SPEC-INIT-001 Decisão 1: portão vira parte da tela de login, sem tela separada)
  if (!currentUser) {
    return <LoginModalScreen />
  }

  // Se o usuário logado for do papel ALUNO, renderiza o PORTAL DO ALUNO completo e dedicado
  // Protegido por ErrorBoundary institucional configurado para SPEC-INIT-001
  if (currentUser.role === 'aluno') {
    return (
      <InstitutionalErrorBoundary
        fallbackTitle="Instabilidade no Portal do Aluno"
        fallbackDescription="Ocorreu uma falha inesperada na interface. Conforme a política de integridade, a sessão foi encerrada por segurança."
      >
        <AlunoPortalMaster />
      </InstitutionalErrorBoundary>
    )
  }

  // Se o módulo ativo não for acessível pelo perfil atual, volta para dashboard.
  // Exceção: 'root_usuarios' SEMPRE segue para o portão de acesso negado quando
  // acessada por não-root (a tela exibe o aviso em vez de cair no dashboard).
  const safeActiveModule =
    activeModule === 'root_usuarios' || canAccessModule(activeModule) ? activeModule : 'dashboard'
  // Modo de visualização: perfis administrativos (root/admin) podem abrir o Portal do Aluno.
  // O papel 'aluno' já retornou acima com o portal dedicado — aqui só chegam perfis de equipe.
  const isStaffPreviewing = safeActiveModule === 'portal_aluno'

  return (
    <InstitutionalErrorBoundary
      fallbackTitle="Instabilidade no Sistema"
      fallbackDescription="Ocorreu uma falha inesperada na aplicação. O estado da sessão foi descartado por segurança."
    >
      {isStaffPreviewing ? (
        <div className="min-h-screen bg-slate-950 text-slate-100">
          <div className="sticky top-0 z-40 bg-amber-950/90 border-b border-amber-500/30 backdrop-blur-md">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-12 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-xs font-semibold text-amber-200">
                  Modo de visualização — Portal do Aluno
                </span>
                <span className="hidden sm:inline text-[11px] text-amber-200/70 truncate">
                  Você está vendo o ambiente como a equipe de suporte enxerga. Ações continuam
                  vinculadas à sua sessão ({currentUser.email}).
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setActiveModule('dashboard')}
                className="h-7 text-[11px] border-amber-500/40 text-amber-200 hover:bg-amber-900/40 hover:text-amber-100 shrink-0"
              >
                <LayoutDashboard className="w-3.5 h-3.5 mr-1.5" />
                Voltar ao Painel
              </Button>
            </div>
          </div>
          <AlunoPortalMaster />
        </div>
      ) : (
        <PortalShell
          activeModule={safeActiveModule}
          setActiveModule={(mod) => {
            if (canAccessModule(mod)) {
              setActiveModule(mod)
            }
          }}
        >
          {safeActiveModule === 'dashboard' && (
            <DashboardOverview onNavigate={(mod) => setActiveModule(mod)} />
          )}
          {safeActiveModule === 'minhas_notas' && <AlunoMinhasNotasModule />}
          {safeActiveModule === 'alunos' && (
            <AlunosModule
              initialStudentId={targetStudentId}
              onClearInitialStudent={() => setTargetStudentId(null)}
              onNavigateToFinanceiro={handleNavigateToFinanceiro}
            />
          )}
          {safeActiveModule === 'matriculas' && (
            <MatriculaModule
              onNavigateToModule={(mod) => {
                if (canAccessModule(mod)) {
                  setActiveModule(mod)
                }
              }}
            />
          )}
          {safeActiveModule === 'cursos' && <CursosModule />}
          {safeActiveModule === 'turmas' && <TurmasModule />}
          {safeActiveModule === 'ead' && <EADModule />}
          {safeActiveModule === 'financeiro' && (
            <FinanceiroModule
              initialChargeId={targetChargeId}
              initialStudentCpf={targetStudentCpf}
              onClearInitialFilters={() => {
                setTargetChargeId(null)
                setTargetStudentCpf(null)
              }}
              onNavigateToAluno={handleNavigateToAlunos}
            />
          )}
          {safeActiveModule === 'relatorios' && (
            <RelatoriosModule onNavigateToStudent={handleNavigateToAlunos} />
          )}
          {safeActiveModule === 'diplomas' && <DiplomasCertificadosModule />}
          {safeActiveModule === 'usuarios' && <UsuariosEquipeModule />}
          {safeActiveModule === 'manutencao' && <ManutencaoModule />}
          {safeActiveModule === 'lgpd' && <LgpdModule />}
          {safeActiveModule === 'diagnostico' && <DiagnosticoModule />}
          {safeActiveModule === 'agentes' && <AgentesModule />}
          {safeActiveModule === 'auditoria_auth' && (
            <AuthAuditModule canAccess={canAccessModule('auditoria_auth')} />
          )}
          {safeActiveModule === 'auditoria_dados' && (
            <DataAuditModule canAccess={canAccessModule('auditoria_dados')} />
          )}
          {safeActiveModule === 'auditoria_app' && (
            <AppAuditModule canAccess={canAccessModule('auditoria_app')} />
          )}
          {safeActiveModule === 'relatorio_matriculas' && (
            <EnrollmentsByCourseModule canAccess={canAccessModule('relatorio_matriculas')} />
          )}
          {safeActiveModule === 'professor_area' && (
            <ProfessorAreaModule onNavigateToStudent={handleNavigateToAlunos} />
          )}
          {safeActiveModule === 'biblioteca' && <BibliotecaModule />}
          {safeActiveModule === 'biblioteca_cursos' && <CourseLibraryModule />}
          {safeActiveModule === 'gestao_inscricoes' && <GestaoInscricoesModule />}
          {safeActiveModule === 'pagbank' && <PagBankIntegrationModule />}
          {safeActiveModule === 'root_usuarios' &&
            (currentUser.role === 'root' ? <RootUserManagementModule /> : <RootAreaAccessDenied />)}
        </PortalShell>
      )}
    </InstitutionalErrorBoundary>
  )
}
