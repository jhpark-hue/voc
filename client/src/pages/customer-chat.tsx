import { useState, useEffect, useRef, useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { useVoiceRecorder } from "@/hooks/use-voice-recorder";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { MessageSquare, Send, User, Bot, Loader2, Mic, MicOff, Volume2, Hourglass, X } from "lucide-react";
import type { ChatMessage } from "@shared/schema";
import {
  loadPublicAiccSettings,
  PublicAiccSettingsNotice,
  type PublicAiccSettingsStatus,
} from "@/lib/public-aicc-settings";

interface WebSocketMessage {
  type: 'message' | 'typing' | 'session_started' | 'session_waiting' | 'end_session';
  sessionId?: string;
  message?: ChatMessage;
  userId?: string;
}

export default function CustomerChat() {
  const { toast } = useToast();
  const voiceRecorder = useVoiceRecorder();
  const [customerName, setCustomerName] = useState("");
  const [sessionCustomerName, setSessionCustomerName] = useState("");
  const [isNameSubmitted, setIsNameSubmitted] = useState(false);
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const creatingSessionRef = useRef(false);
  const mountedRef = useRef(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputMessage, setInputMessage] = useState("");
  const [isConnected, setIsConnected] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [isProcessingSTT, setIsProcessingSTT] = useState(false);
  const [sttEnabled, setSttEnabled] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false); // 폐쇄망 모드 (서버 기반 Vosk STT 사용)
  const [settingsStatus, setSettingsStatus] = useState<PublicAiccSettingsStatus>("loading");
  const [isWaiting, setIsWaiting] = useState(true);
  const [waitingTime, setWaitingTime] = useState(180); // 3분 = 180초
  const wsRef = useRef<WebSocket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const waitingTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // 자동 스크롤
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // AICC 설정 확인
  useEffect(() => {
    const checkSettings = async () => {
      try {
        const settings = await loadPublicAiccSettings();
        
        const sttSetting = settings.find((s) => s.featureName === "stt");
        const ttsSetting = settings.find((s) => s.featureName === "tts");
        const offlineSetting = settings.find((s) => s.featureName === "offline_mode");
        
        setSttEnabled(sttSetting?.isEnabled === "true");
        setTtsEnabled(ttsSetting?.isEnabled === "true");
        setOfflineMode(offlineSetting?.isEnabled === "true");
        setSettingsStatus("ready");
      } catch (error) {
        console.error("Failed to check AICC settings:", error);
        setSettingsStatus("error");
      }
    };
    
    checkSettings();
  }, []);

  // 고객명 제출 시 세션 생성
  const handleNameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingSessionRef.current) return;

    if (settingsStatus !== "ready") {
      toast({
        title: "상담 서비스 준비 중",
        description: settingsStatus === "error"
          ? "상담 서비스 설정을 불러오지 못했습니다. 잠시 후 새로고침해주세요."
          : "상담 서비스 설정을 확인하고 있습니다. 잠시만 기다려주세요.",
        variant: settingsStatus === "error" ? "destructive" : "default",
      });
      return;
    }
    
    if (!customerName.trim()) {
      toast({
        title: "고객명 입력 필요",
        description: "고객명을 입력해주세요.",
        variant: "destructive",
      });
      return;
    }

    // Lock synchronously: another submit can arrive before React renders disabled.
    creatingSessionRef.current = true;
    setIsCreatingSession(true);
    const submittedName = customerName.trim();
    try {
      const response = await apiRequest("POST", "/api/aicc/sessions", {
        userName: submittedName,
      });
      // Keep body reading inside try/finally: even HTTP 201 can lose its body in transit.
      // Do not enter a room until the entire response has been read successfully.
      const session = await response.json();
      if (!mountedRef.current) return;
      if (typeof session?.id !== "string" || session.id.trim().length === 0) {
        throw new Error("Invalid session ID in creation response");
      }
      // Bind the room to the saved identity, not the editable draft.
      setSessionCustomerName(submittedName);
      setSessionId(session.id);
      setIsNameSubmitted(true);
      
      // 대기 타이머 리셋
      setWaitingTime(180);
      
      // 초기 안내 메시지 추가
      setMessages([{
        id: `welcome-${Date.now()}`,
        sessionId: session.id,
        senderType: 'system',
        senderId: 'system',
        senderName: '시스템',
        messageType: 'text',
        content: '상담사를 연결합니다. 잠시만 기다려주세요...',
        voiceData: null,
        aiMetadata: null,
        isRead: 'true',
        createdAt: new Date(),
      } as ChatMessage]);
      
      console.log("[Customer Chat] Session created:", session.id);
    } catch (error) {
      if (!mountedRef.current) return;
      console.error("[Customer Chat] Failed to create session:", error);
      toast({
        title: "세션 생성 실패",
        description: "고객명을 확인한 뒤 ‘상담 시작’ 버튼을 눌러 다시 시도해주세요.",
        variant: "destructive",
      });
    } finally {
      creatingSessionRef.current = false;
      if (mountedRef.current) setIsCreatingSession(false);
    }
  };

  // 대기 타이머
  useEffect(() => {
    if (!isWaiting) return;

    waitingTimerRef.current = setInterval(() => {
      setWaitingTime((prev) => {
        if (prev <= 1) {
          clearInterval(waitingTimerRef.current!);
          toast({
            title: "시간 초과",
            description: "상담사 연결이 지연되고 있습니다. 잠시 후 다시 시도해주세요.",
            variant: "destructive",
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (waitingTimerRef.current) {
        clearInterval(waitingTimerRef.current);
      }
    };
  }, [isWaiting, toast]);

  // WebSocket 연결
  useEffect(() => {
    if (!sessionId) return;

    let reconnectTimeout: NodeJS.Timeout;
    let isManualClose = false;

    const connectWebSocket = async () => {
      try {
        const response = await apiRequest("POST", "/api/aicc/ws-token", {});
        const data = await response.json();

        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const host = window.location.host;
        const wsUrl = `${protocol}//${host}/ws/chat?token=${data.token}`;

        console.log("[Customer Chat] Connecting to:", wsUrl);
        const ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          console.log("[Customer Chat] WebSocket Connected");
          setIsConnected(true);
          
          // 세션에 자동 join
          ws.send(JSON.stringify({
            type: 'join',
            sessionId: sessionId,
            senderId: `customer-${sessionId}`,
            senderName: sessionCustomerName,
          }));
        };

        ws.onmessage = (event) => {
          try {
            const data: WebSocketMessage = JSON.parse(event.data);

            if (data.type === "session_started") {
              // 상담 시작
              setIsWaiting(false);
              if (waitingTimerRef.current) {
                clearInterval(waitingTimerRef.current);
              }
              toast({
                title: "상담 시작",
                description: "상담사가 연결되었습니다.",
              });
              setMessages((prev) => [...prev, {
                id: `started-${Date.now()}`,
                sessionId: sessionId!,
                senderType: 'system',
                senderId: 'system',
                senderName: '시스템',
                messageType: 'text',
                content: '상담사가 연결되었습니다. 무엇을 도와드릴까요?',
                voiceData: null,
                aiMetadata: null,
                isRead: 'true',
                createdAt: new Date(),
              } as ChatMessage]);
            } else if (data.type === "message" && data.message) {
              setMessages((prev) => {
                if (prev.some((m) => m.id === data.message!.id)) {
                  return prev;
                }
                return [...prev, data.message!];
              });

              setIsTyping(false);

              // TTS 재생 (상담원 메시지만)
              if (ttsEnabled && data.message.senderType === "agent") {
                playTTS(data.message.content);
              }
            } else if (data.type === "typing") {
              setIsTyping(true);
              if (typingTimeoutRef.current) {
                clearTimeout(typingTimeoutRef.current);
              }
              typingTimeoutRef.current = setTimeout(() => {
                setIsTyping(false);
              }, 3000);
            } else if (data.type === "end_session") {
              toast({
                title: "상담 종료",
                description: "상담이 종료되었습니다. 감사합니다.",
              });
              isManualClose = true;
              ws.close();
              setMessages((prev) => [...prev, {
                id: `ended-${Date.now()}`,
                sessionId: sessionId!,
                senderType: 'system',
                senderId: 'system',
                senderName: '시스템',
                messageType: 'text',
                content: '상담이 종료되었습니다. 이용해 주셔서 감사합니다.',
                voiceData: null,
                aiMetadata: null,
                isRead: 'true',
                createdAt: new Date(),
              } as ChatMessage]);
            }
          } catch (error) {
            console.error("[Customer Chat] Error parsing message:", error);
          }
        };

        ws.onerror = (error) => {
          console.error("[Customer Chat] WebSocket Error:", error);
          setIsConnected(false);
        };

        ws.onclose = () => {
          console.log("[Customer Chat] WebSocket Disconnected");
          setIsConnected(false);
          
          // 자동 재연결 (수동 종료가 아닌 경우)
          if (!isManualClose) {
            console.log("[Customer Chat] Reconnecting in 3 seconds...");
            reconnectTimeout = setTimeout(connectWebSocket, 3000);
          }
        };

        wsRef.current = ws;
      } catch (error) {
        console.error("[Customer Chat] Failed to connect:", error);
        setIsConnected(false);
        
        // 재연결 시도
        if (!isManualClose) {
          reconnectTimeout = setTimeout(connectWebSocket, 3000);
        }
      }
    };

    connectWebSocket();

    return () => {
      isManualClose = true;
      if (wsRef.current) {
        wsRef.current.close();
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
      }
    };
  }, [sessionId, sessionCustomerName, toast, ttsEnabled]);

  // TTS 사용량 통계 증가
  const incrementTtsUsage = async () => {
    try {
      if (!sessionId) return;
      await fetch("/api/aicc/statistics/increment-tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
    } catch (error) {
      console.error("Failed to increment TTS usage:", error);
    }
  };

  // TTS 재생 (서버 우선, 브라우저 폴백)
  const playTTS = async (text: string) => {
    try {
      // 서버 TTS 시도
      const response = await fetch("/api/aicc/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });

      if (!response.ok) throw new Error("Server TTS failed");

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      
      audio.onended = () => {
        URL.revokeObjectURL(url);
      };
      
      await audio.play();
      
      // 통계 증가
      incrementTtsUsage();
    } catch (error) {
      console.error("Server TTS failed, trying browser TTS:", error);
      
      // 브라우저 TTS 폴백
      if ('speechSynthesis' in window) {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'ko-KR';
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        
        // 한국어 음성 찾기
        const voices = speechSynthesis.getVoices();
        const koreanVoice = voices.find(v => v.lang.startsWith('ko'));
        if (koreanVoice) {
          utterance.voice = koreanVoice;
        }
        
        speechSynthesis.speak(utterance);
        
        // 통계 증가
        incrementTtsUsage();
      }
    }
  };

  // 메시지 전송
  const sendMessage = () => {
    if (!inputMessage.trim() || !wsRef.current || !isConnected) return;

    const message = {
      type: "message",
      sessionId,
      content: inputMessage.trim(),
      senderType: "customer",
    };

    wsRef.current.send(JSON.stringify(message));
    setInputMessage("");
  };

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
        
        // STT 사용량 통계 증가
        fetch("/api/aicc/statistics/increment-stt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId }),
        })
          .catch(err => console.error("Failed to increment STT usage:", err));
      }
    };

    recognition.onerror = (event: any) => {
      console.error('Speech recognition error:', event.error);
      let errorMessage = "음성 인식 중 오류가 발생했습니다.";
      
      if (event.error === 'no-speech') {
        errorMessage = "음성이 감지되지 않았습니다. 다시 시도해주세요.";
      } else if (event.error === 'audio-capture') {
        errorMessage = "마이크에 접근할 수 없습니다.";
      } else if (event.error === 'not-allowed') {
        errorMessage = "마이크 사용이 거부되었습니다.";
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
  }, [toast, sessionId]);

  // 폐쇄망 모드 음성 인식 (Vosk 서버 기반)
  const handleOfflineVoiceRecording = useCallback(async () => {
    if (voiceRecorder.isRecording) {
      // 녹음 중지 및 서버로 전송
      setIsProcessingSTT(true);
      voiceRecorder.stopRecording();
      
      // audioBlob이 준비될 때까지 대기
      setTimeout(async () => {
        try {
          const audioBlob = voiceRecorder.audioBlob;
          if (!audioBlob) {
            throw new Error("녹음 데이터가 없습니다.");
          }
          
          const formData = new FormData();
          formData.append("audio", audioBlob, "recording.webm");
          
          const response = await fetch("/api/aicc/stt", {
            method: "POST",
            body: formData,
          });
          
          if (!response.ok) throw new Error("STT 처리 실패");
          
          const { text } = await response.json();
          
          if (text && text.trim()) {
            setInputMessage(text.trim());
            toast({
              title: "음성 인식 완료",
              description: `"${text.substring(0, 30)}${text.length > 30 ? '...' : ''}"`,
            });
            
            // STT 사용량 통계 증가
            fetch("/api/aicc/statistics/increment-stt", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sessionId }),
            })
              .catch(err => console.error("Failed to increment STT usage:", err));
          } else {
            toast({
              title: "음성 인식 실패",
              description: "음성을 인식하지 못했습니다. 다시 시도해주세요.",
              variant: "destructive",
            });
          }
        } catch (error: any) {
          console.error("Offline STT failed:", error);
          toast({
            title: "음성 인식 실패",
            description: error.message || "음성을 텍스트로 변환하는데 실패했습니다.",
            variant: "destructive",
          });
        } finally {
          setIsProcessingSTT(false);
          voiceRecorder.clearRecording();
        }
      }, 500); // audioBlob이 준비될 시간 확보
    } else {
      // 녹음 시작
      try {
        await voiceRecorder.startRecording();
        setIsListening(true);
      } catch (error: any) {
        toast({
          title: "녹음 실패",
          description: error.message || "마이크 접근 권한을 확인해주세요.",
          variant: "destructive",
        });
      }
    }
  }, [voiceRecorder, toast, sessionId]);

  // 폐쇄망 모드 녹음 상태 동기화
  useEffect(() => {
    if (!voiceRecorder.isRecording && isListening && offlineMode) {
      setIsListening(false);
    }
  }, [voiceRecorder.isRecording, isListening, offlineMode]);

  // 음성 인식 토글 (온라인/오프라인 모드 분기)
  const handleVoiceRecording = useCallback(() => {
    if (offlineMode) {
      // 폐쇄망 모드: 서버 기반 Vosk STT 사용
      handleOfflineVoiceRecording();
      return;
    }
    
    // 온라인 모드: 브라우저 Web Speech API 사용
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
  }, [isListening, initSpeechRecognition, offlineMode, handleOfflineVoiceRecording]);

  // 컴포넌트 언마운트 시 정리
  useEffect(() => {
    return () => {
      if (speechRecognitionRef.current) {
        speechRecognitionRef.current.stop();
      }
      if (voiceRecorder.isRecording) {
        voiceRecorder.stopRecording();
      }
    };
  }, []);

  // 서비스 종료
  const endSession = async () => {
    if (!wsRef.current || !sessionId) return;

    try {
      wsRef.current.send(JSON.stringify({
        type: "end_session",
        sessionId,
      }));
      
      toast({
        title: "서비스 종료",
        description: "상담이 종료되었습니다.",
      });
      
      if (wsRef.current) {
        wsRef.current.close();
      }
    } catch (error) {
      console.error("Failed to end session:", error);
    }
  };

  // 대기 시간 포맷팅 (MM:SS)
  const formatWaitingTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center p-4">
      <Card className="w-full max-w-2xl shadow-2xl">
        <CardHeader className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-6 w-6" />
            <div className="flex-1">
              <CardTitle data-testid="text-title">고객 상담</CardTitle>
              <CardDescription className="text-blue-100">
                AI 기반 실시간 채팅 상담
              </CardDescription>
            </div>
            {!isWaiting && isNameSubmitted && (
              <Button
                data-testid="button-end-session"
                onClick={endSession}
                variant="destructive"
                size="sm"
                className="bg-red-500 hover:bg-red-600"
              >
                <X className="h-4 w-4 mr-1" />
                서비스 종료
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {/* 고객명 입력 화면 */}
          {!isNameSubmitted && (
            <div className="p-8" data-testid="div-name-input-screen">
              <div className="text-center mb-6">
                <h3 className="text-xl font-semibold mb-2" data-testid="text-name-title">
                  상담 시작하기
                </h3>
                <p className="text-muted-foreground" data-testid="text-name-desc">
                  고객명을 입력하시면 상담이 시작됩니다.
                </p>
              </div>
              <form onSubmit={handleNameSubmit} className="space-y-4">
                {settingsStatus !== "ready" && (
                  <PublicAiccSettingsNotice status={settingsStatus} />
                )}
                <div>
                  <Input
                    data-testid="input-customer-name"
                    type="text"
                    placeholder="고객명을 입력하세요"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="text-center text-lg"
                    autoFocus
                  />
                </div>
                <Button
                  data-testid="button-start-chat"
                  type="submit"
                  className="w-full"
                  size="lg"
                  disabled={settingsStatus !== "ready" || isCreatingSession}
                >
                  {settingsStatus === "loading" ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      설정 확인 중
                    </>
                  ) : "상담 시작"}
                </Button>
              </form>
            </div>
          )}
          {/* 대기 중 화면 */}
          {isWaiting && isNameSubmitted && (
            <div className="p-8 text-center" data-testid="div-waiting-screen">
              <div className="mb-6 flex justify-center">
                <Hourglass className="h-16 w-16 text-blue-500 animate-bounce" />
              </div>
              <h3 className="text-xl font-semibold mb-2" data-testid="text-waiting-title">
                상담사를 연결합니다
              </h3>
              <p className="text-muted-foreground mb-4" data-testid="text-waiting-desc">
                잠시만 기다려주세요...
              </p>
              <div className="text-3xl font-bold text-blue-600 dark:text-blue-400" data-testid="text-timer">
                {formatWaitingTime(waitingTime)}
              </div>
              <p className="text-sm text-muted-foreground mt-2">
                최대 대기 시간
              </p>
            </div>
          )}

          {/* 채팅 화면 */}
          {!isWaiting && isNameSubmitted && (
            <>
              {/* 메시지 영역 */}
              <ScrollArea className="h-[500px] p-4">
                <div className="space-y-4">
                  {messages.map((message) => (
                    <div
                      key={message.id}
                      className={`flex gap-2 ${
                        message.senderType === "customer" ? "justify-end" : "justify-start"
                      }`}
                      data-testid={`message-${message.id}`}
                    >
                      {message.senderType !== "customer" && (
                        <div className="flex-shrink-0">
                          {message.senderType === "agent" ? (
                            <div className="w-8 h-8 rounded-full bg-blue-500 flex items-center justify-center">
                              <User className="h-4 w-4 text-white" />
                            </div>
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-gray-400 flex items-center justify-center">
                              <Bot className="h-4 w-4 text-white" />
                            </div>
                          )}
                        </div>
                      )}
                      <div
                        className={`max-w-[70%] rounded-lg px-4 py-2 ${
                          message.senderType === "customer"
                            ? "bg-blue-600 text-white"
                            : message.senderType === "system"
                            ? "bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 text-center w-full"
                            : "bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{message.content}</p>
                        <p className="text-xs mt-1 opacity-70">
                          {new Date(message.createdAt).toLocaleTimeString("ko-KR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      {message.senderType === "customer" && (
                        <div className="flex-shrink-0">
                          <div className="w-8 h-8 rounded-full bg-green-500 flex items-center justify-center">
                            <User className="h-4 w-4 text-white" />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  
                  {isTyping && (
                    <div className="flex gap-2 justify-start" data-testid="div-typing-indicator">
                      <div className="w-8 h-8 rounded-full bg-blue-500 flex items-center justify-center">
                        <User className="h-4 w-4 text-white" />
                      </div>
                      <div className="bg-gray-100 dark:bg-gray-800 rounded-lg px-4 py-2">
                        <div className="flex gap-1">
                          <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }}></div>
                          <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }}></div>
                          <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }}></div>
                        </div>
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              </ScrollArea>

              {/* 입력 영역 */}
              <div className="border-t p-4">
                {!isConnected && (
                  <div className="mb-2 p-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded text-sm text-yellow-800 dark:text-yellow-200 text-center">
                    <Loader2 className="h-3 w-3 animate-spin inline mr-2" />
                    상담 서비스에 연결 중입니다...
                  </div>
                )}
                <div className="flex gap-2">
                  <Input
                    data-testid="input-message"
                    placeholder={isListening ? "말씀해 주세요..." : (isConnected ? "메시지를 입력하세요..." : "연결 중...")}
                    value={interimTranscript || inputMessage}
                    onChange={(e) => setInputMessage(e.target.value)}
                    onKeyPress={(e) => e.key === "Enter" && !e.shiftKey && sendMessage()}
                    disabled={!isConnected || isListening}
                    className={isListening ? "border-red-500 bg-red-50 dark:bg-red-900/20" : ""}
                  />
                  
                  <Button
                    data-testid="button-voice-record"
                    onClick={handleVoiceRecording}
                    disabled={!isConnected}
                    variant={isListening ? "destructive" : "outline"}
                    size="icon"
                    title={isListening ? "음성 인식 중지" : "음성으로 입력"}
                  >
                    {isListening ? (
                      <MicOff className="h-4 w-4 animate-pulse" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
                  </Button>

                  <Button
                    data-testid="button-send"
                    onClick={sendMessage}
                    disabled={!isConnected || !inputMessage.trim() || isListening}
                    size="icon"
                    title={!isConnected ? "연결 대기 중..." : "전송"}
                  >
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
                
                {/* 음성 인식 상태 */}
                {isListening && (
                  <div className="text-sm text-red-600 dark:text-red-400 mt-2 text-center flex items-center justify-center" data-testid="text-voice-info">
                    <Loader2 className="h-3 w-3 animate-spin mr-1" />
                    🎤 음성을 인식하는 중...
                  </div>
                )}
                
                {/* 중간 결과 표시 */}
                {interimTranscript && (
                  <div className="text-sm text-gray-500 dark:text-gray-400 mt-1 text-center italic">
                    인식 중: "{interimTranscript}"
                  </div>
                )}
                
                {/* TTS 안내 */}
                {ttsEnabled && isConnected && !isListening && (
                  <p className="text-xs text-muted-foreground mt-2 text-center">
                    🔊 상담원 메시지는 음성으로도 전달됩니다
                  </p>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
