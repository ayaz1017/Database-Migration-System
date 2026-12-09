import { useState, useEffect, useRef } from 'react';
import apiClient from '../apiClient'
import { motion, AnimatePresence } from 'framer-motion';
import { Terminal, X, Send, Minimize2, Maximize2, Bot, Loader2, AlertTriangle } from 'lucide-react';
import { useLocation, Link, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { API_BASE_URL } from '../config';

const STARTER_QUESTIONS = [
  "Summarize my recent migrations",
  "Which migration took the longest?",
  "What's my overall success rate?",
  "How do I migrate Oracle sequences?"
];

function getProactiveSuggestions(pathname) {
  if (pathname === '/app') return ["Summarize my migration activity this week"];
  if (pathname.includes('/app/report/')) return ["What went wrong in this migration?"];
  if (pathname.includes('/app/new')) return ["What chunk size should I use for a 2M row table?"];
  if (pathname.includes('/app/progress/')) return ["Is this migration running at normal speed?"];
  return [];
}

function omitNode(props) {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

export default function AssistantChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [suggestedQuestions, setSuggestedQuestions] = useState([]);
  const [hasOpened, setHasOpened] = useState(false);
  const [chatError, setChatError] = useState(null);
  const [isLongLoading, setIsLongLoading] = useState(false);
  
  const location = useLocation();
  const { id: jobIdParam } = useParams();
  
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const nextMsgIdRef = useRef(0);

  // Auto scroll
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen && !isMinimized) {
      scrollToBottom();
    }
  }, [messages, isOpen, isMinimized, isStreaming]);

  const proactiveSuggestions = messages.length === 0 ? getProactiveSuggestions(location.pathname) : [];
  const hasUnread = !isOpen && !hasOpened && proactiveSuggestions.length > 0;
  const displayedSuggestions = suggestedQuestions.length > 0
    ? suggestedQuestions
    : (proactiveSuggestions.length > 0 ? proactiveSuggestions : STARTER_QUESTIONS);

  const handleSubmit = async (e, overrideText = null) => {
    if (e) e.preventDefault();
    const textToSend = overrideText || input.trim();
    if (!textToSend || isStreaming) return;

    setInput('');
    const userMsg = { role: 'user', content: textToSend, id: ++nextMsgIdRef.current };
    setMessages(prev => [...prev, userMsg]);
    setIsStreaming(true);
    setSuggestedQuestions([]);
    setChatError(null);
    
    if (!isOpen) {
      setIsOpen(true);
      setIsMinimized(false);
    }
    setHasOpened(true);

    // Initial empty assistant message to append to
    const asstMsgId = ++nextMsgIdRef.current;
    setMessages(prev => [...prev, { role: 'assistant', content: '', id: asstMsgId }]);
    
    setIsLongLoading(false);
    const longLoadTimer = setTimeout(() => setIsLongLoading(true), 3000);

    try {
      const response = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/assistant/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: textToSend,
          session_id: sessionId,
          current_page: location.pathname,
          context_job_id: jobIdParam || null
        })
      });

      if (!response.ok) {
        let errMsg = `Assistant request failed (HTTP ${response.status}).`;
        try {
          const errData = await response.json();
          const detail = errData.detail || errData.message || errData.error;
          if (detail) {
            errMsg = typeof detail === 'string' ? detail : JSON.stringify(detail);
          }
        } catch {
          // non-JSON response
        }
        throw new Error(errMsg);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      
      let done = false;
      let buffer = '';

      while (!done) {
        const { value, done: readerDone } = await reader.read();
        done = readerDone;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          
          for (const part of parts) {
            const trimmedPart = part.trim();
            if (!trimmedPart) continue;
            
            // Standard SSE format handling
            if (trimmedPart.startsWith('data: ')) {
              const dataStr = trimmedPart.slice(6).trim();
              if (dataStr === '[DONE]') continue;
              
              try {
                const data = JSON.parse(dataStr);
                if (data.type === 'session_id') {
                  setSessionId(data.session_id);
                } else if (data.type === 'chunk') {
                  setMessages(prev => prev.map(m => 
                    m.id === asstMsgId ? { ...m, content: m.content + data.content } : m
                  ));
                } else if (data.type === 'done') {
                  setSuggestedQuestions(data.suggested_questions || []);
                } else if (data.type === 'error') {
                  setMessages(prev => prev.map(m => 
                    m.id === asstMsgId ? { ...m, content: m.content + data.content } : m
                  ));
                }
              } catch (err) {
                console.error('Error parsing SSE part', err, dataStr);
              }
            }
          }
        }
      }

      // Flush any remaining data left in the buffer after the stream closes.
      // This handles the case where the final SSE message (often the 'done' event)
      // arrives in the same TCP frame as the stream EOF signal.
      if (buffer.trim()) {
        const finalParts = buffer.split('\n\n');
        for (const part of finalParts) {
          const trimmedPart = part.trim();
          if (!trimmedPart || !trimmedPart.startsWith('data: ')) continue;
          const dataStr = trimmedPart.slice(6).trim();
          if (dataStr === '[DONE]') continue;
          try {
            const data = JSON.parse(dataStr);
            if (data.type === 'session_id') {
              setSessionId(data.session_id);
            } else if (data.type === 'chunk') {
              setMessages(prev => prev.map(m =>
                m.id === asstMsgId ? { ...m, content: m.content + data.content } : m
              ));
            } else if (data.type === 'done') {
              setSuggestedQuestions(data.suggested_questions || []);
            } else if (data.type === 'error') {
              setMessages(prev => prev.map(m =>
                m.id === asstMsgId ? { ...m, content: m.content + data.content } : m
              ));
            }
          } catch (err) {
            console.error('Error parsing final SSE buffer', err, dataStr);
          }
        }
      }
    } catch (err) {
      console.error(err);
      setMessages(prev => prev.filter(m => m.id !== asstMsgId && m.id !== userMsg.id));
      
      let finalMessage = err.message || 'Assistant unavailable — the AI service is currently unreachable.';
      if (finalMessage.includes('Failed to fetch') || finalMessage.includes('NetworkError') || finalMessage.includes('fetch failed')) {
        finalMessage = 'Assistant unavailable — the AI service is currently unreachable. Please verify the backend is running.';
      }

      setChatError({
        message: finalMessage,
        lastInput: textToSend
      });
    } finally {
      clearTimeout(longLoadTimer);
      setIsLongLoading(false);
      setIsStreaming(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Replace job IDs (including backticked ones) with markdown links
  const preprocessMarkdown = (content) => {
    return content.replace(/`?(mig_[a-zA-Z0-9_]+)`?/g, '[$1](/app/report/$1)');
  };

  const MarkdownComponents = {
    a: (props) => {
      const cleanProps = omitNode(props);
      const isJobId = cleanProps.href?.includes('/app/report/mig_');
      if (isJobId) {
        return (
          <Link 
            to={cleanProps.href} 
            className="inline-flex items-center px-1.5 py-0.5 mx-1 rounded bg-[#18181b] border border-[#27272a] text-[#f4f4f5] font-mono text-[10px] uppercase font-medium hover:bg-[#27272a] transition-colors"
          >
            {cleanProps.children}
          </Link>
        );
      }
      return <a {...cleanProps} className="text-[#f4f4f5] underline hover:text-white" target="_blank" rel="noreferrer" />;
    },
    p: (props) => <p className="mb-2 last:mb-0 leading-relaxed" {...omitNode(props)} />,
    ul: (props) => <ul className="list-disc pl-4 mb-2 space-y-1" {...omitNode(props)} />,
    ol: (props) => <ol className="list-decimal pl-4 mb-2 space-y-1" {...omitNode(props)} />,
    li: (props) => <li className="" {...omitNode(props)} />,
    table: (props) => (
      <div className="overflow-x-auto dark-scrollbar my-2 rounded border border-[#202024]">
        <table className="w-full text-left border-collapse text-xs" {...omitNode(props)} />
      </div>
    ),
    th: (props) => <th className="px-2 py-1.5 bg-[#09090b] border-b border-[#202024] font-mono text-[10px] uppercase text-[#a1a1aa] whitespace-nowrap" {...omitNode(props)} />,
    td: (props) => <td className="px-2 py-1.5 border-b border-[#18181b] font-mono text-[11px] whitespace-nowrap" {...omitNode(props)} />,
    code: ({ inline, ...props }) => {
      const cleanProps = omitNode(props);
      return inline 
        ? <code className="bg-[#09090b] text-[#e4e4e7] px-1.5 py-0.5 rounded text-xs font-mono border border-[#202024]" {...cleanProps} />
        : <pre className="bg-[#09090b] p-2 rounded-md overflow-x-auto text-xs font-mono border border-[#202024] my-2"><code {...cleanProps} /></pre>;
    }
  };

  return (
    <>
      {/* Floating Trigger Button */}
      <button
        type="button"
        className="fixed bottom-5 right-5 z-50 h-10 px-3.5 rounded-md bg-[#141417] border border-[#27272a] hover:bg-[#1c1c21] text-xs font-medium text-[#e4e4e7] shadow-lg flex items-center gap-2 cursor-pointer transition-colors"
        onClick={() => {
          if (isOpen && !isMinimized) {
            setIsOpen(false);
          } else {
            setIsOpen(true);
            setIsMinimized(false);
            setHasOpened(true);
            setTimeout(() => inputRef.current?.focus(), 100);
          }
        }}
      >
        {isOpen && !isMinimized ? (
          <>
            <X className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>Close</span>
          </>
        ) : (
          <>
            <Terminal className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>Assistant</span>
            <span
              className={`w-1.5 h-1.5 rounded-full ${hasUnread ? 'bg-[#10b981]' : 'bg-[#10b981]/80'}`}
            />
          </>
        )}
      </button>

      {/* Chat Panel Overlay */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98, transformOrigin: 'bottom right' }}
            animate={{ 
              opacity: 1, 
              y: 0, 
              scale: 1,
              height: isMinimized ? 56 : 540
            }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="fixed z-40 flex flex-col bg-[#0f0f12] border border-[#202024] rounded-lg shadow-2xl overflow-hidden"
            style={{ 
              bottom: 72, 
              right: 20, 
              width: 380,
              maxHeight: 'calc(100vh - 100px)'
            }}
          >
            {/* Header */}
            <div 
              className="flex items-center justify-between px-4 py-3 bg-[#0b0b0d] border-b border-[#18181b] cursor-pointer shrink-0"
              onClick={() => setIsMinimized(!isMinimized)}
            >
              <div className="flex items-center space-x-2.5">
                <div className="w-7 h-7 rounded-md bg-[#141417] flex items-center justify-center border border-[#27272a]">
                  <Bot className="w-4 h-4 text-[#e4e4e7]" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-[#f4f4f5] tracking-tight">Flux Assistant</h3>
                  <p className="text-[10px] font-mono text-[#71717a] uppercase tracking-wider">Migration Copilot</p>
                </div>
              </div>
              <div className="flex items-center space-x-1">
                <button 
                  type="button"
                  className="p-1.5 text-[#71717a] hover:text-[#f4f4f5] hover:bg-[#141417] rounded-md transition-colors cursor-pointer"
                  onClick={(e) => { e.stopPropagation(); setIsMinimized(!isMinimized); }}
                >
                  {isMinimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
                </button>
                <button 
                  type="button"
                  className="p-1.5 text-[#71717a] hover:text-rose-400 hover:bg-rose-500/10 rounded-md transition-colors cursor-pointer"
                  onClick={(e) => { e.stopPropagation(); setIsOpen(false); }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Scrollable Message Area */}
            <div className={`flex-1 overflow-y-auto p-4 space-y-4 bg-[#09090b] dark-scrollbar ${isMinimized ? 'hidden' : 'block'}`}>
              
              {/* Empty State */}
              {messages.length === 0 && (
                <div className="flex flex-col h-full items-center justify-center text-center px-4 space-y-5 pt-6 pb-4">
                  <div className="w-10 h-10 rounded-md bg-[#111114] flex items-center justify-center border border-[#222226]">
                    <Terminal className="w-4 h-4 text-[#a1a1aa]" />
                  </div>
                  <p className="text-xs text-[#a1a1aa] leading-relaxed">
                    Ask about migration history, dialect schema conversion, or chunk sizing.
                  </p>
                  
                  <div className="flex flex-wrap gap-2 justify-center w-full">
                    {displayedSuggestions.map((q, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSubmit(null, q)}
                        className="text-xs text-[#d4d4d8] bg-[#0f0f12] border border-[#202024] px-3 py-1.5 rounded-md hover:border-[#32323a] hover:text-white transition-colors text-left cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Messages */}
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div className="flex items-end space-x-2 max-w-[85%] min-w-0">
                    {m.role === 'assistant' && (
                      <div className="w-6 h-6 rounded-md bg-[#141417] flex items-center justify-center border border-[#27272a] shrink-0 mb-1">
                        <Bot className="w-3.5 h-3.5 text-[#a1a1aa]" />
                      </div>
                    )}
                    <div 
                      className={`min-w-0 px-3 py-2 rounded-md text-[13px] ${
                        m.role === 'user' 
                          ? 'bg-[#18181b] border border-[#27272a] text-[#f4f4f5]' 
                          : 'bg-[#0f0f12] border border-[#202024] text-[#e4e4e7]'
                      }`}
                    >
                      {m.role === 'user' ? (
                        <div className="whitespace-pre-wrap leading-relaxed">{m.content}</div>
                      ) : (
                        <div className="markdown-body">
                          {m.content.trim() === '' && isStreaming ? (
                            <div className="flex flex-col space-y-2 py-1">
                              <div className="flex space-x-1">
                                <motion.div className="w-1.5 h-1.5 bg-[#71717a] rounded-full" animate={{ y: [0, -3, 0] }} transition={{ duration: 0.6, repeat: Infinity, delay: 0 }} />
                                <motion.div className="w-1.5 h-1.5 bg-[#71717a] rounded-full" animate={{ y: [0, -3, 0] }} transition={{ duration: 0.6, repeat: Infinity, delay: 0.2 }} />
                                <motion.div className="w-1.5 h-1.5 bg-[#71717a] rounded-full" animate={{ y: [0, -3, 0] }} transition={{ duration: 0.6, repeat: Infinity, delay: 0.4 }} />
                              </div>
                              {isLongLoading && (
                                <div className="text-[10px] text-[#71717a] animate-pulse font-mono">
                                  Generating response...
                                </div>
                              )}
                            </div>
                          ) : m.content.trim() === '' && !isStreaming ? (
                            <span className="text-[#a1a1aa] italic text-xs">I couldn't generate a response. Please try again.</span>
                          ) : (
                            <ReactMarkdown 
                              remarkPlugins={[remarkGfm]}
                              components={MarkdownComponents}
                            >
                              {preprocessMarkdown(m.content)}
                            </ReactMarkdown>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {/* Suggested Questions below last message */}
              {messages.length > 0 && !isStreaming && suggestedQuestions.length > 0 && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex flex-wrap gap-2 pt-2 pl-8"
                >
                  {suggestedQuestions.map((q, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleSubmit(null, q)}
                      className="text-[11px] text-[#a1a1aa] bg-[#0f0f12] border border-[#202024] px-2.5 py-1.5 rounded-md hover:border-[#32323a] hover:text-white transition-colors flex items-center cursor-pointer"
                    >
                      <span>{q}</span>
                    </button>
                  ))}
                </motion.div>
              )}
              
              <div ref={messagesEndRef} />
            </div>

            {/* Input Area */}
            <div className={`p-3 bg-[#0b0b0d] border-t border-[#18181b] shrink-0 ${isMinimized ? 'hidden' : 'block'}`}>
              <form onSubmit={handleSubmit} className="relative flex items-end">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    isStreaming ? "Flux is thinking..." : 
                    "Ask about your migrations..."
                  }
                  disabled={isStreaming}
                  className="w-full bg-[#09090b] border border-[#202024] focus:border-[#52525b] text-[#f4f4f5] text-[13px] rounded-md pl-3 pr-10 py-2.5 min-h-[40px] max-h-[120px] resize-none focus:outline-none focus-visible:outline-none transition-colors placeholder:text-[#52525b] disabled:opacity-60 scrollbar-hide"
                  style={{ fieldSizing: 'content' }} 
                  rows={1}
                />
                <button
                  type="submit"
                  disabled={!input.trim() || isStreaming}
                  className="absolute right-2 bottom-2 p-1.5 rounded bg-[#ffffff] text-[#09090b] hover:bg-[#e4e4e7] disabled:opacity-40 disabled:bg-[#18181b] disabled:text-[#52525b] transition-colors cursor-pointer"
                >
                  {isStreaming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                </button>
              </form>
              
              {chatError && (
                <div className="mt-3 p-3 bg-red-500/10 border border-red-500/25 rounded-md flex flex-col space-y-2.5">
                  <div className="flex items-start space-x-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-red-200 leading-relaxed">{chatError.message}</p>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleSubmit(null, chatError.lastInput)}
                      className="text-[11px] font-medium bg-[#141417] hover:bg-[#1c1c21] border border-[#27272a] px-3 py-1 rounded text-[#e4e4e7] transition-colors cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              )}
              <div className="text-[9px] text-[#71717a] text-center mt-2 font-mono uppercase tracking-wider">
                Flux AI • Press Enter to send, Shift+Enter for newline
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
