'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { apiPost } from '@/lib/api';
import { ProposalCard, type Proposal } from '@/components/chat/ProposalCard';

export function QuickInput() {
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || loading) return;
    setLoading(true);
    setFeedback('');
    setError('');
    try {
      const result = await apiPost<{ proposal: Proposal | null; message: string }>('/ai/parse', { text });
      setFeedback(result.message);
      const proposal = result.proposal;
      if (proposal) {
        setProposals(current => [proposal, ...current]);
        setText('');
      }
    } catch {
      setError('Não foi possível preparar a proposta. Confira a solicitação e tente novamente.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mb-6 space-y-3 rounded-lg border border-[var(--color-surface-2)] bg-[var(--color-surface-1)] p-4">
      <form onSubmit={submit} aria-busy={loading} className="space-y-2">
        <label htmlFor="quick-ai-input" className="block text-sm font-medium">Entrada rápida da IA</label>
        <div className="flex flex-wrap gap-2">
          <input
            id="quick-ai-input"
            value={text}
            onChange={event => setText(event.target.value)}
            maxLength={4000}
            placeholder="Ex.: estudar React todo dia às 19h"
            className="input min-h-11 min-w-0 flex-1"
            disabled={loading}
          />
          <button type="submit" className="btn btn-primary min-h-11" disabled={loading || !text.trim()}>
            {loading ? 'Preparando…' : 'Propor'}
          </button>
        </div>
      </form>
      {feedback && <p role="status" className="text-sm">{feedback}</p>}
      {error && <p role="alert" className="text-sm text-[var(--color-danger)]">{error}</p>}
      {proposals.map(proposal => (
        <ProposalCard
          key={proposal.id}
          proposal={proposal}
          onDecision={updated => setProposals(current => current.map(item => item.id === updated.id ? updated : item))}
        />
      ))}
    </section>
  );
}
