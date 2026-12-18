import React, { useState, useEffect } from 'react';
import {
  BellRing,
  Volume2,
  X,
  Eye,
  Phone,
  MapPin,
  ShoppingBag,
} from 'lucide-react';
import { Order, OrderItem } from '../types/restaurant';
import { playOrderNotificationSound } from '../utils/soundAlert';

export interface OrderAlert {
  id: string;
  order: Order;
  receivedAt: Date;
  dismissed?: boolean;
}

interface NewOrderToastProps {
  alerts: OrderAlert[];
  onDismiss: (id: string) => void;
  onViewOrder: (order: Order) => void;
  isSoundEnabled: boolean;
  onToggleSound: () => void;
}

export const NewOrderToast: React.FC<NewOrderToastProps> = ({
  alerts,
  onDismiss,
  onViewOrder,
  isSoundEnabled,
  onToggleSound,
}) => {
  // Visible alerts (filter out dismissed)
  const activeAlerts = alerts.filter((a) => !a.dismissed);

  if (activeAlerts.length === 0) return null;

  return (
    <aside
      aria-label="New order notifications"
      className="fixed top-20 right-4 z-50 flex flex-col gap-3 max-w-sm w-full pointer-events-none"
    >
      {activeAlerts.map((alert) => (
        <SingleOrderToast
          key={alert.id}
          alert={alert}
          onDismiss={() => onDismiss(alert.id)}
          onViewOrder={() => onViewOrder(alert.order)}
          isSoundEnabled={isSoundEnabled}
          onToggleSound={onToggleSound}
        />
      ))}
    </aside>
  );
};

interface SingleOrderToastProps {
  alert: OrderAlert;
  onDismiss: () => void;
  onViewOrder: () => void;
  isSoundEnabled: boolean;
  onToggleSound: () => void;
}

const SingleOrderToast: React.FC<SingleOrderToastProps> = ({
  alert,
  onDismiss,
  onViewOrder,
  isSoundEnabled,
  onToggleSound,
}) => {
  const { order, receivedAt } = alert;
  const [isHovered, setIsHovered] = useState(false);
  const [progress, setProgress] = useState(100);

  const AUTO_DISMISS_SECONDS = 18;

  // Auto-dismiss countdown timer (pauses when hovered)
  useEffect(() => {
    if (isHovered) return;

    const intervalTime = 100;
    const decrement = 100 / ((AUTO_DISMISS_SECONDS * 1000) / intervalTime);

    const timer = setInterval(() => {
      setProgress((prev) => {
        if (prev <= decrement) {
          clearInterval(timer);
          onDismiss();
          return 0;
        }
        return prev - decrement;
      });
    }, intervalTime);

    return () => clearInterval(timer);
  }, [isHovered, onDismiss]);

  const itemsList: OrderItem[] = order.items || [];
  const totalItemsCount = itemsList.reduce((acc: number, i: OrderItem) => acc + (i.quantity || 1), 0);

  return (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      role="alert"
      aria-live="assertive"
      className="pointer-events-auto bg-white text-slate-900 rounded-2xl shadow-xl border-2 border-amber-500 overflow-hidden transform transition-all duration-300 animate-in slide-in-from-right-8 fade-in-50"
    >
      {/* Top Accent Strip & Live Progress Bar */}
      <div className="h-1.5 w-full bg-slate-100 relative">
        <div
          className="h-full bg-linear-to-r from-amber-500 via-orange-500 to-emerald-500 transition-all duration-100 ease-linear"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="p-4 space-y-3">
        {/* Header: Pulsing Live Indicator, Order Number, Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
            </span>
            <div className="flex items-center gap-1.5">
              <BellRing className="w-4 h-4 text-amber-600 animate-bounce" />
              <span className="text-[11px] font-bold tracking-wider uppercase text-amber-700">
                New Customer Order
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => playOrderNotificationSound(0.4)}
              className="p-1 rounded-md text-slate-500 hover:text-amber-700 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Replay Kitchen Bell Chime"
              aria-label="Replay sound alert"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onDismiss}
              className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Dismiss notification"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Order Identifier & Total */}
        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-mono font-bold text-slate-900 tabular-nums">
                #{order.order_number}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                {order.order_status || 'NEW'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
              <ShoppingBag className="w-3 h-3 text-slate-400" />
              <span>{totalItemsCount} {totalItemsCount === 1 ? 'item' : 'items'}</span>
              <span>&bull;</span>
              <span>{new Date(receivedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>

          <div className="text-right">
            <div className="text-base font-bold text-amber-700 tabular-nums">
              ₹{order.final_total}
            </div>
            <div className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
              {order.payment_method === 'cash_on_delivery' ? 'Cash on Delivery' : 'Online Paid'}
            </div>
          </div>
        </div>

        {/* Customer Details */}
        <div className="space-y-1 text-xs">
          <div className="flex items-center justify-between text-slate-700">
            <span className="font-semibold text-slate-900 flex items-center gap-1">
              <span>{order.customer_name}</span>
            </span>
            <a
              href={`tel:${order.customer_phone}`}
              className="text-[11px] font-mono text-amber-700 hover:underline flex items-center gap-1"
            >
              <Phone className="w-3 h-3" />
              <span>{order.customer_phone}</span>
            </a>
          </div>

          {order.delivery_address && (
            <div className="text-[11px] text-slate-500 flex items-start gap-1 line-clamp-1">
              <MapPin className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
              <span className="truncate">{order.delivery_address}</span>
            </div>
          )}
        </div>

        {/* Dish Items Snapshot */}
        {itemsList.length > 0 && (
          <div className="p-2 bg-slate-50 rounded-lg border border-slate-200 text-[11px] space-y-0.5">
            {itemsList.slice(0, 2).map((item: OrderItem, idx: number) => (
              <div key={idx} className="flex items-center justify-between text-slate-700">
                <span className="truncate max-w-[200px]">
                  &bull; {item.item_name}
                </span>
                <span className="text-slate-500 font-mono tabular-nums">x{item.quantity}</span>
              </div>
            ))}
            {itemsList.length > 2 && (
              <div className="text-[10px] text-slate-500 italic pt-0.5">
                +{itemsList.length - 2} more {itemsList.length - 2 === 1 ? 'item' : 'items'}
              </div>
            )}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={() => {
              onViewOrder();
              onDismiss();
            }}
            className="flex-1 py-2 px-3 bg-[#C8792C] hover:bg-[#B46A21] active:scale-95 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Open & Manage Order</span>
          </button>

          <button
            onClick={onDismiss}
            className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
};
