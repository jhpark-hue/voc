import { apiRequest, queryClient } from "@/lib/queryClient";

type ToastInput = {
  variant?: "default" | "destructive";
  title: string;
  description: string;
};

type ShowToast = (toast: ToastInput) => unknown;

export function createUpdateSettingMutationOptions({
  request = apiRequest,
  invalidateSettings = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/aicc/settings"] }),
  showToast,
}: {
  request?: typeof apiRequest;
  invalidateSettings?: () => unknown;
  showToast: ShowToast;
}) {
  return {
    mutationFn: async ({ id, isEnabled }: { id: string; isEnabled: string }) => {
      return await request("PATCH", `/api/aicc/settings/${id}`, { isEnabled });
    },
    onSuccess: () => {
      invalidateSettings();
      showToast({ title: "설정 변경 완료", description: "AICC 설정이 업데이트되었습니다." });
    },
    onError: (error: Error) => {
      showToast({
        variant: "destructive",
        title: "설정 변경 실패",
        description: error.message || "설정 변경 중 오류가 발생했습니다.",
      });
    },
  };
}