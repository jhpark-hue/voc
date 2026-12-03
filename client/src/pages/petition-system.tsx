import { useState, useEffect, useMemo } from "react";
import StatusBadge from "@/components/StatusBadge";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { 
  Building2, 
  FileText, 
  Bot, 
  Save, 
  Copy, 
  RotateCcw, 
  Trash2, 
  Clock, 
  Lightbulb,
  User,
  LogOut,
  Send,
  RefreshCw,
  BarChart3,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  Info,
  Hash,
  BookOpen,
  List,
  XCircle,
  ArrowLeft,
  Zap
} from "lucide-react";
import "@/components/data-screens.css";
import { StreamingResponseViewer } from "@/components/streaming-response-viewer";
import { Link } from "wouter";
import type { Petition, Response } from "@shared/schema";
import Navigation from "@/components/Navigation";
import SiteFooter from "@/components/SiteFooter";
import WorkspaceHeading from "@/components/WorkspaceHeading";
import { SatisfactionRating } from "@/components/satisfaction-rating";
import { ApprovalLineDisplay } from "@/components/ApprovalLineDisplay";
import { RESPONSE_TONES, RESPONSE_LENGTHS, PETITION_DEPARTMENTS, PETITION_CATEGORIES } from "@shared/constants";
import { useAuth } from "@/contexts/AuthContext";

export default function PetitionSystem() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const isApprover = user?.role === "approver";
  const [, setLocation] = useLocation();
  
  const [petitionContent, setPetitionContent] = useState("");
  const [petitionTitle, setPetitionTitle] = useState("");
  const [petitionName, setPetitionName] = useState("");
  const [petitionContact, setPetitionContact] = useState("");
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);
  const [selectedDepartment, setSelectedDepartment] = useState("auto"); // AI 자동 분류 활성화
  const [selectedCategory, setSelectedCategory] = useState("facility-safety");
  const [currentPetition, setCurrentPetition] = useState<Petition | null>(null);
  const [responseTone, setResponseTone] = useState("formal");
  const [responseLength, setResponseLength] = useState("medium");
  const [currentPage, setCurrentPage] = useState(1);
  const [processingDays, setProcessingDays] = useState<number>(7); // 처리 일수 (기본값 7일)
  const [selectedCollaborativeDepartments, setSelectedCollaborativeDepartments] = useState<string[]>([]);
  const [editedResponse, setEditedResponse] = useState<string>("");
  const [selectedPetitionType, setSelectedPetitionType] = useState<string>(""); // 민원유형
  const [selectedCategoryMain, setSelectedCategoryMain] = useState<string>(""); // 대분류
  const [selectedCategorySub, setSelectedCategorySub] = useState<string>(""); // 중분류
  const [selectedCategoryDetail, setSelectedCategoryDetail] = useState<string>(""); // 소분류
  const [useStreamingMode, setUseStreamingMode] = useState<boolean>(true); // 실시간 시각화 모드
  const [regenerateKey, setRegenerateKey] = useState<number>(0); // 재생성 트리거 키
  const [selectedSimilarCase, setSelectedSimilarCase] = useState<{
    petitionNumber: string;
    title: string;
    department: string;
    similarity: number;
    excerpt: string;
    responseContent?: string;
  } | null>(null); // 선택된 유사 사례
  const { toast } = useToast();
  
  // Get petition ID from URL
  const urlParams = new URLSearchParams(window.location.search);
  const petitionId = urlParams.get('id');

  // Fetch petition by ID if provided
  const { data: loadedPetition } = useQuery<Petition>({
    queryKey: ["/api/petitions", petitionId],
    enabled: !!petitionId,
  });

  // Set currentPetition and fill form when loaded from ID
  useEffect(() => {
    if (loadedPetition) {
      setCurrentPetition(loadedPetition);
      setPetitionContent(loadedPetition.content);
      setPetitionTitle(loadedPetition.title);
      setPetitionName(loadedPetition.name);
      setPetitionContact(loadedPetition.contact);
      setSelectedDepartment(loadedPetition.department);
      setSelectedCollaborativeDepartments(loadedPetition.collaborativeDepartments || []);
      setSelectedPetitionType(loadedPetition.category || "");
      setSelectedCategoryMain(loadedPetition.categoryMain || "");
      setSelectedCategorySub(loadedPetition.categorySub || "");
      setSelectedCategoryDetail(loadedPetition.categoryDetail || "");
      
      toast({
        title: "민원 데이터 로드됨",
        description: `민원번호 ${loadedPetition.petitionNumber}의 데이터가 로드되었습니다.`,
      });
    }
  }, [loadedPetition, toast]);

  // Parse URL parameters to prefill form (only if no petition ID)
  useEffect(() => {
    // Skip if petition is loaded from ID
    if (petitionId) return;
    
    const urlParams = new URLSearchParams(window.location.search);
    const name = urlParams.get('name');
    const contact = urlParams.get('contact');
    const content = urlParams.get('content');
    const title = urlParams.get('title');
    const category = urlParams.get('category');
    const type = urlParams.get('type');
    const department = urlParams.get('department');

    if (name) {
      const decodedName = decodeURIComponent(name);
      setPetitionName(decodedName);
    }
    if (contact) {
      const decodedContact = decodeURIComponent(contact);
      setPetitionContact(decodedContact);
    }
    if (content) {
      const decodedContent = decodeURIComponent(content);
      setPetitionContent(decodedContent);
    }
    if (title) {
      const decodedTitle = decodeURIComponent(title);
      setPetitionTitle(decodedTitle);
    }
    if (department) {
      const decodedDepartment = decodeURIComponent(department);
      setSelectedDepartment(decodedDepartment);
    }
    
    // Map category or type to internal category format (AI-PMP VOC categories)
    if (category) {
      setSelectedCategory(category);
    } else if (type) {
      const typeMapping: Record<string, string> = {
        '환불': 'refund',
        '지연관련': 'delay',
        '배차간격/증차': 'schedule',
        '열차운행계획': 'train-plan',
        '수수료': 'fee',
        '정기/회수승차권': 'pass',
        '회원제도': 'membership',
        '결제': 'payment',
        '할인': 'discount',
        '예약대기': 'reservation-wait',
        '공공할인': 'public-discount',
      };
      const mappedCategory = typeMapping[decodeURIComponent(type)] || 'other';
      setSelectedCategory(mappedCategory);
    }

    // Show toast when petition data is loaded from URL
    if (content || title) {
      toast({
        title: "민원 데이터 로드됨",
        description: "선택한 민원의 데이터가 폼에 자동으로 입력되었습니다.",
      });
    }
  }, [toast, petitionId]);
  
  // Pagination constants
  const ITEMS_PER_PAGE = 5;
  
  // Auto-generate title mutation
  const generateTitleMutation = useMutation({
    mutationFn: async (content: string) => {
      const res = await apiRequest("POST", "/api/generate-title", { content });
      return res.json();
    },
    onSuccess: (data) => {
      setPetitionTitle(data.title);
      setIsGeneratingTitle(false);
    },
    onError: () => {
      setIsGeneratingTitle(false);
      // Silently fail - don't show error for auto-generation
    },
  });

  // Debounced title generation
  const generateTitleFromContent = useMemo(
    () => {
      let timeoutId: NodeJS.Timeout;
      return (content: string) => {
        clearTimeout(timeoutId);
        // Check if content has at least 10 characters and forms a complete sentence
        const hasSentence = content.length >= 10 && (
          content.includes('.') || 
          content.includes('?') || 
          content.includes('!') || 
          content.endsWith('다') || 
          content.endsWith('요') || 
          content.endsWith('니다') ||
          content.endsWith('습니다') ||
          content.endsWith('겠습니다') ||
          content.endsWith('입니다') ||
          content.includes('드립니다') ||
          /[가-힣]{2,}\s*[가-힣]{2,}/.test(content) // Basic Korean phrase detection
        );
        
        if (hasSentence && !petitionTitle.trim()) { // Only generate if no manual title and has complete sentence
          timeoutId = setTimeout(() => {
            setIsGeneratingTitle(true);
            generateTitleMutation.mutate(content);
          }, 1500); // Wait 1.5 seconds after user stops typing
        }
      };
    },
    [petitionTitle, generateTitleMutation]
  );

  // 부서와 카테고리는 shared/constants.ts에서 관리
  const departments = [
    { value: "auto", label: "🤖 AI 자동 분류 (권장)" },
    ...PETITION_DEPARTMENTS
  ];
  const categories = PETITION_CATEGORIES;

  // Fetch recent petitions
  const { data: petitions = [], isLoading: petitionsLoading } = useQuery<Petition[]>({
    queryKey: ["/api/petitions"],
  });

  // Fetch petition category hierarchy (Task 3)
  const { data: categoryHierarchy } = useQuery<{
    type: string;
    main: Record<string, string[]>;
    sub: Record<string, string[]>;
    detail: Record<string, string[]>;
  }>({
    queryKey: ["/api/petition-categories/hierarchy"],
  });

  // Get available categories based on selections (Task 3)
  const availablePetitionTypes = categoryHierarchy?.main ? Object.keys(categoryHierarchy.main) : [];
  const availableMainCategories = selectedPetitionType && categoryHierarchy?.main?.[selectedPetitionType] 
    ? categoryHierarchy.main[selectedPetitionType] 
    : [];
  const availableSubCategories = selectedCategoryMain && categoryHierarchy?.sub?.[selectedCategoryMain] 
    ? categoryHierarchy.sub[selectedCategoryMain] 
    : [];
  const availableDetailCategories = selectedCategorySub && categoryHierarchy?.detail?.[selectedCategorySub] 
    ? categoryHierarchy.detail[selectedCategorySub] 
    : [];

  // Fetch response for current petition
  const { data: response, isLoading: responseLoading } = useQuery<Response>({
    queryKey: ["/api/petitions", currentPetition?.id, "response"],
    enabled: !!currentPetition?.id,
  });

  // Update editedResponse when response changes
  useEffect(() => {
    if (response?.content) {
      setEditedResponse(response.content);
    } else {
      setEditedResponse("");
    }
  }, [response]);

  // Create petition mutation
  const createPetitionMutation = useMutation({
    mutationFn: async (data: { name: string; contact: string; title?: string; content: string; department: string; category: string; status: string }) => {
      const res = await apiRequest("POST", "/api/petitions", data);
      return res.json();
    },
    onSuccess: (petition) => {
      setCurrentPetition(petition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      // Keep form content - don't clear after submission
      // setPetitionContent("");
      // setPetitionTitle("");
      toast({
        title: "문의 접수 완료",
        description: `문의번호: ${petition.petitionNumber} - 내용이 유지되어 계속 작업하실 수 있습니다.`,
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "문의 접수에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // Generate response mutation
  const generateResponseMutation = useMutation({
    mutationFn: async (data: { petitionId: string; tone: string; length: string }) => {
      const res = await apiRequest("POST", `/api/petitions/${data.petitionId}/generate-response`, {
        tone: data.tone,
        length: data.length,
      });
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", currentPetition?.id, "response"] });
      
      if (data.warnings && data.warnings.length > 0) {
        toast({
          title: "답변 생성 완료 (일부 경고)",
          description: data.warnings[0],
          variant: "default",
        });
      } else {
        toast({
          title: "답변 생성 완료",
          description: "AI가 답변을 성공적으로 생성했습니다.",
        });
      }
    },
    onError: () => {
      toast({
        title: "오류",
        description: "답변 생성에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // Update response mutation
  const updateResponseMutation = useMutation({
    mutationFn: async (data: { responseId: string; content: string }) => {
      const res = await apiRequest("PATCH", `/api/responses/${data.responseId}`, {
        content: data.content,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", currentPetition?.id, "response"] });
      toast({
        title: "저장 완료",
        description: "답변이 저장되었습니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "답변 저장에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // Update petition departments and categories mutation
  const updatePetitionDepartmentsMutation = useMutation({
    mutationFn: async (data: { 
      petitionId: string; 
      department: string; 
      collaborativeDepartments: string[];
      category?: string;
      categoryMain?: string;
      categorySub?: string;
      categoryDetail?: string;
    }) => {
      const res = await apiRequest("PATCH", `/api/petitions/${data.petitionId}`, {
        department: data.department,
        collaborativeDepartments: data.collaborativeDepartments,
        category: data.category,
        categoryMain: data.categoryMain,
        categorySub: data.categorySub,
        categoryDetail: data.categoryDetail,
      });
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(updatedPetition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", updatedPetition.id] });
      toast({
        title: "분류 정보 저장 완료",
        description: "부서 및 분류 정보가 업데이트되었습니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "분류 정보 저장에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // Complete response mutation (mark petition as 완료)
  const completeResponseMutation = useMutation({
    mutationFn: async (petitionId: string) => {
      const res = await apiRequest("PATCH", `/api/petitions/${petitionId}`, {
        status: "완료",
      });
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(updatedPetition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", updatedPetition.id] });
      toast({
        title: "답변 완료",
        description: "민원 처리가 완료되었습니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "답변 완료 처리에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // Complete petition registration mutation
  const completePetitionRegistrationMutation = useMutation({
    mutationFn: async (petitionId: string) => {
      const res = await apiRequest("PATCH", `/api/petitions/${petitionId}`, {
        status: "접수",
      });
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(updatedPetition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", updatedPetition.id] });
      toast({
        title: "접수 완료",
        description: "민원이 접수 처리되었습니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "접수 처리에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // 결재 요청 mutation
  const requestApprovalMutation = useMutation({
    mutationFn: async (petitionId: string) => {
      const res = await apiRequest("PATCH", `/api/petitions/${petitionId}`, {
        approvalStatus: "step1", // 1차 결재자에게 결재 요청
        status: "처리중", // 상태를 처리중으로 변경
      });
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(updatedPetition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", updatedPetition.id] });
      toast({
        title: "결재 요청 완료",
        description: "1차 결재자에게 결재 요청이 전송되었습니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "결재 요청에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // 결재 승인 mutation (결재자용) - 간단 API 사용
  const approveApprovalMutation = useMutation({
    mutationFn: async (petitionId: string) => {
      const res = await apiRequest("POST", `/api/petitions/${petitionId}/approve-simple`);
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(updatedPetition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", updatedPetition.id] });
      toast({
        title: "결재 승인 완료",
        description: updatedPetition.approvalStatus === "completed" 
          ? "최종 결재가 완료되었습니다." 
          : "다음 결재자에게 전달되었습니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "결재 승인에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // 결재 반려 mutation (결재자용) - 간단 API 사용
  const rejectApprovalMutation = useMutation({
    mutationFn: async (petitionId: string) => {
      const res = await apiRequest("POST", `/api/petitions/${petitionId}/reject-approval-simple`);
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(updatedPetition);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/petitions", updatedPetition.id] });
      toast({
        title: "결재 반려",
        description: "결재가 반려되었습니다. 담당자에게 반환됩니다.",
      });
    },
    onError: () => {
      toast({
        title: "오류",
        description: "결재 반려에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  // 민원 재배정 요청 mutation (부서 담당자 → 관리자 반환)
  const rejectPetitionMutation = useMutation({
    mutationFn: async (petitionId: string) => {
      const res = await apiRequest("PATCH", `/api/petitions/${petitionId}`, {
        status: "재배정",
        department: "", // 부서 배정 해제 (관리자가 재배정)
      });
      return res.json();
    },
    onSuccess: (updatedPetition) => {
      setCurrentPetition(null);
      queryClient.invalidateQueries({ queryKey: ["/api/petitions"] });
      toast({
        title: "재배정 요청 완료",
        description: "민원이 관리자에게 반환되었습니다. 관리자가 재배정합니다.",
      });
      setLocation("/"); // 민원 리스트로 이동
    },
    onError: () => {
      toast({
        title: "오류",
        description: "민원 반려 처리에 실패했습니다.",
        variant: "destructive",
      });
    },
  });

  const handleSubmitPetition = () => {
    if (!petitionName.trim() || !petitionContact.trim() || !petitionContent.trim() || !selectedCategory) {
      toast({
        title: "입력 오류",
        description: "이름, 연락처, 문의 내용과 분류를 모두 입력해주세요.",
        variant: "destructive",
      });
      return;
    }

    createPetitionMutation.mutate({
      name: petitionName,
      contact: petitionContact,
      title: petitionTitle || undefined,
      content: petitionContent,
      department: selectedDepartment === "auto" ? "" : selectedDepartment,
      category: selectedCategory,
      status: "", // 자동 접수 비활성화 - 사용자가 확인 후 접수 완료 버튼 클릭 필요
    });
  };

  const handleContentChange = (content: string) => {
    setPetitionContent(content);
    generateTitleFromContent(content);
  };

  const handleManualTitleGenerate = () => {
    if (petitionContent.trim()) {
      setIsGeneratingTitle(true);
      generateTitleMutation.mutate(petitionContent);
    }
  };

  const handleGenerateResponse = () => {
    if (!currentPetition) {
      toast({
        title: "오류",
        description: "먼저 문의를 접수해주세요.",
        variant: "destructive",
      });
      return;
    }

    generateResponseMutation.mutate({
      petitionId: currentPetition.id,
      tone: responseTone,
      length: responseLength,
    });
  };

  const handleSaveResponse = async () => {
    if (!response?.id || !currentPetition) return;
    
    // 원본 답변과 비교하여 수정되었는지 확인 (trim으로 공백 제거)
    const originalContent = (response.content || "").trim();
    const editedContent = (editedResponse || "").trim();
    const isEdited = originalContent !== editedContent;
    
    try {
      // 답변 저장 - mutation 완료를 기다림
      await updateResponseMutation.mutateAsync({
        responseId: response.id,
        content: editedResponse,
      });
      
      // 수정된 경우에만 ResponseFeedback 저장 (mutation 성공 후)
      if (isEdited && originalContent) {
        try {
          await apiRequest("POST", `/api/responses/${response.id}/feedback`, {
            responseId: response.id,
            petitionId: currentPetition.id,
            petitionContent: currentPetition.content,
            department: currentPetition.department,
            category: currentPetition.category,
            aiGeneratedResponse: originalContent,
            humanEditedResponse: editedContent,
            feedbackType: "edited",
            rating: null,
            comments: "사용자가 AI 답변을 수정함"
          });
          
          toast({
            title: "학습 데이터 저장",
            description: "수정된 답변이 학습 데이터로 저장되었습니다.",
          });
        } catch (feedbackError) {
          console.error("Failed to save feedback:", feedbackError, {
            responseId: response.id,
            petitionId: currentPetition.id,
            isEdited
          });
          toast({
            title: "학습 데이터 저장 실패",
            description: "답변은 저장되었으나 학습 데이터 저장에 실패했습니다.",
            variant: "destructive"
          });
        }
      }
    } catch (error) {
      console.error("Failed to save response:", error);
      toast({
        title: "답변 저장 실패",
        description: "답변 저장 중 오류가 발생했습니다.",
        variant: "destructive"
      });
    }
  };

  const handleCopyResponse = async () => {
    const textarea = document.getElementById("response-content") as HTMLTextAreaElement;
    if (textarea) {
      try {
        await navigator.clipboard.writeText(textarea.value);
        toast({
          title: "복사 완료",
          description: "답변이 클립보드에 복사되었습니다.",
        });
      } catch (error) {
        toast({
          title: "복사 실패",
          description: "클립보드에 복사할 수 없습니다.",
          variant: "destructive",
        });
      }
    }
  };

  const handleClearForm = () => {
    setPetitionContent("");
    setPetitionTitle("");
    setSelectedCategory("facility-safety");
    setCurrentPetition(null);
    toast({
      title: "초기화 완료",
      description: "양식이 초기화되었습니다.",
    });
  };

  const handleSaveDepartments = () => {
    if (!currentPetition) {
      toast({
        title: "오류",
        description: "민원 정보가 없습니다.",
        variant: "destructive",
      });
      return;
    }

    updatePetitionDepartmentsMutation.mutate({
      petitionId: currentPetition.id,
      department: selectedDepartment,
      collaborativeDepartments: selectedCollaborativeDepartments,
      category: selectedPetitionType,
      categoryMain: selectedCategoryMain,
      categorySub: selectedCategorySub,
      categoryDetail: selectedCategoryDetail,
    });
  };

  const handleToggleCollaborativeDepartment = (dept: string) => {
    setSelectedCollaborativeDepartments(prev => {
      if (prev.includes(dept)) {
        return prev.filter(d => d !== dept);
      } else {
        return [...prev, dept];
      }
    });
  };

  const getCurrentTime = () => {
    return new Date().toLocaleString("ko-KR", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Pagination calculations
  const totalPages = Math.ceil(petitions.length / ITEMS_PER_PAGE);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentPetitions = petitions.slice(startIndex, endIndex);

  const handlePreviousPage = () => {
    setCurrentPage(prev => Math.max(prev - 1, 1));
  };

  const handleNextPage = () => {
    setCurrentPage(prev => Math.min(prev + 1, totalPages));
  };


  // 관리자용 가로 레이아웃 (부서 배정 전용)
  if (isAdmin) {
    return (
      <div className="min-h-screen bg-gov-background font-korean aat-data-screen aat-petition-system">
        <Navigation />
        <main className="aat-page-container max-w-[1600px] mx-auto px-6 lg:px-8 xl:px-10 py-8">
          <WorkspaceHeading title="민원 등록 · 부서 배정" description="민원 내용을 확인하고 담당 부서에 연결하세요." eyebrow="PETITION WORKSPACE" />
          {/* 상단 헤더 - 민원 리스트 네비게이션 */}
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <Link href="/">
                <Button variant="outline" size="sm" className="flex items-center" data-testid="button-back-to-list">
                  <List className="w-4 h-4 mr-2" />
                  민원 리스트
                </Button>
              </Link>
              <h2 className="text-2xl font-bold text-gov-text">민원 부서 배정</h2>
            </div>
            <div className="flex items-center space-x-2 text-sm text-gov-text-light">
              <Clock className="w-4 h-4" />
              <span>{getCurrentTime()}</span>
            </div>
          </div>

          {/* 가로 레이아웃 - 민원 정보 + 부서 배정 */}
          <Card className="bg-gov-card border-gov-border">
            <CardContent className="p-6">
              {currentPetition ? (
                <>
                {/* 상단: 민원번호 + 협조부서 (가로 배치) */}
                <div className="flex flex-wrap items-start justify-between gap-4 mb-4 bg-blue-50 border border-blue-200 rounded-lg p-4">
                  {/* 민원번호/상태 영역 */}
                  <div className="flex items-center space-x-3">
                    <Badge className="bg-blue-100 text-blue-800" data-testid="badge-petition-number">
                      {currentPetition.petitionNumber}
                    </Badge>
                    <StatusBadge status={currentPetition.status} />
                    <span className="text-sm text-gov-text-light">
                      접수일: {new Date(currentPetition.createdAt).toLocaleDateString('ko-KR')}
                    </span>
                  </div>
                  
                  {/* 주관부서 + 협조부서 가로 배치 */}
                  <div className="flex items-center gap-4 flex-wrap">
                    {/* 현재 주관부서 */}
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-blue-600 whitespace-nowrap">주관부서:</Label>
                      <Select value={selectedDepartment} onValueChange={setSelectedDepartment}>
                        <SelectTrigger className="bg-white w-32 h-8 text-xs" data-testid="select-admin-main-department">
                          <SelectValue placeholder="부서 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          {departments.map((dept) => (
                            <SelectItem key={dept.value} value={dept.value}>
                              {dept.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    
                    {/* 협조부서 - 가로 배치 */}
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-blue-600 whitespace-nowrap">협조부서:</Label>
                      <div className="flex flex-wrap gap-1 max-w-xl">
                        {departments
                          .filter(dept => dept.value !== selectedDepartment && dept.value !== "auto")
                          .map((dept) => (
                            <label
                              key={dept.value}
                              className={`flex items-center px-2 py-1 rounded text-xs cursor-pointer border transition-colors ${
                                selectedCollaborativeDepartments.includes(dept.value)
                                  ? 'bg-blue-100 border-blue-400 text-blue-800'
                                  : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={selectedCollaborativeDepartments.includes(dept.value)}
                                onChange={() => handleToggleCollaborativeDepartment(dept.value)}
                                className="w-3 h-3 mr-1 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                                data-testid={`checkbox-dept-${dept.value}`}
                              />
                              <span>{dept.label}</span>
                            </label>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                  {/* 왼쪽: 민원 정보 (2/3) */}
                  <div className="xl:col-span-2 space-y-4">
                    <div>
                      <Label className="text-sm font-medium text-gov-text mb-1 block">민원 제목</Label>
                      <p className="text-lg font-semibold text-gov-text" data-testid="text-petition-title">
                        {currentPetition.title || "(제목 없음)"}
                      </p>
                    </div>
                    
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label className="text-sm font-medium text-gov-text mb-1 block">민원인</Label>
                        <p className="text-gov-text">{currentPetition.name}</p>
                      </div>
                      <div>
                        <Label className="text-sm font-medium text-gov-text mb-1 block">연락처</Label>
                        <p className="text-gov-text">{currentPetition.contact}</p>
                      </div>
                    </div>
                    
                    <div>
                      <Label className="text-sm font-medium text-gov-text mb-1 block">민원 내용</Label>
                      <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 max-h-60 overflow-y-auto">
                        <p className="text-sm text-gov-text whitespace-pre-wrap" data-testid="text-petition-content">
                          {currentPetition.content}
                        </p>
                      </div>
                    </div>
                  </div>
                  
                  {/* 오른쪽: 분류 및 설정 (1/3) */}
                  <div className="xl:col-span-1 bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-4">
                    <h3 className="text-lg font-semibold text-blue-900 flex items-center">
                      <Building2 className="w-5 h-5 mr-2" />
                      분류 설정
                    </h3>

                    <Separator className="my-2" />

                    {/* 분류 정보 섹션 */}
                    <h4 className="text-md font-semibold text-blue-900 flex items-center">
                      <Hash className="w-4 h-4 mr-2" />
                      분류 정보
                    </h4>

                    {/* 현재 분류 표시 */}
                    <div className="bg-white rounded-lg p-3 border border-blue-200">
                      <Label className="text-xs text-blue-600 mb-1 block">현재 분류 (민원유형 → 대분류 → 중분류 → 소분류)</Label>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200 text-xs">
                          {currentPetition.category || '미분류'}
                        </Badge>
                        <span className="text-gray-400 text-xs">→</span>
                        <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-200 text-xs">
                          {currentPetition.categoryMain || '미분류'}
                        </Badge>
                        <span className="text-gray-400 text-xs">→</span>
                        <Badge variant="outline" className="bg-pink-50 text-pink-700 border-pink-200 text-xs">
                          {currentPetition.categorySub || '미분류'}
                        </Badge>
                        <span className="text-gray-400 text-xs">→</span>
                        <Badge variant="outline" className="bg-orange-50 text-orange-700 border-orange-200 text-xs">
                          {currentPetition.categoryDetail || '미분류'}
                        </Badge>
                      </div>
                    </div>

                    {/* 민원유형 선택 */}
                    <div>
                      <Label className="text-sm font-medium text-blue-900 mb-2 block">민원유형</Label>
                      <Select value={selectedPetitionType} onValueChange={setSelectedPetitionType}>
                        <SelectTrigger className="bg-white" data-testid="select-petition-type">
                          <SelectValue placeholder="민원유형 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="칭찬">칭찬</SelectItem>
                          <SelectItem value="요청">요청</SelectItem>
                          <SelectItem value="불만">불만</SelectItem>
                          <SelectItem value="문의">문의</SelectItem>
                          <SelectItem value="건의">건의</SelectItem>
                          <SelectItem value="기타">기타</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* 대분류 선택 (Task 3) */}
                    <div>
                      <Label className="text-sm font-medium text-blue-900 mb-2 block">대분류</Label>
                      <Select 
                        value={selectedCategoryMain} 
                        onValueChange={(value) => {
                          setSelectedCategoryMain(value);
                          setSelectedCategorySub("");
                          setSelectedCategoryDetail("");
                        }}
                      >
                        <SelectTrigger className="bg-white" data-testid="select-category-main">
                          <SelectValue placeholder="대분류 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          {availableMainCategories.length > 0 ? (
                            availableMainCategories.map((cat) => (
                              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                            ))
                          ) : (
                            <>
                              <SelectItem value="열차">열차</SelectItem>
                              <SelectItem value="할인">할인</SelectItem>
                              <SelectItem value="결제">결제</SelectItem>
                              <SelectItem value="반환">반환</SelectItem>
                              <SelectItem value="앱/홈페이지">앱/홈페이지</SelectItem>
                              <SelectItem value="기타">기타</SelectItem>
                            </>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* 중분류 선택 (Task 3) */}
                    <div>
                      <Label className="text-sm font-medium text-blue-900 mb-2 block">중분류</Label>
                      <Select 
                        value={selectedCategorySub} 
                        onValueChange={(value) => {
                          setSelectedCategorySub(value);
                          setSelectedCategoryDetail("");
                        }}
                      >
                        <SelectTrigger className="bg-white" data-testid="select-category-sub">
                          <SelectValue placeholder="중분류 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          {availableSubCategories.length > 0 ? (
                            availableSubCategories.map((cat) => (
                              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                            ))
                          ) : (
                            <>
                              <SelectItem value="지연">지연</SelectItem>
                              <SelectItem value="운행계획">운행계획</SelectItem>
                              <SelectItem value="환불">환불</SelectItem>
                              <SelectItem value="변경">변경</SelectItem>
                              <SelectItem value="기타">기타</SelectItem>
                            </>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* 소분류 선택 (Task 3) */}
                    <div>
                      <Label className="text-sm font-medium text-blue-900 mb-2 block">소분류</Label>
                      <Select 
                        value={selectedCategoryDetail} 
                        onValueChange={setSelectedCategoryDetail}
                      >
                        <SelectTrigger className="bg-white" data-testid="select-category-detail">
                          <SelectValue placeholder="소분류 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          {availableDetailCategories.length > 0 ? (
                            availableDetailCategories.map((cat) => (
                              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                            ))
                          ) : (
                            <>
                              <SelectItem value="자연재해">자연재해</SelectItem>
                              <SelectItem value="차량고장">차량고장</SelectItem>
                              <SelectItem value="선로장애">선로장애</SelectItem>
                              <SelectItem value="기타">기타</SelectItem>
                            </>
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    
                    {/* 저장 버튼 */}
                    <Button
                      onClick={handleSaveDepartments}
                      disabled={updatePetitionDepartmentsMutation.isPending}
                      className="w-full bg-blue-600 hover:bg-blue-700"
                      data-testid="button-admin-save-department"
                    >
                      <Save className="w-4 h-4 mr-2" />
                      {updatePetitionDepartmentsMutation.isPending ? "저장 중..." : "부서 및 분류 저장"}
                    </Button>
                    
                    {/* 접수 완료 버튼 */}
                    {currentPetition.status !== "접수" && (
                      <Button
                        onClick={() => completePetitionRegistrationMutation.mutate(currentPetition.id)}
                        disabled={completePetitionRegistrationMutation.isPending}
                        className="w-full bg-green-600 hover:bg-green-700"
                        data-testid="button-admin-complete-registration"
                      >
                        <CheckCircle className="w-4 h-4 mr-2" />
                        접수 완료
                      </Button>
                    )}
                  </div>
                </div>
                </>
              ) : (
                <div className="text-center py-12">
                  <FileText className="w-16 h-16 mx-auto text-gray-300 mb-4" />
                  <p className="text-lg text-gov-text-light mb-4">처리할 민원이 선택되지 않았습니다.</p>
                  <Link href="/">
                    <Button variant="outline" data-testid="button-goto-petition-list">
                      <List className="w-4 h-4 mr-2" />
                      민원 리스트에서 선택하기
                    </Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>
        </main>
        <SiteFooter />
      </div>
    );
  }

  // 부서 담당자용 기존 레이아웃 (답변 생성 포함)
  return (
    <div className="min-h-screen bg-gov-background font-korean aat-data-screen aat-petition-system">
      <Navigation />

      {/* Main Content */}
      <main className="aat-page-container max-w-[1440px] mx-auto px-6 lg:px-8 xl:px-10 py-8 2xl:py-10">
        <WorkspaceHeading title="민원 등록 · 답변 작성" description="민원 내용을 확인하고 답변을 준비하세요." eyebrow="PETITION WORKSPACE" />
        {/* 상단 헤더 - 민원 리스트 네비게이션 */}
        <div className="mb-6 flex items-center space-x-4">
          <Link href="/">
            <Button variant="outline" size="sm" className="flex items-center" data-testid="button-dept-back-to-list">
              <List className="w-4 h-4 mr-2" />
              민원 리스트
            </Button>
          </Link>
        </div>
        
        {/* Page Title */}
        <div className="mb-8">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold text-gov-text mb-2">AI 기반의 민원 처리</h2>
              <p className="text-gov-text-light">민원 내용을 입력하시면 AI가 학습된 답변 패턴을 바탕으로 적절한 답변을 생성해드립니다.</p>
            </div>
            <div className="flex items-center space-x-2 text-sm text-gov-text-light">
              <Clock className="w-4 h-4" />
              <span>{getCurrentTime()}</span>
            </div>
          </div>
        </div>

        {/* Two Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Left Panel - Petition Input */}
          <div>
            <Card className="bg-gov-card border-gov-border">
              <CardHeader>
                <CardTitle className="flex items-center">
                  <FileText className="text-gov-primary mr-2" />
                  문의 내용
                  {currentPetition && (
                    <Badge className="ml-2 bg-green-100 text-green-800">
                      접수됨: {currentPetition.petitionNumber}
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* 처리 일수 선택기 */}
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className="text-sm font-medium text-blue-900 mb-1 block">
                        민원 처리 기한
                      </Label>
                      <p className="text-xs text-blue-700">
                        답변 마감일까지의 D-day를 계산합니다
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Select 
                        value={processingDays.toString()} 
                        onValueChange={(value) => setProcessingDays(parseInt(value))}
                      >
                        <SelectTrigger className="w-28 bg-white" data-testid="select-processing-days">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Array.from({ length: 30 }, (_, i) => i + 1).map((day) => (
                            <SelectItem key={day} value={day.toString()}>
                              {day}일
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                {currentPetition && (
                  <div className="bg-green-50 border border-green-200 rounded-lg p-4 mb-4">
                    <div className="flex items-center space-x-2">
                      <CheckCircle className="w-5 h-5 text-green-600" />
                      <div className="flex-1">
                        <p className="text-sm font-medium text-green-800">
                          문의가 접수되었습니다 (번호: {currentPetition.petitionNumber})
                        </p>
                        <p className="text-xs text-green-600 mt-1">
                          내용이 보존되어 답변 생성 및 추가 작업을 계속하실 수 있습니다.
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <div className="flex items-center space-x-2">
                            <Building2 className="w-4 h-4 text-green-600" />
                            <Badge className="bg-green-200 text-green-800" data-testid="badge-main-department">
                              주관부서: {currentPetition.department}
                            </Badge>
                          </div>
                          {currentPetition.collaborativeDepartments && currentPetition.collaborativeDepartments.length > 0 && (
                            <div className="flex items-center space-x-2">
                              <span className="text-xs text-green-600">협의부서:</span>
                              {currentPetition.collaborativeDepartments.map((dept, index) => (
                                <Badge 
                                  key={index} 
                                  className="bg-blue-100 text-blue-800 text-xs" 
                                  data-testid={`badge-collaborative-department-${index}`}
                                >
                                  {dept}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                        
                        {/* 접수된 민원의 전체 내용 표시 */}
                        <div className="mt-4 p-3 bg-white border border-gray-200 rounded-md">
                          <Label className="text-xs font-medium text-gray-600 mb-2 block">
                            접수된 문의 내용
                          </Label>
                          <div className="text-sm text-gray-800 whitespace-pre-wrap break-words max-h-48 overflow-y-auto" data-testid="text-current-petition-content">
                            {currentPetition.content}
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={currentPetition.status} />
                    </div>
                  </div>
                )}
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="petition-name" className="text-sm font-medium text-gov-text mb-2 block">
                      이름 *
                    </Label>
                    <Input
                      id="petition-name"
                      className="w-full"
                      placeholder="이름을 입력하세요"
                      value={petitionName}
                      onChange={(e) => setPetitionName(e.target.value)}
                      data-testid="input-petition-name"
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="petition-contact" className="text-sm font-medium text-gov-text mb-2 block">
                      연락처 *
                    </Label>
                    <Input
                      id="petition-contact"
                      className="w-full"
                      placeholder="연락처를 입력하세요 (예: 010-1234-5678)"
                      value={petitionContact}
                      onChange={(e) => setPetitionContact(e.target.value)}
                      data-testid="input-petition-contact"
                      required
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="petition-title" className="text-sm font-medium text-gov-text mb-2 block">
                    문의 제목 (선택사항)
                  </Label>
                  <div className="relative">
                    <Input
                      id="petition-title"
                      className="w-full mb-2"
                      placeholder="문의 제목을 입력하세요 (비워두면 AI가 자동 생성합니다)"
                      value={petitionTitle}
                      onChange={(e) => setPetitionTitle(e.target.value)}
                      data-testid="input-petition-title"
                    />
                    {isGeneratingTitle && (
                      <div className="flex items-center text-xs text-gov-text-light mb-2">
                        <RefreshCw className="w-3 h-3 animate-spin mr-1" />
                        AI가 제목을 생성하고 있습니다...
                      </div>
                    )}
                    {petitionContent && !petitionTitle && !isGeneratingTitle && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mb-2 text-xs"
                        onClick={handleManualTitleGenerate}
                        data-testid="button-generate-title"
                      >
                        <Lightbulb className="w-3 h-3 mr-1" />
                        제목 자동 생성
                      </Button>
                    )}
                  </div>
                </div>
                
                <div>
                  <Label htmlFor="petition-content" className="text-sm font-medium text-gov-text mb-2 block">
                    문의 접수 내용
                  </Label>
                  <Textarea
                    id="petition-content"
                    rows={15}
                    className="w-full resize-none"
                    placeholder="문의 내용을 자세히 입력해 주세요. 10자 이상 한 문장 완성 시 AI가 자동으로 제목을 생성합니다.&#10;&#10;예시:&#10;- AI-PMP 열차 지연으로 인한 환불 절차에 대해 문의드립니다.&#10;- 정기승차권 구매 방법과 할인 혜택을 알고 싶습니다.&#10;- 예약 변경 및 취소 수수료에 대해 질문이 있습니다.&#10;- AI-PMP 회원 등급별 혜택 안내를 부탁드립니다."
                    value={petitionContent}
                    onChange={(e) => handleContentChange(e.target.value)}
                    data-testid="input-petition-content"
                  />
                </div>

                {/* 문의번호 + 주관부서 + 협조부서 가로 배치 */}
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-3">
                  {/* 상단: 문의번호 + 주관부서 */}
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-blue-600 whitespace-nowrap">문의 번호:</Label>
                      <Badge className="bg-blue-100 text-blue-800" data-testid="text-petition-number">
                        {currentPetition?.petitionNumber || "자동 생성"}
                      </Badge>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-blue-600 whitespace-nowrap">주관부서:</Label>
                      {currentPetition ? (
                        <Select value={selectedDepartment} onValueChange={setSelectedDepartment}>
                          <SelectTrigger className="bg-white w-32 h-8 text-xs" data-testid="select-main-department">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {departments.map((dept) => (
                              <SelectItem key={dept.value} value={dept.value}>
                                {dept.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                          <SelectTrigger className="bg-white w-32 h-8 text-xs" data-testid="select-petition-category">
                            <SelectValue placeholder="분류 선택" />
                          </SelectTrigger>
                          <SelectContent>
                            {categories.map((category) => (
                              <SelectItem key={category.value} value={category.value}>
                                {category.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    {currentPetition && (
                      <Button
                        onClick={handleSaveDepartments}
                        disabled={updatePetitionDepartmentsMutation.isPending}
                        className="bg-gov-accent hover:bg-gov-accent/90 h-8 text-xs"
                        size="sm"
                        data-testid="button-save-departments"
                      >
                        <Save className="w-3 h-3 mr-1" />
                        부서 저장
                      </Button>
                    )}
                  </div>
                  
                  {/* 협조 부서 - 가로 배치 */}
                  {currentPetition && (
                    <div className="flex items-start gap-2">
                      <Label className="text-xs text-blue-600 whitespace-nowrap pt-1">협조부서:</Label>
                      <div className="flex flex-wrap gap-1">
                        {departments
                          .filter(dept => dept.value !== selectedDepartment && dept.value !== "auto")
                          .map((dept) => (
                            <label
                              key={dept.value}
                              className={`flex items-center px-2 py-1 rounded text-xs cursor-pointer border transition-colors ${
                                selectedCollaborativeDepartments.includes(dept.value)
                                  ? 'bg-blue-100 border-blue-400 text-blue-800'
                                  : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300'
                              }`}
                              data-testid={`checkbox-collaborative-${dept.value}`}
                            >
                              <input
                                type="checkbox"
                                checked={selectedCollaborativeDepartments.includes(dept.value)}
                                onChange={() => handleToggleCollaborativeDepartment(dept.value)}
                                className="w-3 h-3 mr-1 text-gov-accent border-gray-300 rounded focus:ring-gov-accent"
                              />
                              <span>{dept.label}</span>
                            </label>
                          ))}
                      </div>
                    </div>
                  )}
                </div>

                <Separator />

                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    <Button
                      variant="outline"
                      onClick={handleClearForm}
                      data-testid="button-clear-form"
                    >
                      <Trash2 className="w-4 h-4 mr-2" />
                      초기화
                    </Button>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Button
                      variant="outline"
                      disabled={createPetitionMutation.isPending}
                      data-testid="button-save-draft"
                    >
                      <Save className="w-4 h-4 mr-2" />
                      임시저장
                    </Button>
                    {!currentPetition ? (
                      <Button
                        onClick={handleSubmitPetition}
                        disabled={createPetitionMutation.isPending}
                        className="bg-gov-accent hover:bg-gov-accent/90"
                        data-testid="button-submit-petition"
                      >
                        <Send className="w-4 h-4 mr-2" />
                        문의 등록
                      </Button>
                    ) : currentPetition.status === "접수" ? (
                      <Button
                        disabled
                        className="bg-gray-400 cursor-not-allowed"
                        data-testid="button-already-registered"
                      >
                        <CheckCircle className="w-4 h-4 mr-2" />
                        이미 접수됨
                      </Button>
                    ) : (
                      <Button
                        onClick={() => completePetitionRegistrationMutation.mutate(currentPetition.id)}
                        disabled={completePetitionRegistrationMutation.isPending}
                        className="bg-green-600 hover:bg-green-700"
                        data-testid="button-complete-registration"
                      >
                        <CheckCircle className="w-4 h-4 mr-2" />
                        접수 완료
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Panel - Response Generation */}
          <div>
            {/* 결재 라인 표시 - 모든 사용자에게 표시 (답변 생성 위에 배치) */}
            {currentPetition && (
              <ApprovalLineDisplay 
                department={currentPetition.department} 
                currentApprovalStatus={currentPetition.approvalStatus || "pending"}
              />
            )}
            
            <Card className="bg-gov-card border-gov-border">
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  <span className="flex items-center">
                    <FileText className="text-gov-primary mr-2" />
                    답변 생성
                  </span>
                  {generateResponseMutation.isPending && (
                    <div className="flex items-center space-x-2 text-gov-primary">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span className="text-xs">생성 중...</span>
                    </div>
                  )}
                  {response && (
                    <Badge className="bg-gov-accent text-white">AI 생성됨</Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* D-day 표시 */}
                {currentPetition && (
                  <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <Clock className="w-5 h-5 text-orange-600" />
                        <div>
                          <h4 className="text-sm font-semibold text-orange-900">답변 마감일</h4>
                          <p className="text-xs text-orange-700">
                            {(() => {
                              const createdDate = new Date(currentPetition.createdAt);
                              const deadlineDate = new Date(createdDate);
                              deadlineDate.setDate(deadlineDate.getDate() + processingDays);
                              return deadlineDate.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
                            })()}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-2xl font-bold text-orange-600" data-testid="text-d-day">
                          {(() => {
                            const today = new Date();
                            today.setHours(0, 0, 0, 0);
                            const createdDate = new Date(currentPetition.createdAt);
                            createdDate.setHours(0, 0, 0, 0);
                            const deadlineDate = new Date(createdDate);
                            deadlineDate.setDate(deadlineDate.getDate() + processingDays);
                            const daysLeft = Math.ceil((deadlineDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
                            
                            if (daysLeft < 0) {
                              return `D+${Math.abs(daysLeft)}`;
                            } else if (daysLeft === 0) {
                              return "D-Day";
                            } else {
                              return `D-${daysLeft}`;
                            }
                          })()}
                        </div>
                        <p className="text-xs text-orange-700">
                          {(() => {
                            const today = new Date();
                            today.setHours(0, 0, 0, 0);
                            const createdDate = new Date(currentPetition.createdAt);
                            createdDate.setHours(0, 0, 0, 0);
                            const deadlineDate = new Date(createdDate);
                            deadlineDate.setDate(deadlineDate.getDate() + processingDays);
                            const daysLeft = Math.ceil((deadlineDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
                            
                            if (daysLeft < 0) {
                              return "기한 경과";
                            } else if (daysLeft === 0) {
                              return "오늘 마감";
                            } else {
                              return `${daysLeft}일 남음`;
                            }
                          })()}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* AI Generation Controls - Moved to top */}
                <div className="space-y-4 bg-gray-50 p-4 rounded-lg border">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-sm font-medium text-gov-text">AI 답변 생성 설정</h3>
                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-2">
                        <Switch
                          id="streaming-mode"
                          checked={useStreamingMode}
                          onCheckedChange={setUseStreamingMode}
                          data-testid="switch-streaming-mode"
                        />
                        <Label htmlFor="streaming-mode" className="text-xs text-muted-foreground flex items-center gap-1 cursor-pointer">
                          <Zap className="h-3 w-3" />
                          실시간 시각화
                        </Label>
                      </div>
                      {!useStreamingMode && (
                        <Button
                          onClick={handleGenerateResponse}
                          disabled={!currentPetition || generateResponseMutation.isPending}
                          className="bg-gov-primary hover:bg-gov-primary/90"
                          data-testid="button-generate-response"
                        >
                          {generateResponseMutation.isPending ? (
                            <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                          ) : (
                            <Bot className="w-4 h-4 mr-2" />
                          )}
                          AI 답변 생성
                        </Button>
                      )}
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="response-tone" className="text-sm font-medium text-gov-text mb-2 block">
                        답변 톤앤매너
                      </Label>
                      <Select value={responseTone} onValueChange={setResponseTone}>
                        <SelectTrigger data-testid="select-response-tone">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RESPONSE_TONES.map((tone) => (
                            <SelectItem key={tone.value} value={tone.value}>
                              {tone.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <Label htmlFor="response-length" className="text-sm font-medium text-gov-text mb-2 block">
                        답변 길이
                      </Label>
                      <div className="flex items-center gap-2">
                        <Select value={responseLength} onValueChange={setResponseLength}>
                          <SelectTrigger data-testid="select-response-length" className="flex-1">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {RESPONSE_LENGTHS.map((length) => (
                              <SelectItem key={length.value} value={length.value}>
                                {length.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          onClick={() => {
                            if (useStreamingMode) {
                              setRegenerateKey(prev => prev + 1);
                            } else {
                              handleGenerateResponse();
                            }
                          }}
                          disabled={!currentPetition || generateResponseMutation.isPending}
                          className="bg-gov-primary hover:bg-gov-primary/90 text-white whitespace-nowrap gap-1"
                          data-testid="button-regenerate-response"
                        >
                          <Zap className="w-4 h-4" />
                          생성 시작
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 실시간 AI 응답 생성 시각화 */}
                {useStreamingMode && currentPetition && (
                  <StreamingResponseViewer
                    key={`stream-${currentPetition.id}-${regenerateKey}`}
                    petitionId={currentPetition.id}
                    tone={responseTone}
                    length={responseLength}
                    onComplete={(savedResponse) => {
                      setEditedResponse(savedResponse.content);
                      queryClient.invalidateQueries({ queryKey: ['/api/petitions', currentPetition.id, 'response'] });
                      toast({
                        title: "답변 생성 완료",
                        description: "AI가 답변을 성공적으로 생성했습니다.",
                      });
                    }}
                    onError={(error) => {
                      toast({
                        title: "답변 생성 실패",
                        description: error,
                        variant: "destructive",
                      });
                    }}
                  />
                )}

                <div>
                  <Label htmlFor="response-content" className="text-sm font-medium text-gov-text mb-2 block">
                    생성된 답변 (주관 부서: {currentPetition?.department}){editedResponse && ` (총 ${editedResponse.length}자)`}
                  </Label>
                  {responseLoading ? (
                    <Skeleton className="w-full h-80" />
                  ) : (
                    <Textarea
                      id="response-content"
                      rows={15}
                      className="w-full resize-none"
                      placeholder="AI가 생성한 답변이 여기에 표시됩니다."
                      value={editedResponse}
                      onChange={(e) => setEditedResponse(e.target.value)}
                      data-testid="textarea-response-content"
                    />
                  )}
                </div>

                {response?.collaborativeResponses && response.collaborativeResponses.length > 0 && (
                  <div className="space-y-4">
                    <Separator />
                    <div>
                      <h3 className="text-sm font-medium text-gov-text mb-3">협조 부서 답변</h3>
                      {response.collaborativeResponses.map((collabResp: { department: string; content: string }, index: number) => (
                        <div key={`collab-${collabResp.department}-${index}`} className="mb-4 last:mb-0">
                          <Label className="text-xs text-gray-600 mb-2 block">
                            {collabResp.department}
                          </Label>
                          <Textarea
                            rows={10}
                            className="w-full resize-none bg-gray-50"
                            value={collabResp.content}
                            readOnly
                            data-testid={`textarea-collaborative-response-${collabResp.department}`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <Separator />

                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleCopyResponse}
                      disabled={!response}
                      data-testid="button-copy-response"
                    >
                      <Copy className="w-4 h-4 mr-1" />
                      복사
                    </Button>
                    {/* 부서 담당자용 반려 버튼 */}
                    {currentPetition && currentPetition.status === "접수" && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => rejectPetitionMutation.mutate(currentPetition.id)}
                        disabled={rejectPetitionMutation.isPending}
                        className="text-red-600 border-red-300 hover:bg-red-50"
                        data-testid="button-reject-petition"
                      >
                        <XCircle className="w-4 h-4 mr-1" />
                        {rejectPetitionMutation.isPending ? "재배정 요청 중..." : "재배정 요청"}
                      </Button>
                    )}
                  </div>
                  <div className="flex items-center space-x-2">
                    <Button
                      size="sm"
                      onClick={handleSaveResponse}
                      disabled={!response || updateResponseMutation.isPending}
                      className="bg-gov-accent hover:bg-gov-accent/90"
                      data-testid="button-save-response"
                    >
                      <Save className="w-4 h-4 mr-1" />
                      저장
                    </Button>
                    
                    {/* 결재 요청 버튼 - 담당자용 (저장과 답변완료 사이) */}
                    {currentPetition && 
                     currentPetition.status !== "완료" && 
                     (!currentPetition.approvalStatus || currentPetition.approvalStatus === "pending") &&
                     !isApprover && (
                      <Button
                        size="sm"
                        onClick={() => requestApprovalMutation.mutate(currentPetition.id)}
                        disabled={!response || requestApprovalMutation.isPending}
                        className="bg-indigo-600 hover:bg-indigo-700"
                        data-testid="button-request-approval"
                      >
                        <Send className="w-4 h-4 mr-1" />
                        {requestApprovalMutation.isPending ? "요청 중..." : "결재 요청"}
                      </Button>
                    )}

                    {/* 결재 승인/반려 버튼 - 결재자 및 관리자용 */}
                    {currentPetition && 
                     (isApprover || isAdmin) && 
                     currentPetition.approvalStatus && 
                     currentPetition.approvalStatus !== "pending" &&
                     currentPetition.approvalStatus !== "completed" &&
                     currentPetition.approvalStatus !== "rejected" && (
                      <>
                        <Button
                          size="sm"
                          onClick={() => approveApprovalMutation.mutate(currentPetition.id)}
                          disabled={approveApprovalMutation.isPending}
                          className="bg-green-600 hover:bg-green-700"
                          data-testid="button-approve"
                        >
                          <CheckCircle className="w-4 h-4 mr-1" />
                          {approveApprovalMutation.isPending ? "승인 중..." : "결재 승인"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => rejectApprovalMutation.mutate(currentPetition.id)}
                          disabled={rejectApprovalMutation.isPending}
                          className="text-red-600 border-red-300 hover:bg-red-50"
                          data-testid="button-reject-approval"
                        >
                          <XCircle className="w-4 h-4 mr-1" />
                          {rejectApprovalMutation.isPending ? "반려 중..." : "결재 반려"}
                        </Button>
                      </>
                    )}
                    
                    {currentPetition && currentPetition.status !== "완료" && (
                      <Button
                        size="sm"
                        onClick={() => completeResponseMutation.mutate(currentPetition.id)}
                        disabled={!response || completeResponseMutation.isPending}
                        className="bg-green-600 hover:bg-green-700"
                        data-testid="button-complete-response"
                      >
                        <CheckCircle className="w-4 h-4 mr-1" />
                        답변 완료
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* AI Insights */}
            {response?.aiAnalysis && (
              <Card className="mt-6 bg-gov-card border-gov-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center">
                    <Lightbulb className="text-amber-500 mr-2 w-4 h-4" />
                    AI 분석 결과
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="flex items-center justify-between py-2 border-b border-gray-100">
                    <span className="text-gov-text-light">감정 분석</span>
                    <span className="text-gov-text font-medium" data-testid="text-sentiment-analysis">
                      {response.aiAnalysis?.sentiment || "분석 중"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-gray-100">
                    <span className="text-gov-text-light">긴급도</span>
                    <Badge 
                      className={
                        response.aiAnalysis?.urgency === "긴급" ? "bg-red-100 text-red-800" :
                        response.aiAnalysis?.urgency === "높음" ? "bg-orange-100 text-orange-800" :
                        response.aiAnalysis?.urgency === "보통" ? "bg-yellow-100 text-yellow-800" :
                        "bg-green-100 text-green-800"
                      }
                      data-testid="badge-urgency-level"
                    >
                      {response.aiAnalysis?.urgency || "분석 중"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-gray-100">
                    <span className="text-gov-text-light">예상 처리 시간</span>
                    <span className="text-gov-text font-medium" data-testid="text-processing-time">
                      {response.aiAnalysis?.processingTime || "계산 중"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-gov-text-light">신뢰도</span>
                    <span className="text-gov-accent font-medium" data-testid="text-confidence-score">
                      {response.aiAnalysis?.confidence || 0}%
                    </span>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* AI Explanation Data */}
            {response?.explanationData && (
              <Card className="mt-6 bg-gov-card border-gov-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center">
                    <Info className="text-blue-500 mr-2 w-4 h-4" />
                    AI 판단 근거
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  {/* Department Reasoning */}
                  <div className="space-y-2">
                    <h4 className="font-semibold text-gov-text flex items-center">
                      <Building2 className="w-4 h-4 mr-1" />
                      부서 분류 근거
                    </h4>
                    <div className="pl-5 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-gov-text-light">주담당 부서</span>
                        <span className="text-gov-accent font-medium" data-testid="text-primary-department">
                          {response.explanationData.departmentReasoning?.primary}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-gov-text-light">분류 신뢰도</span>
                        <span className="text-gov-accent font-medium" data-testid="text-department-confidence">
                          {response.explanationData.departmentReasoning?.confidence}%
                        </span>
                      </div>
                      <div className="mt-2">
                        <p className="text-xs text-gov-text-light mb-1">분류 이유:</p>
                        <ul className="list-disc list-inside space-y-1 text-xs text-gov-text">
                          {(response.explanationData.departmentReasoning?.reasons ?? []).map((reason, idx) => (
                            <li key={idx} data-testid={`text-reason-${idx}`}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Confidence Factors */}
                  <div className="space-y-2 pt-3 border-t border-gray-100">
                    <h4 className="font-semibold text-gov-text flex items-center">
                      <BarChart3 className="w-4 h-4 mr-1" />
                      신뢰도 요인 분석
                    </h4>
                    <div className="pl-5 space-y-2">
                      {([
                        { key: 'vectorSimilarity', label: '벡터 유사도' },
                        { key: 'patternMatch', label: '패턴 일치도' },
                        { key: 'historicalAccuracy', label: '과거 정확도' },
                        { key: 'keywordRelevance', label: '키워드 관련성' }
                      ] as const).map(({ key, label }) => {
                        const value = response.explanationData?.confidenceFactors?.[key] ?? 0;
                        return (
                          <div key={key} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-gov-text-light">{label}</span>
                              <span className="text-gov-text font-medium" data-testid={`text-${key}`}>{value}%</span>
                            </div>
                            <div className="w-full bg-gray-200 rounded-full h-1.5">
                              <div 
                                className="bg-gov-accent h-1.5 rounded-full transition-all" 
                                style={{ width: `${value}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Similar Cases */}
                  {response.explanationData.similarCases && response.explanationData.similarCases.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-gray-100">
                      <h4 className="font-semibold text-gov-text flex items-center">
                        <FileText className="w-4 h-4 mr-1" />
                        유사 사례 ({response.explanationData.similarCases.length}건)
                        <span className="ml-2 text-xs text-gov-text-light font-normal">(클릭하여 상세 보기)</span>
                      </h4>
                      <div className="pl-5 space-y-3">
                        {response.explanationData.similarCases.map((case_, idx) => (
                          <div 
                            key={idx} 
                            className="text-xs border-l-2 border-blue-200 pl-3 py-1 cursor-pointer hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-r transition-colors" 
                            data-testid={`similar-case-${idx}`}
                            onClick={() => setSelectedSimilarCase(case_)}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-medium text-gov-text hover:text-gov-primary">{case_.title}</span>
                              <Badge variant="outline" className="text-xs">
                                유사도 {case_.similarity}%
                              </Badge>
                            </div>
                            <div className="flex items-center gap-2 text-gov-text-light mb-1">
                              <span>{case_.petitionNumber}</span>
                              <span>•</span>
                              <span>{case_.department}</span>
                            </div>
                            <p className="text-gov-text-light italic">{case_.excerpt}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Keywords */}
                  {response.explanationData.keywords && response.explanationData.keywords.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-gray-100">
                      <h4 className="font-semibold text-gov-text flex items-center">
                        <Hash className="w-4 h-4 mr-1" />
                        추출된 키워드
                      </h4>
                      <div className="pl-5 flex flex-wrap gap-2">
                        {response.explanationData.keywords.map((keyword, idx) => (
                          <Badge key={idx} variant="secondary" className="text-xs" data-testid={`keyword-${idx}`}>
                            {keyword}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Referenced Regulations */}
                  {response.explanationData.referencedRegulations && response.explanationData.referencedRegulations.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-gray-100">
                      <h4 className="font-semibold text-gov-text flex items-center">
                        <BookOpen className="w-4 h-4 mr-1" />
                        참조 법규
                      </h4>
                      <div className="pl-5 space-y-1">
                        {response.explanationData.referencedRegulations.map((reg, idx) => (
                          <div key={idx} className="text-xs text-gov-text" data-testid={`regulation-${idx}`}>
                            • {reg}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* AI Response Satisfaction Rating - only show for completed petitions */}
            {currentPetition && currentPetition.status === "완료" && response && (
              <div className="mt-6">
                <SatisfactionRating 
                  petitionId={currentPetition.id}
                  onSubmit={() => {
                    queryClient.invalidateQueries({ queryKey: ["/api/petitions", currentPetition?.id, "response"] });
                  }}
                />
              </div>
            )}
          </div>
        </div>

      </main>
      <SiteFooter />

      {/* 유사 사례 상세 보기 Dialog */}
      <Dialog open={!!selectedSimilarCase} onOpenChange={(open) => !open && setSelectedSimilarCase(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto" style={{ borderRadius: 12, padding: "2rem" }}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2" style={{ fontSize: 19 }}>
              <FileText className="w-5 h-5 text-gov-primary" />
              유사 사례 상세
            </DialogTitle>
          </DialogHeader>
          {selectedSimilarCase && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold text-gov-text">{selectedSimilarCase.title}</h3>
                <Badge variant="secondary" className="text-sm">
                  유사도 {selectedSimilarCase.similarity}%
                </Badge>
              </div>
              
              <div className="grid grid-cols-2 gap-4 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                <div>
                  <Label className="text-xs text-gov-text-light">민원번호</Label>
                  <p className="text-sm font-medium text-gov-text">{selectedSimilarCase.petitionNumber}</p>
                </div>
                <div>
                  <Label className="text-xs text-gov-text-light">담당부서</Label>
                  <p className="text-sm font-medium text-gov-text">{selectedSimilarCase.department}</p>
                </div>
              </div>

              <div>
                <Label className="text-xs text-gov-text-light mb-2 block">민원 내용</Label>
                <div className="p-4 bg-white dark:bg-gray-900 border rounded-lg max-h-48 overflow-y-auto">
                  <p className="text-sm text-gov-text whitespace-pre-wrap leading-relaxed">
                    {selectedSimilarCase.excerpt}
                  </p>
                </div>
              </div>

              {selectedSimilarCase.responseContent && (
                <div>
                  <Label className="text-xs text-gov-text-light mb-2 block">답변 내용</Label>
                  <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg max-h-48 overflow-y-auto">
                    <p className="text-sm text-gov-text whitespace-pre-wrap leading-relaxed">
                      {selectedSimilarCase.responseContent}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button
                  variant="outline"
                  onClick={() => setSelectedSimilarCase(null)}
                  data-testid="button-close-similar-case"
                >
                  닫기
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
