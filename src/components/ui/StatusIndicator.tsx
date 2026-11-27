import { CalendarClock, CheckCircle2, Clock, ShieldCheck, XCircle } from 'lucide-react';
import type { AppointmentStatus } from '../../types/carepulse';

export function StatusIndicator({ status }: { status: AppointmentStatus }) {
  switch (status) {
    case 'Confirmed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
          Confirmed
        </span>
      );
    case 'Scheduled':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 whitespace-nowrap">
          <CalendarClock className="h-3.5 w-3.5 text-sky-600 shrink-0" aria-hidden="true" />
          Scheduled
        </span>
      );
    case 'Pending':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
          Pending
        </span>
      );
    case 'Completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 whitespace-nowrap">
          <ShieldCheck className="h-3.5 w-3.5 text-teal-600 shrink-0" aria-hidden="true" />
          Completed
        </span>
      );
    case 'Cancelled':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap">
          <XCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" aria-hidden="true" />
          Cancelled
        </span>
      );
  }
}
