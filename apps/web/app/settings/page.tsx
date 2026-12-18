'use client';

import { useAuth } from '../../components/auth/AuthProvider';
import { useEffect, useRef, useState } from 'react';
import { ShellLayout } from '../../components/layout/ShellLayout';
import { ApiRequestError, apiGet, apiPost } from '../../lib/api';

type ExportFormat = 'json' | 'csv';

interface ImportSummary {
  success: boolean;
  counts: Record<string, number>;
  errors: string[];
}

interface ImportPreview {
  format: ExportFormat;
  counts: Record<string, number>;
  ignored: string[];
  ignoredCounts?: Record<string, number>;
  errors: string[];
}

const importLabels: Record<string, string> = {
  goals: 'Metas',
  tasks: 'Tarefas',
  checklists: 'Listas de subtarefas',
  dailyReviews: 'Fechamentos diários',
  focusSessions: 'Sessões de foco (somente exportação)',
  dayPlans: 'Planos do dia',
  taskActivities: 'Histórico de tarefas (somente exportação)',
  routines: 'Rotinas',
  appointments: 'Compromissos',
  pages: 'Páginas',
  databases: 'Bases de dados',
  rows: 'Linhas',
  blocks: 'Blocos de página',
  pageBlocks: 'Blocos de imagem, referência ou formato incompatível',
  notifications: 'Notificações',
  chatThreads: 'Conversas',
  chatMessages: 'Mensagens',
  milestones: 'Marcos de metas',
  pageLinks: 'Vínculos entre páginas',
  goalLinks: 'Vínculos com metas indisponíveis',
  routineLinks: 'Vínculos com rotinas indisponíveis',
  milestoneLinks: 'Vínculos com marcos indisponíveis',
  taskDetails: 'Detalhes de tarefas',
  routineDetails: 'Detalhes de rotinas',
  other: 'Outros campos',
};

function importFileBody(file: File) {
  const body = new FormData();
  body.append('file', file);
  return body;
}

function importErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiRequestError) {
    if (error.status === 413) return 'Escolha um arquivo de até 20 MiB.';
    if (error.status === 401) return 'Entre novamente para importar seus dados.';
    if (error.status === 400) return 'Escolha um arquivo JSON ou CSV do Zenith.';
  }
  return fallback;
}


interface ImportFeedback {
  kind: 'success' | 'warning' | 'error';
  message: string;
}

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

const feedbackClasses: Record<ImportFeedback['kind'], string> = {
  success: 'bg-[var(--color-success-glow)] text-[var(--color-success)]',
  warning: 'bg-[var(--color-surface-2)] text-[var(--color-warning)]',
  error: 'bg-[var(--color-danger-glow)] text-[var(--color-danger)]',
};

function CloseAccount() {
  const { logout, user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [closed, setClosed] = useState('');
  if (closed) return <p role="status">{closed} <a href="/login/">Ir para o login</a></p>;
  return <details className="card p-5">
    <summary className="cursor-pointer font-semibold text-[var(--color-danger)]">Excluir conta do Zenith</summary>
    <form className="mt-4 space-y-4" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const form = event.currentTarget;
      const body = Object.fromEntries(new FormData(form));
      form.reset();
      setBusy(true);
      setError('');
      try {
        const result = await apiPost<{ cleanupPending: boolean }>('/auth/close-account', body);
        setClosed(result.cleanupPending ? 'Conta excluída. Limpeza dos anexos pendente.' : 'Conta Zenith excluída.');
        await logout();
      } catch {
        setError('Não foi possível confirmar a exclusão. Confira a senha e a conexão antes de tentar novamente.');
      } finally {
        setBusy(false);
      }
    }}>
      <p>Esta ação permanente apaga tarefas, páginas, conversas e anexos do Zenith de {user?.email}. Exporte seus dados antes de continuar. A confirmação da senha encerra todas as sessões desta identidade no NexusAuth, inclusive em outros dispositivos.</p>
      <p>O acesso ao Zenith será bloqueado para esta identidade. Guardaremos um identificador em hash para impedir a recriação. A conta NexusAuth e backups anteriores permanecem.</p>
      <label className="block">Senha atual<input name="password" className="input w-full" type="password" autoComplete="current-password" required maxLength={128} disabled={busy} /></label>
      <label className="block">Digite EXCLUIR ZENITH<input name="confirmation" className="input w-full" required pattern="EXCLUIR ZENITH" autoComplete="off" disabled={busy} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="btn btn-secondary min-h-11" disabled={busy}>{busy ? 'Confirmando…' : 'Excluir permanentemente minha conta Zenith'}</button>
    </form>
  </details>;
}

export default function SettingsPage() {
  const [theme, setTheme] = useState('red');
  const [name, setName] = useState('mock-user');
  const [email, setEmail] = useState('mock-user@zenith.app');
  const [schedule, setSchedule] = useState('08:00');
  const [saved, setSaved] = useState(false);
  const [notifications, setNotifications] = useState({
    tasks: true,
    routines: true,
    appointments: true,
    aiSuggestions: true,
  });
  const [language, setLanguage] = useState('pt-BR');
  const [timezone, setTimezone] = useState('America/Sao_Paulo');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportFeedback | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [exportError, setExportError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<{ file: File; summary: ImportPreview | null } | null>(null);

  useEffect(() => () => {
    const controller = previewRequest.current;
    previewRequest.current = null;
    controller?.abort();
  }, []);

  const handleThemeChange = (newTheme: string) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const themes = [
    { id: 'red', label: 'Red', color: '#FF2B51', description: 'Energia e paixão' },
    { id: 'violet', label: 'Violet', color: '#6C4CFF', description: 'Criatividade e foco' },
    { id: 'green', label: 'Green', color: '#00CC44', description: 'Crescimento e equilíbrio' },
  ];

  const handleExport = async (format: ExportFormat) => {
    setExportError('');
    setExporting(format);
    try {
      const content = format === 'json'
        ? JSON.stringify(await apiGet<unknown>('/export/json'), null, 2)
        : await apiGet<string>('/export/csv', { headers: { Accept: 'text/csv' } });
      const type = format === 'json' ? 'application/json' : 'text/csv';
      const url = URL.createObjectURL(new Blob([content], { type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `zenith-export-${new Date().toISOString().slice(0, 10)}.${format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      setExportError(error instanceof ApiRequestError && error.status === 401
        ? 'Entre novamente para exportar seus dados.'
        : 'Não foi possível exportar os dados. Tente novamente.');
    } finally {
      setExporting(null);
    }
  };

  const cancelImport = () => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setPreview(null);
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file || importing) return;
    event.currentTarget.value = '';
    cancelImport();
    setImportResult(null);
    if (file.size > MAX_IMPORT_BYTES) {
      setImportResult({ kind: 'error', message: 'Escolha um arquivo de até 20 MiB.' });
      return;
    }

    const controller = new AbortController();
    previewRequest.current = controller;
    setPreview({ file, summary: null });
    try {
      const summary = await apiPost<ImportPreview>('/export/import/preview', importFileBody(file), {
        json: false,
        signal: controller.signal,
      });
      if (previewRequest.current === controller) setPreview({ file, summary });
    } catch (error) {
      if (previewRequest.current !== controller) return;
      setPreview(null);
      setImportResult({
        kind: 'error',
        message: importErrorMessage(error, 'Não foi possível preparar a prévia. Tente novamente.'),
      });
    } finally {
      if (previewRequest.current === controller) previewRequest.current = null;
    }
  };

  const confirmImport = async () => {
    if (importing || !preview?.summary || !canConfirmImport) return;
    const { file } = preview;
    cancelImport();
    setImporting(true);
    setImportResult(null);
    try {
      const result = await apiPost<ImportSummary>('/export/import', importFileBody(file), { json: false });
      const imported = Object.values(result.counts).reduce((total, count) => total + count, 0);
      if (!result.success) {
        setImportResult({
          kind: imported > 0 ? 'warning' : 'error',
          message: imported > 0
            ? `Importação parcial. Registros importados: ${imported}. Erros: ${result.errors.length}. Revise o arquivo antes de tentar novamente.`
            : 'A importação falhou. Revise o formato e o conteúdo do arquivo.',
        });
      } else {
        setImportResult({
          kind: imported > 0 ? 'success' : 'warning',
          message: imported > 0
            ? `Registros importados: ${imported}.`
            : 'Nenhum registro importado. Confira o conteúdo do arquivo.',
        });
      }
    } catch (error) {
      setImportResult({
        kind: 'error',
        message: importErrorMessage(error, 'Não foi possível importar os dados. Tente novamente.'),
      });
    } finally {
      setImporting(false);
    }
  };

  const previewCounts = Object.entries(preview?.summary?.counts ?? {}).filter(([, count]) => count > 0);
  const canConfirmImport = !importing && preview?.summary?.errors.length === 0 && previewCounts.length > 0;

  return (
    <ShellLayout>
      <div className="max-w-3xl mx-auto animate-fade-in">
        {/* Header */}
        <div className="flex items-center gap-3 mb-8">
          <div className="p-2 rounded-lg bg-[var(--color-surface-2)] text-[var(--color-text-dim)]">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </div>
          <div>
            <h1 className="font-orbitron text-2xl font-bold text-[var(--color-text)]">Configurações</h1>
            <p className="text-[var(--color-text-dim)] text-sm">Personalize sua experiência</p>
          </div>
        </div>

        {/* Theme selector */}
        <div className="card p-6 mb-6 hud-border">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-1.5 rounded-lg bg-[var(--color-primary-subtle)] text-[var(--color-primary)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            </div>
            <div>
              <h2 className="font-orbitron text-lg font-bold text-[var(--color-text)]">Tema</h2>
              <p className="text-[var(--color-text-dim)] text-sm">Escolha a paleta de cores do app</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {themes.map((t) => (
              <button
                key={t.id}
                onClick={() => handleThemeChange(t.id)}
                className={`
                  relative p-4 rounded-lg border-2 transition-all duration-200 text-left
                  ${theme === t.id
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)]'
                    : 'border-[var(--border-default)] hover:border-[var(--border-strong)] bg-[var(--color-surface-2)]/30'
                  }
                `}
              >
                {theme === t.id && (
                  <div className="absolute top-2 right-2">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary)" strokeWidth="2">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                )}

                <div className="flex items-center gap-3 mb-2">
                  <div
                    className="w-8 h-8 rounded-full shadow-lg"
                    style={{
                      backgroundColor: t.color,
                      boxShadow: theme === t.id ? `0 0 12px ${t.color}40` : 'none'
                    }}
                  />
                  <div>
                    <p className="font-orbitron text-sm font-bold text-[var(--color-text)]">{t.label}</p>
                    <p className="text-[10px] text-[var(--color-text-muted)]">{t.description}</p>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Profile form */}
        <div className="card p-6 mb-6 hud-border">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-1.5 rounded-lg bg-[var(--color-surface-2)] text-[var(--color-text-dim)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            </div>
            <h2 className="font-orbitron text-lg font-bold text-[var(--color-text)]">Perfil</h2>
          </div>

          <form onSubmit={handleSave} className="space-y-5">
            <div>
              <label className="font-mono text-[10px] text-[var(--color-text-dim)] tracking-wider block mb-2">NOME</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="input w-full"
                placeholder="Seu nome"
              />
            </div>
            <div>
              <label className="font-mono text-[10px] text-[var(--color-text-dim)] tracking-wider block mb-2">EMAIL</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input w-full"
                placeholder="seu@email.com"
              />
            </div>
            <div>
              <label className="font-mono text-[10px] text-[var(--color-text-dim)] tracking-wider block mb-2">HORÁRIO PREFERIDO</label>
              <input
                type="time"
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                className="input w-full"
              />
            </div>

            <div className="flex items-center gap-4 pt-2">
              <button type="submit" className="btn btn-primary">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Salvar alterações
              </button>
              {saved && (
                <div className="flex items-center gap-2 text-[var(--color-success)] animate-fade-in">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span className="text-sm font-medium">Salvo com sucesso!</span>
                </div>
              )}
            </div>
          </form>
        </div>

        {/* Notifications */}
        <div className="card p-6 mb-6 hud-border">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-1.5 rounded-lg bg-[var(--color-warning-glow)] text-[var(--color-warning)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
            </div>
            <div>
              <h2 className="font-orbitron text-lg font-bold text-[var(--color-text)]">Notificações</h2>
              <p className="text-[var(--color-text-dim)] text-sm">Escolha o que deseja ser notificado</p>
            </div>
          </div>

          <div className="space-y-4">
            {[
              { key: 'tasks', label: 'Tarefas', description: 'Lembretes de tarefas pendentes' },
              { key: 'routines', label: 'Rotinas', description: 'Avisos de rotinas diárias' },
              { key: 'appointments', label: 'Compromissos', description: 'Notificações de compromissos' },
              { key: 'aiSuggestions', label: 'Sugestões da IA', description: 'Dicas e insights da IA' },
            ].map((item) => (
              <div key={item.key} className="flex items-center justify-between p-3 rounded-lg bg-[var(--color-surface-2)]/30">
                <div>
                  <p className="text-sm font-medium text-[var(--color-text)]">{item.label}</p>
                  <p className="text-xs text-[var(--color-text-muted)]">{item.description}</p>
                </div>
                <button
                  onClick={() => setNotifications(prev => ({ ...prev, [item.key]: !prev[item.key as keyof typeof prev] }))}
                  className={`relative w-11 h-6 rounded-full transition-colors ${
                    notifications[item.key as keyof typeof notifications]
                      ? 'bg-[var(--color-primary)]'
                      : 'bg-[var(--color-surface-3)]'
                  }`}
                >
                  <div className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    notifications[item.key as keyof typeof notifications]
                      ? 'translate-x-5'
                      : 'translate-x-0.5'
                  }`} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Regional */}
        <div className="card p-6 mb-6 hud-border">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-1.5 rounded-lg bg-[var(--color-info-glow)] text-[var(--color-info)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="10" />
                <line x1="2" y1="12" x2="22" y2="12" />
                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
              </svg>
            </div>
            <div>
              <h2 className="font-orbitron text-lg font-bold text-[var(--color-text)]">Regional</h2>
              <p className="text-[var(--color-text-dim)] text-sm">Idioma e fuso horário</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="font-mono text-[10px] text-[var(--color-text-dim)] tracking-wider block mb-2">IDIOMA</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="input w-full"
              >
                <option value="pt-BR">Português (Brasil)</option>
                <option value="en-US">English (US)</option>
                <option value="es">Español</option>
              </select>
            </div>
            <div>
              <label className="font-mono text-[10px] text-[var(--color-text-dim)] tracking-wider block mb-2">FUSO HORÁRIO</label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="input w-full"
              >
                <option value="America/Sao_Paulo">Brasília (UTC-3)</option>
                <option value="America/Manaus">Manaus (UTC-4)</option>
                <option value="America/Noronha">Fernando de Noronha (UTC-2)</option>
                <option value="UTC">UTC</option>
              </select>
            </div>
          </div>
        </div>

        {/* Data Management */}
        <div className="card p-6 mb-6 hud-border">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-1.5 rounded-lg bg-[var(--color-success-glow)] text-[var(--color-success)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            </div>
            <div>
              <h2 className="font-orbitron text-lg font-bold text-[var(--color-text)]">Dados</h2>
              <p className="text-[var(--color-text-dim)] text-sm">Exportar e gerenciar seus dados</p>
            </div>
          </div>

          <div className="space-y-3">
            <button
              onClick={() => handleExport('json')}
              disabled={exporting !== null}
              className="w-full flex items-center justify-between p-4 rounded-lg bg-[var(--color-surface-2)]/30 border border-[var(--border-default)] hover:border-[var(--color-primary)]/50 transition-all group disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-[var(--color-surface-2)] group-hover:bg-[var(--color-primary-subtle)] transition-colors">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-[var(--color-text)]">
                    {exporting === 'json' ? 'Exportando...' : 'Exportar como JSON'}
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">Baixe os dados da sua conta em um arquivo JSON</p>
                </div>
              </div>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--color-text-muted)] group-hover:text-[var(--color-primary)] transition-colors">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>

            <button
              onClick={() => handleExport('csv')}
              disabled={exporting !== null}
              className="w-full flex items-center justify-between p-4 rounded-lg bg-[var(--color-surface-2)]/30 border border-[var(--border-default)] hover:border-[var(--color-primary)]/50 transition-all group disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-[var(--color-surface-2)] group-hover:bg-[var(--color-primary-subtle)] transition-colors">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-[var(--color-text)]">
                    {exporting === 'csv' ? 'Exportando...' : 'Exportar como CSV'}
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">Baixe os dados tabulares das suas bases</p>
                </div>
              </div>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--color-text-muted)] group-hover:text-[var(--color-primary)] transition-colors">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>

            <button
              ref={importButtonRef}
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="w-full flex items-center justify-between p-4 rounded-lg bg-[var(--color-surface-2)]/30 border border-[var(--border-default)] hover:border-[var(--color-primary)]/50 transition-all group disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-[var(--color-surface-2)] group-hover:bg-[var(--color-primary-subtle)] transition-colors">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-[var(--color-text)]">
                    {importing ? 'Importando...' : 'Importar dados'}
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">Revise os registros de um arquivo JSON ou CSV do Zenith de até 20 MiB</p>
                </div>
              </div>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--color-text-muted)] group-hover:text-[var(--color-primary)] transition-colors">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>

            {preview && (
              <section
                aria-labelledby="import-preview-heading"
                className="space-y-3 rounded-lg border border-[var(--border-default)] p-4 text-sm"
              >
                <h3 id="import-preview-heading" className="font-medium text-[var(--color-text)]">
                  Prévia da importação
                </h3>
                {preview.summary ? (
                  <>
                    <p role="status" className="break-all text-[var(--color-text-muted)]">
                      {preview.file.name} ({preview.summary.format.toUpperCase()})
                    </p>
                    {previewCounts.length > 0 ? (
                      <dl className="grid grid-cols-2 gap-2">
                        {previewCounts.map(([key, count]) => (
                          <div key={key} className="flex flex-wrap items-baseline gap-1.5">
                            <dt className="text-[var(--color-text-muted)]">{importLabels[key] ?? key}</dt>
                            <dd className="font-medium text-[var(--color-text)]">{count}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p>Nenhum registro importável foi identificado.</p>
                    )}
                    {preview.summary.ignored.length > 0 && (
                      <div>
                        <p className="font-medium">Ficam de fora da importação</p>
                        <ul className="list-disc space-y-1 pl-5 text-[var(--color-text-muted)]">
                          {preview.summary.ignored.map(key => {
                            const count = preview.summary?.ignoredCounts?.[key];
                            return <li key={key}>{importLabels[key] ?? key}{count ? ` (${count})` : ''}</li>;
                          })}
                        </ul>
                      </div>
                    )}
                    {preview.summary.errors.length > 0 && (
                      <div role="alert" className="text-[var(--color-danger)]">
                        <p className="font-medium">Corrija o arquivo antes de importar</p>
                        <ul className="list-disc space-y-1 pl-5">
                          {preview.summary.errors.map((error, index) => <li key={index}>{error}</li>)}
                        </ul>
                      </div>
                    )}
                    {canConfirmImport && (
                      <p className="text-[var(--color-text-muted)]">
                        Registros correspondentes na sua conta podem ser atualizados.
                      </p>
                    )}
                  </>
                ) : (
                  <p role="status">Analisando o arquivo…</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary disabled:opacity-50"
                    disabled={!canConfirmImport}
                    onClick={confirmImport}
                  >
                    Confirmar importação
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      cancelImport();
                      importButtonRef.current?.focus();
                    }}
                  >
                    Cancelar importação
                  </button>
                </div>
              </section>
            )}

            {exportError && (
              <p role="alert" className="text-sm text-[var(--color-danger)]">{exportError}</p>
            )}
            {importResult && (
              <p
                role={importResult.kind === 'success' ? 'status' : 'alert'}
                className={`p-3 rounded-lg text-sm ${feedbackClasses[importResult.kind]}`}
              >
                {importResult.message}
              </p>
            )}
          </div>

          {/* Hidden file input for import */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>

        {/* About */}
        <div className="card p-6 mb-6 hud-border">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-1.5 rounded-lg bg-[var(--color-primary-subtle)] text-[var(--color-primary)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
            </div>
            <h2 className="font-orbitron text-lg font-bold text-[var(--color-text)]">Sobre o Zenith</h2>
          </div>

          <div className="space-y-3 text-sm">
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-[var(--color-text-dim)]">Versão</span>
              <span className="text-[var(--color-text)] font-mono">0.16.0</span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-[var(--color-text-dim)]">Fase atual</span>
              <span className="text-[var(--color-primary)] font-mono">Fase 16</span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-[var(--color-text-dim)]">Backend</span>
              <span className="text-[var(--color-success)] font-mono">NestJS + Prisma</span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-subtle)]">
              <span className="text-[var(--color-text-dim)]">IA</span>
              <span className="text-[var(--color-primary)] font-mono">Gemini 2.5 Flash</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[var(--color-text-dim)]">Frontend</span>
              <span className="text-[var(--color-success)] font-mono">Next.js 14</span>
            </div>
          </div>
        </div>
        <CloseAccount />
      </div>
    </ShellLayout>
  );
}