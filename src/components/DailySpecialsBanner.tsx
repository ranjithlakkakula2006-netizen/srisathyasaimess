import React, { useRef, useState } from 'react';
import {
  Sparkles,
  Award,
  ArrowRight,
  Plus,
  Check,
  Truck,
} from 'lucide-react';
import { FoodItem } from '../types/restaurant';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { handleImgError, resolveFoodImageUrl } from '../utils/imageUrl';
import { triggerFlyToCartAnimation } from '../utils/flyToCart';

interface DailySpecialsBannerProps {
  foodItems: FoodItem[];
  onExploreMenu: () => void;
}

export const DailySpecialsBanner: React.FC<DailySpecialsBannerProps> = ({
  foodItems,
  onExploreMenu,
}) => {
  const { addToCart } = useCart();
  const { canOrder, isLocationEnabled, t, notifyOrderBlocked } = useLocation();
  const { isClosedToday } = useRestaurantStatus();
  const blockedTooltip = isLocationEnabled ? t.outsideRadiusShort : t.turnOnToOrder;
  const [addedDealId, setAddedDealId] = useState<string | null>(null);
  const dealImageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Curated Featured Daily Specials & Limited Combos
  const DAILY_SPECIALS = [
    {
      id: 'deal-combo-1',
      title: 'Full Meal + Andhra Chicken Combo',
      kicker: 'Today’s Lunch Special',
      badge: 'SAVE ₹30',
      badgeColor: 'bg-amber-500 text-stone-950',
      originalPrice: 240,
      offerPrice: 210,
      description: 'Authentic unlimited South Indian leaf meal accompanied by spicy homestyle country chicken curry.',
      image: '/images/south-indian-meals.jpg',
      targetItemId: 'item-meals-2',
      fallbackItem: {
        id: 'item-meals-2',
        name: 'Non-Veg Meal Combo with Chicken Curry',
        category_id: 'cat-meals',
        category_name: 'Full Meals',
        price: 210,
        description: 'Special South Indian leaf meal accompanied by a generous bowl of homestyle spicy Andhra chicken curry.',
        image_url: '/images/south-indian-meals.jpg',
        is_available: true,
        is_veg: false,
        display_order: 2,
      },
    },
    {
      id: 'deal-biryani-2',
      title: 'Double Handi Biryani Feast',
      kicker: 'Bestseller Pair Deal',
      badge: 'FLAT 15% OFF',
      badgeColor: 'bg-red-600 text-white',
      originalPrice: 440,
      offerPrice: 380,
      description: 'Two dum-cooked Hyderabadi chicken biryanis in slow-roasted whole spices, extra mirchi salan & raitha.',
      image: '/images/chicken-biryani.jpg',
      targetItemId: 'item-bir-chk-1',
      fallbackItem: {
        id: 'item-bir-chk-1',
        name: 'Hyderabadi Chicken Dum Biryani',
        category_id: 'cat-chicken-biryani',
        category_name: 'Chicken Biryani',
        price: 220,
        description: 'Long grain aged basmati rice cooked on dum with tender spiced chicken marinated overnight.',
        image_url: '/images/chicken-biryani.jpg',
        is_available: true,
        is_veg: false,
        display_order: 1,
      },
    },
    {
      id: 'deal-mutton-3',
      title: 'Military Mess Mutton Curry Special',
      kicker: 'Slow Wood-Fire Brass Handi',
      badge: 'CHEF CHOICE',
      badgeColor: 'bg-stone-900 text-amber-400 border border-amber-500/40',
      originalPrice: 280,
      offerPrice: 250,
      description: 'Tender bone-in goat cuts braised in freshly pounded Tellicherry black pepper and roasted shallot gravy.',
      image: '/images/mutton-curry.jpg',
      targetItemId: 'item-mut-1',
      fallbackItem: {
        id: 'item-mut-1',
        name: 'Military Mess Special Mutton Curry',
        category_id: 'cat-mutton-curry',
        category_name: 'Mutton Curry',
        price: 250,
        description: 'Tender baby goat meat cooked in thick aromatic Telangana gravy.',
        image_url: '/images/mutton-curry.jpg',
        is_available: true,
        is_veg: false,
        display_order: 3,
      },
    },
  ];

  const findMatchingFoodItem = (deal: (typeof DAILY_SPECIALS)[0]) => {
    const targetName = deal.fallbackItem.name.trim().toLowerCase();
    return (
      foodItems.find((f) => f.id === deal.targetItemId) ||
      foodItems.find((f) => f.name.trim().toLowerCase() === targetName)
    );
  };

  const handleClaimDeal = (deal: (typeof DAILY_SPECIALS)[0]) => {
    const existing = findMatchingFoodItem(deal);
    if (existing && existing.is_available === false) {
      return;
    }
    const itemToAdd: FoodItem = existing || deal.fallbackItem;

    triggerFlyToCartAnimation({
      sourceEl: dealImageRefs.current[deal.id] || null,
      imageUrl:
        resolveFoodImageUrl(itemToAdd.image_url, itemToAdd.name, itemToAdd.category_name) ||
        deal.image,
      itemName: itemToAdd.name,
    });
    addToCart(itemToAdd);
    setAddedDealId(deal.id);

    setTimeout(() => {
      setAddedDealId(null);
    }, 1800);
  };

  return (
    <section className="relative z-20 -mt-6 sm:-mt-8 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
      {/* Celebratory Glowing Amber Halo + Mocha Brown Banner Container */}
      <div className="relative rounded-2xl p-[1.5px] bg-gradient-to-r from-amber-500/80 via-[#F4D9A0] to-amber-500/80 shadow-[0_0_38px_rgba(245,158,11,0.34),0_22px_50px_rgba(20,12,6,0.55)]">
        <div className="relative bg-[#3F3021] text-stone-100 rounded-[15px] overflow-hidden backdrop-blur-md">
          {/* Subtle Top Ambient Amber Rim Light */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-200/90 to-transparent"
          />

          {/* Top Announcement Bar */}
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 bg-gradient-to-r from-[#C8792C] via-[#E09247] to-[#C8792C] text-[#2A1F15] flex flex-wrap items-center justify-between gap-2.5 text-xs font-bold border-b border-[#F4D9A0]/50">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#2A1F15] opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#2A1F15]"></span>
              </span>
              <span className="uppercase tracking-wider text-[11px] sm:text-xs">🔥 Today's Special Offers & Daily Deals</span>
              <span className="hidden sm:inline font-normal opacity-90">&bull; Valid during Lunch Hours (11:00 AM – 7:00 PM)</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-[#2A1F15]/20 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md text-[10px] sm:text-[11px] font-mono font-bold text-[#2A1F15]">
                <Truck className="w-3.5 h-3.5" />
                <span>FREE Delivery over ₹500</span>
              </div>
              <button
                onClick={onExploreMenu}
                className="text-[#2A1F15] hover:underline flex items-center gap-1 text-[11px] font-bold cursor-pointer"
              >
                <span>Explore All</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Content Body: Daily Specials Cards */}
          <div className="p-3.5 sm:p-6 lg:p-7 space-y-5 sm:space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 border-b border-amber-500/25 pb-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F4D9A0] tracking-wider uppercase">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>Chef Curated Specials & Combos</span>
                  </div>
                </div>
                <h3 className="text-xl sm:text-2xl font-serif font-bold text-white tracking-tight">
                  Featured Daily Deals
                </h3>
              </div>

              {/* Celebratory Weekend Festival Meals Badge */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2A1F15] via-[#4D361E] to-[#2A1F15] border border-amber-400/75 shadow-[0_0_20px_rgba(245,158,11,0.28)] shrink-0">
                  <span
                    aria-hidden="true"
                    className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-300 via-amber-500 to-[#C8792C] text-[#2A1F15] flex items-center justify-center shadow-inner shrink-0"
                  >
                    <Award className="w-4 h-4" />
                  </span>
                  <div className="leading-tight">
                    <span className="block text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-amber-200 whitespace-nowrap">
                      Weekend Festival Meals
                    </span>
                    <span className="block text-[10px] font-medium text-[#F4D9A0]/85 whitespace-nowrap">
                      Sat &amp; Sun · Celebratory Banana-Leaf Feast
                    </span>
                  </div>
                </div>

                <p className="text-xs text-[#EFE8DF]/80 max-w-xs leading-relaxed">
                  Hand-pounded masalas, slow dum cooking &amp; piping hot delivery straight to your doorstep.
                </p>
              </div>
            </div>

            {/* Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
              {DAILY_SPECIALS.map((deal) => {
                const isAdded = addedDealId === deal.id;
                const matchedItem = findMatchingFoodItem(deal);
                const isSoldOut = matchedItem ? matchedItem.is_available === false : false;
                return (
                  <div
                    key={deal.id}
                    className={`group relative bg-[#2A1F15]/90 rounded-xl border p-4 flex flex-col justify-between transition-all duration-200 ${
                      isSoldOut
                        ? 'border-red-900/60 opacity-85'
                        : 'border-amber-500/35 hover:border-amber-400/85 hover:shadow-[0_12px_30px_rgba(245,158,11,0.18)] hover:-translate-y-0.5'
                    }`}
                  >
                  {/* Badge */}
                  <div className="absolute top-3 right-3 z-10">
                    <span
                      className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md shadow-xs tracking-wider border ${
                        isSoldOut
                          ? 'bg-red-600 text-white border-red-400/50'
                          : 'bg-[#C8792C] text-white border-[#F4D9A0]/30'
                      }`}
                    >
                      {isSoldOut ? 'Sold Out' : deal.badge}
                    </span>
                  </div>

                  <div className="space-y-3">
                    {/* Image & Kicker */}
                    <div
                      ref={(el) => {
                        dealImageRefs.current[deal.id] = el;
                      }}
                      className="relative aspect-[16/10] rounded-lg overflow-hidden bg-stone-900 border border-[#5B4632]/60"
                    >
                      <img
                        src={deal.image}
                        alt={deal.title}
                        loading="lazy"
                        decoding="async"
                        onError={handleImgError}
                        referrerPolicy="no-referrer"
                        className={`w-full h-full object-cover transition-transform duration-300 ${
                          isSoldOut ? 'grayscale opacity-55' : 'group-hover:scale-105'
                        }`}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#2A1F15] via-[#2A1F15]/30 to-transparent" />
                      {isSoldOut && (
                        <div className="absolute inset-0 bg-stone-950/45 flex items-center justify-center">
                          <span className="px-3 py-1 bg-red-600/95 text-white text-xs font-extrabold uppercase tracking-wider rounded-full shadow-md border border-red-400/50">
                            Sold Out
                          </span>
                        </div>
                      )}
                      <div className="absolute bottom-2 left-2.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#F4D9A0] bg-[#3F3021]/90 px-2 py-0.5 rounded border border-[#F4D9A0]/30">
                          {deal.kicker}
                        </span>
                      </div>
                    </div>

                    {/* Details */}
                    <div>
                      <h4 className="text-base font-serif font-bold text-white group-hover:text-[#F4D9A0] transition-colors line-clamp-1">
                        {deal.title}
                      </h4>
                      <p className="text-xs text-[#EFE8DF]/80 line-clamp-2 mt-1 leading-relaxed">
                        {deal.description}
                      </p>
                    </div>
                  </div>

                  {/* Pricing & CTA */}
                  <div className="pt-4 mt-3 border-t border-[#5B4632]/70 flex items-center justify-between">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-bold text-[#F4D9A0] font-mono">
                          ₹{deal.offerPrice}
                        </span>
                        <span className="text-xs text-[#DFCFC0]/60 line-through tabular-nums">
                          ₹{deal.originalPrice}
                        </span>
                      </div>
                      <span className="text-[10px] text-emerald-300 font-semibold block">
                        Inclusive of all taxes
                      </span>
                    </div>

                    {isClosedToday ? (
                      <button
                        type="button"
                        disabled
                        className="px-3.5 py-2 rounded-lg text-xs font-bold bg-red-950/75 border border-red-500/50 text-red-200 cursor-not-allowed whitespace-nowrap"
                        title="Restaurant is closed today"
                      >
                        Closed Today
                      </button>
                    ) : isSoldOut ? (
                      <button
                        type="button"
                        disabled
                        className="px-3.5 py-2 rounded-lg text-xs font-bold bg-red-950/70 border border-red-500/50 text-red-200 cursor-not-allowed"
                        title="This item is currently sold out"
                      >
                        Sold Out
                      </button>
                    ) : (
                      <span
                        onClick={!canOrder ? () => notifyOrderBlocked(true) : undefined}
                        title={!canOrder ? blockedTooltip : undefined}
                        className={!canOrder ? 'inline-flex cursor-not-allowed' : 'inline-flex'}
                      >
                        <button
                          type="button"
                          disabled={!canOrder}
                          onClick={() => handleClaimDeal(deal)}
                          className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm ${
                            !canOrder
                              ? 'bg-stone-700 text-stone-400 border border-stone-600 cursor-not-allowed pointer-events-none opacity-75'
                              : isAdded
                              ? 'bg-emerald-600 text-white cursor-pointer active:scale-95'
                              : 'bg-[#C8792C] hover:bg-[#B46A21] text-white cursor-pointer active:scale-95'
                          }`}
                          title={!canOrder ? blockedTooltip : 'Claim Deal'}
                        >
                          {isAdded ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Added to Bag</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              <span>Claim Deal</span>
                            </>
                          )}
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          </div>
        </div>
      </div>
    </section>
  );
};
