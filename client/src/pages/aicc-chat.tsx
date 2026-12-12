import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useVoiceRecorder } from "@/hooks/use-voice-recorder";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { MessageSquare, Send, Phone, User, Bot, Loader2, Mic, MicOff, Wifi, X, FileText, ChevronLeft } from "lucide-react";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import { useAuth } from "@/contexts/AuthContext";
import type { ChatSession, ChatMessage } from "@shared/schema";
import "@/components/data-screens.css";

interface WebSocketMessage {
  type: 'message' | 'typing' | 'end_session' | 'session_started' | 'session_waiting';
  sessionId?: string;
  message?: ChatMessage;
  userId?: string;
}

interface SessionState {
  ws: WebSocket | null;
  messages: ChatMessage[];
  isConnected: boolean;
  isTyping: boolean;
  unreadCount: number;
  isLoadingMessages?: boolean;
  messagesLoadError?: boolean;
  typingTimeout?: NodeJS.Timeout;
}

const FF = '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif';

export default function AiccChat() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const voiceRecorder = useVoiceRecorder();
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [inputMessage, setInputMessage] = useState("");
  const [isProcessingSTT, setIsProcessingSTT] = useState(false);
  // ref는 같은 렌더 안의 연속 진입도 즉시 차단하고, state는 상담별 UI를 잠근다.
  const startingSessionIdsRef = useRef<Set<string>>(new Set());
  const [startingSessionIds, setStartingSessionIds] = useState<Set<string>>(new Set());
  
  // 세션별 상태 관리 (다중 고객 지원)
  const sessionStatesRef = useRef<Map<string, SessionState>>(new Map());
  // React 상태 반영 전의 연속 선택부터 토큰 발급·소켓 연결 완료까지 잠근다.
  const connectingSessionsRef = useRef<Map<string, symbol>>(new Map());
  const loadingMessagesRef = useRef<Map<string, { cancelled: boolean }>>(new Map());
  const cancelMessageLoad = useCallback((sessionId: string) => {
    const request = loadingMessagesRef.current.get(sessionId);
    if (request) request.cancelled = true;
    loadingMessagesRef.current.delete(sessionId);
  }, []);
  const [sessionStates, setSessionStates] = useState<Map<string, SessionState>>(new Map());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  
  // activeSessionId를 ref로 추적 (WebSocket 핸들러에서 최신 값 참조)
  const activeSessionIdRef = useRef<string | null>(null);
  
  // 이미 알림을 표시한 대기 세션 ID 추적 (중복 알림 방지)
  const notifiedWaitingSessionsRef = useRef<Set<string>>(new Set());
  
  // activeSessionId 상태 변경 시 ref 동기화
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  // 세션 상태 업데이트 헬퍼
  const updateSessionState = useCallback((sessionId: string, updates: Partial<SessionState>) => {
    setSessionStates(prev => {
      const newMap = new Map(prev);
      const current = newMap.get(sessionId) || {
        ws: null,
        messages: [],
        isConnected: false,
        isTyping: false,
        unreadCount: 0,
      };
      newMap.set(sessionId, { ...current, ...updates });
      sessionStatesRef.current = newMap;
      return newMap;
    });
  }, []);

  // 현재 활성 세션 상태
  const currentSessionState = activeSessionId ? sessionStates.get(activeSessionId) : null;
  const messages = currentSessionState?.messages || [];
  const isConnected = currentSessionState?.isConnected || false;
  const isTyping = currentSessionState?.isTyping || false;

  // 자동 스크롤
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // 세션 목록 조회
  const { data: sessionsData = [], refetch: refetchSessions } = useQuery<ChatSession[]>({
    queryKey: ["/api/aicc/sessions"],
    refetchInterval: 5000,
  });

  useEffect(() => {
    setSessions(sessionsData);
    
    // 새로운 대기 세션에 대해 알림 표시 (중복 알림 방지)
    const waitingSessions = sessionsData.filter(s => s.status === "active" && !s.assignedAgent);
    if (waitingSessions.length > 0) {
      // 이미 알림을 표시했거나 연결된 세션은 제외
      const newWaiting = waitingSessions.filter(s => 
        !notifiedWaitingSessionsRef.current.has(s.id) && 
        !sessionStatesRef.current.has(s.id)
      );
      
      if (newWaiting.length > 0) {
        // 알림 표시한 세션 ID 기록
        newWaiting.forEach(s => notifiedWaitingSessionsRef.current.add(s.id));
        
        toast({
          title: "새 고객 대기 중",
          description: `${newWaiting.length}명의 고객이 상담을 기다리고 있습니다.`,
        });
      }
    }
    
    // 완료되거나 사라진 세션은 알림 기록에서 제거
    const currentSessionIds = new Set(sessionsData.map(s => s.id));
    notifiedWaitingSessionsRef.current.forEach(id => {
      if (!currentSessionIds.has(id)) {
        notifiedWaitingSessionsRef.current.delete(id);
      }
    });
  }, [sessionsData, toast]);

  // 활성 세션 전환 시 읽지 않은 메시지 초기화
  useEffect(() => {
    if (activeSessionId) {
      updateSessionState(activeSessionId, { unreadCount: 0 });
    }
  }, [activeSessionId, updateSessionState]);

  // WebSocket 연결 함수
  const connectToSession = useCallback(async (sessionId: string) => {
    if (connectingSessionsRef.current.has(sessionId)) return;
    const existingState = sessionStatesRef.current.get(sessionId);
    if (existingState?.ws && existingState.ws.readyState === WebSocket.OPEN) {
      console.log(`[AICC WebSocket] Already connected to session: ${sessionId}`);
      return;
    }

    const attempt = Symbol(sessionId);
    connectingSessionsRef.current.set(sessionId, attempt);
    const releaseConnection = () => {
      // 이전 소켓의 늦은 종료가 새 연결 시도의 잠금을 풀지 않도록 한다.
      if (connectingSessionsRef.current.get(sessionId) === attempt) {
        connectingSessionsRef.current.delete(sessionId);
      }
    };
    try {
      const response = await apiRequest("POST", `/api/aicc/ws-token`, {});
      const data = await response.json();
      // 화면을 떠나 정리된 시도는 늦은 토큰으로 소켓을 만들 수 없다.
      if (connectingSessionsRef.current.get(sessionId) !== attempt) return;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host;
      const wsUrl = `${protocol}//${host}/ws/chat?token=${data.token}`;

      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        // A queued open event may arrive after navigation cancelled this attempt.
        if (connectingSessionsRef.current.get(sessionId) !== attempt) {
          ws.close();
          return;
        }
        console.log(`[AICC WebSocket] Connected to session: ${sessionId}`);
        updateSessionState(sessionId, { ws, isConnected: true });
        
        ws.send(JSON.stringify({
          type: 'join',
          sessionId: sessionId,
          senderId: user?.id ? `agent-${user.id}` : `agent-${Date.now()}`,
          senderName: user?.username || '상담사',
          senderType: 'agent',
        }));
        releaseConnection();
      };

      ws.onmessage = (event) => {
        try {
          const data: WebSocketMessage = JSON.parse(event.data);

          if (data.type === "message" && data.message) {
            // ref에서 최신 activeSessionId 읽기 (클로저 stale 문제 해결)
            const currentActiveId = activeSessionIdRef.current;
            const isActiveSession = sessionId === currentActiveId;
            
            setSessionStates(prev => {
              const newMap = new Map(prev);
              const current = newMap.get(sessionId) || {
                ws: null,
                messages: [],
                isConnected: true,
                isTyping: false,
                unreadCount: 0,
              };
              
              // 중복 방지
              if (current.messages.some(m => m.id === data.message!.id)) {
                return prev;
              }
              
              newMap.set(sessionId, {
                ...current,
                messages: [...current.messages, data.message!],
                isTyping: false,
                unreadCount: isActiveSession ? 0 : current.unreadCount + 1,
              });
              sessionStatesRef.current = newMap;
              return newMap;
            });

            // 활성 세션이 아닌 경우 알림 표시
            if (!isActiveSession && data.message.senderType === 'customer') {
              const session = sessionsData.find(s => s.id === sessionId);
              toast({
                title: `${session?.userName || '고객'} 메시지`,
                description: data.message.content.substring(0, 50) + (data.message.content.length > 50 ? '...' : ''),
              });
            }
          } else if (data.type === "typing") {
            updateSessionState(sessionId, { isTyping: true });
            
            const existingState = sessionStatesRef.current.get(sessionId);
            if (existingState?.typingTimeout) {
              clearTimeout(existingState.typingTimeout);
            }
            
            const timeout = setTimeout(() => {
              updateSessionState(sessionId, { isTyping: false });
            }, 3000);
            
            updateSessionState(sessionId, { typingTimeout: timeout });
          } else if (data.type === "end_session") {
            cancelMessageLoad(sessionId);
            toast({
              title: "세션 종료",
              description: "채팅 세션이 종료되었습니다.",
            });
            ws.close();
            
            setSessionStates(prev => {
              const newMap = new Map(prev);
              newMap.delete(sessionId);
              sessionStatesRef.current = newMap;
              return newMap;
            });
          }
        } catch (error) {
          console.error("[AICC WebSocket] Error parsing message:", error);
        }
      };

      ws.onerror = (error) => {
        console.error(`[AICC WebSocket] Error for session ${sessionId}:`, error);
        updateSessionState(sessionId, { isConnected: false });
        ws.close();
      };

      ws.onclose = () => {
        releaseConnection();
        console.log(`[AICC WebSocket] Disconnected from session: ${sessionId}`);
        if (sessionStatesRef.current.get(sessionId)?.ws === ws) {
          updateSessionState(sessionId, { isConnected: false, ws: null });
        }
      };

      // 초기 상태 설정
      updateSessionState(sessionId, { ws, isConnected: false });

    } catch (error) {
      if (connectingSessionsRef.current.get(sessionId) !== attempt) return;
      releaseConnection();
      console.error("[AICC WebSocket] Failed to get token:", error);
      toast({
        title: "연결 실패",
        description: "WebSocket 연결에 실패했습니다.",
        variant: "destructive",
      });
    }
  }, [user?.id, user?.username, toast, updateSessionState, sessionsData, cancelMessageLoad]);

  // 세션의 기존 메시지 로드
  const loadSessionMessages = useCallback(async (sessionId: string) => {
    if (loadingMessagesRef.current.has(sessionId)) return;
    const request = { cancelled: false };
    loadingMessagesRef.current.set(sessionId, request);
    // Never create state from a completion: termination may have removed it.
    const updateExisting = (updates: Partial<SessionState>) => {
      setSessionStates(prev => {
        const current = prev.get(sessionId);
        if (request.cancelled || !current) return prev;
        const next = new Map(prev);
        next.set(sessionId, { ...current, ...updates });
        sessionStatesRef.current = next;
        return next;
      });
    };
    updateSessionState(sessionId, { isLoadingMessages: true });
    try {
      const response = await apiRequest("GET", `/api/aicc/sessions/${sessionId}/messages`);
      const loadedMessages: ChatMessage[] = await response.json();
      setSessionStates(prev => {
        const current = prev.get(sessionId);
        if (request.cancelled || !current) return prev;
        // 조회 중 도착한 실시간 메시지와 기존 이력도 보존한다.
        const byId = new Map(current.messages.map(message => [message.id, message]));
        loadedMessages.forEach(message => byId.set(message.id, message));
        const newMap = new Map(prev);
        newMap.set(sessionId, {
          ...current,
          messages: Array.from(byId.values()).sort((a, b) =>
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
          messagesLoadError: false,
        });
        sessionStatesRef.current = newMap;
        return newMap;
      });
    } catch (error) {
      if (!request.cancelled) {
        console.error("Failed to load messages:", error);
        updateExisting({ messagesLoadError: true });
      }
    } finally {
      if (loadingMessagesRef.current.get(sessionId) === request) {
        loadingMessagesRef.current.delete(sessionId);
      }
      updateExisting({ isLoadingMessages: false });
    }
    return !request.cancelled;
  }, [updateSessionState]);

  // 메시지 전송
  const sendMessage = () => {
    if (!inputMessage.trim() || !activeSessionId) return;

    const sessionState = sessionStatesRef.current.get(activeSessionId);
    if (!sessionState?.ws || sessionState.ws.readyState !== WebSocket.OPEN) {
      toast({
        title: "전송 실패",
        description: "연결이 끊겼습니다. 다시 연결해주세요.",
        variant: "destructive",
      });
      return;
    }

    const message = {
      type: "message",
      content: inputMessage.trim(),
      senderType: "agent",
      senderId: user?.id,
      senderName: user?.username,
    };

    sessionState.ws.send(JSON.stringify(message));
    setInputMessage("");
  };

  // 세션 시작 Mutation
  const startSessionMutation = useMutation({
    mutationFn: async (customerName: string) => {
      const response = await apiRequest("POST", "/api/aicc/sessions", {
        userName: customerName,
        assignedAgent: user?.id,
      });
      const data = await response.json();
      return data as ChatSession;
    },
    onSuccess: async (session) => {
      toast({
        title: "세션 시작",
        description: "새 채팅 세션이 시작되었습니다.",
      });
      refetchSessions();
      await connectToSession(session.id);
      setActiveSessionId(session.id);
    },
    onError: () => {
      toast({
        title: "세션 시작 실패",
        description: "채팅 세션을 시작할 수 없습니다.",
        variant: "destructive",
      });
    },
  });

  // 세션 종료 Mutation
  const endSessionMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const response = await apiRequest("PATCH", `/api/aicc/sessions/${sessionId}`, {
        status: "completed",
      });
      const data = await response.json();
      return data as ChatSession;
    },
    onSuccess: (_, sessionId) => {
      cancelMessageLoad(sessionId);
      toast({
        title: "세션 종료",
        description: "채팅 세션이 종료되었습니다.",
      });
      
      // WebSocket 연결 종료
      const sessionState = sessionStatesRef.current.get(sessionId);
      if (sessionState?.ws) {
        sessionState.ws.close();
      }
      
      // 세션 상태 삭제
      setSessionStates(prev => {
        const newMap = new Map(prev);
        newMap.delete(sessionId);
        sessionStatesRef.current = newMap;
        return newMap;
      });
      
      refetchSessions();
      
      if (activeSessionId === sessionId) {
        // 다른 활성 세션으로 전환
        const otherActiveSession = Array.from(sessionStatesRef.current.keys())[0];
        setActiveSessionId(otherActiveSession || null);
      }
    },
  });

  // 민원 전환 Mutation
  const convertToPetitionMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const response = await apiRequest("POST", `/api/aicc/sessions/${sessionId}/convert-to-petition`, {});
      const data = await response.json();
      return data;
    },
    onSuccess: (data, sessionId) => {
      cancelMessageLoad(sessionId);
      toast({
        title: "민원 전환 완료",
        description: `민원이 성공적으로 등록되었습니다. (${data.petition.title})`,
      });
      
      // 세션 상태 삭제
      const sessionState = sessionStatesRef.current.get(sessionId);
      if (sessionState?.ws) {
        sessionState.ws.close();
      }
      
      setSessionStates(prev => {
        const newMap = new Map(prev);
        newMap.delete(sessionId);
        sessionStatesRef.current = newMap;
        return newMap;
      });
      
      refetchSessions();
      
      if (activeSessionId === sessionId) {
        const otherActiveSession = Array.from(sessionStatesRef.current.keys())[0];
        setActiveSessionId(otherActiveSession || null);
      }
    },
    onError: () => {
      toast({
        title: "민원 전환 실패",
        description: "민원 전환 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    },
  });

  // Web Speech API 기반 실시간 음성인식
  const speechRecognitionRef = useRef<any>(null);
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");

  // Web Speech API 초기화
  const initSpeechRecognition = useCallback(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    
    if (!SpeechRecognition) {
      toast({
        title: "음성 인식 미지원",
        description: "이 브라우저는 음성 인식을 지원하지 않습니다. Chrome 또는 Edge 브라우저를 사용해주세요.",
        variant: "destructive",
      });
      return null;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'ko-KR';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(true);
      setIsProcessingSTT(true);
      setInterimTranscript("");
    };

    recognition.onresult = (event: any) => {
      let interim = "";
      let final = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          final += transcript;
        } else {
          interim += transcript;
        }
      }

      if (interim) {
        setInterimTranscript(interim);
      }

      if (final) {
        setInterimTranscript("");
        setInputMessage(final);
        
        toast({
          title: "음성 인식 완료",
          description: `"${final.substring(0, 30)}${final.length > 30 ? '...' : ''}"`,
        });

        // 자동으로 메시지 전송
        if (activeSessionId) {
          const sessionState = sessionStatesRef.current.get(activeSessionId);
          if (sessionState?.ws && sessionState.ws.readyState === WebSocket.OPEN) {
            const message = {
              type: "message",
              content: final.trim(),
              senderType: "agent",
              senderId: user?.id,
              senderName: user?.username,
            };
            sessionState.ws.send(JSON.stringify(message));
            setInputMessage("");
          }
        }
      }
    };

    recognition.onerror = (event: any) => {
      console.error('Speech recognition error:', event.error);
      let errorMessage = "음성 인식 중 오류가 발생했습니다.";
      
      if (event.error === 'no-speech') {
        errorMessage = "음성이 감지되지 않았습니다. 다시 시도해주세요.";
      } else if (event.error === 'audio-capture') {
        errorMessage = "마이크에 접근할 수 없습니다. 마이크 권한을 확인해주세요.";
      } else if (event.error === 'not-allowed') {
        errorMessage = "마이크 사용이 거부되었습니다. 브라우저 설정에서 마이크 권한을 허용해주세요.";
      } else if (event.error === 'network') {
        errorMessage = "네트워크 연결을 확인해주세요.";
      }

      toast({
        title: "음성 인식 오류",
        description: errorMessage,
        variant: "destructive",
      });
      
      setIsListening(false);
      setIsProcessingSTT(false);
      setInterimTranscript("");
    };

    recognition.onend = () => {
      setIsListening(false);
      setIsProcessingSTT(false);
      setInterimTranscript("");
    };

    return recognition;
  }, [user?.id, user?.username, toast, activeSessionId]);

  // 음성 인식 시작/중지 토글
  const toggleSpeechRecognition = useCallback(() => {
    if (isListening && speechRecognitionRef.current) {
      speechRecognitionRef.current.stop();
      return;
    }

    if (!speechRecognitionRef.current) {
      speechRecognitionRef.current = initSpeechRecognition();
    }

    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.start();
      } catch (error) {
        console.error('Failed to start speech recognition:', error);
        speechRecognitionRef.current = initSpeechRecognition();
        if (speechRecognitionRef.current) {
          speechRecognitionRef.current.start();
        }
      }
    }
  }, [isListening, initSpeechRecognition]);

  // 컴포넌트 언마운트 시 정리
  useEffect(() => {
    return () => {
      // 아직 소켓이 없는 토큰 발급 대기도 함께 무효화한다.
      connectingSessionsRef.current.clear();
      loadingMessagesRef.current.forEach(request => { request.cancelled = true; });
      loadingMessagesRef.current.clear();
      if (speechRecognitionRef.current) {
        speechRecognitionRef.current.stop();
      }
      
      // 모든 WebSocket 연결 종료
      sessionStatesRef.current.forEach((state) => {
        if (state.ws) {
          state.ws.close();
        }
        if (state.typingTimeout) {
          clearTimeout(state.typingTimeout);
        }
      });
    };
  }, []);

  // STT 서버 처리 (폴백용 - 현재 미사용)
  const processSTT = async (audioBlob: Blob) => {
    setIsProcessingSTT(true);
    try {
      const formData = new FormData();
      formData.append('audio', audioBlob, 'recording.webm');

      const response = await fetch('/api/aicc/stt', {
        method: 'POST',
        body: formData,
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('STT processing failed');
      }

      const result = await response.json();
      
      if (result.text && result.text.trim()) {
        setInputMessage(result.text);
        
        toast({
          title: "음성 인식 완료",
          description: `"${result.text.substring(0, 30)}${result.text.length > 30 ? '...' : ''}"`,
        });

        if (activeSessionId) {
          const sessionState = sessionStatesRef.current.get(activeSessionId);
          if (sessionState?.ws && sessionState.ws.readyState === WebSocket.OPEN) {
            const message = {
              type: "message",
              content: result.text.trim(),
              senderType: "agent",
              senderId: user?.id,
              senderName: user?.username,
            };
            sessionState.ws.send(JSON.stringify(message));
            setInputMessage("");
          }
        }
      } else {
        toast({
          title: "음성 인식 실패",
          description: "음성을 인식하지 못했습니다. 다시 시도해주세요.",
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error('STT processing error:', error);
      toast({
        title: "음성 처리 오류",
        description: "음성을 텍스트로 변환하는데 실패했습니다.",
        variant: "destructive",
      });
    } finally {
      setIsProcessingSTT(false);
      voiceRecorder.clearRecording();
    }
  };

  // 음성 녹음 토글 (브라우저 STT 사용)
  const toggleVoiceRecording = async () => {
    toggleSpeechRecognition();
  };

  const activeSession = sessions.find((s) => s.id === activeSessionId);

  // 상담 시작 핸들러
  const handleStartSession = async (sessionId: string) => {
    if (startingSessionIdsRef.current.has(sessionId)) return;
    startingSessionIdsRef.current.add(sessionId);
    setStartingSessionIds(new Set(startingSessionIdsRef.current));
    try {
      // 먼저 WebSocket 연결
      await connectToSession(sessionId);
      
      // 기존 메시지 로드
      if (await loadSessionMessages(sessionId) === false) return;
      
      // 활성 세션으로 설정
      setActiveSessionId(sessionId);
      
      // 세션에 상담원 배정
      await apiRequest("PATCH", `/api/aicc/sessions/${sessionId}`, {
        assignedAgent: user?.id,
        status: "active",
      });

      await refetchSessions();

      toast({
        title: "상담 시작",
        description: "상담을 시작했습니다.",
      });
    } catch (error) {
      console.error("Failed to start session:", error);
      toast({
        title: "상담 시작 실패",
        description: "상담을 시작하는데 실패했습니다.",
        variant: "destructive",
      });
    } finally {
      startingSessionIdsRef.current.delete(sessionId);
      setStartingSessionIds(new Set(startingSessionIdsRef.current));
    }
  };

  // 세션 전환 핸들러 (미연결 시 자동 연결)
  const handleSwitchSession = useCallback(async (sessionId: string) => {
    setActiveSessionId(sessionId);
    updateSessionState(sessionId, { unreadCount: 0 });
    const state = sessionStatesRef.current.get(sessionId);
    if (!state || !state.ws || state.ws.readyState !== WebSocket.OPEN) {
      try {
        await connectToSession(sessionId);
        await loadSessionMessages(sessionId);
      } catch {
        // 연결 실패 시에도 활성 세션은 유지
      }
    }
  }, [updateSessionState, connectToSession, loadSessionMessages]);

  // 총 읽지 않은 메시지 수
  const totalUnreadCount = Array.from(sessionStates.values())
    .reduce((sum, state) => sum + state.unreadCount, 0);

  return (
    <div className="min-h-screen aat-data-screen aat-aicc-chat">
      <Navigation />

      <div className="aat-page-container" style={{ maxWidth: 1280, margin: "0 auto", padding: "0 40px 48px", fontFamily: '"Pretendard GOV Variable","Pretendard GOV",-apple-system,BlinkMacSystemFont,system-ui,sans-serif' }}>
        <div className="aat-workspace-intro" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 28 }}>
          <WorkspaceHeading title="채팅 세션 관리" description="상담 대화와 배정 현황을 확인하세요." eyebrow="AI CONTACT CENTER" />
          {totalUnreadCount > 0 && (
            <Badge variant="destructive">
              {totalUnreadCount}개 새 메시지
            </Badge>
          )}
        </div>

        {/* 뒤로 버튼 */}
        <button
          onClick={() => setLocation("/aicc/settings")}
          style={{
            display: "inline-flex", alignItems: "center", gap: 4,
            padding: "6px 12px", backgroundColor: "#fff",
            border: "1px solid #E5E7EB", borderRadius: 6,
            fontSize: 13, color: "#374151", fontFamily: FF,
            cursor: "pointer", marginBottom: 13,
          }}
          onMouseEnter={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#F9FAFB")}
          onMouseLeave={e => ((e.currentTarget as HTMLElement).style.backgroundColor = "#fff")}
        >
          <ChevronLeft size={14} />
          뒤로
        </button>

        <div className="aat-chat-workspace-grid" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)", gap: 24 }}>

          {/* 세션 리스트 */}
          <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12, padding: "24px" }}>
            {/* 카드 헤더 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <MessageSquare style={{ width: 15, height: 15, color: "#16654E" }} />
                <span style={{ fontSize: 15, fontWeight: 700, color: "#111827" }}>채팅 세션</span>
              </div>
              <div style={{ display: "flex", gap: 5 }}>
                <span style={{ fontSize: 12, fontWeight: 500, color: "#374151", background: "#F3F4F6", border: "1px solid #E5E7EB", borderRadius: 4, padding: "2px 8px" }}>
                  {sessions.filter((s) => s.status === "active").length}개 활성
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#fff", background: "#16654E", borderRadius: 4, padding: "2px 8px" }}>
                  {sessionStates.size}개 연결
                </span>
              </div>
            </div>

            {/* 새 세션 시작 버튼 */}
            <button
              onClick={() => {
                const customerName = prompt("고객 이름을 입력하세요:");
                if (customerName) startSessionMutation.mutate(customerName);
              }}
              disabled={startSessionMutation.isPending}
              data-testid="button-start-session"
              style={{ width: "100%", height: 36, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, background: startSessionMutation.isPending ? "#93C5FD" : "#16654E", color: "#fff", border: "none", borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: startSessionMutation.isPending ? "not-allowed" : "pointer", marginBottom: 12, fontFamily: FF }}
              onMouseEnter={e => { if (!startSessionMutation.isPending) (e.currentTarget as HTMLElement).style.background = "#1A56D3"; }}
              onMouseLeave={e => { if (!startSessionMutation.isPending) (e.currentTarget as HTMLElement).style.background = "#16654E"; }}
            >
              <Phone style={{ width: 14, height: 14 }} />
              {startSessionMutation.isPending ? "시작 중..." : "새 세션 시작"}
            </button>

            {/* 세션 목록 */}
            <ScrollArea className="h-[500px]">
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {sessions.filter((s) => s.status === "active").map((session) => {
                  const isWaiting = !session.assignedAgent;
                  const isStarting = startingSessionIds.has(session.id);
                  const sessionState = sessionStates.get(session.id);
                  const hasUnread = (sessionState?.unreadCount || 0) > 0;
                  const isConnected = sessionState?.isConnected || false;
                  const isActive = activeSessionId === session.id;
                  return (
                    <div
                      key={session.id}
                      onClick={() => {
                        if (isStarting) return;
                        if (isWaiting) handleStartSession(session.id);
                        else handleSwitchSession(session.id);
                      }}
                      data-testid={`card-session-${session.id}`}
                      aria-busy={isStarting}
                      aria-disabled={isStarting}
                      style={{ border: isActive ? "2px solid #16654E" : hasUnread ? "1px solid #FCA5A5" : "1px solid #E5E7EB", borderRadius: 8, padding: "14px 16px", background: isActive ? "#EFF6FF" : hasUnread ? "#FEF2F2" : "#fff", cursor: isStarting ? "wait" : "pointer" }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <User style={{ width: 13, height: 13, color: "#6B7280" }} />
                          <span style={{ fontSize: 14, fontWeight: 600, color: "#111827" }}>{session.userName || "고객"}</span>
                          {hasUnread && (
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#fff", background: "#EF4444", borderRadius: 10, padding: "1px 6px" }}>
                              {sessionState!.unreadCount}
                            </span>
                          )}
                        </div>
                        {isWaiting ? (
                          <button
                            onClick={(e) => { e.stopPropagation(); handleStartSession(session.id); }}
                            disabled={isStarting}
                            data-testid={`button-start-session-${session.id}`}
                            style={{ height: 26, padding: "0 10px", background: isStarting ? "#86B993" : "#16A34A", color: "#fff", border: "none", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: isStarting ? "wait" : "pointer", fontFamily: FF }}
                          >
                            {isStarting ? "시작 중..." : "상담시작"}
                          </button>
                        ) : isConnected ? (
                          <span style={{ fontSize: 11, fontWeight: 600, color: "#16A34A", background: "#DCFCE7", borderRadius: 4, padding: "2px 7px", display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <Wifi style={{ width: 10, height: 10 }} />연결됨
                          </span>
                        ) : (
                          <span style={{ fontSize: 11, color: "#6B7280", background: "#F3F4F6", border: "1px solid #E5E7EB", borderRadius: 4, padding: "2px 7px" }}>진행중</span>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <span style={{ fontSize: 12, color: "#9CA3AF" }}>{new Date(session.createdAt).toLocaleString("ko-KR")}</span>
                        {isWaiting && (
                          <span style={{ fontSize: 11, color: "#D97706", background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 4, padding: "2px 7px" }}>대기중</span>
                        )}
                      </div>
                      {sessionState && sessionState.messages.length > 0 && (
                        <p style={{ fontSize: 12, color: "#9CA3AF", marginTop: 6, marginBottom: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                          마지막: {sessionState.messages[sessionState.messages.length - 1]?.content.substring(0, 30)}...
                        </p>
                      )}
                    </div>
                  );
                })}
                {sessions.filter((s) => s.status === "active").length === 0 && (
                  <div style={{ textAlign: "center", padding: "32px 0", color: "#9CA3AF", fontSize: 14 }}>활성 세션이 없습니다</div>
                )}
              </div>
            </ScrollArea>
          </div>

          {/* 채팅 영역 */}
          <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12, padding: "24px", display: "flex", flexDirection: "column" }}>
            {/* 카드 헤더 */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {activeSession && isConnected && (
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#16A34A", background: "#DCFCE7", borderRadius: 4, padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
                    <Wifi style={{ width: 10, height: 10 }} />연결됨
                  </span>
                )}
                {activeSession && !isConnected && (
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#D97706", background: "#FEF3C7", borderRadius: 4, padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
                    진행중
                  </span>
                )}
                <span style={{ fontSize: 15, fontWeight: 700, color: "#111827" }}>
                  {activeSession ? `${activeSession.userName || "고객"}님과의 대화` : "세션을 선택하세요"}
                </span>
              </div>
              {activeSession && (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    onClick={() => convertToPetitionMutation.mutate(activeSession.id)}
                    disabled={convertToPetitionMutation.isPending}
                    data-testid="button-convert-petition"
                    style={{ height: 32, padding: "0 12px", display: "inline-flex", alignItems: "center", gap: 5, background: "#F3F4F6", color: "#374151", border: "1px solid #E5E7EB", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: FF }}
                  >
                    <FileText style={{ width: 13, height: 13 }} />민원 전환
                  </button>
                  <button
                    onClick={() => endSessionMutation.mutate(activeSession.id)}
                    disabled={endSessionMutation.isPending}
                    data-testid="button-end-session"
                    style={{ height: 32, padding: "0 12px", display: "inline-flex", alignItems: "center", gap: 5, background: "#FEF2F2", color: "#DC2626", border: "1px solid #FECACA", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: FF }}
                  >
                    <X style={{ width: 13, height: 13 }} />세션 종료
                  </button>
                </div>
              )}
            </div>

            {activeSession ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 16, flex: 1, minHeight: 0 }}>
                {currentSessionState?.messagesLoadError && (
                  <div role="alert" data-testid="messages-load-error" style={{ padding: 12, border: "1px solid #FCD34D", borderRadius: 8, background: "#FFFBEB", color: "#92400E", fontSize: 13 }}>
                    <p style={{ margin: "0 0 8px" }}>대화 이력을 불러오지 못했습니다. 이전 대화가 모두 표시되지 않을 수 있습니다. 기존에 표시된 대화는 유지됩니다.</p>
                    <button
                      onClick={() => loadSessionMessages(activeSession.id)}
                      disabled={currentSessionState.isLoadingMessages}
                      data-testid="button-retry-messages"
                      style={{ padding: "6px 10px", border: "1px solid #D97706", borderRadius: 6, background: "#fff", color: "#92400E", fontFamily: FF, cursor: currentSessionState.isLoadingMessages ? "not-allowed" : "pointer" }}
                    >
                      {currentSessionState.isLoadingMessages ? "대화 이력 불러오는 중..." : "대화 이력 다시 불러오기"}
                    </button>
                  </div>
                )}
                {/* 메시지 영역 */}
                <ScrollArea style={{ flex: 1, minHeight: 0, border: "1px solid #E5E7EB", borderRadius: 8, padding: 16 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        style={{ display: "flex", justifyContent: msg.senderType === "agent" ? "flex-end" : msg.senderType === "system" ? "center" : "flex-start" }}
                      >
                        {msg.senderType === "system" ? (
                          <div style={{ background: "#E5E7EB", color: "#6B7280", borderRadius: 8, padding: "7px 14px", fontSize: 13 }}>
                            {msg.content}
                          </div>
                        ) : (
                          <div style={{ maxWidth: "70%", borderRadius: 8, padding: "10px 14px", background: msg.senderType === "agent" ? "#16654E" : "#F3F4F6", color: msg.senderType === "agent" ? "#fff" : "#111827" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 4 }}>
                              {msg.senderType === "agent" ? <Bot style={{ width: 12, height: 12 }} /> : <User style={{ width: 12, height: 12 }} />}
                              <span style={{ fontSize: 12, opacity: 0.75 }}>{msg.senderName || (msg.senderType === "agent" ? "상담사" : "고객")}</span>
                            </div>
                            <p style={{ fontSize: 14, whiteSpace: "pre-wrap", margin: 0 }}>{msg.content}</p>
                            <p style={{ fontSize: 11, opacity: 0.5, marginTop: 4, marginBottom: 0 }}>{new Date(msg.createdAt).toLocaleTimeString("ko-KR")}</p>
                          </div>
                        )}
                      </div>
                    ))}
                    {isTyping && (
                      <div style={{ display: "flex", justifyContent: "flex-start" }}>
                        <div style={{ background: "#E5E7EB", borderRadius: 8, padding: "10px 14px" }}>
                          <Loader2 style={{ width: 14, height: 14 }} className="animate-spin" />
                        </div>
                      </div>
                    )}
                    <div ref={messagesEndRef} />
                  </div>
                </ScrollArea>

                {/* 메시지 입력 */}
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      value={interimTranscript || inputMessage}
                      onChange={(e) => setInputMessage(e.target.value)}
                      onKeyPress={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
                      placeholder={isListening ? "말씀해 주세요..." : "메시지를 입력하세요..."}
                      disabled={!isConnected || isListening}
                      data-testid="input-message"
                      style={{ flex: 1, height: 40, padding: "0 14px", border: isListening ? "1px solid #EF4444" : "1px solid #D1D5DB", borderRadius: 8, fontSize: 14, color: "#374151", background: isListening ? "#FEF2F2" : "#fff", fontFamily: FF, outline: "none", boxSizing: "border-box" as const }}
                    />
                    <button
                      onClick={toggleVoiceRecording}
                      disabled={!isConnected}
                      data-testid="button-voice-record"
                      title={isListening ? "음성 인식 중지" : "음성 인식 시작"}
                      style={{ height: 40, width: 40, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", background: isListening ? "#FEF2F2" : "#F3F4F6", color: isListening ? "#DC2626" : "#374151", border: isListening ? "1px solid #FECACA" : "1px solid #E5E7EB", borderRadius: 8, cursor: !isConnected ? "not-allowed" : "pointer", opacity: !isConnected ? 0.5 : 1, flexShrink: 0 }}
                    >
                      {isListening ? <MicOff style={{ width: 15, height: 15 }} className="animate-pulse" /> : <Mic style={{ width: 15, height: 15 }} />}
                    </button>
                    <button
                      onClick={sendMessage}
                      disabled={!isConnected || !inputMessage.trim() || isListening}
                      data-testid="button-send-message"
                      style={{ height: 40, width: 40, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "#16654E", color: "#fff", border: "none", borderRadius: 8, cursor: (!isConnected || !inputMessage.trim() || isListening) ? "not-allowed" : "pointer", opacity: (!isConnected || !inputMessage.trim() || isListening) ? 0.5 : 1, flexShrink: 0 }}
                      onMouseEnter={e => { if (isConnected && inputMessage.trim() && !isListening) (e.currentTarget as HTMLElement).style.background = "#1A56D3"; }}
                      onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = "#16654E"}
                    >
                      <Send style={{ width: 15, height: 15 }} />
                    </button>
                  </div>
                  {isListening && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#DC2626" }}>
                      <Mic style={{ width: 13, height: 13 }} className="animate-pulse" />
                      음성을 인식하고 있습니다... (인식된 내용이 자동 전송됩니다)
                    </div>
                  )}
                  {interimTranscript && (
                    <div style={{ fontSize: 13, color: "#6B7280" }}>인식 중: {interimTranscript}</div>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flex: 1, minHeight: 400 }}>
                <div style={{ textAlign: "center", color: "#9CA3AF" }}>
                  <MessageSquare style={{ width: 48, height: 48, margin: "0 auto 16px", opacity: 0.5 }} />
                  <p style={{ fontSize: 14, margin: "0 0 4px" }}>왼쪽 목록에서 세션을 선택하거나</p>
                  <p style={{ fontSize: 14, margin: 0 }}>새 세션을 시작하세요</p>
                </div>
              </div>
            )}
          </div>

        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
