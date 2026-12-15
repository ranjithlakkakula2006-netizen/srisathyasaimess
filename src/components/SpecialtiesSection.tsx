import React, { useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { FoodItem } from '../types/restaurant';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { handleImgError, resolveFoodImageUrl } from '../utils/imageUrl';
import { triggerFlyToCartAnimation } from '../utils/flyToCart';

interface SpecialtiesSectionProps {
  foodItems: FoodItem[];
  onOrderNow: () => void;
}

export const SpecialtiesSection: React.FC<SpecialtiesSectionProps> = ({
  foodItems,
  onOrderNow,
}) => {
  const { addToCart } = useCart();
  const { canOrder, isLocationEnabled, t, notifyOrderBlocked } = useLocation();
  const { isClosedToday } = useRestaurantStatus();
  const blockedTooltip = isLocationEnabled ? t.outsideRadiusShort : t.turnOnToOrder;
  const imageRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const specialties = [
    {
      title: 'Unlimited Banana Leaf Meals',
      kicker: 'Homestyle Daily Service',
      description:
        'Piping hot steamed rice, stone-ground dal with country ghee, drumstick sambar, pepper rasam, vegetable poriyal, crisp appalam, and signature spicy gongura pickle.',
      image: '/images/south-indian-meals.jpg',
      price: '₹150',
      tag: 'Pure Veg',
      itemId: 'item-meals-1',
    },
    {
      title: 'Hyderabadi Chicken Dum Biryani',
      kicker: 'Dum-Cooked Basmati',
      description:
        'Aged long-grain basmati infused with saffron milk, ghee, and whole spices, layered with tender marinated chicken and caramelized onions.',
      image: '/images/chicken-biryani.jpg',
      price: '₹220',
      tag: 'Chef Special',
      itemId: 'item-bir-chk-1',
    },
    {
      title: 'Military Mess Mutton Curry',
      kicker: 'Slow-Cooked Brass Handi',
      description:
        'Juicy baby goat meat slow-simmered in hand-roasted whole peppercorns, shallots, garlic, and fresh curry leaves.',
      image: '/images/mutton-curry.jpg',
      price: '₹260',
      tag: 'Bestseller',
      itemId: 'item-mut-1',
    },
    {
      title: 'Spicy Mess Boti Curry',
      kicker: 'Rustic Traditional Delicacy',
      description:
        'Cleaned tender lamb tripe slow-stewed with roasted coriander, black pepper, and green chillies in thick hearty military mess gravy.',
      image: '/images/boti-curry.jpg',
      price: '₹210',
      tag: 'Authentic Heritage',
      itemId: 'item-boti-1',
    },
  ];

  const findMatchingFoodItem = (spec: (typeof specialties)[0]) => {
    const targetTitle = spec.title.trim().toLowerCase();
    return (
      foodItems.find((f) => f.id === spec.itemId) ||
      foodItems.find((f) => f.name.trim().toLowerCase() === targetTitle)
    );
  };

  const handleQuickAdd = (spec: (typeof specialties)[0], idx: number) => {
    const item = findMatchingFoodItem(spec);
    if (item) {
      if (item.is_available === false) return;
      triggerFlyToCartAnimation({
        sourceEl: imageRefs.current[idx] || null,
        imageUrl: resolveFoodImageUrl(item.image_url, item.name, item.category_name) || spec.image,
        itemName: item.name,
      });
      addToCart(item);
    } else {
      onOrderNow();
    }
  };

  return (
    <section id="specialties" className="py-14 sm:py-20 bg-[#FAF7F2] border-b border-[#EFE8DF]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#C8792C] tracking-wider uppercase mb-1">
              <span>Sri Sathya Sai Mess</span>
              <span aria-hidden="true">·</span>
              <span>Signature Handi Preparations</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-serif font-bold text-[#5B4632] tracking-tight">
              Our Mess Specialties
            </h2>
          </div>
          <button
            onClick={onOrderNow}
            className="text-xs font-bold text-[#C8792C] hover:text-[#B46A21] flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <span>View Full Menu</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">
          {specialties.map((spec, idx) => {
            const matchedItem = findMatchingFoodItem(spec);
            const isSoldOut = matchedItem ? matchedItem.is_available === false : false;
            return (
              <div
                key={idx}
                className={`group bg-white rounded-xl overflow-hidden border border-[#EFE8DF] shadow-xs transition-all flex flex-col justify-between ${
                  isSoldOut ? 'opacity-80' : 'hover:shadow-md'
                }`}
              >
                <div>
                  <div
                    ref={(el) => {
                      imageRefs.current[idx] = el;
                    }}
                    className="relative aspect-[4/3] overflow-hidden bg-stone-100"
                  >
                    <img
                      src={spec.image}
                      alt={spec.title}
                      loading="lazy"
                      decoding="async"
                      onError={handleImgError}
                      referrerPolicy="no-referrer"
                      className={`w-full h-full object-cover transition-transform duration-300 ${
                        isSoldOut ? 'grayscale opacity-55' : 'group-hover:scale-105'
                      }`}
                    />
                    <div className="absolute top-2 right-2 px-2 py-0.5 rounded bg-[#5B4632]/90 backdrop-blur-xs text-[10px] font-bold text-[#F4D9A0] border border-[#F4D9A0]/30">
                      {spec.tag}
                    </div>
                    {isSoldOut && (
                      <div className="absolute inset-0 bg-stone-950/55 flex items-center justify-center">
                        <span className="px-3 py-1 bg-red-600/95 text-white text-xs font-extrabold uppercase tracking-wider rounded-full shadow-md">
                          Sold Out
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="p-2.5 sm:p-4 space-y-1 sm:space-y-2">
                    <span className="text-[10px] sm:text-[11px] font-semibold text-[#C8792C] uppercase tracking-wider block">
                      {spec.kicker}
                    </span>
                    <h3 className="text-xs sm:text-base font-bold text-[#5B4632] leading-snug line-clamp-1 group-hover:text-[#C8792C] transition-colors">
                      {spec.title}
                    </h3>
                    <p className="text-[10px] sm:text-xs text-[#4B3929] line-clamp-2 leading-relaxed">
                      {spec.description}
                    </p>
                  </div>
                </div>

                <div className="p-2.5 sm:p-4 pt-0 mt-1 sm:mt-2 flex items-center justify-between border-t border-[#EFE8DF] gap-1">
                  <span className="text-sm sm:text-base font-bold text-[#C8792C] tabular-nums">
                    {spec.price}
                  </span>
                  {isClosedToday ? (
                    <button
                      type="button"
                      disabled
                      className="min-h-[34px] sm:min-h-[38px] px-2.5 sm:px-3 py-1.5 bg-red-50 border border-red-200 text-red-700 font-bold text-[10px] sm:text-xs rounded-lg cursor-not-allowed whitespace-nowrap shrink-0"
                      title="Restaurant is closed today"
                    >
                      Closed Today
                    </button>
                  ) : isSoldOut ? (
                    <button
                      type="button"
                      disabled
                      className="min-h-[36px] px-3 py-1.5 bg-red-50 text-red-700 font-bold text-xs rounded-xl border border-red-200 cursor-not-allowed"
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
                        onClick={() => handleQuickAdd(spec, idx)}
                        className={`min-h-[40px] px-4 py-2 font-bold text-xs rounded-xl transition-all shadow-xs ${
                          !canOrder
                            ? 'bg-stone-200 text-stone-500 border border-stone-300 cursor-not-allowed pointer-events-none opacity-75'
                            : 'bg-[#C8792C] hover:bg-[#B46A21] text-white active:scale-95 cursor-pointer'
                        }`}
                        title={!canOrder ? blockedTooltip : 'Order Now'}
                      >
                        Order Now
                      </button>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
