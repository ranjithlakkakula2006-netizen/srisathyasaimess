import React, { useRef, useState } from 'react';
import { Plus, Minus } from 'lucide-react';
import { FoodItem } from '../types/restaurant';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { getDishFallbackImage, PLACEHOLDER_IMAGE, resolveFoodImageUrl } from '../utils/imageUrl';
import { triggerFlyToCartAnimation } from '../utils/flyToCart';

interface FoodCardProps {
  item: FoodItem;
}

export const FoodCard: React.FC<FoodCardProps> = ({ item }) => {
  const { cart, addToCart, decrementQuantity } = useCart();
  const { canOrder, isLocationEnabled, t, notifyOrderBlocked } = useLocation();
  const { isClosedToday } = useRestaurantStatus();
  const blockedTooltip = isLocationEnabled ? t.outsideRadiusShort : t.turnOnToOrder;

  const fallbackSrc = getDishFallbackImage(item.name, item.category_name);
  const initialSrc = resolveFoodImageUrl(item.image_url, item.name, item.category_name);
  const [currentSrc, setCurrentSrc] = useState<string>(initialSrc);
  const [errorStep, setErrorStep] = useState<number>(0);
  const [imgLoaded, setImgLoaded] = useState<boolean>(false);
  const imgRef = useRef<HTMLImageElement>(null);

  React.useEffect(() => {
    const resolved = resolveFoodImageUrl(item.image_url, item.name, item.category_name);
    setCurrentSrc(resolved);
    setErrorStep(0);
    setImgLoaded(false);
  }, [item.image_url, item.name, item.category_name]);

  React.useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, [currentSrc]);

  const handleImageError = () => {
    if (errorStep === 0 && currentSrc !== fallbackSrc) {
      setErrorStep(1);
      setCurrentSrc(fallbackSrc);
    } else if (currentSrc !== PLACEHOLDER_IMAGE) {
      setErrorStep(2);
      setCurrentSrc(PLACEHOLDER_IMAGE);
    }
  };

  const imageContainerRef = useRef<HTMLDivElement>(null);

  const handleAddToCartWithFly = () => {
    if (!canOrder || !item.is_available || isClosedToday) return;
    triggerFlyToCartAnimation({
      sourceEl: imageContainerRef.current,
      imageUrl: currentSrc,
      itemName: item.name,
    });
    addToCart(item);
  };

  const cartItem = cart.find((i) => i.food_item.id === item.id);
  const quantity = cartItem ? cartItem.quantity : 0;

  return (
    <article className="group relative bg-white rounded-xl border border-[#EFE8DF] overflow-hidden shadow-xs [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:shadow-[0_12px_28px_-8px_rgba(91,70,50,0.16)] transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] flex flex-col h-full min-w-0">
      <div className="flex flex-col flex-1 min-w-0">
        {/* Image Slot */}
        <div ref={imageContainerRef} className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFE8DF]/50 shrink-0">
          <img
            ref={imgRef}
            src={currentSrc}
            alt={item.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setImgLoaded(true)}
            onError={handleImageError}
            className={`w-full h-full object-cover transform-gpu backface-hidden [@media(hover:hover)]:group-hover:scale-[1.035] transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              imgLoaded ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1.5'
            }`}
          />

          {/* FSSAI Veg / Non-Veg Indicator */}
          <div className="absolute top-2 left-2 sm:top-2.5 sm:left-2.5 bg-white/95 backdrop-blur-xs p-1 rounded-sm shadow-xs border border-stone-200">
            <span
              className={`w-3 h-3 sm:w-3.5 sm:h-3.5 flex items-center justify-center border ${
                item.is_veg ? 'border-emerald-600' : 'border-red-600'
              }`}
              title={item.is_veg ? 'Vegetarian' : 'Non-Vegetarian'}
            >
              <span
                className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                  item.is_veg ? 'bg-emerald-600' : 'bg-red-600'
                }`}
              />
            </span>
          </div>

          {/* Availability Status */}
          {!item.is_available && (
            <div className="absolute inset-0 bg-[#2A1F15]/75 backdrop-blur-[1px] flex items-center justify-center">
              <span className="px-3 py-1 bg-red-600 text-white font-bold text-xs uppercase tracking-wider rounded-md shadow-sm">
                Sold Out
              </span>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="p-2.5 sm:p-4 flex flex-col flex-1 min-w-0">
          <div className="flex items-center gap-1 sm:gap-1.5 text-[10px] sm:text-xs text-stone-500 font-medium min-w-0 mb-1 sm:mb-1.5">
            <span className="truncate">{item.category_name}</span>
            {item.is_veg && (
              <>
                <span aria-hidden="true" className="shrink-0">·</span>
                <span className="text-emerald-700 font-semibold shrink-0 whitespace-nowrap">Pure Veg</span>
              </>
            )}
          </div>

          <h3 className="text-[13px] sm:text-base font-bold text-[#5B4632] leading-snug line-clamp-2 min-h-[2.25rem] sm:min-h-[2.75rem] group-hover:text-[#C8792C] transition-colors mb-1 sm:mb-1.5">
            {item.name}
          </h3>

          <p className="text-[11px] sm:text-xs text-[#4B3929]/90 leading-relaxed line-clamp-2 min-h-[2.25rem] sm:min-h-[2.45rem]">
            {item.description}
          </p>
        </div>
      </div>

      {/* Footer & Action Module */}
      <div className="px-2.5 py-2 sm:px-4 sm:py-3 mt-auto flex items-center justify-between border-t border-[#EFE8DF] gap-1.5 sm:gap-2 bg-[#FAF7F2]/40">
        <div className="flex flex-col min-w-0 shrink-0">
          <span className="text-[9px] sm:text-[11px] text-stone-500 font-medium leading-none mb-0.5">
            Price
          </span>
          <span className="text-sm sm:text-lg font-bold text-[#C8792C] tabular-nums leading-tight">
            ₹{item.price}
          </span>
        </div>

        {isClosedToday ? (
          <button
            type="button"
            disabled
            className="min-h-[34px] sm:min-h-[38px] px-2 sm:px-3 py-1 sm:py-1.5 bg-red-50 border border-red-200 text-red-700 font-bold text-[10px] sm:text-xs rounded-lg cursor-not-allowed whitespace-nowrap shrink-0"
            title="Restaurant is closed today. We are not accepting orders today."
          >
            Closed Today
          </button>
        ) : item.is_available ? (
          quantity > 0 ? (
            <div className="flex items-center bg-[#5B4632] text-white rounded-lg sm:rounded-xl p-0.5 sm:p-1 shadow-xs border border-[#F4D9A0]/30 shrink-0">
              <button
                onClick={() => decrementQuantity(item.id)}
                className="hover:text-[#F4D9A0] transition-colors cursor-pointer h-7 w-7 sm:h-8 sm:w-8 flex items-center justify-center rounded-md active:bg-[#3F3021]"
                aria-label="Decrease quantity"
              >
                <Minus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
              <span className="text-[11px] sm:text-xs font-bold px-1 sm:px-1.5 tabular-nums min-w-[1.2rem] sm:min-w-[1.5rem] text-center text-[#F4D9A0]">
                {quantity}
              </span>
              <span
                onClick={!canOrder ? () => notifyOrderBlocked(true) : undefined}
                title={!canOrder ? blockedTooltip : undefined}
                className={!canOrder ? 'inline-flex cursor-not-allowed' : 'inline-flex'}
              >
                <button
                  onClick={handleAddToCartWithFly}
                  disabled={!canOrder}
                  className={`transition-colors h-7 w-7 sm:h-8 sm:w-8 flex items-center justify-center rounded-md ${
                    !canOrder
                      ? 'opacity-45 cursor-not-allowed pointer-events-none'
                      : 'hover:text-[#F4D9A0] cursor-pointer active:bg-[#3F3021]'
                  }`}
                  aria-label="Increase quantity"
                  title={!canOrder ? blockedTooltip : 'Increase quantity'}
                >
                  <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
              </span>
            </div>
          ) : (
            <span
              onClick={!canOrder ? () => notifyOrderBlocked(true) : undefined}
              title={!canOrder ? blockedTooltip : undefined}
              className={!canOrder ? 'inline-flex cursor-not-allowed shrink-0' : 'inline-flex shrink-0'}
            >
              <button
                type="button"
                disabled={!canOrder}
                onClick={handleAddToCartWithFly}
                className={`min-h-[34px] sm:min-h-[38px] px-3 sm:px-4 py-1.5 sm:py-2 font-bold text-[11px] sm:text-xs rounded-lg sm:rounded-xl transition-all shadow-xs flex items-center justify-center whitespace-nowrap shrink-0 ${
                  !canOrder
                    ? 'bg-stone-200 text-stone-500 border border-stone-300 cursor-not-allowed pointer-events-none opacity-75'
                    : 'bg-[#C8792C] hover:bg-[#B46A21] active:scale-95 text-white cursor-pointer'
                }`}
                title={!canOrder ? blockedTooltip : `Order ${item.name}`}
              >
                <span>Order</span>
              </button>
            </span>
          )
        ) : (
          <span className="min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-bold text-[11px] sm:text-xs flex items-center justify-center whitespace-nowrap shrink-0">
            Sold Out
          </span>
        )}
      </div>
    </article>
  );
};
