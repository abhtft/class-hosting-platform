import { lazy, Suspense } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Loading } from '@/components/ui/states';
import { AskHost } from '@/components/shell/AskHost';
import { Toaster } from '@/components/shell/Toaster';
import { legacyHash, useRoute } from '@/lib/router';
import { GoogleReturn } from './pages/GoogleReturn';
import { Landing } from './pages/Landing';
import { NotFound } from './pages/NotFound';
import { TeacherApp } from './pages/teacher/TeacherApp';
import { StudentApp } from './pages/student/StudentApp';
import { ClientLeadsApp } from './pages/client/ClientLeads';

// the style guide is only in development builds
const StyleGuide = import.meta.env.DEV ? lazy(() => import('./pages/StyleGuide')) : null;

// An old #/teacher or #/student link opens the same screen; the address bar shows the new address (business rename, D5).
function fixLegacyAddress() {
  const next = legacyHash(location.hash);
  if (next) history.replaceState(null, '', next);
}

export function App() {
  fixLegacyAddress();
  const route = useRoute();
  const top = route.parts[0] ?? '';
  let page;
  if (top === '') page = <Landing />;
  else if (top === 'admin') page = <TeacherApp />;
  else if (top === 'workspace') page = <StudentApp />;
  else if (top === 'signin') page = <GoogleReturn />;
  else if (top === 'leads') page = <ClientLeadsApp />; // a business's own leads (docs/LEADS.md, "Client access")
  else if (top === 'ui' && StyleGuide) page = <Suspense fallback={<Loading />}><StyleGuide /></Suspense>;
  else page = <main id="main" className="p-8"><NotFound /></main>;
  return (
    <TooltipProvider>
      {page}
      <AskHost />
      <Toaster />
    </TooltipProvider>
  );
}
