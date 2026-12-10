import React, { useState, useEffect } from 'react';
import { ShoppingBag } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { handleImgError, resolveFoodImageUrl } from '../utils/imageUrl';

interface FloatingBottomCartBarProps {
  onOpenCart: () => void;
  isCartOpen: boolean;
  isCheckoutOpen: boolean;
}

export const FloatingBottomCartBar: React.FC<FloatingBottomCartBarProps> = ({
  onOpenCart,
  isCartOpen,
  isCheckoutOpen,
}) => {
  const { cart, totalCount, subtotal } = useCart();
  const [dismissedCount, setDismissedCount] = useState<number | null>(null);

  // When total count changes (e.g. user adds a new dish or alters quantity), re-show the bar
  useEffect(() => {
    if (dismissedCount !== null && totalCount !== dismissedCount) {
      setDismissedCount(null);
    }
  }, [totalCount, dismissedCount]);

  // Hide when cart is empty, when dismissed for this exact item count, or when cart/checkout modal is open
  if (totalCount === 0 || cart.length === 0) return null;
  if (dismissedCount === totalCount) return null;
  if (isCartOpen || isCheckoutOpen) return null;

  // The latest item added to cart
  const latestItem = cart[cart.length - 1];
  const thumbnailImg = resolveFoodImageUrl(
    latestItem?.food_item.image_url,
    latestItem?.food_item.name,
    latestItem?.food_item.category_name
  );
  const itemName = latestItem?.food_item.name || 'Sri Sathya Sai Mess Special';

  return (
    <aside
      aria-label="Floating cart preview"
      className="fixed bottom-4 sm:bottom-6 left-0 right-0 mx-auto z-40 w-fit max-w-[92vw] sm:max-w-md bg-[#5B4632]/95 backdrop-blur-md rounded-full shadow-[0_8px_30px_rgba(91,70,50,0.35)] border border-[#F4D9A0]/40 pl-2.5 pr-2.5 py-1.5 sm:py-2 flex items-center justify-between gap-2.5 sm:gap-3.5 animate-slide-up transition-all"
    >
      {/* Left: Thumbnail & Item Summary (Clickable to open cart) */}
      <div
        onClick={onOpenCart}
        className="flex items-center gap-2 sm:gap-2.5 min-w-0 cursor-pointer group select-none pr-1"
        title="Click to view cart"
      >
        <div className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full overflow-hidden border border-[#F4D9A0]/50 shrink-0 bg-[#3F3021] shadow-xs">
          <img
            src={thumbnailImg}
            alt={itemName}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-200"
            onError={handleImgError}
          />
        </div>

        <div className="flex flex-col min-w-0">
          <span className="text-xs font-bold text-[#F4D9A0] truncate max-w-[110px] sm:max-w-[150px] leading-tight group-hover:text-white transition-colors">
            {itemName}
          </span>
          <span className="text-[11px] font-semibold text-[#EFE8DF] tabular-nums leading-tight mt-0.5">
            {totalCount} {totalCount === 1 ? 'item' : 'items'} · <strong className="text-[#F4D9A0] font-bold">₹{subtotal}</strong>
          </span>
        </div>
      </div>

      {/* Right: View Cart Action Button */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onOpenCart}
          className="bg-[#C8792C] hover:bg-[#B46A21] active:bg-[#9A5615] text-white px-4 py-2 rounded-full font-bold text-xs shadow-xs hover:shadow transition-all duration-150 flex items-center gap-1.5 cursor-pointer active:scale-95 whitespace-nowrap"
          title="Open Cart"
        >
          <ShoppingBag className="w-3.5 h-3.5 text-white" />
          <span>View Cart</span>
        </button>
      </div>
    </aside>
  );
};
