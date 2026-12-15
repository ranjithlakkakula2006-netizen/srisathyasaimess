import React, { useState } from 'react';
import { X, Trash2, Plus, Minus, ArrowRight, ShoppingBag, AlertCircle, MapPin, Lock, Cake, Tag, CheckCircle2, Loader2 } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { handleImgError, resolveFoodImageUrl } from '../utils/imageUrl';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onProceedToCheckout: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
  onProceedToCheckout,
}) => {
  const {
    canOrder,
    isLocationEnabled,
    distanceKm: gateDistanceKm,
    deliveryCharge: gateDeliveryCharge,
    ratePerKm: gateRatePerKm,
    t,
    notifyOrderBlocked,
  } = useLocation();
  const blockedTooltip = t.turnOnToOrder;
  const {
    cart,
    addToCart,
    decrementQuantity,
    removeFromCart,
    subtotal,
    deliveryFee,
    distanceKm,
    distanceMiles,
    billableKm,
    ratePerKm,
    durationText,
    deliveryStatus,
    deliveryError,
    deliveryAvailable,
    availabilityMessage,
    confirmedAddress,
    customerCity,
    customerPincode,
    restaurantOrigin,
    userCoords,
    updateUserLocation,
    setIsLocationModalOpen,
    appliedCoupon,
    couponError,
    validatingCoupon,
    discountAmount,
    applyCouponCode,
    removeCoupon,
    finalTotal,
    hasSoldOutItems,
    removeSoldOutItems,
  } = useCart();
  const { customer, isAuthenticated, isProfileComplete, isLoading: isAuthLoading, openAuthModal, openRegistrationModal } = useCustomerAuth();
  const { isClosedToday } = useRestaurantStatus();
  const [couponInput, setCouponInput] = useState('');

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-stone-950/30 transition-opacity"
        onClick={onClose}
      />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-4 sm:pl-10">
        <div className="w-screen max-w-md bg-white shadow-2xl flex flex-col justify-between">
          {/* Header */}
          <div className="p-5 border-b border-[#5B4632] flex items-center justify-between bg-[#3F3021] text-stone-100">
            <div className="flex items-center gap-2.5">
              <ShoppingBag className="w-5 h-5 text-[#F4D9A0]" />
              <div>
                <h2 className="text-base font-bold font-serif text-[#F4D9A0]">Your Food Bag</h2>
                <span className="text-xs text-[#EFE8DF]/80">
                  {cart.length} {cart.length === 1 ? 'item' : 'items'} selected
                </span>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-[#5B4632] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Cart Content */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Prominent Restaurant Closed Announcement in Cart Drawer */}
            {isClosedToday && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs space-y-1 text-amber-950">
                <div className="flex items-center gap-2 font-bold text-stone-900">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Restaurant Will Be Closed Today</span>
                </div>
                <p className="text-stone-700 leading-relaxed text-[11px]">
                  Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!
                </p>
              </div>
            )}

            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3">
                <div className="w-16 h-16 rounded-full bg-stone-100 flex items-center justify-center text-stone-400">
                  <ShoppingBag className="w-8 h-8 opacity-60" />
                </div>
                <h3 className="text-base font-bold text-stone-800">Your bag is empty</h3>
                <p className="text-xs text-stone-500 max-w-xs">
                  Explore our authentic military curries, dum biryanis, and full meals to start your order.
                </p>
                <button
                  onClick={onClose}
                  className="mt-2 px-5 py-2.5 bg-[#C8792C] text-white font-bold text-xs rounded-xl hover:bg-[#B46A21] transition-colors cursor-pointer shadow-xs"
                >
                  Explore Menu
                </button>
              </div>
            ) : (
              <>
                {/* Restaurant-to-Customer Delivery Distance & ₹7/km Pricing Info */}
                <div className="p-3 bg-[#FBF4E2] rounded-xl border border-[#F4D9A0] text-xs text-[#5B4632] space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <MapPin className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-[11px] font-bold text-[#3D2D1F]">
                          Restaurant: {restaurantOrigin.name}
                        </p>
                        <p className="text-[11px] text-[#5B4632] break-words leading-snug">
                          Customer Location:{' '}
                          <strong className="font-semibold text-[#3D2D1F]">
                            {confirmedAddress || 'Location confirmed'}
                          </strong>
                        </p>
                        {(customerCity || customerPincode) && (
                          <p className="text-[10px] text-[#725941] font-medium">
                            {[customerCity, customerPincode ? `PIN: ${customerPincode}` : null]
                              .filter(Boolean)
                              .join(' • ')}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        setIsLocationModalOpen(true);
                      }}
                      className="text-[11px] font-bold text-[#C8792C] hover:text-[#B46A21] underline shrink-0 cursor-pointer"
                    >
                      Change
                    </button>
                  </div>

                  <div className="pt-1.5 border-t border-[#F4D9A0]/80 space-y-1 text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#725941]">Distance:</span>
                      <span className="font-bold text-[#3D2D1F] tabular-nums">
                        {deliveryStatus === 'calculating'
                          ? 'Calculating...'
                          : (distanceKm ?? gateDistanceKm) !== null
                          ? `${(distanceKm ?? gateDistanceKm)!.toFixed(1)} km`
                          : 'Pending'}
                      </span>
                    </div>
                    {durationText && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[#725941]">Estimated Driving Duration:</span>
                        <span className="font-semibold text-[#3D2D1F] tabular-nums">
                          {deliveryStatus === 'calculating' ? 'Calculating...' : durationText}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <span className="text-[#725941]">Delivery Eligibility:</span>
                      <span
                        className={`font-bold ${
                          deliveryStatus !== 'calculated' && gateDistanceKm === null
                            ? 'text-[#725941]'
                            : 'text-emerald-700'
                        }`}
                      >
                        {deliveryStatus === 'calculating'
                          ? 'Checking...'
                          : canOrder
                          ? 'Available (Any Distance)'
                          : 'Enable Location'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#725941]">
                        Delivery charge (₹{ratePerKm || gateRatePerKm}/km):
                      </span>
                      <span className="font-bold text-[#C8792C] tabular-nums">
                        {deliveryStatus === 'calculating'
                          ? '...'
                          : (distanceKm ?? gateDistanceKm) !== null
                          ? canOrder
                            ? `₹${deliveryStatus === 'calculated' ? deliveryFee : gateDeliveryCharge}`
                            : '—'
                          : '—'}
                      </span>
                    </div>
                    {(distanceKm ?? gateDistanceKm) !== null && canOrder && (
                      <p className="pt-1 text-[11px] font-semibold text-[#3D2D1F] tabular-nums">
                        {t.deliverySummaryLabel(
                          (distanceKm ?? gateDistanceKm)!.toFixed(1),
                          deliveryStatus === 'calculated' ? deliveryFee : gateDeliveryCharge,
                          ratePerKm || gateRatePerKm
                        )}
                      </p>
                    )}
                  </div>

                  {deliveryStatus === 'error' && (
                    <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800 space-y-1.5">
                      <p className="font-medium leading-snug">
                        {deliveryError || 'Unable to calculate delivery distance. Please retry.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (userCoords) {
                            updateUserLocation(userCoords, confirmedAddress);
                          } else {
                            onClose();
                            setIsLocationModalOpen(true);
                          }
                        }}
                        className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-bold rounded text-[10px] cursor-pointer"
                      >
                        Retry Distance Calculation
                      </button>
                    </div>
                  )}

                  {deliveryStatus === 'calculated' && !deliveryAvailable && availabilityMessage && (
                    <div className="p-2 bg-amber-100/80 border border-amber-300 rounded-lg text-[11px] text-amber-950 font-medium">
                      {availabilityMessage}
                    </div>
                  )}
                </div>

                {/* Live Sold-Out Items Warning Banner */}
                {hasSoldOutItems && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs space-y-2 text-red-900">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block text-red-950">
                          Some items in your bag are Sold Out
                        </span>
                        <span className="text-[11px] text-red-800">
                          Please remove sold-out items before placing your order.
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={removeSoldOutItems}
                      className="w-full py-1.5 px-3 bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] rounded-lg transition-colors cursor-pointer"
                    >
                      Remove Sold Out Items
                    </button>
                  </div>
                )}

                {/* Items List */}
                <div className="divide-y divide-[#EFE8DF]">
                  {cart.map(({ food_item, quantity }) => {
                    const isSoldOut = food_item.is_available === false;
                    return (
                      <div
                        key={food_item.id}
                        className={`py-3.5 flex items-center justify-between gap-3 ${
                          isSoldOut ? 'bg-red-50/70 px-2.5 rounded-lg my-1 border border-red-200' : ''
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="relative w-12 h-12 rounded-lg bg-stone-100 overflow-hidden shrink-0 border border-[#EFE8DF]">
                            <img
                              src={resolveFoodImageUrl(food_item.image_url, food_item.name, food_item.category_name)}
                              alt={food_item.name}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className={`w-full h-full object-cover ${isSoldOut ? 'grayscale opacity-55' : ''}`}
                              onError={handleImgError}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className={`text-sm font-semibold truncate ${isSoldOut ? 'text-red-950 line-through' : 'text-[#5B4632]'}`}>
                                {food_item.name}
                              </h4>
                              {isSoldOut && (
                                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold uppercase tracking-wide shrink-0">
                                  Sold Out
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-[#725941] tabular-nums">
                              ₹{food_item.price} each
                            </span>
                          </div>
                        </div>

                        {/* Stepper & Total */}
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="flex items-center border border-[#DFCFC0] rounded-lg bg-[#FAF7F2] text-[#3D2D1F]">
                            <button
                              onClick={() => decrementQuantity(food_item.id)}
                              className="p-1 hover:text-red-600 transition-colors cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-xs font-bold px-2 tabular-nums text-[#5B4632]">
                              {quantity}
                            </span>
                            <button
                              onClick={() => addToCart(food_item)}
                              disabled={isSoldOut || !canOrder}
                              className="p-1 hover:text-emerald-600 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              title={isSoldOut ? 'Item is Sold Out' : !canOrder ? blockedTooltip : 'Increase quantity'}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <span className="text-sm font-bold text-[#C8792C] tabular-nums min-w-[3rem] text-right">
                            ₹{food_item.price * quantity}
                          </span>

                          <button
                            onClick={() => removeFromCart(food_item.id)}
                            className="p-1 text-stone-400 hover:text-red-600 transition-colors cursor-pointer"
                            title="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Footer Billing Details */}
          {cart.length > 0 && (
            <div className="p-5 bg-[#FAF7F2] border-t border-[#EFE8DF] space-y-3">
              {/* Coupon Code Blank */}
              {(() => {
                const isCouponEligible = Boolean(
                  appliedCoupon && subtotal >= Number(appliedCoupon.min_order_value || 0)
                );
                return (
                  <div className="p-2.5 bg-white rounded-xl border border-[#DFCFC0] space-y-2">
                    {isCouponEligible && appliedCoupon ? (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <div className="min-w-0">
                            <span className="font-bold text-emerald-800 block truncate">
                              {appliedCoupon.code} Applied
                            </span>
                            <span className="text-[10px] text-emerald-700 block truncate">
                              {appliedCoupon.description}
                              {Number(appliedCoupon.min_order_value || 0) > 0
                                ? ` • Min ₹${appliedCoupon.min_order_value}`
                                : ''}
                              {discountAmount > 0 ? ` • Saved ₹${discountAmount}` : ''}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            removeCoupon();
                            setCouponInput('');
                          }}
                          className="px-2 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50 rounded-md cursor-pointer shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-bold text-[#5B4632] flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5 text-[#C8792C]" />
                          <span>Have a Coupon Code?</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={couponInput}
                            onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                applyCouponCode(couponInput);
                              }
                            }}
                            placeholder="Enter coupon code"
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono uppercase bg-[#FAF7F2] border border-[#DFCFC0] rounded-lg text-[#3D2D1F] placeholder-stone-400 focus:outline-hidden focus:border-[#C8792C]"
                          />
                          <button
                            type="button"
                            onClick={() => applyCouponCode(couponInput)}
                            disabled={validatingCoupon || !couponInput.trim()}
                            className="px-3 py-1.5 bg-[#5B4632] hover:bg-[#3F3021] text-[#F4D9A0] text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1 shrink-0"
                          >
                            {validatingCoupon ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                            <span>Apply</span>
                          </button>
                        </div>
                        {couponError && (
                          <p className="text-[11px] text-red-600 font-medium leading-snug">{couponError}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-1.5 text-xs text-[#4B3929]">
                <div className="flex justify-between">
                  <span>Food Subtotal</span>
                  <span className="font-semibold text-[#3D2D1F] tabular-nums">
                    ₹{subtotal}
                  </span>
                </div>
                {appliedCoupon &&
                  subtotal >= Number(appliedCoupon.min_order_value || 0) &&
                  discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span className="flex items-center gap-1">
                        <Tag className="w-3 h-3" />
                        <span>Coupon Discount ({appliedCoupon.code})</span>
                      </span>
                      <span className="tabular-nums">-₹{discountAmount}</span>
                    </div>
                  )}
                <div className="flex justify-between gap-2">
                  <span>
                    {(distanceKm ?? gateDistanceKm) !== null
                      ? `Distance: ${(distanceKm ?? gateDistanceKm)!.toFixed(1)} km, Delivery charge (₹${ratePerKm || gateRatePerKm}/km)`
                      : `Delivery charge (₹${ratePerKm || gateRatePerKm}/km)`}
                  </span>
                  <span className="font-semibold tabular-nums text-[#3D2D1F]">
                    {deliveryStatus === 'calculating' ? (
                      <span className="text-[11px] text-[#725941]">Calculating...</span>
                    ) : (distanceKm ?? gateDistanceKm) !== null ? (
                      canOrder ? (
                        <>₹{deliveryStatus === 'calculated' ? deliveryFee : gateDeliveryCharge}</>
                      ) : (
                        <span className="text-[11px] text-[#725941]">Enable location to check</span>
                      )
                    ) : deliveryStatus === 'error' ? (
                      <span className="text-[11px] text-red-600 font-semibold">Retry distance</span>
                    ) : (
                      <span className="text-[11px] text-[#725941]">Set location at checkout</span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-[#EFE8DF] text-sm font-bold text-[#3D2D1F]">
                  <span>Grand Total</span>
                  <span className="text-base text-[#C8792C] tabular-nums">
                    ₹{finalTotal}
                  </span>
                </div>
              </div>

              {isClosedToday ? (
                <button
                  type="button"
                  disabled
                  className="w-full py-3.5 bg-stone-200 border border-stone-300 text-stone-500 font-bold rounded-xl cursor-not-allowed opacity-90 flex items-center justify-center gap-2"
                >
                  <span>Restaurant Closed Today &bull; Ordering Paused</span>
                </button>
              ) : isAuthLoading && !customer ? (
                <button
                  type="button"
                  disabled
                  className="w-full py-3.5 bg-stone-200 border border-stone-300 text-stone-600 font-bold rounded-xl cursor-wait flex items-center justify-center gap-2"
                >
                  <span>Restoring Session...</span>
                </button>
              ) : !isAuthenticated || !customer ? (
                <button
                  onClick={() => {
                    onClose();
                    openAuthModal('otp');
                  }}
                  className="w-full py-3.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-[0.98] text-white font-bold rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Lock className="w-4 h-4 text-white" />
                  <span>Login to Order</span>
                </button>
              ) : !isProfileComplete ? (
                <button
                  onClick={() => {
                    onClose();
                    openRegistrationModal();
                  }}
                  className="w-full py-3.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-[0.98] text-white font-bold rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Cake className="w-4 h-4 text-white" />
                  <span>Complete Registration to Order</span>
                </button>
              ) : hasSoldOutItems ? (
                <button
                  type="button"
                  disabled
                  className="w-full py-3.5 bg-red-100 border border-red-300 text-red-700 font-bold rounded-xl cursor-not-allowed flex items-center justify-center gap-2 text-sm"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>Remove Sold Out Items to Continue</span>
                </button>
              ) : !canOrder ? (
                <span
                  onClick={() => {
                    onClose();
                    notifyOrderBlocked(true);
                  }}
                  title={blockedTooltip}
                  className="block cursor-not-allowed"
                >
                  <button
                    type="button"
                    disabled
                    className="w-full py-3.5 bg-stone-200 border border-stone-300 text-stone-500 font-bold rounded-xl cursor-not-allowed pointer-events-none flex items-center justify-center gap-2 text-sm opacity-80"
                    title={blockedTooltip}
                  >
                    <MapPin className="w-4 h-4 shrink-0" />
                    <span>{blockedTooltip}</span>
                  </button>
                </span>
              ) : (
                <button
                  onClick={() => {
                    onClose();
                    onProceedToCheckout();
                  }}
                  className="w-full py-3.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-[0.98] text-white font-bold rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Place Order</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
