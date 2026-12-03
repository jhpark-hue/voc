import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Activity,
  BarChart3,
  Clock,
  Database,
  Zap,
  TrendingUp,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft
} from "lucide-react";

interface BenchmarkResult {
  test_name: string;
  data_size: number;
  basic_performance: {
    processing_time_ms: number;
    features: string[];
  };
  ai_performance: {
    processing_time_ms: number;
    features: string[];
  };
  comparison: {
    speedup_factor: number;
    time_difference_ms: number;
    ai_overhead_percentage: number;
  };
  quality_metrics?: {
    basic_keywords: number;
    ai_keywords: number;
    basic_insights: number;
    ai_insights: number;
  };
}

interface BenchmarkData {
  timestamp: string;
  total_petitions: number;
  tests_performed: BenchmarkResult[];
  overall_summary: {
    avg_ai_overhead_percentage: number;
    avg_speedup_factor: number;
    total_basic_time_ms: number;
    total_ai_time_ms: number;
  };
  recommendations: string[];
}

export default function PerformanceBenchmark() {
  const [isRunning, setIsRunning] = useState(false);
  
  const { data: benchmarkData, refetch, isLoading } = useQuery<{ success: boolean; data: BenchmarkData; benchmark_duration_ms: number }>({
    queryKey: ['/api/benchmark/performance'],
    enabled: false // Don't run automatically
  });

  const handleRunBenchmark = async () => {
    setIsRunning(true);
    await refetch();
    setIsRunning(false);
  };

  const formatTime = (ms: number) => {
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  const getOverheadColor = (overhead: number) => {
    if (overhead < 500) return "text-green-600 dark:text-green-400";
    if (overhead < 2000) return "text-yellow-600 dark:text-yellow-400";
    return "text-red-600 dark:text-red-400";
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto px-4 py-8 max-w-7xl">
        {/* Header */}
        <div className="mb-8">
          <Link href="/dashboard">
            <Button variant="ghost" className="mb-4 gap-2" data-testid="button-back">
              <ArrowLeft className="w-4 h-4" />
              대시보드로 돌아가기
            </Button>
          </Link>
          
          <div className="flex items-center justify-between mb-4">
            <div>
              <h1 className="text-4xl font-bold tracking-tight flex items-center gap-3 text-foreground">
                <Activity className="w-10 h-10 text-primary" />
                성능 벤치마크
              </h1>
              <p className="text-muted-foreground mt-2 text-lg">
                AI 분석과 기본 통계 처리의 성능 비교
              </p>
            </div>
            
            <Button
              onClick={handleRunBenchmark}
              disabled={isRunning || isLoading}
              size="lg"
              className="gap-2"
              data-testid="button-run-benchmark"
            >
              {isRunning ? (
                <>
                  <Activity className="w-4 h-4 animate-spin" />
                  실행 중...
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4" />
                  벤치마크 실행
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Summary Cards */}
        {benchmarkData?.success && benchmarkData.data && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
              <Card className="bg-card border-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium text-muted-foreground">총 민원 수</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2">
                    <div className="text-3xl font-bold text-foreground">{benchmarkData.data.total_petitions}</div>
                    <Database className="w-4 h-4 text-muted-foreground" />
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-card border-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium text-muted-foreground">테스트 수</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2">
                    <div className="text-3xl font-bold text-foreground">{benchmarkData.data.tests_performed.length}</div>
                    <CheckCircle2 className="w-4 h-4 text-green-500" />
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-card border-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium text-muted-foreground">평균 AI 오버헤드</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2">
                    <div className={`text-3xl font-bold ${getOverheadColor(benchmarkData.data.overall_summary.avg_ai_overhead_percentage)}`}>
                      {benchmarkData.data.overall_summary.avg_ai_overhead_percentage.toFixed(0)}%
                    </div>
                    <TrendingUp className="w-4 h-4 text-muted-foreground" />
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-card border-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium text-muted-foreground">평균 속도 차이</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2">
                    <div className="text-3xl font-bold text-foreground">{benchmarkData.data.overall_summary.avg_speedup_factor.toFixed(1)}x</div>
                    <Clock className="w-4 h-4 text-muted-foreground" />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Test Results */}
            <div className="space-y-6 mb-8">
              {benchmarkData.data.tests_performed.map((test, index) => (
                <Card key={index} className="bg-card border-border">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle className="text-xl text-foreground">{test.test_name}</CardTitle>
                        <CardDescription className="mt-1">
                          데이터 크기: {test.data_size}개 민원
                        </CardDescription>
                      </div>
                      <Badge variant={test.comparison.ai_overhead_percentage > 2000 ? "destructive" : "secondary"} className="text-sm">
                        AI 오버헤드: {test.comparison.ai_overhead_percentage.toFixed(0)}%
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    {/* Performance Comparison */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {/* Basic Performance */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="font-semibold text-foreground">기본 통계 처리</h3>
                          <Badge variant="outline" className="bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
                            {formatTime(test.basic_performance.processing_time_ms)}
                          </Badge>
                        </div>
                        <ul className="space-y-2 text-sm">
                          {test.basic_performance.features.map((feature, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-muted-foreground">
                              <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0 text-blue-500" />
                              <span>{feature}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* AI Performance */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="font-semibold text-foreground">AI 기반 분석</h3>
                          <Badge variant="outline" className="bg-purple-50 dark:bg-purple-950 text-purple-700 dark:text-purple-300">
                            {formatTime(test.ai_performance.processing_time_ms)}
                          </Badge>
                        </div>
                        <ul className="space-y-2 text-sm">
                          {test.ai_performance.features.map((feature, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-muted-foreground">
                              <Zap className="w-4 h-4 mt-0.5 flex-shrink-0 text-purple-500" />
                              <span>{feature}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <Separator />

                    {/* Quality Metrics */}
                    {test.quality_metrics && (
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        <div className="text-center p-3 bg-muted rounded-lg">
                          <div className="text-2xl font-bold text-foreground">{test.quality_metrics.basic_keywords}</div>
                          <div className="text-xs text-muted-foreground mt-1">기본 키워드</div>
                        </div>
                        <div className="text-center p-3 bg-muted rounded-lg">
                          <div className="text-2xl font-bold text-primary">{test.quality_metrics.ai_keywords}</div>
                          <div className="text-xs text-muted-foreground mt-1">AI 키워드</div>
                        </div>
                        <div className="text-center p-3 bg-muted rounded-lg">
                          <div className="text-2xl font-bold text-foreground">{test.quality_metrics.basic_insights}</div>
                          <div className="text-xs text-muted-foreground mt-1">기본 인사이트</div>
                        </div>
                        <div className="text-center p-3 bg-muted rounded-lg">
                          <div className="text-2xl font-bold text-primary">{test.quality_metrics.ai_insights}</div>
                          <div className="text-xs text-muted-foreground mt-1">AI 인사이트</div>
                        </div>
                      </div>
                    )}

                    {/* Time Difference */}
                    <div className="flex items-center justify-between p-4 bg-muted rounded-lg">
                      <span className="text-sm font-medium text-foreground">처리 시간 차이</span>
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-bold text-foreground">
                          +{formatTime(test.comparison.time_difference_ms)}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          ({test.comparison.speedup_factor.toFixed(1)}x 느림)
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Recommendations */}
            <Card className="bg-gradient-to-br from-primary/5 to-primary/10 border-primary/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-foreground">
                  <AlertCircle className="w-5 h-5 text-primary" />
                  권장 사항
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {benchmarkData.data.recommendations.map((rec, idx) => (
                    <li key={idx} className="flex items-start gap-3 text-foreground">
                      <ArrowRight className="w-5 h-5 mt-0.5 flex-shrink-0 text-primary" />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            {/* Benchmark Info */}
            <div className="mt-6 text-center text-sm text-muted-foreground">
              <p>
                벤치마크 실행 시간: {formatTime(benchmarkData.benchmark_duration_ms)} | 
                실행 일시: {new Date(benchmarkData.data.timestamp).toLocaleString('ko-KR')}
              </p>
            </div>
          </>
        )}

        {/* Empty State */}
        {!benchmarkData?.success && !isRunning && (
          <Card className="border-dashed border-2 border-border">
            <CardContent className="flex flex-col items-center justify-center py-16">
              <BarChart3 className="w-16 h-16 text-muted-foreground mb-4" />
              <h3 className="text-xl font-semibold mb-2 text-foreground">벤치마크를 실행하세요</h3>
              <p className="text-muted-foreground text-center max-w-md mb-6">
                AI 분석과 기본 통계 처리의 성능 차이를 측정하고 비교합니다.
                실제 민원 데이터를 기반으로 정확한 성능 분석을 제공합니다.
              </p>
              <Button onClick={handleRunBenchmark} size="lg" className="gap-2">
                <Zap className="w-4 h-4" />
                벤치마크 시작
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
