import React, { useState, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { 
  Play, 
  Terminal as TerminalIcon, 
  Image as ImageIcon, 
  Network, 
  MessageSquare, 
  Copy, 
  Check, 
  AlertTriangle, 
  Info, 
  FileText, 
  Plus,
  ArrowRight,
  Monitor
} from 'lucide-react';

interface Run {
  id: string;
  url: string;
  created_at: string;
  status: 'running' | 'completed' | 'failed';
}

interface PageState {
  id: string;
  run_id: string;
  url: string;
  screenshot_path: string;
  dom_tree_json: string;
  accessibility_report_json: string;
  console_logs: string;
  network_failures: string;
}

interface Insight {
  id: number;
  state_id: string;
  agent_type: 'ux_critic' | 'product' | 'code_architect';
  severity: 'info' | 'warning' | 'critical';
  insight_text: string;
  suggested_code: string | null;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export default function App() {
  // Navigation & Data State
  const [runs, setRuns] = useState<Run[]>([]);
  const [activeRun, setActiveRun] = useState<Run | null>(null);
  const [activeStates, setActiveStates] = useState<PageState[]>([]);
  const [selectedState, setSelectedState] = useState<PageState | null>(null);
  const [stateInsights, setStateInsights] = useState<Insight[]>([]);
  
  // Form Configuration Inputs
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [goals, setGoals] = useState('');
  const [generateVideo, setGenerateVideo] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  
  // Real-time run states
  const [isRunning, setIsRunning] = useState(false);
  const [currentTab, setCurrentTab] = useState<'live' | 'states' | 'chat' | 'sitemap'>('live');
  const [logs, setLogs] = useState<Array<{ timestamp: string; message: string }>>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Chat State
  const [chatMessages, setChatMessages] = useState<Record<string, ChatMessage[]>>({});
  const [userInput, setUserInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // References for Canvas and DOM
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<Socket | null>(null);

  // 1. Initial Load: Fetch runs
  useEffect(() => {
    fetchRuns();
    // Initialize Socket connection
    const socket = io();
    socketRef.current = socket;

    return () => {
      socket.disconnect();
    };
  }, []);

  // 2. Fetch runs from DB
  const fetchRuns = async () => {
    try {
      const res = await fetch('/api/runs');
      const data = await res.json();
      setRuns(data);
    } catch (err) {
      console.error('Error fetching runs:', err);
    }
  };

  // 3. Load detailed run information when activeRun changes
  useEffect(() => {
    if (!activeRun) return;

    fetchRunDetails(activeRun.id);

    // If active run is running, connect and listen to websocket events
    if (activeRun.status === 'running') {
      setIsRunning(true);
      setCurrentTab('live');
      
      const socket = socketRef.current;
      if (socket) {
        socket.emit('join_run', activeRun.id);

        socket.off('log');
        socket.off('state_captured');
        socket.off('run_finished');

        socket.on('log', (data: { timestamp: string; message: string }) => {
          setLogs((prev) => [...prev, data]);
        });

        socket.on('state_captured', (data: { stateId: string; url: string; base64: string }) => {
          drawScreenshot(data.base64);
          // Refresh details dynamically to load new screen state frames
          fetchRunDetails(activeRun.id);
        });

        socket.on('run_finished', () => {
          setIsRunning(false);
          fetchRuns();
          fetchRunDetails(activeRun.id);
        });
      }
    } else {
      setIsRunning(false);
      setLogs([]);
    }
  }, [activeRun]);

  const fetchRunDetails = async (runId: string) => {
    try {
      const res = await fetch(`/api/runs/${runId}`);
      const data = await res.json();
      setActiveStates(data.states || []);
      setVideoUrl(data.videoUrl || null);
      // Auto-select first state if none selected
      if (data.states && data.states.length > 0 && !selectedState) {
        setSelectedState(data.states[0]);
      }
    } catch (err) {
      console.error('Error fetching run details:', err);
    }
  };

  // 4. Fetch Insights when state changes
  useEffect(() => {
    if (!selectedState) {
      setStateInsights([]);
      return;
    }
    fetchInsights(selectedState.id);
  }, [selectedState]);

  const fetchInsights = async (stateId: string) => {
    try {
      const res = await fetch(`/api/states/${stateId}/insights`);
      const data = await res.json();
      setStateInsights(data);
    } catch (err) {
      console.error('Error fetching state insights:', err);
    }
  };

  // 5. Scroll terminal to bottom
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  // Canvas Image Rendering
  const drawScreenshot = (base64: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.src = `data:image/png;base64,${base64}`;
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
  };

  // Submit test configuration
  const handleStartRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) return;

    setIsRunning(true);
    setLogs([]);
    setActiveStates([]);
    setSelectedState(null);
    setVideoUrl(null);
    setCurrentTab('live');

    try {
      const res = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, username, password, goals, generateVideo })
      });
      const data = await res.json();
      if (data.runId) {
        fetchRuns();
        setActiveRun({
          id: data.runId,
          url,
          created_at: new Date().toISOString(),
          status: 'running'
        });
      }
    } catch (err) {
      console.error('Error starting run:', err);
      setIsRunning(false);
    }
  };

  // Handle chatbot messaging
  const handleSendMessage = async () => {
    if (!userInput.trim() || !selectedState) return;

    const userMsg: ChatMessage = { role: 'user', content: userInput };
    const stateId = selectedState.id;
    
    // Update local chat history
    const history = chatMessages[stateId] || [];
    const updatedHistory = [...history, userMsg];
    
    setChatMessages((prev) => ({
      ...prev,
      [stateId]: updatedHistory
    }));
    setUserInput('');
    setChatLoading(true);

    try {
      const res = await fetch(`/api/states/${stateId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: updatedHistory })
      });
      const data = await res.json();
      
      const assistantMsg: ChatMessage = { role: 'assistant', content: data.response };
      setChatMessages((prev) => ({
        ...prev,
        [stateId]: [...updatedHistory, assistantMsg]
      }));
    } catch (err) {
      console.error('Chat error:', err);
    } finally {
      setChatLoading(false);
    }
  };

  const copyCode = (code: string, id: number) => {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const renderSelectedStatePanel = () => {
    if (!selectedState) {
      return (
        <div className="canvas-placeholder">
          <ImageIcon size={48} className="text-muted" />
          <p>No screen states crawled yet.</p>
        </div>
      );
    }

    return (
      <div className="state-viewer">
        <div className="screenshot-preview">
          <img src={selectedState.screenshot_path} alt="State Screenshot" />
        </div>
        <div className="analysis-sidebar">
          <div className="card">
            <h3 style={{ marginBottom: '0.75rem', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '0.5rem' }}>
              🎯 Agent Diagnostics
            </h3>
            
            <div style={{ marginBottom: '1rem', background: 'rgba(0,0,0,0.2)', padding: '0.6rem', borderRadius: '6px', fontSize: '0.8rem', border: '1px solid rgba(255,255,255,0.05)', wordBreak: 'break-all' }}>
              <strong style={{ color: 'var(--color-primary)' }}>State URL:</strong> <span style={{ fontFamily: 'var(--font-mono)' }}>{selectedState.url}</span>
            </div>

            {/* Console error logs output */}
            {(() => {
              const errs = JSON.parse(selectedState.console_logs || '[]');
              if (errs.length === 0) return null;
              return (
                <div style={{ marginBottom: '1rem' }}>
                  <h4 style={{ fontSize: '0.75rem', color: 'var(--color-warning)', marginBottom: '0.4rem', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <AlertTriangle size={12} /> Console Issues ({errs.length})
                  </h4>
                  <div style={{ maxHeight: '110px', overflowY: 'auto', background: 'rgba(0,0,0,0.35)', padding: '0.5rem', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.15)' }}>
                    {errs.map((e: string, idx: number) => (
                      <div key={idx} style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem', marginBottom: '0.3rem', color: e.includes('Exception') || e.includes('ERROR') ? 'var(--color-critical)' : 'var(--color-warning)', lineBreak: 'anywhere' }}>
                        {e}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Network request failures output */}
            {(() => {
              const nets = JSON.parse(selectedState.network_failures || '[]');
              if (nets.length === 0) return null;
              return (
                <div style={{ marginBottom: '1rem' }}>
                  <h4 style={{ fontSize: '0.75rem', color: 'var(--color-critical)', marginBottom: '0.4rem', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <AlertTriangle size={12} /> Failed Requests ({nets.length})
                  </h4>
                  <div style={{ maxHeight: '110px', overflowY: 'auto', background: 'rgba(0,0,0,0.35)', padding: '0.5rem', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.15)' }}>
                    {nets.map((n: string, idx: number) => (
                      <div key={idx} style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem', marginBottom: '0.3rem', color: 'var(--color-critical)', lineBreak: 'anywhere' }}>
                        {n}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            <h4 style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.5rem', textTransform: 'uppercase' }}>AI Observations</h4>
            
            {stateInsights.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                Generating AI agent visual critiques and feature reviews...
              </p>
            ) : (
              stateInsights.map((insight) => (
                <div key={insight.id} className={`insight-item ${insight.severity}`}>
                  <div className={`insight-title ${insight.severity}`}>
                    <span>{insight.agent_type.replace('_', ' ')}</span>
                    <span style={{ fontSize: '0.65rem', padding: '0.1rem 0.3rem', borderRadius: '3px', background: 'rgba(255,255,255,0.05)' }}>
                      {insight.severity}
                    </span>
                  </div>
                  <div className="insight-body">
                    {insight.insight_text}
                  </div>
                  {insight.suggested_code && (
                    <div style={{ marginTop: '0.5rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.7rem', color: 'var(--color-primary)' }}>Suggested Fix:</span>
                        <button 
                          className="btn" 
                          style={{ padding: '0.2rem 0.4rem', fontSize: '0.7rem' }}
                          onClick={() => copyCode(insight.suggested_code!, insight.id)}
                        >
                          {copiedId === insight.id ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                          {copiedId === insight.id ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <pre className="code-block">{insight.suggested_code}</pre>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderChatPanel = () => {
    if (!selectedState) {
      return (
        <div className="canvas-placeholder">
          <MessageSquare size={48} className="text-muted" />
          <p>Select a Page State first to start a design session.</p>
        </div>
      );
    }

    const messages = chatMessages[selectedState.id] || [];

    return (
      <div className="chat-container">
        <div className="chat-messages">
          <div className="chat-message assistant">
            🤖 Hi! I am your <strong>UI-Scout Assistant</strong>. I am looking at the <strong>{selectedState.url}</strong> screen state. Ask me questions about layout improvements, UX enhancements, bug fixes, or feature ideas for this view.
          </div>
          {messages.map((msg, i) => (
            <div key={i} className={`chat-message ${msg.role}`}>
              {msg.content}
            </div>
          ))}
          {chatLoading && <div className="chat-message assistant" style={{ opacity: 0.7 }}>Analyzing screenshot visually...</div>}
        </div>
        <div className="chat-input-wrapper">
          <input 
            type="text" 
            className="chat-input" 
            placeholder="Ask about design improvements, user flows, or style overrides..." 
            value={userInput}
            onChange={(e) => setUserInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
          />
          <button className="btn btn-primary" onClick={handleSendMessage} disabled={chatLoading}>
            Send
          </button>
        </div>
      </div>
    );
  };

  const renderSitemapPanel = () => {
    if (activeStates.length === 0) {
      return (
        <div className="canvas-placeholder">
          <Network size={48} className="text-muted" />
          <p>No map data. Execute a run first.</p>
        </div>
      );
    }

    return (
      <div className="sitemap-node-graph">
        {activeStates.map((state, index) => {
          const consoleErrs = JSON.parse(state.console_logs || '[]');
          const netFailures = JSON.parse(state.network_failures || '[]');
          return (
            <React.Fragment key={state.id}>
              <div className="sitemap-node">
                <div className="sitemap-node-url" title={state.url}>
                  {state.url.replace(/^(https?:\/\/)?(www\.)?/, '')}
                </div>
                <div className="sitemap-node-stats">
                  <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', marginTop: '0.4rem' }}>
                    <span style={{ color: consoleErrs.length > 0 ? 'var(--color-warning)' : 'var(--text-muted)' }}>
                      ⚠️ {consoleErrs.length}
                    </span>
                    <span style={{ color: netFailures.length > 0 ? 'var(--color-critical)' : 'var(--text-muted)' }}>
                      🚫 {netFailures.length}
                    </span>
                  </div>
                </div>
              </div>
              {index < activeStates.length - 1 && (
                <ArrowRight size={20} className="text-muted" style={{ margin: '0 -0.5rem' }} />
              )}
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  return (
    <div className="app-container">
      {/* 1. Sidebar */}
      <div className="sidebar">
        <div className="brand">
          <span>🔎</span> AppLens AI
        </div>
        
        <button 
          className="btn btn-primary" 
          style={{ marginBottom: '1.5rem', width: '100%' }}
          onClick={() => {
            setActiveRun(null);
            setActiveStates([]);
            setSelectedState(null);
            setUrl('');
            setLogs([]);
          }}
        >
          <Plus size={16} /> New Test Run
        </button>

        <div className="sidebar-section-title">Previous Test Runs</div>
        <ul className="run-list">
          {runs.map((run) => (
            <li 
              key={run.id} 
              className={`run-item ${activeRun?.id === run.id ? 'active' : ''}`}
              onClick={() => {
                setSelectedState(null);
                setActiveRun(run);
              }}
            >
              <div className="run-url">{run.url}</div>
              <div className="run-date">{new Date(run.created_at).toLocaleString()}</div>
              <span className={`run-status-badge ${run.status}`}>{run.status}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* 2. Main Dashboard Area */}
      <div className="dashboard">
        <div className="header">
          <div className="header-title">
            <h2>
              {activeRun ? `Run Details: ${activeRun.url}` : 'Launch a New UI Scout Session'}
            </h2>
          </div>
          <div className="header-actions">
            {activeRun && <span className={`run-status-badge ${activeRun.status}`}>{activeRun.status}</span>}
          </div>
        </div>

        <div className="workspace-grid">
          {/* Config Panel Left */}
          <div className="config-panel">
            <form onSubmit={handleStartRun} className="card">
              <h3 style={{ marginBottom: '1rem' }}>Scout Configuration</h3>
              
              <div className="form-group">
                <label>Target URL</label>
                <input 
                  type="url" 
                  className="form-input" 
                  placeholder="https://example.com" 
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={isRunning}
                />
              </div>

              <div className="form-group">
                <label>Auth Username (Optional)</label>
                <input 
                  type="text" 
                  className="form-input" 
                  placeholder="tester@domain.com"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={isRunning}
                />
              </div>

              <div className="form-group">
                <label>Auth Password (Optional)</label>
                <input 
                  type="password" 
                  className="form-input" 
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isRunning}
                />
              </div>

              <div className="form-group">
                <label>AI Product/Business Goals</label>
                <textarea 
                  className="form-input" 
                  style={{ minHeight: '80px', resize: 'vertical' }}
                  placeholder="e.g. Optimize login flow, locate broken checkout buttons, verify dark mode..."
                  value={goals}
                  onChange={(e) => setGoals(e.target.value)}
                  disabled={isRunning}
                />
              </div>

              {/* Video toggle switch */}
              <div className="form-group" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
                <input 
                  type="checkbox" 
                  id="generateVideo" 
                  checked={generateVideo} 
                  onChange={(e) => setGenerateVideo(e.target.checked)}
                  style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                  disabled={isRunning}
                />
                <label htmlFor="generateVideo" style={{ cursor: 'pointer', margin: 0, fontSize: '0.85rem', textTransform: 'none', color: 'var(--text-main)' }}>
                  Generate Narrated Video Walkthrough
                </label>
              </div>

              <button 
                type="submit" 
                className="btn btn-primary" 
                style={{ width: '100%', marginTop: '0.5rem', justifyContent: 'center' }}
                disabled={isRunning || !url}
              >
                <Play size={16} /> {isRunning ? 'Scouting App...' : 'Start Execution'}
              </button>
            </form>

            {/* Run Progress Status Tracker */}
            {activeRun && (
              <div className="card">
                <h3 style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Monitor size={18} /> Test Checklist
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.85rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: activeStates.length > 0 || activeRun.status === 'completed' ? 'var(--color-success)' : 'var(--color-primary)' }}>
                      ●
                    </span>
                    <span>Navigate & Heuristic Login</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: activeStates.length > 2 || activeRun.status === 'completed' ? 'var(--color-success)' : 'var(--text-muted)' }}>
                      ●
                    </span>
                    <span>Autonomous Element Testing ({activeStates.length} states)</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: activeRun.status === 'completed' ? 'var(--color-success)' : 'var(--text-muted)' }}>
                      ●
                    </span>
                    <span>Generate AI Visual Critiques</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: activeRun.status === 'completed' ? 'var(--color-success)' : 'var(--text-muted)' }}>
                      ●
                    </span>
                    <span>Code Architects Layout Synthesis</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Workspaces Tabs */}
          <div className="tabs-container">
            <div className="tab-bar">
              <button 
                className={`tab-button ${currentTab === 'live' ? 'active' : ''}`}
                onClick={() => setCurrentTab('live')}
              >
                <TerminalIcon size={14} style={{ marginRight: '0.4rem', display: 'inline' }} /> Live Feed
              </button>
              <button 
                className={`tab-button ${currentTab === 'states' ? 'active' : ''}`}
                onClick={() => setCurrentTab('states')}
              >
                <ImageIcon size={14} style={{ marginRight: '0.4rem', display: 'inline' }} /> Screen States ({activeStates.length})
              </button>
              <button 
                className={`tab-button ${currentTab === 'chat' ? 'active' : ''}`}
                onClick={() => setCurrentTab('chat')}
              >
                <MessageSquare size={14} style={{ marginRight: '0.4rem', display: 'inline' }} /> AI Chat Consultant
              </button>
              <button 
                className={`tab-button ${currentTab === 'sitemap' ? 'active' : ''}`}
                onClick={() => setCurrentTab('sitemap')}
              >
                <Network size={14} style={{ marginRight: '0.4rem', display: 'inline' }} /> Sitemap Nodes
              </button>
            </div>

            <div className="tab-content">
              {currentTab === 'live' && (
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '1.5rem', overflowY: 'auto' }}>
                  <div className="live-stream-grid" style={{ height: 'auto', minHeight: '350px' }}>
                    <div className="stream-panel">
                      <h4 style={{ marginBottom: '0.5rem' }}>Viewport Streaming</h4>
                      <div className="canvas-wrapper">
                        <canvas ref={canvasRef} width="1280" height="720"></canvas>
                        {!isRunning && (
                          <div className="canvas-placeholder">
                            <Play size={40} className="text-muted" />
                            <p>Ready to stream viewport</p>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="stream-panel">
                      <h4 style={{ marginBottom: '0.5rem' }}>Scout Logs</h4>
                      <div className="terminal">
                        {logs.map((log, i) => (
                          <div key={i} className="terminal-line">
                            <span className="timestamp">{new Date(log.timestamp).toLocaleTimeString()}</span>
                            <span>{log.message}</span>
                          </div>
                        ))}
                        <div ref={logEndRef}></div>
                      </div>
                    </div>
                  </div>

                  {/* Video Walkthrough Player (renders once run finishes and has video) */}
                  {videoUrl && !isRunning && (
                    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', border: '1px solid rgba(16, 185, 129, 0.35)' }}>
                      <h4 style={{ color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Monitor size={18} /> Generated Video Walkthrough (Narrated)
                      </h4>
                      <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                        This walkthrough compiles your screen states with automated audio description narration synthesized from diagnostic insights.
                      </p>
                      <div className="canvas-wrapper" style={{ maxWidth: '640px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
                        <video src={videoUrl} controls style={{ width: '100%', height: '100%', outline: 'none' }} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {currentTab === 'states' && (
                <div style={{ display: 'grid', gridTemplateRows: '120px 1fr', height: '100%', gap: '1rem' }}>
                  <div className="states-grid">
                    {activeStates.map((state) => (
                      <div 
                        key={state.id} 
                        className={`state-card ${selectedState?.id === state.id ? 'active' : ''}`}
                        onClick={() => setSelectedState(state)}
                      >
                        <img src={state.screenshot_path} className="state-card-img" alt="State preview" />
                        <div className="state-card-info">
                          <div className="state-card-title">{state.id}</div>
                          <div className="state-card-url">{state.url}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ flexGrow: 1, overflow: 'hidden' }}>
                    {renderSelectedStatePanel()}
                  </div>
                </div>
              )}

              {currentTab === 'chat' && renderChatPanel()}

              {currentTab === 'sitemap' && renderSitemapPanel()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
