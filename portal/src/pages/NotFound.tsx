import { Empty } from '@/components/ui/states';
import { Button } from '@/components/ui/button';
import { S } from '@/lib/strings';

export function NotFound() {
  return <Empty title={S.errors.notFound} action={<Button asChild variant="outline"><a href="#/">{S.app.name}</a></Button>} />;
}
