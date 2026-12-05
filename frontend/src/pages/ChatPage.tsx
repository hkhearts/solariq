import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  Eraser,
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
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const parsedRows = tableLines
        .filter((l) => !/^\|[\s:-]+\|$/.test(l.replace(/\|/g, '|').replace(/[^|\s:-]/g, '')))
        .filter((l) => !/^[\s|:-]+$/.test(l))
        .map((l) => l.slice(1, -1).split('|').map((c) => c.trim()));
      if (parsedRows.length > 0) {
        const [header, ...bodyRows] = parsedRows;
        blocks.push(
          <div key={`tbl_${i}`} className="overflow-x-auto my-2 rounded-lg border border-line">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-ink-surface border-b border-line text-ink-faint">
                <tr>
                  {header.map((h, idx) => (
                    <th key={idx} className="px-2.5 py-1.5 font-semibold">{renderInlineFormatting(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-2.5 py-1.5 text-ink-text">{renderInlineFormatting(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }
    }

    if (!trimmed) {
      blocks.push(<div key={i} className="h-1" />);
    } else if (trimmed.startsWith('- ')) {
      blocks.push(
        <div key={i} className="flex items-start gap-2 pl-1">
          <span className="text-emerald-600 dark:text-emerald-400 mt-0.5">•</span>
          <span>{renderInlineFormatting(trimmed.slice(2))}</span>
        </div>,
      );
    } else {
      blocks.push(<p key={i}>{renderInlineFormatting(trimmed)}</p>);
    }
    i += 1;
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

export default function ChatPage() {
  const [searchParams] = useSearchParams();
  const initialConvId = searchParams.get('conversationId');
  const initialProjectId = searchParams.get('projectId');

  const [aiStatus, setAiStatus] = useState<{
    configured: boolean;
    provider: string;
    note: string;
    redis?: { configured: boolean; provider: string; ttlSeconds: number };
    supabase?: { configured: boolean };
  } | null>(null);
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
  const sessionContextRef = useRef<Record<string, unknown>>({});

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
    apiRequest<{ conversation: Conversation; sessionContext?: Record<string, unknown>; messages: ChatMessage[] }>(
      `/chat/conversations/${activeConvId}/messages`,
    )
      .then((res) => {
        setMessages(res.messages);
        setBoundProjectId(res.conversation.bound_project_id || '');
        if (res.sessionContext) {
          sessionContextRef.current = res.sessionContext;
        }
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
    sessionContextRef.current = {};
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

  const handleClearConversation = async () => {
    if (!activeConvId || sending) return;
    setChatError(null);
    try {
      await apiRequest(`/chat/conversations/${activeConvId}/messages`, { method: 'DELETE' });
      sessionContextRef.current = {};
      setMessages([]);
    } catch (err) {
      setChatError((err as Error).message || 'Failed to clear conversation.');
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

      const activeTitle =
        conversations.find((c) => c.id === targetConvId)?.title || text.slice(0, 56);

      const resp = await apiRequest<{
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
        title: string;
        sessionContext?: Record<string, unknown>;
      }>(`/chat/conversations/${targetConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: text,
          boundProjectId: boundProjectId || null,
          clientHour: new Date().getHours(),
          conversationTitle: activeTitle,
          conversationContext: sessionContextRef.current,
          history: messages
            .filter((m) => !m.id.startsWith('temp_'))
            .slice(-12)
            .map((m) => ({ role: m.role, content: m.content })),
          attachmentSummary: attachmentSummary || undefined,
        }),
      });

      if (resp.sessionContext) {
        sessionContextRef.current = resp.sessionContext;
      }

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
          <div className="rounded-lg border border-line bg-ink-mist p-3 text-[11px] space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              <span className={aiStatus.configured ? 'badge-emerald' : 'badge-amber'}>
                {aiStatus.configured ? `LLM: ${aiStatus.provider}` : 'Virya NLP Assistant'}
              </span>
              {aiStatus.redis && (
                <span className={aiStatus.redis.configured ? 'badge-emerald' : 'badge-muted'}>
                  Redis: {aiStatus.redis.configured ? 'Live' : 'TTL Cache'}
                </span>
              )}
              {aiStatus.supabase && (
                <span className={aiStatus.supabase.configured ? 'badge-emerald' : 'badge-muted'}>
                  Supabase: {aiStatus.supabase.configured ? 'Synced' : 'Local DB'}
                </span>
              )}
            </div>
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

          <div className="flex items-center gap-2 flex-wrap">
            <FolderKanban className="h-4 w-4 text-ink-muted" />
            <label className="text-xs text-ink-muted">Context Project:</label>
            <select
              value={boundProjectId}
              onChange={(e) => handleProjectContextChange(e.target.value)}
              className="field py-1.5 px-2.5 text-xs w-56 sm:w-64"
            >
              <option value="">All 3 Project Modules</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.module_type}] {p.title} ({p.system_capacity_kw} kWp)
                </option>
              ))}
            </select>
            {activeConvId && messages.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearConversation()}
                className="btn-outline py-1.5 px-2.5 text-xs"
                title="Clear messages in this conversation"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 max-h-[60vh]">
          {messages.length === 0 && (
            <div className="text-center py-10 space-y-4">
              <p className="text-sm font-semibold text-ink-text">
                Ask about your Residential, Commercial, or Satellite solar projects, rooftop data, or solar fundamentals.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  'Hi!',
                  'Tell me about our three projects',
                  'Which project has the highest capacity?',
                  'Analyse our rooftop data',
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
                <div
                  className={`mt-1.5 pt-1 flex items-center justify-between gap-3 text-[10px] ${
                    m.role === 'user'
                      ? 'text-white/75 border-t border-white/15'
                      : 'text-ink-faint border-t border-line/70'
                  }`}
                >
                  <span>
                    {m.created_at
                      ? new Date(m.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                      : ''}
                  </span>
                  {m.role === 'assistant' && m.metadata?.contextUsed && (
                    <span className="truncate">{m.metadata.contextUsed}</span>
                  )}
                </div>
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
              <div className="rounded-xl border border-line bg-ink-mist px-4 py-3 text-xs text-ink-muted flex items-center gap-2">
                <span className="inline-flex gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-bounce" />
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-bounce [animation-delay:300ms]" />
                </span>
                <span>Virya Solar Assistant is thinking...</span>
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
            <textarea
              rows={1}
              className="field flex-1 resize-none py-2.5 max-h-32"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend(e as unknown as React.FormEvent);
                }
              }}
              placeholder="Ask Virya Tech Solar Assistant... (Enter to send, Shift+Enter for new line)"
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
