import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  FolderKanban,
  MessageSquarePlus,
  Paperclip,
  Send,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';

interface Conversation {
  id: string;
  title: string;
  bound_project_id: string | null;
  bound_project_title?: string;
  updated_at: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  metadata?: { mode?: string; contextUsed?: string };
  created_at: string;
}

interface ProjectOption {
  id: string;
  title: string;
  module_type: string;
  system_capacity_kw: number;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|_[^_]+_)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx} className="font-semibold text-ink-text">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
      return <em key={idx} className="italic text-ink-muted">{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedChatText({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith('- ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="text-emerald-400 mt-0.5">•</span>
              <span>{renderInlineFormatting(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineFormatting(trimmed)}</p>;
      })}
    </div>
  );
}

export default function ChatPage() {
  const [searchParams] = useSearchParams();
  const initialConvId = searchParams.get('conversationId');
  const initialProjectId = searchParams.get('projectId');

  const [aiStatus, setAiStatus] = useState<{ configured: boolean; provider: string; note: string } | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(initialConvId);
  const [boundProjectId, setBoundProjectId] = useState<string>(initialProjectId || '');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [attachmentSummary, setAttachmentSummary] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const skipNextFetchConvRef = useRef<string | null>(null);

  const loadSidebar = async () => {
    const [statusResp, convResp, projResp] = await Promise.all([
      apiRequest<any>('/chat/status'),
      apiRequest<{ conversations: Conversation[] }>('/chat/conversations'),
      apiRequest<{ projects: ProjectOption[] }>('/projects'),
    ]);
    setAiStatus(statusResp);
    setConversations(convResp.conversations);
    setProjects(projResp.projects);
    if (!activeConvId && convResp.conversations.length > 0) {
      setActiveConvId(convResp.conversations[0].id);
    }
  };

  useEffect(() => {
    void loadSidebar();
  }, []);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    if (skipNextFetchConvRef.current === activeConvId) {
      skipNextFetchConvRef.current = null;
      return;
    }
    setChatError(null);
    apiRequest<{ conversation: Conversation; messages: ChatMessage[] }>(`/chat/conversations/${activeConvId}/messages`)
      .then((res) => {
        setMessages(res.messages);
        setBoundProjectId(res.conversation.bound_project_id || '');
      })
      .catch((err) => {
        setChatError((err as Error).message || 'Failed to load conversation messages.');
      });
  }, [activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const startNewConversation = async (projectOverride?: string) => {
    const projId = projectOverride !== undefined ? projectOverride : boundProjectId || null;
    const res = await apiRequest<{ conversation: Conversation }>('/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ title: 'New Solar Analysis Chat', boundProjectId: projId }),
    });
    setConversations((prev) => [res.conversation, ...prev]);
    setActiveConvId(res.conversation.id);
    setMessages([]);
  };

  const handleProjectContextChange = async (nextProjId: string) => {
    setBoundProjectId(nextProjId);
    if (activeConvId) {
      await apiRequest(`/chat/conversations/${activeConvId}`, {
        method: 'PATCH',
        body: JSON.stringify({ boundProjectId: nextProjId || null }),
      }).catch(() => {});
      void loadSidebar();
    }
  };

  const handleDeleteConversation = async (id: string) => {
    await apiRequest(`/chat/conversations/${id}`, { method: 'DELETE' });
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConvId === id) {
      setActiveConvId(null);
      setMessages([]);
    }
  };

  const handleAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachmentName(file.name);
    const fd = new FormData();
    fd.append('file', file);
    const endpoint = /\.(xlsx|xls|csv)$/i.test(file.name) ? '/uploads/boq' : '/uploads/bill';
    try {
      const resp = await apiRequest<{ extracted: Record<string, unknown> }>(endpoint, {
        method: 'POST',
        body: fd,
      });
      setAttachmentSummary(`File "${file.name}" extracted:\n${JSON.stringify(resp.extracted, null, 2)}`);
    } catch (err) {
      setAttachmentSummary(`Failed to parse "${file.name}": ${(err as Error).message}`);
    }
  };

  const handleSend = async (e: React.FormEvent, quickPrompt?: string) => {
    e.preventDefault();
    const text = (quickPrompt ?? input).trim();
    if (!text || sending) return;

    setChatError(null);
    setSending(true);
    const tempId = `temp_${Date.now()}`;
    const optimisticUser: ChatMessage = {
      id: tempId,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    if (!quickPrompt) setInput('');

    try {
      let targetConvId = activeConvId;
      if (!targetConvId) {
        const created = await apiRequest<{ conversation: Conversation }>('/chat/conversations', {
          method: 'POST',
          body: JSON.stringify({
            title: text.slice(0, 56),
            boundProjectId: boundProjectId || null,
          }),
        });
        targetConvId = created.conversation.id;
        skipNextFetchConvRef.current = targetConvId;
        setActiveConvId(targetConvId);
        setConversations((prev) => [created.conversation, ...prev]);
      }

      const resp = await apiRequest<{
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
        title: string;
      }>(`/chat/conversations/${targetConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: text,
          boundProjectId: boundProjectId || null,
          attachmentSummary: attachmentSummary || undefined,
        }),
      });

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        resp.userMessage,
        resp.assistantMessage,
      ]);
      setAttachmentSummary(null);
      setAttachmentName(null);
      setConversations((prev) =>
        prev.map((c) => (c.id === targetConvId ? { ...c, title: resp.title, updated_at: new Date().toISOString() } : c)),
      );
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      if (!quickPrompt) setInput(text);
      setChatError((err as Error).message || 'Failed to get AI response. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[calc(100vh-9rem)]">
      {/* Left Conversations Sidebar */}
      <div className="lg:col-span-3 card p-4 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => startNewConversation()}
            className="btn-primary w-full text-xs py-2"
          >
            <MessageSquarePlus className="h-4 w-4" />
            New Conversation
          </button>

          <div className="space-y-1.5 max-h-[55vh] overflow-y-auto">
            {conversations.length === 0 ? (
              <p className="text-xs text-ink-faint py-4 text-center">No conversations yet.</p>
            ) : (
              conversations.map((c) => (
                <div
                  key={c.id}
                  className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer ${
                    activeConvId === c.id
                      ? 'border-signal-600/40 bg-signal-600/10 text-signal-700 dark:border-emerald-400/50 dark:bg-emerald-500/15 dark:text-ink-text'
                      : 'border-line bg-ink-mist text-ink-muted hover:text-ink-text'
                  }`}
                  onClick={() => setActiveConvId(c.id)}
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.title}</p>
                    {c.bound_project_title && (
                      <p className="truncate text-[10px] text-emerald-700 dark:text-emerald-300">{c.bound_project_title}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      void handleDeleteConversation(c.id);
                    }}
                    className="opacity-60 hover:opacity-100 hover:text-rose-400"
                    aria-label="Delete conversation"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {aiStatus && (
          <div className="rounded-lg border border-line bg-ink-mist p-3 text-[11px] space-y-1">
            <span className={aiStatus.configured ? 'badge-emerald' : 'badge-amber'}>
              {aiStatus.configured ? `LLM: ${aiStatus.provider}` : 'Grounded Deterministic Mode'}
            </span>
            <p className="text-ink-muted leading-relaxed">{aiStatus.note}</p>
          </div>
        )}
      </div>

      {/* Main Chat Panel */}
      <div className="lg:col-span-9 card flex flex-col overflow-hidden">
        {/* Context Control Bar */}
        <div className="border-b border-line bg-ink-mist px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-signal-600 dark:text-emerald-400" />
            <span className="text-sm font-bold text-ink-text">Solariq AI Solar Analyst</span>
          </div>

          <div className="flex items-center gap-2">
            <FolderKanban className="h-4 w-4 text-ink-muted" />
            <label className="text-xs text-ink-muted">Context Project:</label>
            <select
              value={boundProjectId}
              onChange={(e) => handleProjectContextChange(e.target.value)}
              className="field py-1.5 px-2.5 text-xs w-64"
            >
              <option value="">All Portfolio Summary</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.module_type}] {p.title} ({p.system_capacity_kw} kWp)
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 max-h-[60vh]">
          {messages.length === 0 && (
            <div className="text-center py-10 space-y-4">
              <p className="text-sm font-semibold text-ink-text">
                Ask about your saved solar analyses, BOQs, tariffs, payback, or government schemes.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  'Summarize ROI and payback for my selected project',
                  'What PM Surya Ghar subsidy or tax shield applies?',
                  'Break down the BOQ equipment and roof area fit',
                  'Explain rooftop vs open-space limitations',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={(e) => handleSend(e, prompt)}
                    className="rounded-lg border border-line bg-ink-mist px-3 py-1.5 text-xs text-ink-muted hover:border-signal-600 hover:text-ink-text"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {m.role === 'assistant' && (
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  <Bot className="h-4 w-4" />
                </div>
              )}
              <div
                className={`max-w-2xl rounded-xl px-4 py-3 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-signal-600 text-white font-medium whitespace-pre-wrap'
                    : 'border border-line bg-ink-mist text-ink-text'
                }`}
              >
                {m.role === 'assistant' ? <FormattedChatText content={m.content} /> : m.content}
                {m.role === 'assistant' && m.metadata?.contextUsed && (
                  <p className="mt-2 pt-1.5 border-t border-line/70 text-[10px] text-ink-faint">
                    Context: {m.metadata.contextUsed} • Engine: {m.metadata.mode}
                  </p>
                )}
              </div>
              {m.role === 'user' && (
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-ink-surface text-ink-muted">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          ))}
          {sending && (
            <div className="flex gap-3 justify-start">
              <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                <Bot className="h-4 w-4 animate-pulse" />
              </div>
              <div className="rounded-xl border border-line bg-ink-mist px-4 py-3 text-xs text-ink-muted">
                Analyzing your solar project &amp; engineering parameters...
              </div>
            </div>
          )}
          {chatError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{chatError}</span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input Form */}
        <form onSubmit={(e) => handleSend(e)} className="border-t border-line p-3 sm:p-4 space-y-2 bg-ink-surface">
          {attachmentName && (
            <div className="flex items-center justify-between rounded-lg border border-signal-600/30 bg-signal-600/10 px-3 py-1.5 text-xs text-signal-700 dark:text-signal-300">
              <span>Attached &amp; parsed: {attachmentName}</span>
              <button
                type="button"
                onClick={() => {
                  setAttachmentName(null);
                  setAttachmentSummary(null);
                }}
                className="underline"
              >
                remove
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <label className="btn-outline py-2.5 px-3 cursor-pointer shrink-0" title="Attach electricity bill or BOQ">
              <Paperclip className="h-4 w-4" />
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.pdf,.xlsx,.xls,.csv,.txt"
                onChange={handleAttachment}
                className="hidden"
              />
            </label>
            <input
              type="text"
              className="field flex-1"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a question about solar ROI, tariffs, BOQ, subsidies, or satellite site data..."
            />
            <button type="submit" disabled={sending || !input.trim()} className="btn-primary py-2.5 px-4 shrink-0">
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
