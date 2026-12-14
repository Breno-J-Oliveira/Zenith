'use client';

import { useRef, useState } from 'react';
import { apiPost } from '@/lib/api';

export interface Proposal {
  id: string;
  summary: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'EXPIRED';
  result: { id: string; changed?: number } | null;
}

const statusText = {
  PENDING: 'Aguardando confirmação',
  CONFIRMED: 'Confirmada',
  REJECTED: 'Rejeitada',
  EXPIRED: 'Expirada',
};

export function ProposalCard({ proposal, onDecision }: {
  proposal: Proposal;
  onDecision: (updated: Proposal) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const statusRef = useRef<HTMLParagraphElement>(null);

  async function decide(decision: 'confirm' | 'reject') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await apiPost<Proposal>(['/chat/proposals', encodeURIComponent(proposal.id), decision].join('/'), {});
      onDecision(updated);
      statusRef.current?.focus();
    } catch {
      setError('Não foi possível resolver a proposta. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article aria-busy={busy} className="space-y-3 rounded-lg border border-[var(--color-surface-2)] p-3 text-sm">
      <p className="break-words">{proposal.summary}</p>
      <p ref={statusRef} tabIndex={-1} role="status" className="text-[var(--color-text-dim)]">
        {statusText[proposal.status]}
      </p>
      {proposal.status === 'PENDING' && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary min-h-11" disabled={busy} onClick={() => decide('confirm')}>
            Confirmar
          </button>
          <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => decide('reject')}>
            Rejeitar
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-[var(--color-danger)]">{error}</p>}
    </article>
  );
}
