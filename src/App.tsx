import { Toaster } from 'sonner';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import LoginModal from './auth/LoginModal';
import ChatPage from './pages/ChatPage';
import SharePage from './pages/SharePage';

export default function App() {
  return (
    <AuthProvider>
      {/* Mounted before the router so its subscription is live for toasts
          fired in page mount effects (e.g. social OAuth result toasts). */}
      <Toaster position="bottom-center" richColors />
      <BrowserRouter>
        <Routes>
          <Route path="/share/:token" element={<SharePage />} />
          <Route path="*" element={<ChatPage />} />
        </Routes>
        <LoginModal />
      </BrowserRouter>
    </AuthProvider>
  );
}
