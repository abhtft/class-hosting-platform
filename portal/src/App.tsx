import { lazy, Suspense } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Loading } from '@/components/ui/states';
import { Toaster } from '@/components/shell/Toaster';
import { useRoute } from '@/lib/router';
import { Landing } from './pages/Landing';
import { NotFound } from './pages/NotFound';
import { TeacherApp } from './pages/teacher/TeacherApp';
import { StudentApp } from './pages/student/StudentApp';

// the style guide is only in development builds
const StyleGuide = import.meta.env.DEV ? lazy(() => import('./pages/StyleGuide')) : null;

export function App() {
  const route = useRoute();
  const top = route.parts[0] ?? '';
  let page;
  if (top === '') page = <Landing />;
  else if (top === 'teacher') page = <TeacherApp />;
  else if (top === 'student') page = <StudentApp />;
  else if (top === 'ui' && StyleGuide) page = <Suspense fallback={<Loading />}><StyleGuide /></Suspense>;
  else page = <main id="main" className="p-8"><NotFound /></main>;
  return (
    <TooltipProvider>
      {page}
      <Toaster />
    </TooltipProvider>
  );
}
