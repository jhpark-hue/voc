import { useRef, useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Eraser, Download, Upload, Pen, RotateCcw, Check } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface SignatureCanvasProps {
  onSave: (signatureData: string, signatureType: "drawn" | "uploaded") => void;
  existingSignature?: string;
  width?: number;
  height?: number;
}

export function SignatureCanvas({ 
  onSave, 
  existingSignature,
  width = 400,
  height = 200 
}: SignatureCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("draw");
  const { toast } = useToast();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (existingSignature) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        setHasDrawn(true);
      };
      img.src = existingSignature;
    }
  }, [existingSignature]);

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    setIsDrawing(true);
    const rect = canvas.getBoundingClientRect();
    
    let clientX: number, clientY: number;
    if ("touches" in e) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    const x = (clientX - rect.left) * (canvas.width / rect.width);
    const y = (clientY - rect.top) * (canvas.height / rect.height);

    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    
    let clientX: number, clientY: number;
    if ("touches" in e) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    const x = (clientX - rect.left) * (canvas.width / rect.width);
    const y = (clientY - rect.top) * (canvas.height / rect.height);

    ctx.lineTo(x, y);
    ctx.stroke();
    setHasDrawn(true);
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast({
        title: "오류",
        description: "이미지 파일만 업로드할 수 있습니다.",
        variant: "destructive"
      });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: "오류",
        description: "파일 크기가 5MB를 초과합니다.",
        variant: "destructive"
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setUploadedImage(dataUrl);

      const canvas = canvasRef.current;
      if (!canvas) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const img = new Image();
      img.onload = () => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        const scale = Math.min(
          canvas.width / img.width,
          canvas.height / img.height
        );
        const x = (canvas.width - img.width * scale) / 2;
        const y = (canvas.height - img.height * scale) / 2;
        
        ctx.drawImage(img, x, y, img.width * scale, img.height * scale);
        setHasDrawn(true);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const saveSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!hasDrawn && !uploadedImage) {
      toast({
        title: "서명 필요",
        description: "서명을 그리거나 이미지를 업로드해주세요.",
        variant: "destructive"
      });
      return;
    }

    const signatureData = canvas.toDataURL("image/png");
    const signatureType = activeTab === "upload" ? "uploaded" : "drawn";
    onSave(signatureData, signatureType);
  };

  const downloadSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasDrawn) return;

    const link = document.createElement("a");
    link.download = "signature.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  return (
    <Card className="w-full max-w-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Pen className="h-5 w-5" />
          전자 서명
        </CardTitle>
        <CardDescription>
          마우스나 터치로 서명을 그리거나, 서명 이미지를 업로드하세요.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="draw" className="flex items-center gap-2" data-testid="tab-draw">
              <Pen className="h-4 w-4" />
              직접 그리기
            </TabsTrigger>
            <TabsTrigger value="upload" className="flex items-center gap-2" data-testid="tab-upload">
              <Upload className="h-4 w-4" />
              이미지 업로드
            </TabsTrigger>
          </TabsList>

          <TabsContent value="draw" className="mt-4">
            <div className="space-y-4">
              <div 
                className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-2 bg-white"
                style={{ touchAction: "none" }}
              >
                <canvas
                  ref={canvasRef}
                  width={width}
                  height={height}
                  className="w-full cursor-crosshair rounded"
                  onMouseDown={startDrawing}
                  onMouseMove={draw}
                  onMouseUp={stopDrawing}
                  onMouseLeave={stopDrawing}
                  onTouchStart={startDrawing}
                  onTouchMove={draw}
                  onTouchEnd={stopDrawing}
                  data-testid="signature-canvas"
                />
              </div>
              <p className="text-sm text-muted-foreground text-center">
                위 영역에 서명을 그려주세요
              </p>
            </div>
          </TabsContent>

          <TabsContent value="upload" className="mt-4">
            <div className="space-y-4">
              <div className="grid w-full items-center gap-1.5">
                <Label htmlFor="signature-image">서명 이미지</Label>
                <Input
                  id="signature-image"
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  data-testid="signature-upload-input"
                />
              </div>
              {uploadedImage && (
                <div className="border rounded-lg p-2 bg-white">
                  <canvas
                    ref={canvasRef}
                    width={width}
                    height={height}
                    className="w-full rounded"
                    data-testid="signature-preview"
                  />
                </div>
              )}
              <p className="text-sm text-muted-foreground">
                PNG, JPG, GIF 형식 (최대 5MB)
              </p>
            </div>
          </TabsContent>
        </Tabs>

        <div className="flex justify-between mt-6">
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={clearCanvas}
              className="flex items-center gap-1"
              data-testid="btn-clear-signature"
            >
              <Eraser className="h-4 w-4" />
              지우기
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={downloadSignature}
              disabled={!hasDrawn}
              className="flex items-center gap-1"
              data-testid="btn-download-signature"
            >
              <Download className="h-4 w-4" />
              다운로드
            </Button>
          </div>
          <Button
            onClick={saveSignature}
            disabled={!hasDrawn && !uploadedImage}
            className="flex items-center gap-1"
            data-testid="btn-save-signature"
          >
            <Check className="h-4 w-4" />
            서명 저장
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

interface SignatureDisplayProps {
  signatureData: string | null;
  approverName?: string;
  timestamp?: Date;
  className?: string;
}

export function SignatureDisplay({ 
  signatureData, 
  approverName,
  timestamp,
  className = ""
}: SignatureDisplayProps) {
  if (!signatureData) {
    return (
      <div className={`flex items-center justify-center p-4 border-2 border-dashed rounded-lg ${className}`}>
        <span className="text-muted-foreground text-sm">서명 없음</span>
      </div>
    );
  }

  return (
    <div className={`relative border rounded-lg bg-white overflow-hidden ${className}`}>
      <img 
        src={signatureData} 
        alt="전자 서명"
        className="w-full h-auto object-contain"
        data-testid="signature-display-image"
      />
      {(approverName || timestamp) && (
        <div className="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-xs p-1 text-center">
          {approverName && <span>{approverName}</span>}
          {approverName && timestamp && <span className="mx-1">|</span>}
          {timestamp && <span>{new Date(timestamp).toLocaleString("ko-KR")}</span>}
        </div>
      )}
    </div>
  );
}
