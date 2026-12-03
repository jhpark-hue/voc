import { Switch, Route, Redirect, useLocation } from "wouter";
import { useState, useEffect } from "react";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import NotFound from "@/pages/not-found";
import PetitionSystem from "@/pages/petition-system";
import PetitionList from "@/pages/petition-list";
import CompletedPetitions from "@/pages/completed-petitions";
import Dashboard from "@/pages/dashboard";
import PerformanceBenchmark from "@/pages/performance-benchmark";
import AdminLogin from "@/pages/admin-login";
import AdminDashboard from "@/pages/admin-dashboard";
import LoginPage from "@/pages/login";
import PetitionDetail from "@/pages/petition-detail";
import Settings from "@/pages/settings";
import AiccSettings from "@/pages/aicc-settings";
import AiccChat from "@/pages/aicc-chat";
import CustomerChat from "@/pages/customer-chat";
import RealtimeDashboard from "@/pages/realtime-dashboard";

function ProtectedRoute({ component: Component, requireAdmin = false }: { component: React.ComponentType; requireAdmin?: boolean }) {
  const { user, isLoading } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (isLoading) return;
    
    if (!user) {
      setLocation("/login");
      return;
    }
    
    if (requireAdmin && user.role !== "admin") {
      setLocation("/");
      return;
    }
  }, [user, isLoading, requireAdmin, setLocation]);

  if (isLoading) {
    return <div className="flex items-center justify-center min-h-screen">로딩 중...</div>;
  }

  // Derive shouldRender synchronously from current auth state
  const shouldRender = user && (!requireAdmin || user.role === "admin");

  if (!shouldRender) {
    return null;
  }

  return <Component />;
}

function Router() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <div className="flex items-center justify-center min-h-screen">로딩 중...</div>;
  }

  return (
    <Switch>
      <Route path="/login" component={LoginPage} />
      <Route path="/customer-chat" component={CustomerChat} />
      <Route path="/aicc/customer-chat" component={CustomerChat} />
      <Route path="/">{() => <ProtectedRoute component={PetitionList} />}</Route>
      <Route path="/petition/:id">{() => <ProtectedRoute component={PetitionDetail} />}</Route>
      <Route path="/petition-form">{() => <ProtectedRoute component={PetitionSystem} />}</Route>
      <Route path="/completed-petitions">{() => <ProtectedRoute component={CompletedPetitions} />}</Route>
      <Route path="/realtime-dashboard">{() => <ProtectedRoute component={RealtimeDashboard} />}</Route>
      <Route path="/dashboard">{() => <ProtectedRoute component={Dashboard} requireAdmin />}</Route>
      <Route path="/performance-benchmark">{() => <ProtectedRoute component={PerformanceBenchmark} requireAdmin />}</Route>
      <Route path="/admin-login" component={AdminLogin} />
      <Route path="/admin">{() => <ProtectedRoute component={AdminDashboard} requireAdmin />}</Route>
      <Route path="/settings">{() => <ProtectedRoute component={Settings} />}</Route>
      <Route path="/aicc/settings">{() => <ProtectedRoute component={AiccSettings} requireAdmin />}</Route>
      <Route path="/aicc/chat">{() => <ProtectedRoute component={AiccChat} requireAdmin />}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
