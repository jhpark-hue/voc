import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, Network, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Provider = "replit" | "openai-compatible";
type Priority = "primary" | "secondary" | "fallback";

interface ExternalLlmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface ConnectionStatus {
  replitConfigured: boolean;
}

export function ExternalLlmDialog({ open, onOpenChange }: ExternalLlmDialogProps) {
  const { toast } = useToast();
  const [provider, setProvider] = useState<Provider>("openai-compatible");
  const [name, setName] = useState("");
  const [modelPath, setModelPath] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKeyEnv, setApiKeyEnv] = useState("");
  const [priority, setPriority] = useState<Priority>("primary");
  const [formError, setFormError] = useState("");

  const { data: connectionStatus, isLoading: statusLoading, isError: statusError } = useQuery<ConnectionStatus>({
    queryKey: ["/api/admin/llm-connection-status"],
    enabled: open,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const cleanName = name.trim();
      const cleanModel = modelPath.trim();
      const cleanBaseUrl = baseUrl.trim().replace(/\/+$/, "");
      const cleanApiKeyEnv = apiKeyEnv.trim();

      if (!cleanName || !cleanModel) throw new Error("모델명과 모델 ID를 입력하세요.");
      if (provider === "openai-compatible") {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(cleanBaseUrl);
        } catch {
          throw new Error("Base URL은 https:// 주소로 입력하세요.");
        }
        if (parsedUrl.protocol !== "https:") {
          throw new Error("Base URL은 HTTPS 주소여야 합니다.");
        }
        if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(cleanApiKeyEnv) || cleanApiKeyEnv.length > 100) {
          throw new Error("API 키 환경 변수는 EXTERNAL_LLM_API_KEY처럼 _API_KEY로 끝나야 합니다.");
        }
      }

      return apiRequest("POST", "/api/admin/language-models", {
        name: cleanName,
        modelPath: cleanModel,
        type: "generation",
        config: provider === "replit"
          ? { provider: "replit" }
          : { provider: "openai-compatible", baseUrl: cleanBaseUrl, apiKeyEnv: cleanApiKeyEnv },
        isActive: "true",
        priority,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/language-models"] });
      toast({ title: "모델 등록 완료", description: "언어 모델 목록을 업데이트했습니다." });
      setName("");
      setModelPath("");
      setBaseUrl("");
      setApiKeyEnv("");
      setPriority("primary");
      setProvider("openai-compatible");
      setFormError("");
      onOpenChange(false);
    },
    onError: (error: Error) => {
      setFormError(error.message || "모델을 등록하지 못했습니다. 입력 내용을 확인하세요.");
      toast({ title: "등록 실패", description: error.message || "모델 등록 중 오류가 발생했습니다.", variant: "destructive" });
    },
  });

  const submit = () => {
    setFormError("");
    saveMutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" style={{ maxWidth: 560, fontFamily: "inherit", borderRadius: 12, padding: "2rem" }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[19px]">
            <Network className="h-5 w-5 text-blue-600" />
            외부 LLM 연계
          </DialogTitle>
          <DialogDescription>
            생성 모델의 연결 정보를 등록합니다. 연결 테스트와 실제 모델 사용에는 제공자의 사용료가 발생할 수 있습니다.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 flex flex-col gap-5">
          <div className="space-y-2">
            <Label htmlFor="llm-provider">제공자</Label>
            <Select value={provider} onValueChange={(value: Provider) => setProvider(value)}>
            <SelectTrigger id="llm-provider" data-testid="select-llm-provider"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="openai-compatible">외부 OpenAI 호환 API</SelectItem>
                <SelectItem value="replit">Replit 모델</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {provider === "replit" ? (
            <div role="status" className={`flex gap-3 rounded-md border p-3 text-sm ${connectionStatus?.replitConfigured ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
              {statusLoading ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" /> : connectionStatus?.replitConfigured ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>
                {statusLoading
                  ? "Replit 모델 설정을 확인하는 중입니다."
                  : statusError
                    ? "Replit 설정 상태를 확인할 수 없습니다. 연결 상태 API를 다시 확인하세요."
                    : connectionStatus?.replitConfigured
                      ? "Replit 모델 설정이 확인되었습니다."
                      : "Replit 모델 설정이 아직 구성되지 않았습니다. 서버에 필요한 설정을 추가한 뒤 사용하세요."}
              </span>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="llm-base-url">Base URL</Label>
                <Input id="llm-base-url" data-testid="input-llm-base-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" autoComplete="url" />
                <p className="text-xs text-muted-foreground">HTTPS 주소를 입력하세요. 요청 경로 /chat/completions는 서버에서 이어 붙입니다.</p>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="llm-api-key-env">API 키 환경 변수 이름</Label>
                <Input id="llm-api-key-env" data-testid="input-llm-api-key-env" value={apiKeyEnv} onChange={(event) => setApiKeyEnv(event.target.value.toUpperCase())} placeholder="OPENAI_API_KEY" autoComplete="off" spellCheck={false} />
                <p className="text-xs text-muted-foreground">키 값은 이 화면에 입력하거나 저장하지 않습니다. 환경 변수 이름만 등록하세요.</p>
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="llm-name">모델명</Label>
              <Input id="llm-name" data-testid="input-llm-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="운영용 GPT" autoComplete="off" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="llm-model-id">모델 ID (modelPath)</Label>
              <Input id="llm-model-id" data-testid="input-llm-model-id" value={modelPath} onChange={(event) => setModelPath(event.target.value)} placeholder="gpt-4o-mini" autoComplete="off" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="llm-priority">우선순위</Label>
            <Select value={priority} onValueChange={(value: Priority) => setPriority(value)}>
              <SelectTrigger id="llm-priority"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="primary">주 모델</SelectItem>
                <SelectItem value="secondary">보조 모델</SelectItem>
                <SelectItem value="fallback">대체 모델</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {formError && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{formError}</div>}
        </div>

        <DialogFooter className="mt-5 gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saveMutation.isPending}>취소</Button>
          <Button data-testid="button-save-external-llm" onClick={submit} disabled={saveMutation.isPending || !name.trim() || !modelPath.trim()}>
            {saveMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />등록 중...</> : <><PlugZap className="mr-2 h-4 w-4" />모델 등록</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface TestSavedLlmButtonProps {
  modelId: string;
}

export function TestSavedLlmButton({ modelId }: TestSavedLlmButtonProps) {
  const { toast } = useToast();
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);
  const testMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", `/api/admin/language-models/${modelId}/test`);
      return response.json() as Promise<{ success: boolean; message: string }>;
    },
    onSuccess: (data) => {
      setResult(data);
      toast({
        title: data.success ? "연결 테스트 성공" : "연결 테스트 실패",
        description: data.message,
        variant: data.success ? "default" : "destructive",
      });
    },
    onError: (error: Error) => {
      setResult({ success: false, message: error.message || "모델 연결 테스트에 실패했습니다." });
      toast({ title: "연결 테스트 실패", description: error.message || "모델 연결 테스트에 실패했습니다.", variant: "destructive" });
    },
  });

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" variant="outline" size="sm" data-testid={`button-test-llm-${modelId}`} onClick={() => { setResult(null); testMutation.mutate(); }} disabled={testMutation.isPending}>
        {testMutation.isPending ? <><Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />테스트 중</> : <><ExternalLink className="mr-2 h-3.5 w-3.5" />연결 테스트</>}
      </Button>
      {result && (
        <span role={result.success ? "status" : "alert"} className={`max-w-full text-right text-xs ${result.success ? "text-emerald-700" : "text-red-700"}`}>
          {result.success ? "성공" : "실패"}{result.message ? ` · ${result.message}` : ""}
        </span>
      )}
    </div>
  );
}
