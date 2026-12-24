import React from 'react';
import { motion } from 'motion/react';
import {
  MessageCircle,
  MapPin,
  ExternalLink,
  Clock,
  ChevronRight,
  Coins,
  Sparkles,
} from 'lucide-react';
import { Order } from '../types/restaurant';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { COINS_FOR_REWARD_COUPON, getCoinMessages } from '../utils/rewardCoins';
import {
  buildOwnerWhatsAppOrderUrl,
  getOwnerWhatsAppDisplayNumber,
} from '../utils/whatsappOrder';

interface OrderSuccessModalProps {
  order: Order | null;
  onClose: () => void;
  onTrackOrder: (orderId: string) => void;
}

export const OrderSuccessModal: React.FC<OrderSuccessModalProps> = ({
  order,
  onClose,
  onTrackOrder,
}) => {
  const { customer, coinsSummary, lastCoinFeedback } = useCustomerAuth();

  if (!order) return null;

  const effectiveWaStatus = order.whatsapp_status || 'pending';
  const ownerWhatsappUrl = order.whatsapp_manual_url || buildOwnerWhatsAppOrderUrl(order);
  const ownerWhatsappDisplay = getOwnerWhatsAppDisplayNumber();
  const matchesFeedback =
    lastCoinFeedback && lastCoinFeedback.order_number === order.order_number
      ? lastCoinFeedback
      : null;
  const coinBalance = Math.max(
    0,
    Math.floor(Number(matchesFeedback?.coins_balance ?? coinsSummary?.coins_balance ?? 0))
  );
  const coinProgressPct = Math.min(
    100,
    Math.round((coinBalance / COINS_FOR_REWARD_COUPON) * 100)
  );
  const fallbackCoinMsg = customer
    ? getCoinMessages({
        balance: coinBalance,
        earnedToday: Boolean(coinsSummary?.earned_today),
      })
    : null;
  const coinMessageEn = matchesFeedback?.message_en || fallbackCoinMsg?.en || '';
  const coinMessageTe = matchesFeedback?.message_te || fallbackCoinMsg?.te || '';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-stone-950/80 backdrop-blur-xs flex justify-center items-start sm:items-center p-2.5 sm:p-4 py-4 sm:py-8 overscroll-contain">
      <motion.div
        key={order.id}
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden my-auto sm:my-6"
      >
        {/* Banner */}
        <div className="p-6 bg-stone-900 text-stone-100 text-center space-y-2.5 border-b border-stone-800">
          <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
            <motion.div
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: [0.6, 1.15, 1], opacity: [0, 0.35, 0] }}
              transition={{ duration: 0.85, ease: 'easeOut', delay: 0.1 }}
              className="absolute inset-0 rounded-full bg-emerald-400"
            />
            <motion.div
              initial={{ scale: 0, rotate: -15 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 20, delay: 0.08 }}
              className="relative w-14 h-14 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-400 flex items-center justify-center shadow-lg shadow-emerald-500/15"
            >
              <motion.svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-8 h-8"
                aria-hidden="true"
              >
                <motion.circle
                  cx="12"
                  cy="12"
                  r="9.5"
                  initial={{ pathLength: 0, opacity: 0.4 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.45, ease: 'easeOut', delay: 0.12 }}
                />
                <motion.path
                  d="M8.5 12.5l2.3 2.3 4.9-5.1"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.35, ease: 'easeOut', delay: 0.34 }}
                />
              </motion.svg>
            </motion.div>
          </div>
          <span className="text-[11px] text-amber-400 uppercase tracking-widest font-bold block">
            Sri Sathya Sai Mess
          </span>
          <h2 className="text-xl sm:text-2xl font-serif font-black text-white tracking-wide uppercase">
            YOUR ORDER HAS BEEN SUCCESSFULLY PLACED!
          </h2>
          <p className="text-xs text-stone-300">
            Thank you, <strong className="text-white">{order.customer_name}</strong>. Your order is permanently recorded in our database and sent to the kitchen.
          </p>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-xs text-stone-700">
          {/* Order Details Header */}
          <div className="flex items-center justify-between p-3.5 bg-stone-50 rounded-xl border border-stone-200/80">
            <div>
              <span className="text-[10px] uppercase font-bold text-stone-500 block">
                Unique Order ID
              </span>
              <span className="text-lg font-black text-amber-900 font-mono tracking-tight">
                #{order.order_number}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] uppercase font-bold text-stone-500 block">
                Live Status
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 capitalize bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                <Clock className="w-3.5 h-3.5" />
                <span>{order.order_status.replace(/_/g, ' ')}</span>
              </span>
            </div>
          </div>

          {/* Daily Loyalty Coins Feedback (English & Telugu) */}
          {customer && coinMessageEn && (
            <div
              className={`rounded-xl p-3.5 border space-y-2 ${
                coinBalance >= COINS_FOR_REWARD_COUPON
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-gradient-to-br from-amber-50 via-yellow-50/70 to-[#FAF7F2] border-amber-300 text-[#3D2D1F]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-xs flex items-center gap-1.5">
                  <Coins
                    className={`w-4 h-4 shrink-0 ${
                      coinBalance >= COINS_FOR_REWARD_COUPON ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  />
                  <span>Loyalty Coins Update</span>
                </span>
                <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/80 border border-amber-300/70 text-[#5B4632] tabular-nums">
                  Balance: {coinBalance} coins
                </span>
              </div>

              <div className="space-y-0.5">
                <p className="text-xs font-bold flex items-start gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{coinMessageEn}</span>
                </p>
                <p className="text-[11px] font-medium opacity-90 pl-5">{coinMessageTe}</p>
              </div>

              {Number(matchesFeedback?.redeemed_coins || 0) > 0 && (
                <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-100/70 border border-emerald-200 rounded-lg px-2.5 py-1">
                  {matchesFeedback?.redeemed_coins} coins redeemed (-₹{matchesFeedback?.redeemed_coins} applied on this order)
                </p>
              )}

              <div className="space-y-1 pt-0.5">
                <div className="h-2 w-full rounded-full bg-amber-200/70 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      coinBalance >= COINS_FOR_REWARD_COUPON
                        ? 'bg-emerald-600'
                        : 'bg-[#C8792C]'
                    }`}
                    style={{ width: `${coinProgressPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] font-semibold opacity-80 tabular-nums">
                  <span>{coinBalance} / {COINS_FOR_REWARD_COUPON} coins</span>
                  <span>1 coin = ₹1</span>
                </div>
              </div>
            </div>
          )}

          {/* Delivery & Coordinates */}
          <div className="space-y-1.5 p-3 bg-stone-50 rounded-xl border border-stone-200/80">
            <div className="flex items-center justify-between">
              <span className="font-bold text-stone-900 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-amber-700" />
                Delivery Address
              </span>
              {order.google_maps_url && (
                <a
                  href={order.google_maps_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-amber-800 font-bold hover:underline flex items-center gap-1"
                >
                  <span>Google Maps Pin</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <p className="text-stone-600 leading-relaxed">{order.delivery_address}</p>
            <p className="text-[11px] text-stone-500 tabular-nums">
              Phone: {order.customer_phone}
            </p>
          </div>

          {/* Items Summary */}
          <div className="space-y-2">
            <span className="font-bold text-stone-900 uppercase tracking-wider text-[11px] block">
              Ordered Items
            </span>
            <div className="divide-y divide-stone-100 border-t border-b border-stone-100 py-1">
              {order.items.map((item, idx) => (
                <div key={idx} className="py-1.5 flex justify-between">
                  <span>
                    {item.item_name} <strong className="text-stone-900">× {item.quantity}</strong>
                  </span>
                  <span className="font-semibold text-stone-900 tabular-nums">
                    ₹{item.total_price}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-1 pt-1 text-stone-600">
              <div className="flex justify-between">
                <span>Item total (subtotal)</span>
                <span className="tabular-nums">₹{order.subtotal}</span>
              </div>
              {Number(order.discount_amount || 0) > 0 && (
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>
                    Coupon Discount{order.coupon_code ? ` (${order.coupon_code})` : ''}
                  </span>
                  <span className="tabular-nums">-₹{order.discount_amount}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Delivery charge</span>
                <span className="tabular-nums font-semibold text-stone-900">
                  ₹{Number((order as any).delivery_charge ?? order.delivery_fee ?? 0)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-stone-900 text-sm pt-1 border-t border-stone-200">
                <span>Grand total</span>
                <span className="text-amber-900 tabular-nums">
                  ₹{Number((order as any).total_amount ?? order.final_total ?? 0)}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-stone-600 pt-1">
                <span>Payment Method</span>
                <span className="font-semibold uppercase text-stone-900">
                  {order.payment_method === 'razorpay_online'
                    ? 'Razorpay Online (UPI/Cards/NetBanking)'
                    : order.payment_method.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-stone-600">
                <span>Payment Status</span>
                <span
                  className={`font-bold uppercase ${
                    order.payment_status === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {order.payment_status === 'paid' ? 'PAID ✓ (Verified)' : 'PENDING (Pay upon delivery)'}
                </span>
              </div>
              {order.razorpay_payment_id && (
                <div className="flex justify-between text-[11px] text-stone-500 font-mono bg-stone-100 p-1.5 rounded">
                  <span>Razorpay Payment ID:</span>
                  <span className="font-bold text-stone-800">{order.razorpay_payment_id}</span>
                </div>
              )}
            </div>
          </div>

          {/* Owner WhatsApp Notification Status & 1-Tap Guarantee */}
          <div
            className={`p-3.5 rounded-xl border text-[11px] space-y-2.5 ${
              effectiveWaStatus === 'sent'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : effectiveWaStatus === 'skipped_no_consent'
                ? 'bg-stone-50 border-stone-200 text-stone-700'
                : 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
            }`}
          >
            <div className="flex items-start gap-2">
              <MessageCircle className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <div>
                <span className="font-bold block">
                  {effectiveWaStatus === 'sent'
                    ? `All Order Details Sent Automatically to Owner (${ownerWhatsappDisplay})`
                    : effectiveWaStatus === 'skipped_no_consent'
                    ? 'GPS Location Sharing Not Consented'
                    : `Send All Order Details to Owner WhatsApp (${ownerWhatsappDisplay})`}
                </span>
                <span className="text-[10px] opacity-85 block mt-0.5">
                  {effectiveWaStatus === 'sent'
                    ? 'Your name, mobile, full address, GPS pin, items, and bill total were sent automatically via WhatsApp Cloud API.'
                    : effectiveWaStatus === 'skipped_no_consent'
                    ? 'Your order is saved in our kitchen system.'
                    : 'We opened WhatsApp with all your order details pre-filled. If it did not open automatically, tap the button below to send it instantly.'}
                </span>
              </div>
            </div>

            {effectiveWaStatus !== 'skipped_no_consent' && (
              <a
                href={ownerWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 bg-[#25D366] hover:bg-[#1EBE5D] text-white font-bold text-xs rounded-lg shadow-xs transition-colors flex items-center justify-center gap-2"
              >
                <MessageCircle className="w-4 h-4" />
                <span>
                  {effectiveWaStatus === 'sent'
                    ? 'Open Chat with Owner on WhatsApp'
                    : 'Send All Details on WhatsApp Now'}
                </span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          {/* Action CTAs */}
          <div className="flex flex-col sm:flex-row items-center gap-2 pt-2">
            <button
              onClick={() => {
                onClose();
                onTrackOrder(order.order_number);
              }}
              className="w-full sm:flex-1 py-3 bg-stone-900 hover:bg-stone-800 text-white font-bold rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Track Live Status</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
