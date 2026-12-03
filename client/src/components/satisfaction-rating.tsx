import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Star } from "lucide-react";
import type { ResponseFeedback } from "@shared/schema";

interface SatisfactionRatingProps {
  petitionId: string;
  onSubmit?: () => void;
}

export function SatisfactionRating({ petitionId, onSubmit }: SatisfactionRatingProps) {
  const { toast } = useToast();
  const [rating, setRating] = useState<number>(0);
  const [hoveredRating, setHoveredRating] = useState<number>(0);
  const [comments, setComments] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);

  // Check if feedback already exists for this petition
  const { data: existingFeedback, isLoading: feedbackLoading } = useQuery<ResponseFeedback | null>({
    queryKey: ["/api/petitions", petitionId, "satisfaction"],
    queryFn: async () => {
      const res = await fetch(`/api/petitions/${petitionId}/satisfaction`);
      if (res.status === 404) {
        return null; // No feedback exists yet
      }
      if (!res.ok) {
        throw new Error("Failed to fetch satisfaction feedback");
      }
      return await res.json();
    },
    retry: false,
    enabled: !!petitionId,
  });

  // Set initial values from existing feedback
  useEffect(() => {
    if (existingFeedback) {
      setRating(parseInt(existingFeedback.satisfactionScore || "0"));
      setComments(existingFeedback.satisfactionComments || "");
      setHasSubmitted(true);
    }
  }, [existingFeedback]);

  const handleSubmit = async () => {
    if (rating === 0) {
      toast({
        title: "평가를 선택해 주세요",
        description: "만족도를 선택한 후 제출해 주세요.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      await apiRequest("POST", `/api/petitions/${petitionId}/satisfaction`, {
        score: rating.toString(),
        comments: comments || null,
      });

      toast({
        title: "평가 완료",
        description: "소중한 의견 감사합니다. AI 답변 개선에 활용하겠습니다.",
      });

      setHasSubmitted(true);
      onSubmit?.();
    } catch (error) {
      toast({
        title: "평가 제출 실패",
        description: "평가 제출 중 오류가 발생했습니다.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (feedbackLoading) {
    return (
      <Card>
        <CardContent className="pt-6">
          <div className="text-center text-gray-500">
            평가 정보를 불러오는 중...
          </div>
        </CardContent>
      </Card>
    );
  }

  if (hasSubmitted || existingFeedback) {
    return (
      <Card className="border-green-200 bg-green-50 dark:bg-green-900/20">
        <CardHeader>
          <CardTitle className="text-green-800 dark:text-green-300">평가 완료</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-green-700 dark:text-green-300">만족도:</span>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((score) => (
                <Star
                  key={score}
                  className={`h-5 w-5 ${
                    score <= rating
                      ? "fill-yellow-400 text-yellow-400"
                      : "text-gray-300"
                  }`}
                />
              ))}
            </div>
            <span className="text-sm text-green-600 dark:text-green-400">
              ({rating === 1 && "매우 불만족"}
              {rating === 2 && "불만족"}
              {rating === 3 && "보통"}
              {rating === 4 && "만족"}
              {rating === 5 && "매우 만족"})
            </span>
          </div>
          {comments && (
            <div className="pt-2 border-t border-green-200">
              <p className="text-sm font-medium text-green-700 dark:text-green-300 mb-1">의견:</p>
              <p className="text-sm text-green-600 dark:text-green-400">{comments}</p>
            </div>
          )}
          <p className="text-sm text-green-600 dark:text-green-400 pt-2">
            ✓ 소중한 의견 감사합니다. AI 답변 개선에 활용하겠습니다.
          </p>
        </CardContent>
      </Card>
    );
  }

  const getRatingLabel = (score: number): string => {
    switch (score) {
      case 1: return "매우 불만족";
      case 2: return "불만족";
      case 3: return "보통";
      case 4: return "만족";
      case 5: return "매우 만족";
      default: return "";
    }
  };

  return (
    <Card role="region" aria-labelledby="satisfaction-title">
      <CardHeader>
        <CardTitle id="satisfaction-title">AI 답변 만족도 평가</CardTitle>
        <CardDescription>
          AI가 생성한 답변에 대한 만족도를 평가해 주세요. 여러분의 피드백은 AI 성능 개선에 활용됩니다.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">만족도 (1~5점)</legend>
          <div 
            className="flex gap-2" 
            role="radiogroup" 
            aria-label="만족도 선택"
            aria-describedby="rating-description"
          >
            {[1, 2, 3, 4, 5].map((score) => (
              <button
                key={score}
                type="button"
                role="radio"
                aria-checked={rating === score}
                aria-label={`${score}점 - ${getRatingLabel(score)}`}
                onClick={() => setRating(score)}
                onMouseEnter={() => setHoveredRating(score)}
                onMouseLeave={() => setHoveredRating(0)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' && score < 5) setRating(score + 1);
                  if (e.key === 'ArrowLeft' && score > 1) setRating(score - 1);
                }}
                className="transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-gov-primary focus:ring-offset-2 rounded"
                data-testid={`rating-star-${score}`}
              >
                <Star
                  className={`h-8 w-8 ${
                    score <= (hoveredRating || rating)
                      ? "fill-yellow-400 text-yellow-400"
                      : "text-gray-300"
                  }`}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
          <p 
            id="rating-description" 
            className="text-sm text-gray-600 dark:text-gray-400"
            aria-live="polite"
          >
            {rating > 0 ? `선택됨: ${rating}점 - ${getRatingLabel(rating)}` : "별점을 선택해 주세요"}
          </p>
        </fieldset>

        <div className="space-y-2">
          <label htmlFor="satisfaction-comments-input" className="text-sm font-medium">
            의견 (선택사항)
          </label>
          <Textarea
            id="satisfaction-comments-input"
            placeholder="AI 답변에 대한 의견이나 개선사항을 자유롭게 작성해 주세요."
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            rows={3}
            data-testid="satisfaction-comments"
            aria-describedby="comments-hint"
          />
          <p id="comments-hint" className="text-xs text-gray-500">
            작성하신 의견은 AI 성능 개선에 활용됩니다.
          </p>
        </div>

        <Button
          onClick={handleSubmit}
          disabled={isSubmitting || rating === 0}
          className="w-full"
          data-testid="button-submit-satisfaction"
          aria-label={isSubmitting ? "평가 제출 중" : "만족도 평가 제출"}
        >
          {isSubmitting ? "제출 중..." : "평가 제출"}
        </Button>
      </CardContent>
    </Card>
  );
}
