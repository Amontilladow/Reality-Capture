import { useState, useRef, useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { askAssistantStream, getAssistantQuota, type AssistantMessage, type AskAssistantResponse } from '../lib/api/assistant.api';
import { getProject, getAssignableMembers, getHierarchy } from '../lib/api/projects.api';
import { apiErrorMessage } from '../lib/api/client';
import { RfiFormModal } from '../components/rfis/RfiFormModal';
import { IssueFormModal } from '../components/issues/IssueFormModal';
import { SnagItemFormModal } from '../components/snagging/SnagItemFormModal';
import { Alert } from '../components/ui/Alert';
import { AnswerText } from '../components/ui/AnswerText';
import { Button } from '../components/ui/Button';
import { projectKeys } from '../lib/query-keys';

interface ChatMessage extends AssistantMessage {
  blocked?: boolean;
  draft?: AskAssistantResponse['draft'];
  notice?: string;
}

export default function AssistantPage() {
  const { projectId } = useParams<{ projectId: string }>();
  // Set when this page is reached from "Ask AI about this" on an
  // issue/RFI detail view (spec section 18): a follow-up like "why is
  // this high risk?" then resolves against that specific record instead of
  // the user having to name it.
  const [searchParams] = useSearchParams();
  const currentResourceType = searchParams.get('resourceType') as 'issue' | 'rfi' | 'snag_item' | null;
  const currentResourceId = searchParams.get('resourceId');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [rfiDraftOpen, setRfiDraftOpen] = useState(false);
  const [issueDraftOpen, setIssueDraftOpen] = useState(false);
  const [snagDraftOpen, setSnagDraftOpen] = useState(false);
  const [activeDraft, setActiveDraft] = useState<AskAssistantResponse['draft']>(undefined);
  const bottomRef = useRef<HTMLDivElement>(null);
  // The answer streamed so far for the in-flight question, and the
  // controller that cancels it if the user leaves the page mid-answer.
  const [streamingText, setStreamingText] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const membersQuery = useQuery({
    queryKey: projectKeys.assignableMembers(projectId),
    queryFn: () => getAssignableMembers(projectId!),
    enabled: Boolean(projectId),
  });

  const hierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId),
  });

  const quotaQuery = useQuery({
    queryKey: ['assistant-quota', projectId],
    queryFn: () => getAssistantQuota(projectId!),
    enabled: Boolean(projectId),
  });

  const askMutation = useMutation({
    mutationFn: (q: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreamingText('');
      return askAssistantStream(
        projectId!, q,
        // Declined (off-topic) exchanges carry no project facts: drop both
        // the question and the decline, so the conversation the model sees
        // stays on the project.
        messages
          .filter((m, i) => !m.blocked && !(m.role === 'user' && messages[i + 1]?.blocked))
          .map(({ role, content }) => ({ role, content })),
        currentResourceType && currentResourceId ? { currentResourceType, currentResourceId } : undefined,
        (text) => setStreamingText((prev) => prev + text),
        controller.signal,
      );
    },
    onSettled: () => setStreamingText(''),
    onSuccess: (result, q) => {
      setMessages((prev) => [
        ...prev,
        { role: 'user', content: q },
        { role: 'assistant', content: result.answer, blocked: result.blocked, draft: result.draft, notice: result.notice },
      ]);
      setQuestion('');
      setError('');
      quotaQuery.refetch();
    },
    onError: (err) => {
      setError(apiErrorMessage(err));
      // The failed request is not counted against today's limit any more;
      // refresh the counter so it shows that.
      quotaQuery.refetch();
    },
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, askMutation.isPending, streamingText]);

  // Starts over: stops any answer still arriving and forgets the
  // conversation, so an earlier wrong turn can't steer the next answers.
  function handleNewChat() {
    abortRef.current?.abort();
    askMutation.reset();
    setMessages([]);
    setStreamingText('');
    setQuestion('');
    setError('');
  }

  function handleSend() {
    const q = question.trim();
    if (!q || askMutation.isPending) return;
    askMutation.mutate(q);
  }

  function openDraft(draft: AskAssistantResponse['draft']) {
    setActiveDraft(draft);
    if (draft?.type === 'rfi') setRfiDraftOpen(true);
    if (draft?.type === 'issue') setIssueDraftOpen(true);
    if (draft?.type === 'snag') setSnagDraftOpen(true);
  }

  if (!projectId) return null;

  const quota = quotaQuery.data;

  return (
    <>
      <PageHeader
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title="AI assistant"
        actions={(
          <div className="flex items-center gap-4">
            {quota && (
              <span className="text-xs text-ink-500 font-mono">
                {quota.dailyUsed} / {quota.dailyLimit} requests today
              </span>
            )}
            {(messages.length > 0 || askMutation.isPending || askMutation.isError) && (
              <button type="button" className="btn-secondary !px-4 !py-2" onClick={handleNewChat}>
                New chat
              </button>
            )}
          </div>
        )}
      />

      <div className="p-4 sm:p-6 flex flex-col h-[calc(100vh-140px)]">
        <div className="flex-1 overflow-y-auto space-y-4 pb-4">
          {messages.length === 0 && (
            <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
              Ask about RFIs, NCRs/SORs/WIRs/MIRs, issues, snagging, submittals, transmittals, QA inspections, risk, progress, or documents on this project.
              {currentResourceType && currentResourceId && (
                <span className="block mt-2 text-xs">Currently looking at this {currentResourceType.replace('_', ' ')}. Follow-up questions can refer to it directly.</span>
              )}
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {m.blocked ? (
                <div className="max-w-[75%]">
                  <Alert tone="warning">{m.content}</Alert>
                </div>
              ) : (
                <div className={`max-w-[75%] rounded-md px-4 py-2 text-sm ${m.role === 'user' ? 'bg-signal text-on-signal' : 'panel'}`}>
                  {m.role === 'user' ? <p className="whitespace-pre-wrap">{m.content}</p> : <AnswerText text={m.content} />}
                  {m.draft && (
                    <button onClick={() => openDraft(m.draft)} className="btn-secondary mt-2">
                      Review draft {m.draft.type === 'rfi' ? 'RFI' : m.draft.type === 'issue' ? 'issue' : 'snag item'}
                    </button>
                  )}
                  {m.notice && <p className="mt-2 text-xs text-ink-500">{m.notice}</p>}
                </div>
              )}
            </div>
          ))}

          {askMutation.isError && typeof askMutation.variables === 'string' && (
            // The question that could not be answered stays on screen with
            // the reason under it (user test 19 Dec: it vanished on error).
            // It is still in the box below, ready to send again.
            <div className="flex justify-end">
              <div className="max-w-[75%] rounded-md px-4 py-2 text-sm bg-blueprint/60 text-base-950" data-testid="assistant-failed-question">
                <p className="whitespace-pre-wrap">{askMutation.variables}</p>
                <p className="text-xs mt-2 opacity-80">Not answered</p>
              </div>
            </div>
          )}

          {askMutation.isPending && (
            <>
              {/* The question shows immediately instead of only after the
                  answer arrives; it joins `messages` on success. */}
              <div className="flex justify-end">
                <div className="max-w-[75%] rounded-md px-4 py-2 text-sm bg-signal text-base-950">
                  <p className="whitespace-pre-wrap">{askMutation.variables}</p>
                </div>
              </div>
              <div className="flex justify-start" aria-live="polite">
                {streamingText ? (
                  <div className="max-w-[75%] rounded-md px-4 py-2 text-sm panel">
                    <AnswerText text={streamingText} />
                  </div>
                ) : (
                  <div className="panel px-4 py-2 text-sm text-ink-500">Thinking…</div>
                )}
              </div>
            </>
          )}

          <div ref={bottomRef} />
        </div>

        {error && <div className="mb-2"><Alert tone="danger">{error}</Alert></div>}

        <div className="flex gap-2 pt-4 border-t border-base-600">
          <input
            className="field-input flex-1"
            placeholder="Ask a question about this project…"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
            disabled={askMutation.isPending}
          />
          <Button onClick={handleSend} loading={askMutation.isPending} disabled={!question.trim()}>
            Send
          </Button>
        </div>
      </div>

      {activeDraft?.type === 'rfi' && (
        <RfiFormModal
          open={rfiDraftOpen}
          onClose={() => setRfiDraftOpen(false)}
          projectId={projectId}
          members={membersQuery.data ?? []}
          initialValues={activeDraft.fields}
        />
      )}
      {activeDraft?.type === 'issue' && (
        <IssueFormModal
          open={issueDraftOpen}
          onClose={() => setIssueDraftOpen(false)}
          projectId={projectId}
          members={membersQuery.data ?? []}
          hierarchy={hierarchyQuery.data ?? []}
          draftValues={activeDraft.fields}
        />
      )}
      {activeDraft?.type === 'snag' && (
        <SnagItemFormModal
          open={snagDraftOpen}
          onClose={() => setSnagDraftOpen(false)}
          projectId={projectId}
          members={membersQuery.data ?? []}
          hierarchy={hierarchyQuery.data ?? []}
          draftValues={activeDraft.fields}
        />
      )}
    </>
  );
}
