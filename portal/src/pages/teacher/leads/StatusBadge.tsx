import { Badge, type BadgeProps } from '@/components/ui/badge';
import { LEAD_WORDS } from '@/lib/lead-words';
import type { Status } from '@/lib/lead-model';

const TONE: Record<Status, BadgeProps['tone']> = { new: 'warning', contacted: 'neutral', qualified: 'strong', won: 'success', lost: 'outline', spam: 'danger' };

export const StatusBadge = ({ status }: { status: Status }) => <Badge tone={TONE[status] ?? 'neutral'}>{LEAD_WORDS.statuses[status] ?? status}</Badge>;
