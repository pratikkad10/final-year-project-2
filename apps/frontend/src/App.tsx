import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { RequireAdmin, RequireAuth } from '@/components/RequireAuth';
import {
  ForgotPasswordPage,
  LoginPage,
  OAuthCallbackPage,
  RegisterPage,
  ResetPasswordPage,
  TwoFactorPage,
  VerifyEmailPage,
  VerifyPendingPage,
} from '@/pages/auth/AuthPages';
import { DashboardPage } from '@/pages/DashboardPage';
import { JudgmentsPage } from '@/pages/judgments/JudgmentsPage';
import { UploadPage } from '@/pages/judgments/UploadPage';
import { JudgmentDetailPage } from '@/pages/judgments/JudgmentDetailPage';
import { CollectionsPage } from '@/pages/judgments/CollectionsPage';
import { ProcessingPage } from '@/pages/judgments/ProcessingPage';
import { SearchHistoryPage, SearchPage } from '@/pages/search/SearchPages';
import { AssistantPage, ChatPage, NewConversationPage } from '@/pages/assistant/AssistantPages';
import { ComparePage, EntitiesPage, SummaryPage, TimelinePage } from '@/pages/analysis/AnalysisPages';
import {
  AcceptProjectInvitePage,
  CitationsPage,
  NotesPage,
  ProjectDetailPage,
  ProjectsPage,
  SharedProjectPage,
} from '@/pages/workspace/WorkspacePages';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { AdminPage } from '@/pages/admin/AdminPage';
import { NotFoundPage } from '@/pages/NotFoundPage';

export default function App() {
  return (
    <Routes>
      <Route path="/auth/login" element={<LoginPage />} />
      <Route path="/auth/register" element={<RegisterPage />} />
      <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/auth/verify-pending" element={<VerifyPendingPage />} />
      <Route path="/auth/two-factor" element={<TwoFactorPage />} />
      <Route path="/auth/callback" element={<OAuthCallbackPage />} />
      <Route path="/share/project/:slug" element={<SharedProjectPage />} />
      <Route path="/share/invite/:token" element={<AcceptProjectInvitePage />} />

      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route index element={<DashboardPage />} />

          <Route path="/judgments" element={<JudgmentsPage />} />
          <Route path="/judgments/upload" element={<UploadPage />} />
          <Route path="/judgments/collections" element={<CollectionsPage />} />
          <Route path="/judgments/processing" element={<ProcessingPage />} />
          <Route path="/judgments/:id" element={<JudgmentDetailPage />} />

          <Route path="/search" element={<SearchPage />} />
          <Route path="/search/advanced" element={<SearchPage advanced />} />
          <Route path="/search/history" element={<SearchHistoryPage />} />

          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/assistant/new" element={<NewConversationPage />} />
          <Route path="/assistant/:id" element={<ChatPage />} />

          <Route path="/analysis/summary" element={<SummaryPage />} />
          <Route path="/analysis/compare" element={<ComparePage />} />
          <Route path="/analysis/entities" element={<EntitiesPage />} />
          <Route path="/analysis/timeline" element={<TimelinePage />} />

          <Route path="/workspace/projects" element={<ProjectsPage />} />
          <Route path="/workspace/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/workspace/citations" element={<CitationsPage />} />
          <Route path="/workspace/notes" element={<NotesPage />} />

          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route
            path="/admin"
            element={
              <RequireAdmin>
                <AdminPage />
              </RequireAdmin>
            }
          />

          <Route path="/login" element={<Navigate to="/auth/login" replace />} />
          <Route path="/dashboard" element={<Navigate to="/" replace />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
