import { Badge, type BadgeProps } from '@/components/ui/badge';
import { S } from '@/lib/strings';
import type { Status } from '@/lib/leads';

const TONE: Record<Status, BadgeProps['tone']> = { new: 'warning', contacted: 'neutral', qualified: 'strong', won: 'success', lost: 'outline', spam: 'danger' };

export const StatusBadge = ({ status }: { status: Status }) => <Badge tone={TONE[status] ?? 'neutral'}>{S.leads.statuses[status] ?? status}</Badge>;
