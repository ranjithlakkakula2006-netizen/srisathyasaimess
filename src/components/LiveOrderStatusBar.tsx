import React from 'react';
import {
  Clock,
  CheckCircle2,
  ChefHat,
  Bike,
  PackageCheck,
  XCircle,
  ChevronRight,
  X,
} from 'lucide-react';
import { Order, OrderStatus } from '../types/restaurant';

interface LiveOrderStatusBarProps {
  order: Order | null;
  onTrackDetails: (orderNumber: string) => void;
  onDismiss?: () => void;
}

const STEP_ORDER: { key: OrderStatus; shortLabel: string }[] = [
  { key: 'new', shortLabel: 'Placed' },
  { key: 'confirmed', shortLabel: 'Confirmed' },
  { key: 'preparing', shortLabel: 'Preparing' },
  { key: 'out_for_delivery', shortLabel: 'Out for Delivery' },
  { key: 'delivered', shortLabel: 'Delivered' },
];

function getStatusMeta(status: OrderStatus) {
  switch (status) {
    case 'confirmed':
      return {
        label: 'Order Confirmed',
        subtext: 'Accepted by our kitchen team',
        badgeClass: 'bg-indigo-100 text-indigo-900 border-indigo-300',
        containerClass: 'bg-[#FAF7F2] border-[#C8792C]/40 text-[#3D2D1F]',
        iconWrapClass: 'bg-indigo-600 text-white',
        Icon: CheckCircle2,
      };
    case 'preparing':
      return {
        label: 'Preparing Your Food',
        subtext: 'Freshly cooking in Sri Sathya Sai Mess kitchen',
        badgeClass: 'bg-amber-100 text-amber-950 border-amber-300',
        containerClass: 'bg-amber-50/95 border-amber-400/70 text-stone-900',
        iconWrapClass: 'bg-[#C8792C] text-white',
        Icon: ChefHat,
      };
    case 'out_for_delivery':
      return {
        label: 'Out for Delivery',
        subtext: 'Your order is on the way to your doorstep!',
        badgeClass: 'bg-blue-600 text-white border-blue-700',
        containerClass: 'bg-blue-50/95 border-blue-400 text-stone-900',
        iconWrapClass: 'bg-blue-600 text-white animate-pulse',
        Icon: Bike,
      };
    case 'delivered':
      return {
        label: 'Delivered ✓',
        subtext: 'Your order has been delivered. Enjoy your meal!',
        badgeClass: 'bg-emerald-600 text-white border-emerald-700',
        containerClass: 'bg-emerald-50/95 border-emerald-400 text-stone-900',
        iconWrapClass: 'bg-emerald-600 text-white',
        Icon: PackageCheck,
      };
    case 'cancelled':
      return {
        label: 'Order Cancelled',
        subtext: 'This order was cancelled',
        badgeClass: 'bg-red-100 text-red-900 border-red-300',
        containerClass: 'bg-red-50/95 border-red-300 text-stone-900',
        iconWrapClass: 'bg-red-600 text-white',
        Icon: XCircle,
      };
    case 'new':
    default:
      return {
        label: 'Order Placed',
        subtext: 'Sent to kitchen • Live status updates automatically',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
        containerClass: 'bg-[#FAF7F2] border-[#DFCFC0] text-[#3D2D1F]',
        iconWrapClass: 'bg-[#5B4632] text-[#F4D9A0]',
        Icon: Clock,
      };
  }
}

export const LiveOrderStatusBar: React.FC<LiveOrderStatusBarProps> = ({
  order,
  onTrackDetails,
  onDismiss,
}) => {
  if (!order) return null;

  const meta = getStatusMeta(order.order_status);
  const StatusIcon = meta.Icon;
  const activeStepIndex = STEP_ORDER.findIndex((s) => s.key === order.order_status);
  const isTerminal = order.order_status === 'delivered' || order.order_status === 'cancelled';

  return (
    <div
      role="status"
      aria-live="polite"
      className="px-3 sm:px-6 pt-3 pb-1 max-w-7xl mx-auto w-full"
    >
      <div
        className={`rounded-2xl border shadow-sm px-3.5 py-3 sm:px-5 sm:py-3.5 transition-all duration-300 ${meta.containerClass}`}
      >
        <div className="flex items-center justify-between gap-2.5 sm:gap-4">
          {/* Left: Status Icon + Live Status Copy */}
          <button
            type="button"
            onClick={() => onTrackDetails(order.order_number)}
            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
          >
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${meta.iconWrapClass}`}
            >
              <StatusIcon className="w-5 h-5" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="font-mono text-xs font-extrabold text-[#5B4632]">
                  #{order.order_number}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold uppercase tracking-wide ${meta.badgeClass}`}
                >
                  {!isTerminal && (
                    <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />
                  )}
                  <span>{meta.label}</span>
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-stone-700 font-medium truncate mt-0.5">
                {meta.subtext}
              </p>
            </div>
          </button>

          {/* Right: Track Button + Optional Dismiss */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onTrackDetails(order.order_number)}
              className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-[#5B4632] hover:bg-[#3F3021] text-[#F4D9A0] text-[11px] sm:text-xs font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Track</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {isTerminal && onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-black/5 transition-colors cursor-pointer"
                aria-label="Dismiss order status notification"
                title="Dismiss"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Compact 5-step progress strip visible on customer phone & desktop */}
        {order.order_status !== 'cancelled' && (
          <div className="mt-2.5 pt-2.5 border-t border-black/10 grid grid-cols-5 gap-1">
            {STEP_ORDER.map((step, idx) => {
              const isCompleted = activeStepIndex > idx || order.order_status === 'delivered';
              const isCurrent = activeStepIndex === idx && order.order_status !== 'delivered';
              return (
                <div key={step.key} className="flex flex-col items-center gap-1 min-w-0">
                  <div
                    className={`h-1.5 w-full rounded-full transition-all duration-300 ${
                      isCompleted
                        ? 'bg-emerald-500'
                        : isCurrent
                        ? order.order_status === 'out_for_delivery'
                          ? 'bg-blue-600 animate-pulse'
                          : 'bg-[#C8792C] animate-pulse'
                        : 'bg-stone-300/70'
                    }`}
                  />
                  <span
                    className={`text-[9px] sm:text-[10px] leading-tight text-center truncate w-full ${
                      isCurrent
                        ? 'font-extrabold text-stone-950'
                        : isCompleted
                        ? 'font-semibold text-emerald-800'
                        : 'font-medium text-stone-500'
                    }`}
                  >
                    {step.shortLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
